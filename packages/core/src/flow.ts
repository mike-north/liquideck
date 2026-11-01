/**
 * SPIKE (ticket 12): the candidate flow shape, faked in core so the two
 * flows can run on the simulator. Nothing here is kept; the account in
 * `findings/06-ui-state-spike.md` is the deliverable.
 *
 * A flow is a reducer that also decides which slots exist at each step. It
 * receives the inputs of the slots it currently occupies (key taps by the
 * key's identity, dial rotation and press, a source's data) and emits a
 * surface: the keys it shows, placed relative to the region the layout gave
 * it, and the frame on its dial's strip slice.
 */

import type { FrameDescription } from "./frame.js";
import type { RenderDescription } from "./render.js";
import type { DataOf, DataShape } from "./schema.js";
import type { KeySlot } from "./slot.js";
import type { DataEvent } from "./source.js";

/** The dial turned; `ticks` is signed, as the device batches it. @public */
export interface DialRotateEvent {
  readonly type: "rotate";
  readonly ticks: number;
}

/** The dial was pressed and released. @public */
export interface DialPressEvent {
  readonly type: "press";
}

/** One of the flow's own keys was tapped, named by the identity the flow gave it. @public */
export interface FlowTapEvent {
  readonly type: "tap";
  readonly key: string;
}

/** Every input a flow's `onEvent` can receive. @public */
export type FlowEvent<Data = never> =
  | FlowTapEvent
  | DialRotateEvent
  | DialPressEvent
  | ([Data] extends [never] ? never : DataEvent<Data>);

/** A key the flow shows at this step, placed relative to its region's top-left. @public */
export interface FlowKey {
  readonly at: KeySlot;
  readonly key: string;
  readonly show: RenderDescription;
}

/** What a flow occupies at one step. @public */
export interface FlowSurface {
  readonly keys?: readonly FlowKey[];
  readonly strip?: FrameDescription;
}

/** The actions a flow may fire, by the names it declared. @public */
export type Act<Actions extends string> = {
  readonly [Name in Actions]: (...args: unknown[]) => void;
};

/**
 * SPIKE, second shape: a plain reducer with no surface of its own, to be
 * composed as a child of a flow. The runtime holds its state; the parent
 * routes events to it by name and reads its state.
 *
 * @public
 */
export interface Reducer<State, Actions extends string = never> {
  readonly actions?: readonly Actions[];
  readonly initialState: State;
  onEvent(state: State, event: FlowEvent, act: Act<Actions>): State;
}

/** Author a child reducer; returns it unchanged, for inference. @public */
export function defineReducer<State, const Actions extends string = never>(
  reducer: Reducer<State, Actions> & { readonly actions?: readonly Actions[] },
): Reducer<State, Actions> {
  return reducer;
}

/** The children a flow composes, by name. @public */
export type Children = Readonly<Record<string, Reducer<unknown, string>>>;

/** The state of each child, by name. @public */
export type ChildStates<C extends Children> = {
  readonly [Name in keyof C]: C[Name] extends Reducer<infer State, string> ? State : never;
};

/** The whole of a flow, as its author writes it. @public */
export interface FlowDefinition<State, Data = never, Actions extends string = never, C extends Children = Children> {
  readonly accepts?: DataShape;
  readonly actions?: readonly Actions[];
  /** SPIKE, second shape: child reducers the runtime holds the state of. */
  readonly children?: C;
  readonly initialState: State;
  /**
   * SPIKE, second shape: which child, if any, an event is handed to before
   * the flow's own `onEvent` sees it.
   */
  route?(state: State, event: FlowEvent<Data>): keyof C | undefined;
  onEvent(state: State, event: FlowEvent<Data>, act: Act<Actions>, children: ChildStates<C>): State;
  surface(state: State, children: ChildStates<C>): FlowSurface;
}

/** Author a flow; returns the definition unchanged, for inference. @public */
export function defineFlow<
  State,
  const Shape extends DataShape = never,
  const Actions extends string = never,
  const C extends Children = Record<never, never>,
>(
  definition: FlowDefinition<State, DataOf<Shape>, Actions, C> & {
    readonly accepts?: Shape;
    readonly actions?: readonly Actions[];
    readonly children?: C;
  },
): FlowDefinition<State, DataOf<Shape>, Actions, C> {
  return definition;
}

/** Every event a surface can hand a live flow, source failures included. @public */
export type FlowInput = FlowTapEvent | DialRotateEvent | DialPressEvent | DataEvent<unknown> | { readonly type: "failure"; readonly message: string };

/** A live flow: one mounted instance with its own state. @public */
export interface Flow {
  surface(): FlowSurface;
  deliver(event: FlowInput): FlowSurface;
  /** SPIKE: read the state, for the thin tests. */
  readonly state: unknown;
}

/**
 * Mount a flow with the sinks the layout bound to its action names.
 *
 * Calls the reducer makes on `act` are recorded during the reduce and
 * performed after it, so `onEvent` stays a function of its arguments.
 *
 * @public
 */
export function createFlow<State, Data, Actions extends string, C extends Children>(
  definition: FlowDefinition<State, Data, Actions, C>,
  actions: Record<string, unknown> = {},
): Flow {
  let state = definition.initialState;
  const children = definition.children ?? ({} as C);
  const childStates: Record<string, unknown> = Object.fromEntries(
    Object.entries(children).map(([name, child]) => [name, child.initialState]),
  );
  /** An `act` whose calls are recorded, bound to one table of sinks. */
  function recorder(sinks: unknown, recorded: (() => void)[]): Act<string> {
    return new Proxy({} as Act<string>, {
      get: (_target, name: string) => (...args: unknown[]) => {
        recorded.push(() => {
          const sink = (sinks as Record<string, unknown> | undefined)?.[name];
          if (typeof sink === "function") {
            (sink as (...a: unknown[]) => void)(...args);
          }
        });
      },
    });
  }
  const look = (): FlowSurface => definition.surface(state, childStates as ChildStates<C>);
  return {
    get state() {
      return state;
    },
    surface: look,
    deliver(event) {
      if (event.type === "failure") {
        return look();
      }
      const recorded: (() => void)[] = [];
      const typed = event as FlowEvent<Data>;
      const routed = definition.route?.(state, typed);
      if (routed !== undefined) {
        const child = children[routed as string];
        if (child !== undefined) {
          childStates[routed as string] = child.onEvent(childStates[routed as string], typed as FlowEvent, recorder(actions[routed as string], recorded));
        }
      }
      state = definition.onEvent(state, typed, recorder(actions, recorded) as Act<Actions>, childStates as ChildStates<C>);
      for (const fire of recorded) {
        fire();
      }
      return look();
    },
  };
}
