/**
 * UI state: a value, its messages, and its lifetime.
 *
 * `state(...)` makes a definition. Its value lives in a running deck, once
 * per owner, and the owner is decided by where `state(...)` was called:
 *
 * - at module scope or in a factory, the deck (a factory called twice makes
 *   two definitions, so each control it made has its own value);
 * - in a container's `content`, that showing of the container: the value is
 *   dropped when the container closes.
 *
 * Calling `state(...)` while the deck draws or presses is refused, because
 * the definition would be new every frame. The runtime says which of these
 * phases it is in with {@link inPhase}; this module only reads it.
 *
 * A handler is pure: the state and the message in, the new state out. It
 * has no way to change the world, so UI state never owes the world anything.
 */
import { callerLocation } from "./caller-location.js";
import { makeDo } from "./actions.js";
import type { Do, StateRef } from "./types.js";

/**
 * What a UI state handler is given besides the state: the time of the
 * message, on the beat, and its payload.
 *
 * @typeParam Payload - What the message carries.
 *
 * @public
 */
export interface Message<Payload = never> {
  /** The deck clock when the message was sent, on the beat. */
  readonly now: Date;
  /** What the message carries. */
  readonly payload: Payload;
}

/**
 * One message handler: pure, the state and the message in, the new state
 * out. It cannot change the world.
 *
 * @public
 */
export type Handler<S> = (state: S, message: Message) => S;

/**
 * A state's messages, as functions that make a `Do`.
 *
 * @public
 */
export type Messages<S, Handlers> = {
  readonly [Name in keyof Handlers]: Handlers[Name] extends (state: S, message: Message<infer Payload>) => S
    ? [Payload] extends [never]
      ? () => Do
      : unknown extends Payload
        ? () => Do
        : (payload: Payload) => Do
    : never;
};

/**
 * A piece of UI state: read with `view.state(state)`, changed by its messages.
 *
 * @public
 */
export type State<S, Handlers> = StateRef<S> & Messages<S, Handlers>;

/**
 * A piece of UI state as its author writes it, for {@link state}.
 *
 * @typeParam S - The state's value.
 * @typeParam Handlers - Its message handlers, by message name.
 *
 * @public
 */
export interface StateSpec<S, Handlers> {
  /** Shown in errors and logs. Left out, the file and line `state(...)` was called at. */
  readonly name?: string;
  /** The value before any message, and the value an expiry or the owner's closing puts back. */
  readonly initial: S;
  /** The handlers by message name; each is pure, the state and the message in, the new state out. */
  readonly on: Handlers;
  /**
   * When a value a message set goes back to `initial`, snapped to the beat
   * unless made with `exact(...)`. Left out, or returning `undefined`, the
   * value never expires.
   *
   * @param state - The value a message just set.
   * @returns When it expires, or `undefined` for never.
   */
  expires?(state: S): Date | undefined;
}

/** Where state made in a container's content belongs: one showing of the container. */
export interface ContentScope {
  /** Every definition made during this showing's `content`, dropped when it closes. */
  readonly made: StateDefinition[];
}

/** What the runtime is doing while deck code runs, which decides what `state(...)` does. */
export type Phase =
  | { readonly kind: "drawing"; readonly what: string }
  | { readonly kind: "pressing"; readonly what: string }
  | { readonly kind: "content"; readonly scope: ContentScope };

/** A state's definition as the runtime holds it. */
export interface StateDefinition {
  readonly name: string;
  readonly initial: unknown;
  readonly on: Readonly<Record<string, (state: unknown, message: Message<unknown>) => unknown>>;
  readonly expires: ((state: unknown) => Date | undefined) | undefined;
  /** The container showing that owns it, or undefined for the deck. */
  readonly scope: ContentScope | undefined;
}

let phase: Phase | undefined;

/**
 * Run deck code in a phase, restoring the phase before it afterwards.
 *
 * @param next - The phase the code runs in.
 * @param body - The deck code.
 * @returns What the deck code returned.
 */
export function inPhase<T>(next: Phase, body: () => T): T {
  const before = phase;
  phase = next;
  try {
    return body();
  } finally {
    phase = before;
  }
}

const definitions = new WeakMap<object, StateDefinition>();

/**
 * A state's definition.
 *
 * @param ref - A state made by `state(...)`.
 * @returns Its definition.
 * @throws TypeError for an object `state(...)` did not make.
 */
export function stateDefinition(ref: StateRef<unknown>): StateDefinition {
  const found = definitions.get(ref);
  if (found === undefined) throw new TypeError("view.state was given something state(...) did not make.");
  return found;
}

/**
 * UI state: a value, its messages, and its lifetime.
 *
 * `state(...)` makes a definition; its value lives in the running deck,
 * once per owner. The owner is where it was called: at module scope, the
 * deck; in a factory, whatever the factory's result is part of; in a
 * container's `content`, the container, which makes it fresh each time it
 * shows. A value lasts until a message changes it, until it expires, or
 * until its owner closes; each of the last two puts it back to `initial`.
 *
 * @example
 * ```ts
 * const count = state({ initial: 0, on: { up: (n) => n + 1 } });
 * // A control reads it with `view.state(count)` and changes it by returning `count.up()` from a press.
 * ```
 *
 * @param spec - The initial value, the handlers by message name, and the
 * lifetime: `expires`, when a value set by a message goes back to
 * `initial`, snapped to the beat unless `exact(...)`.
 * @returns The state: a reference to read and a function per message.
 * @throws Error while the deck draws or presses (inside `read`, `show`, a
 * press, a container's `shows` or the style's `look`), naming where to make
 * it instead.
 *
 * @public
 */
export function state<S, const Handlers extends Readonly<Record<string, Handler<S>>>>(spec: StateSpec<S, Handlers>): State<S, Handlers> {
  if (phase !== undefined && phase.kind !== "content") {
    const every = phase.kind === "drawing" ? "frame" : "press";
    throw new Error(
      `state(...) was made while ${phase.kind} ${phase.what}, so it would be new every ${every}. Make it in the key's factory, a container's content, or at module scope.`,
    );
  }
  const definition: StateDefinition = Object.freeze({
    name: spec.name ?? callerLocation(import.meta.url, "state"),
    initial: spec.initial,
    on: spec.on as unknown as StateDefinition["on"],
    expires: spec.expires === undefined ? undefined : (value: unknown) => spec.expires?.(value as S),
    scope: phase?.kind === "content" ? phase.scope : undefined,
  });
  if (phase?.kind === "content") phase.scope.made.push(definition);
  const ref: Record<string, unknown> = {};
  for (const handler of Object.keys(spec.on)) {
    ref[handler] = (...payload: readonly unknown[]) =>
      makeDo({ kind: "message", state: definition, handler }, payload[0], payload.length > 0);
  }
  Object.freeze(ref);
  definitions.set(ref, definition);
  return ref as State<S, Handlers>;
}
