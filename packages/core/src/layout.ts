/**
 * Layouts: what a user project says about its deck, as plain data.
 *
 * A layout names the device, which button definition sits at which slot, and
 * which source feeds which of those buttons. It is the one thing a user
 * project hands to every surface and tool: the simulator runs it, and a
 * profile generator reads the same object to place the same buttons on the
 * real deck. It holds no state and knows nothing about a browser or a device
 * connection, so a user project can export it from a module that imports
 * only this package.
 *
 * The layout is where sources meet buttons, and the only place. A button
 * declares the shape of data it accepts and a source definition declares the
 * shape it serves; a placement binds the two, and `defineLayout` checks at
 * compile time that the source carries what the button reads. The surface
 * that mounts the layout supplies the live source, so the same layout runs
 * against a real client on the deck, a mock in a test and recorded events in
 * a scenario, and no button ever names a client.
 */

import type { ButtonDefinition } from "./button.js";
import type { DeviceType } from "./device.js";
import type { FlowDefinition } from "./flow.js";
import type { KeySlot } from "./slot.js";
import type { SourceDefinition } from "./source.js";

/**
 * One button definition hosted at one key slot, fed by at most one source.
 *
 * The definition's state and data types are erased here: a layout lists
 * buttons of different kinds side by side, and nothing reading a layout
 * needs to know what any of them keeps inside or reads. The pairing of a
 * button with its source is checked where the layout is written, by
 * `defineLayout`.
 *
 * @public
 */
export interface KeyPlacement {
  /** The key the button sits on. */
  readonly slot: KeySlot;
  /** The button definition to mount there. */
  readonly button: ButtonDefinition<unknown, unknown>;
  /**
   * The source whose events feed the button, named by its definition. The
   * surface that mounts the layout supplies the live source: the definition
   * mounted as the real client, or a stand-in such as a mock. Absent for a
   * button that shows no data.
   */
  readonly source?: SourceDefinition<unknown>;
}

/**
 * A user project's deck: the device it targets and the buttons on its keys.
 *
 * Every slot must lie inside the device's key grid (see `deviceFacts`), and
 * no two placements may name the same slot. Surfaces check this when they
 * mount the layout.
 *
 * @public
 */
export interface DeckLayout {
  /** The device type the layout is for; its geometry comes from `deviceFacts`. */
  readonly device: DeviceType;
  /** The buttons on the keys, in no particular order. Empty keys are omitted. */
  readonly keys: readonly KeyPlacement[];
  /** SPIKE: the flows, each with the dial and the region of keys it may use. */
  readonly flows?: readonly FlowPlacement[];
}

/**
 * SPIKE: a rectangle of keys a flow may borrow, inclusive on both ends.
 *
 * @public
 */
export interface KeyRegion {
  readonly rows: readonly [number, number];
  readonly columns: readonly [number, number];
}

/**
 * SPIKE: one flow, the dial it owns if any, the region of keys it may draw
 * on, the source that feeds it and the sinks bound to its action names.
 *
 * @public
 */
export interface FlowPlacement {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- SPIKE: the layout erases a flow's types
  readonly flow: FlowDefinition<any, any, string, any>;
  readonly dial?: number;
  readonly region?: KeyRegion;
  readonly source?: SourceDefinition<unknown>;
  /** The sinks for the flow's action names; for a child's actions, nested under the child's name. */
  readonly actions?: Readonly<Record<string, unknown>>;
}

/**
 * The placements of a layout as `defineLayout` checks them: each placement
 * that binds a source must bind one whose data carries every field the
 * button accepts.
 *
 * A placement that passes is left as it is. One that does not is required to
 * have a `source` serving exactly what the button accepts, so the compiler's
 * message names the missing or mistyped field at the `source` line of the
 * layout. A source bound to a button that accepts no data (one with no
 * `accepts` shape) is reported in words.
 *
 * @typeParam Keys - The placements, as written in the layout.
 *
 * @public
 */
export type BoundKeys<Keys extends readonly KeyPlacement[]> = {
  readonly [Index in keyof Keys]: Keys[Index] extends {
    readonly button: ButtonDefinition<unknown, infer Accepted>;
    readonly source: SourceDefinition<infer Served>;
  }
    ? [Accepted] extends [never]
      ? { readonly source: "this button accepts no data: give it an `accepts` shape before feeding it from a source" }
      : [Served] extends [Accepted]
        ? Keys[Index]
        : { readonly source: SourceDefinition<Accepted> }
    : Keys[Index];
};

/**
 * Author a deck layout.
 *
 * Like `defineButton`, this returns its argument unchanged; it exists so a
 * user project's layout module reads as "this file lays out the deck" and is
 * typed without an annotation, and so that every placement's source is
 * checked against the data its button accepts (see {@link BoundKeys}).
 *
 * @example
 * ```ts
 * export default defineLayout({
 *   device: STREAM_DECK_PLUS_XL,
 *   keys: [
 *     { slot: { row: 0, column: 0 }, button: counter },
 *     { slot: { row: 0, column: 1 }, button: overdueCount, source: taskCounts },
 *   ],
 * });
 * ```
 *
 * @typeParam Keys - The placements, inferred from `keys`.
 * @param layout - The device and the placements.
 * @returns The same layout, typed for surfaces to mount.
 *
 * @public
 */
export function defineLayout<const Keys extends readonly KeyPlacement[]>(layout: {
  readonly device: DeviceType;
  readonly keys: Keys & BoundKeys<Keys>;
  readonly flows?: readonly FlowPlacement[];
}): DeckLayout {
  return layout;
}
