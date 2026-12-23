/**
 * Controls: keys, dials, the strip layer and containers. A control is a
 * view: `read` takes what it needs from the view, its look is a pure
 * function of that, and a press is a list of things to do.
 *
 * Each `key(...)`, `dial(...)`, `stripLayer(...)` and `container(...)`
 * call makes one control object with its own identity: placing the same
 * object twice places one control twice. The runtime reaches a control's
 * spec through {@link controlSpec}, which is not part of the authoring API.
 */
import type { Node } from "./draw/tree.js";
import type { Role } from "./roles.js";
import type { Effects, View } from "./types.js";

/**
 * A press: effects, or a function of what the control read (and the view)
 * that makes them. A press on release is given what the control read when
 * it went down (see {@link KeySpec} and {@link DialSpec}); the view is the
 * view at the press.
 *
 * @public
 */
export type Press<It> = Effects | ((it: It, view: View) => Effects);

/**
 * What to do when a press ends, by release or early. Only a press the deck
 * accepted has an end: its down found a control with a handler and read it.
 * A function is given why the press ended, what the control read at the
 * down, and the view at the end; when a page change ended the press, its
 * `page` is already the new one. Effects given as a plain value run for both
 * reasons.
 *
 * - `released`: the key or dial came up. Its release handlers were attempted
 *   first, but one may have thrown or been refused, and then the rest did not
 *   run: `released` does not mean they worked.
 * - `cancelled`: the press ended early. The page changed, the control's
 *   slot disappeared from the device, its container closed, showed another item, or
 *   replaced or removed the key, a container opened over the key, another
 *   down superseded the press, or the release came
 *   but updating the clock or finding the key failed.
 *
 * A press ends at most once, and may never end. Stopping the deck does not
 * end a held press. After {@link Handover.retire}, a
 * release still runs `end`, but a cancellation does not. A device disconnect,
 * an unusual slot report or a drawing that throws during the press can also
 * leave it without an end. A change that must be undone whatever happens belongs in the world
 * as data, not in `end`.
 *
 * On `cancelled`, a refusal or throw is reported to the console's error
 * stream, never thrown to the surface. On `released`, it is thrown from
 * `keyUp` or `dialUp`, unless a release handler already threw; then that
 * error is thrown and this one is reported.
 *
 * @example
 * Push to talk, where `goLive` and `mute` are the project's own actions.
 * Actions start in turn without waiting for each other, so when `end` undoes
 * what `down` did, their source must run those writes one at a time, or a
 * slow `down` can land after the undo.
 * ```tsx
 * key({
 *   show: () => <Words text="talk" />,
 *   down: goLive(),
 *   end: mute(),
 * })
 * ```
 *
 * @typeParam It - What the control read at down.
 * @public
 */
export type PressEnd<It> = Effects | ((reason: "released" | "cancelled", it: It, view: View) => Effects);

/**
 * A key. `read` takes what the key needs from the view; `show` draws it,
 * a pure function of that; presses get it too. Without `read`, `show`
 * takes nothing. `null` from `show` is a blank key.
 *
 * A press is given what `read` returned when the key went down: the picture
 * the user pressed. `down` and the release that follows it (`tap` or `hold`,
 * then `up` and `end`) all get that one reading, even when the data changed before the
 * release: by the `down`'s own action and what it expects, a fetch that
 * landed, a message, or the clock. So a key whose `down` changes its own
 * data can still tell at release what it showed: a push-to-talk mic goes
 * live on `down`, and its `tap` mutes only a mic that was already live.
 *
 * A press ends early when the page changes or the key's slot disappears from
 * the device. A press with `end` also ends as soon as its container closes or
 * shows a different item, a container opens over it, or its key object leaves
 * the cell. A press without `end` is checked against its place only at the
 * release. It does nothing if the showing it was pressed in has closed, even
 * if the same item is shown again, or if a container covers the key at that
 * moment. Otherwise it finishes on its original key and reading, even if its
 * container now lays another key, or none, in the cell, or a container covered
 * it in between. A release with no matching down does
 * nothing, including when finding or reading the control refused its down.
 *
 * A key whose presses send a message to UI state, or give a follow-on that
 * does, or are functions (which may), can be placed only once: placed
 * twice, `mountDeck` throws, naming the fix.
 *
 * @typeParam It - What `read` returns: `show`, `role` and the presses are
 * given it. Without `read`, it is `undefined`.
 *
 * @public
 */
export interface KeySpec<It> {
  /**
   * What the key needs from the view; tracked, so the key is drawn again
   * when it changes.
   *
   * @param view - What the key can read: data, UI state and the clock.
   * @returns What `show`, `role` and the presses are given.
   */
  read?(view: View): It;
  /** What the deck's style calls the key, fixed or from what it read. */
  readonly role?: Role | ((it: It) => Role);
  /**
   * The key's picture, a pure function of what it read.
   *
   * @param it - What `read` returned.
   * @returns The key's tree before the style; `null` is a blank key.
   */
  show(it: It): Node | null;
  /**
   * A tap: released less than `HOLD_MS` after it went down, on the deck
   * clock. Given what `read` returned at the down.
   */
  readonly tap?: Press<It>;
  /**
   * A hold: released `HOLD_MS` or longer after it went down. Left out, a hold
   * does what `tap` does, so a key with only a `tap` fires it on a hold too.
   * Give a `hold` of `[]` to make a hold do nothing. Given what `read`
   * returned at the down, even if the data changed during the hold.
   */
  readonly hold?: Press<It>;
  /**
   * The key went down. Its tap or hold arrives on release, given the same
   * reading as this, from before anything this does changes the data. When
   * this hides the pressed control, its `end` runs with `cancelled`. A `down`
   * that throws or is refused does not cancel the press: the key was
   * pressed, so unless the press is cancelled its release still performs its
   * `tap` or `hold`, then `up` and `end`.
   */
  readonly down?: Press<It>;
  /**
   * The key came up, after its `tap` or `hold`, given what they are given:
   * what `read` returned at the down. Runs only when the release finishes
   * the press. A cancelled press, a release with no matching down, or a `tap`
   * or `hold` that throws runs no `up`: put cleanup in `end`.
   */
  readonly up?: Press<It>;
  /**
   * What to do once when the press ends: after `tap` or `hold` and then `up`
   * on a release, or alone when the press is cancelled. Given the reason and
   * what `read` returned at the down. Left out, a cancelled press does
   * nothing. With `end`, a redraw that replaces or removes the key in a
   * container's cell cancels the press, so define the key once and put
   * changing data in `read`. It counts as one of the key's presses for the
   * placed-once rule (see {@link KeySpec}): a key whose `end` is a function,
   * or sends a message, can be placed only once, or `mountDeck` throws. See {@link PressEnd} for when it may not run.
   */
  readonly end?: PressEnd<It>;
}

/**
 * A key, made by {@link key}, to be placed on a page.
 *
 * @public
 */
export interface Key {
  /** Tells a key from the other controls. */
  readonly kind: "key";
}

/**
 * A dial and its slice of the strip, 200 × 100 device pixels. `show` draws
 * the slice; `tap` is a tap on it while no strip layer shows.
 *
 * `press`, `hold` and `end` are given what `read` returned when the dial went down,
 * the slice the user pressed, even when the data changed before the release
 * (a fetch that landed, a message, the clock). `turn` and `tap` are given
 * what it reads as they happen.
 *
 * A dial's press ends early when the page changes, though the dial is shared
 * across pages, or when the dial's slot disappears from the device. A release
 * without a matching down does nothing, including when finding or reading the
 * dial refused its down.
 *
 * @typeParam It - What `read` returns: `show`, `turn` and the presses are
 * given it. Without `read`, it is `undefined`.
 *
 * @public
 */
export interface DialSpec<It> {
  /**
   * What the dial needs from the view; tracked, so the dial is drawn again
   * when it changes.
   *
   * @param view - What the dial can read: data, UI state and the clock.
   * @returns What `show`, `turn` and the presses are given.
   */
  read?(view: View): It;
  /** What the deck's style calls the dial. */
  readonly role?: Role;
  /**
   * The dial's slice of the strip, a pure function of what it read.
   *
   * @param it - What `read` returned.
   * @returns The tree, drawn into the dial's 200 × 100 slice, under the
   * strip layer while one shows; `null` is a blank slice.
   */
  show(it: It): Node | null;
  /**
   * The dial turned.
   *
   * @param ticks - How far, in detents: positive clockwise, negative
   * anticlockwise. The app reports turns on a 50 ms grid, so a
   * fast spin arrives as fewer turns with more ticks each (up to 7 seen in
   * the Phase 1 dial finding).
   * @param it - What the dial read.
   * @param view - The view at the turn.
   * @returns What to do.
   */
  turn?(ticks: number, it: It, view: View): Effects;
  /** A press: released less than `HOLD_MS` after it went down, on the deck clock. Given what `read` returned at the down. */
  readonly press?: Press<It>;
  /**
   * A hold: released `HOLD_MS` or longer after it went down. Left out, a hold
   * does what `press` does. Given what `read` returned at the down, even if
   * the data changed during the hold.
   */
  readonly hold?: Press<It>;
  /**
   * What to do once when the press ends: after `press` or `hold` on a
   * release, or alone when the press is cancelled (see {@link PressEnd} for
   * the causes, and for when it may not run). Given the reason and what
   * `read` returned at the down. Left out, a cancelled press does nothing.
   */
  readonly end?: PressEnd<It>;
  /** A tap on the dial's slice of the strip while no strip layer shows. */
  readonly tap?: Press<It>;
}

/**
 * A dial, made by {@link dial}.
 *
 * @public
 */
export interface Dial {
  /** Tells a dial from the other controls. */
  readonly kind: "dial";
}

/**
 * A layer over the whole strip, 1200 × 100 device pixels, cut into the six
 * 200 × 100 slices. While `show` returns a node it is drawn over the dials'
 * slices, which show through where it draws nothing, and a tap anywhere on
 * the strip is its `tap`; while it returns `null`, each slice is its dial's
 * and a tap on a slice is that dial's `tap`.
 *
 * @typeParam It - What `read` returns: `show` and `tap` are given it.
 * Without `read`, it is `undefined`.
 *
 * @public
 */
export interface StripLayerSpec<It> {
  /**
   * What the layer needs from the view; tracked, so the layer is drawn
   * again when it changes.
   *
   * @param view - What the layer can read: data, UI state and the clock.
   * @returns What `show` and `tap` are given.
   */
  read?(view: View): It;
  /**
   * The layer's picture over the strip, a pure function of what it read.
   *
   * @param it - What `read` returned.
   * @returns The layer's tree, drawn into the 1200 × 100 strip, or `null`
   * to give each slice back to its dial.
   */
  show(it: It): Node | null;
  /** A tap anywhere on the strip while the layer draws. */
  readonly tap?: Press<It>;
}

/**
 * The strip layer, made by {@link stripLayer}.
 *
 * @public
 */
export interface StripLayer {
  /** Tells the strip layer from the other controls. */
  readonly kind: "strip-layer";
}

/**
 * How many keys a container covers, from where it is placed.
 *
 * @public
 */
export interface Area {
  /** Rows covered, from the placement's row down. */
  readonly rows: number;
  /** Columns covered, from the placement's column right. */
  readonly columns: number;
}

/**
 * A container: keys that appear over part of a page while `shows` returns
 * an item, and cover what is placed beneath. It has an identity, so its UI
 * state survives redraws; it is keyed by the item, so a different item
 * closes it and shows it afresh. `content` runs each time it shows: UI
 * state made there is the container's, dropped when it closes.
 *
 * `content` returns its keys in reading order (left to right, then down);
 * the rest of the area is blank. It may return a function of the view, for
 * keys that follow the data. For a key with `end` that should stay held
 * through a recalculation, keep its key object in the cell and put its
 * changing data in `read`.
 *
 * @typeParam Item - What the container shows, compared by value: a
 * different item closes it and shows it afresh.
 *
 * @public
 */
export interface ContainerSpec<Item extends string | number> {
  /** The keys it covers. */
  readonly area: Area;
  /**
   * The item it shows, or `undefined` while it is closed.
   *
   * @param view - What the container can read: data, UI state and the clock.
   * @returns The item to show, or `undefined` for closed.
   */
  shows(view: View): Item | undefined;
  /**
   * Its keys for an item, made each time it shows.
   *
   * @param item - The item `shows` returned.
   * @returns The keys in reading order, or a function of the view that
   * returns them.
   */
  content(item: Item): readonly Key[] | ((view: View) => readonly Key[]);
}

/**
 * A container, made by {@link container}.
 *
 * @public
 */
export interface Container {
  /** Tells a container from the other controls. */
  readonly kind: "container";
}

/** A control's spec as the runtime holds it, its `It` erased. */
export type AnySpec =
  | { readonly kind: "key"; readonly spec: KeySpec<unknown> }
  | { readonly kind: "dial"; readonly spec: DialSpec<unknown> }
  | { readonly kind: "strip-layer"; readonly spec: StripLayerSpec<unknown> }
  | { readonly kind: "container"; readonly spec: ContainerSpec<string | number> };

const controls = new WeakMap<object, AnySpec>();

/**
 * A control's spec.
 *
 * @param control - A key, dial, strip layer or container.
 * @returns Its spec.
 * @throws TypeError for an object no control function made.
 */
export function controlSpec(control: Key): { readonly kind: "key"; readonly spec: KeySpec<unknown> };
export function controlSpec(control: Dial): { readonly kind: "dial"; readonly spec: DialSpec<unknown> };
export function controlSpec(control: StripLayer): { readonly kind: "strip-layer"; readonly spec: StripLayerSpec<unknown> };
export function controlSpec(control: Container): { readonly kind: "container"; readonly spec: ContainerSpec<string | number> };
export function controlSpec(control: Key | Container): AnySpec;
export function controlSpec(control: object): AnySpec {
  const found = controls.get(control);
  if (found === undefined) throw new TypeError("This control was not made by key, dial, stripLayer or container.");
  return found;
}

function made<Control extends object>(face: Control, spec: AnySpec): Control {
  const frozen = Object.freeze(face);
  controls.set(frozen, spec);
  return frozen;
}

/**
 * Make a key. Write `read` first: the key's other parts are typed from it.
 *
 * A key's presses are chosen on release. A release before `HOLD_MS` is a
 * tap and does `tap`. A release at or after `HOLD_MS` is a hold and does
 * `hold`; a key with no `hold` does its `tap` instead, so a key with only a
 * `tap` runs it on a hold too. A key with only a `hold` does nothing on a
 * tap. A `hold` of `[]` makes a hold do nothing.
 *
 * @example
 * ```tsx
 * const count = state({ initial: 0, on: { up: (n) => n + 1 } });
 *
 * export const counter = () =>
 *   key({
 *     read: (view) => view.state(count),
 *     show: (n) => <Words text={String(n)} />,
 *     tap: count.up(),
 *   });
 * ```
 *
 * @param spec - What it reads, how it looks and what its presses do.
 * @returns The key, to place with `at` or `across`.
 *
 * @public
 */
export function key<It = undefined>(spec: KeySpec<It>): Key {
  return made<Key>({ kind: "key" }, { kind: "key", spec: spec as KeySpec<unknown> });
}

/**
 * Make a dial.
 *
 * @example
 * ```tsx
 * const level = state({ initial: 5, on: { set: (_, { payload }: { payload: number }) => payload } });
 *
 * export const volume = dial({
 *   read: (view) => view.state(level),
 *   show: (n) => <Lines lines={["Volume", String(n)]} bar={n / 10} />,
 *   turn: (ticks, n) => level.set(step(n, ticks, { by: 1, min: 0, max: 10 })),
 * });
 * ```
 *
 * @param spec - What it reads, its slice of the strip, and what turning and
 * pressing do.
 * @returns The dial, to give `defineDeck` by number.
 *
 * @public
 */
export function dial<It = undefined>(spec: DialSpec<It>): Dial {
  return made<Dial>({ kind: "dial" }, { kind: "dial", spec: spec as DialSpec<unknown> });
}

/**
 * Make the strip layer.
 *
 * @example
 * ```tsx
 * // Shows while `toast` says so; a tap then dismisses it, and returns the strip to the dials.
 * const toast = state({ initial: "", on: { show: (_, { payload }: { payload: string }) => payload, clear: () => "" } });
 *
 * export const layer = stripLayer({
 *   read: (view) => view.state(toast),
 *   show: (text) => (text === "" ? null : <Lines lines={[text]} />),
 *   tap: toast.clear(),
 * });
 * ```
 *
 * @param spec - What it reads, what it draws over the strip, and its tap.
 * @returns The layer, to give `defineDeck` as `strip`.
 *
 * @public
 */
export function stripLayer<It = undefined>(spec: StripLayerSpec<It>): StripLayer {
  return made<StripLayer>({ kind: "strip-layer" }, { kind: "strip-layer", spec: spec as StripLayerSpec<unknown> });
}

/**
 * Make a container.
 *
 * @example
 * ```tsx
 * // A cascade of two keys that a key's message opens: `open.show("tasks")` shows it, `open.close()` closes it.
 * const open = state({ initial: "", on: { show: (_, { payload }: { payload: string }) => payload, close: () => "" } });
 *
 * export const cascade = container({
 *   area: { rows: 1, columns: 2 },
 *   shows: (view) => view.state(open) || undefined,
 *   content: (list) => [
 *     key({ show: () => <Words text={list} />, tap: open.close() }),
 *     key({ show: () => <Words text="Back" />, tap: open.close() }),
 *   ],
 * });
 * ```
 *
 * @param spec - The area it covers, the item it shows, and its keys for
 * an item.
 * @returns The container, to place with `at`.
 * @throws RangeError when the area is not at least one key in whole rows
 * and columns.
 *
 * @public
 */
export function container<Item extends string | number>(spec: ContainerSpec<Item>): Container {
  const { rows, columns } = spec.area;
  if (!Number.isInteger(rows) || !Number.isInteger(columns) || rows < 1 || columns < 1) {
    throw new RangeError(`A container covers whole rows and columns, at least one of each; got ${String(rows)} × ${String(columns)}.`);
  }
  return made<Container>({ kind: "container" }, { kind: "container", spec: spec as unknown as ContainerSpec<string | number> });
}
