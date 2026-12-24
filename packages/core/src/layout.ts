/**
 * Layout and the deck: where each control sits, which pages there are,
 * the dials, the strip and the style.
 *
 * Placement is by row and column from 0. Placements are plain records made
 * here and checked when the deck starts (overlaps, places off the grid,
 * unknown pages), so a mistake is reported by the deck that would run it.
 * The runtime reaches a placement's or deck's contents through
 * {@link placementsOf} and {@link deckSpec}.
 */
import type { Reaction } from "./reaction.js";
import { STREAM_DECK, STREAM_DECK_PLUS_XL, deviceFacts, type DeviceFacts, type DeviceType } from "./device.js";
import { makeDo } from "./actions.js";
import type { Container, Dial, Key, StripLayer } from "./controls.js";
import type { Style } from "./draw/style.js";
import type { Do, KeptSource } from "./types.js";
import type { Undo } from "./undo.js";

/**
 * Where something sits on a page, by row and column from 0. Two placements
 * may not overlap, except a container over keys.
 *
 * @public
 */
export interface Placement {
  /** Tells a placement from other values. */
  readonly kind: "placement";
}

/** One control at one place. */
export interface Placed {
  readonly row: number;
  readonly column: number;
  readonly control: Key | Container;
}

const placements = new WeakMap<object, readonly Placed[]>();

/**
 * The controls a placement puts down, each at its place.
 *
 * @param placement - A placement made by `at`, `across` or `columns`.
 * @returns Each control with its row and column.
 * @throws TypeError for an object none of them made.
 */
export function placementsOf(placement: Placement): readonly Placed[] {
  const found = placements.get(placement);
  if (found === undefined) throw new TypeError("A page was given a placement that at, across or columns did not make.");
  return found;
}

function placement(placed: readonly Placed[]): Placement {
  const made: Placement = Object.freeze({ kind: "placement" });
  placements.set(made, Object.freeze(placed));
  return made;
}

/**
 * One key or container at a row and column. The place, and a container's
 * whole area from it, must lie on the selected device's key grid; `mountDeck`
 * throws otherwise.
 *
 * @param row - The row, from 0 at the top.
 * @param column - The column, from 0 at the left.
 * @param control - What sits there; a container covers its area from here.
 * @returns The placement, for `page`'s list.
 *
 * @public
 */
export function at(row: number, column: number, control: Key | Container): Placement {
  return placement([{ row, column, control }]);
}

/**
 * Keys left to right from a row and column. Every key, the last included,
 * must lie on the selected device's key grid; `mountDeck` throws otherwise.
 *
 * @param row - The row, from 0 at the top.
 * @param column - The first key's column, from 0 at the left.
 * @param keys - The keys, left to right.
 * @returns The placement, for `page`'s list.
 *
 * @public
 */
export function across(row: number, column: number, keys: readonly Key[]): Placement {
  return placement(keys.map((control, index) => ({ row, column: column + index, control })));
}

/**
 * Columns of keys, each top to bottom, side by side from a row and column.
 * Every key must lie on the selected device's key grid; `mountDeck` throws
 * otherwise.
 *
 * @param row - The top row, from 0 at the top.
 * @param column - The left column, from 0 at the left.
 * @param keys - Each column's keys, top to bottom, the columns left to right.
 * @returns The placement, for `page`'s list.
 *
 * @public
 */
export function columns(row: number, column: number, keys: readonly (readonly Key[])[]): Placement {
  return placement(keys.flatMap((each, across) => each.map((control, down) => ({ row: row + down, column: column + across, control }))));
}

/**
 * A page: what is placed on it. On the device it is a page of the profile,
 * and a touch-strip swipe flips it on models with a strip.
 *
 * @public
 */
export interface Page {
  /** The page's name, as `showPage` and `view.page` give it. */
  readonly name: string;
}

const pages = new WeakMap<object, readonly Placement[]>();

/**
 * The placements on a page.
 *
 * @param page - A page made by `page`.
 * @returns Its placements, as given.
 */
export function pagePlacements(page: Page): readonly Placement[] {
  const found = pages.get(page);
  if (found === undefined) throw new TypeError(`The page ${JSON.stringify(page.name)} was not made by page(...).`);
  return found;
}

/**
 * Make a page.
 *
 * @param name - The page's name, unique in the deck: what `showPage` takes
 * and `view.page` reads. The generated profile tags the page's keys with
 * it, so the device reports which page it shows.
 * @param placed - What is placed on it: keys and containers, made with
 * `at`, `across` and `columns`.
 * @returns The page, for `DeckSpec.pages`.
 *
 * @public
 */
export function page(name: string, placed: readonly Placement[]): Page {
  const made: Page = Object.freeze({ name });
  pages.set(made, Object.freeze([...placed]));
  return made;
}

/**
 * Show a page, by name. A name no page has is refused when the deck starts
 * (or, from a press that is a function, when it is pressed).
 *
 * @param name - The page's name.
 * @returns The `Do` that shows it.
 *
 * @public
 */
export function showPage(name: string): Do {
  return makeDo({ kind: "page", page: name }, name, true);
}

/**
 * The dials by number, 1 to 6, left to right.
 *
 * @public
 */
export type DialNumber = 1 | 2 | 3 | 4 | 5 | 6;

/**
 * A deck as its author writes it, for {@link defineDeck}: the pages of keys
 * the device flips between, any dials and strip layer, the same on every
 * page, and the style every control is drawn through. `mountDeck`
 * checks it and refuses a deck that breaks a rule given here.
 *
 * @public
 */
export interface DeckSpecCommon {
  /**
   * Its pages, in the order the device flips through them: at least one,
   * each with its own name. `mountDeck` throws when there is none or two
   * share a name.
   */
  readonly pages: readonly Page[];
  /**
   * What the deck does on entering a state, read in this order whatever
   * page is showing. Left out, none. `mountDeck` throws when one is listed
   * twice or its `read` throws as the deck mounts.
   */
  readonly reactions?: readonly Reaction[];
  /**
   * Every kept source with `due` belonging to this deck. All entries load at
   * mount, including invisible sources and closed content. `mountDeck` checks
   * the whole list before loading any entry. A mounted read or change that
   * encounters an unlisted due source throws an Error before changing data.
   * An entirely unseen omission cannot be detected;
   * test registration and restart data when adding an obligation.
   * Defaults to no sources. Ordinary kept sources need no list and load lazily.
   * See {@link KeptSourceSpec.due} for a source and its deck registration.
   *
   * @throws Error from `mountDeck` for duplicate source objects or names.
   * @throws TypeError from `mountDeck` for an entry that is not a kept
   * source with `due`.
   */
  readonly dueSources?: readonly KeptSource<unknown>[];
  /**
   * Every {@link defineUndo} slot belonging to this deck. The whole list is
   * checked before any slot loads. Each listed slot loads at mount, including
   * when no control reads it. Commands and mounted reads require that exact
   * slot to be listed. Defaults to no undo slots.
   *
   * @throws Error from `mountDeck` for repeated slots or saved names.
   * @throws TypeError from `mountDeck` for an entry not made by `defineUndo`.
   */
  readonly undos?: readonly Undo<unknown>[];
  /**
   * The name of the page the deck starts on, from the deck clock when it
   * mounts. Left out, the first page. `mountDeck` throws for a name no page
   * has.
   *
   * @param now - The deck clock when the deck mounts, on the beat.
   * @returns The name of the page to start on.
   */
  start?(now: Date): string;
  /** How the deck restyles every finished tree. Left out, every tree is drawn as its control drew it. */
  readonly style?: Style;
}

/**
 * A single-device deck specification. A fresh 15-key literal rejects dials
 * and strip in types. Widened or spread specifications may only be checked
 * at runtime; `defineDeck` rejects unsupported controls there.
 *
 * @public
 */
export interface DeckSpec extends DeckSpecCommon {
  /** The device the deck is laid out for. */
  readonly device: DeviceType;
  /** The dials by number, on every page; only for a device with dials. */
  readonly dials?: Partial<Record<DialNumber, Dial>>;
  /** The layer over the whole strip; only for a device with a strip. */
  readonly strip?: StripLayer;
}

/**
 * A deck, made by {@link defineDeck}, to mount on a surface.
 *
 * @public
 */
export interface Deck {
  /** Tells a deck from other values. */
  readonly kind: "deck";
}

const decks = new WeakMap<object, DeckSpec>();

/** Each deck's device, read once when it was defined. */
const devices = new WeakMap<object, DeviceFacts>();

/** The device-approved controls, read without changing the authored spec's receiver. */
export interface DeckControls {
  /** The authored dials on a capable device; absent otherwise. */
  readonly dials: DeckSpec["dials"];
  /** The authored strip on a capable device; absent otherwise. */
  readonly strip: DeckSpec["strip"];
}

const controls = new WeakMap<object, DeckControls>();

/** Return the capability-checked controls for a defined deck. */
export function deckControls(deck: Deck): DeckControls {
  const found = controls.get(deck);
  if (found === undefined) throw new TypeError("This deck was not made by defineDeck(...).");
  return found;
}

/**
 * The facts of the device a deck was defined for. They are resolved by
 * {@link defineDeck}, so nothing reads the authored `device` again once a
 * mount has started work.
 *
 * @param deck - A deck made by `defineDeck`.
 * @returns Its device's facts.
 */
export function deckDevice(deck: Deck): DeviceFacts {
  const found = devices.get(deck);
  if (found === undefined) throw new TypeError("This deck was not made by defineDeck(...).");
  return found;
}

/**
 * What a deck is made of.
 *
 * @param deck - A deck made by `defineDeck`.
 * @returns Its spec.
 */
export function deckSpec(deck: Deck): DeckSpec {
  const found = decks.get(deck);
  if (found === undefined) throw new TypeError("This deck was not made by defineDeck(...).");
  return found;
}

/**
 * Define the deck: pages of keys for one device, its optional dials,
 * strip layer and style. Unsupported controls are rejected immediately;
 * a surface checks the rest when it mounts the deck.
 *
 * @example
 * ```ts
 * export default defineDeck({
 *   device: STREAM_DECK_PLUS_XL,
 *   pages: [page("home", [at(0, 0, counter())])],
 * });
 * ```
 *
 * @param spec - The deck's layout, reactions, scheduled sources and undo slots.
 * @returns The deck, for a surface to mount.
 *
 * @public
 */
export function defineDeck<T extends DeviceType>(spec: DeckSpec & {
  readonly device: T;
  readonly dials?: { readonly [STREAM_DECK]: never; readonly [STREAM_DECK_PLUS_XL]: NonNullable<DeckSpec["dials"]> }[T];
  readonly strip?: { readonly [STREAM_DECK]: never; readonly [STREAM_DECK_PLUS_XL]: NonNullable<DeckSpec["strip"]> }[T];
}): Deck {
  const made: Deck = Object.freeze({ kind: "deck" });
  const type = spec.device;
  const facts = deviceFacts(type) as DeviceFacts | undefined;
  if (facts === undefined) throw new TypeError(`LiquiDeck does not know the device type ${String(type)}.`);
  const hasDials = facts.dials > 0;
  const hasStrip = facts.strip !== undefined;
  if (!hasDials && spec.dials !== undefined) throw new TypeError(`${facts.name} has no dials.`);
  if (!hasStrip && spec.strip !== undefined) throw new TypeError(`${facts.name} has no touch strip.`);
  decks.set(made, spec);
  controls.set(made, {
    get dials() { return hasDials ? spec.dials : undefined; },
    get strip() { return hasStrip ? spec.strip : undefined; },
  });
  devices.set(made, facts);
  return made;
}

/**
 * A number moved by dial ticks, `by` a tick. Without `wrap` it is clamped
 * to [`min`, `max`], so `max` is reached and held. With `wrap` it stays in
 * [`min`, `max`): a value that reaches `max` lands on `min`, as an hour of
 * a clock face wraps from 12 to 0. `wrap` is `false` when left out. With
 * `wrap` and `max` not above `min`, the value is `min`.
 *
 * @param value - Where it is now.
 * @param ticks - How far the dial turned, positive clockwise.
 * @param range - The step, the bounds, and whether it wraps.
 * @returns The new value.
 *
 * @public
 */
export function step(value: number, ticks: number, range: { readonly by: number; readonly min: number; readonly max: number; readonly wrap?: boolean }): number {
  const next = value + ticks * range.by;
  if (range.wrap !== true) return Math.min(range.max, Math.max(range.min, next));
  const span = range.max - range.min;
  return span <= 0 ? range.min : range.min + ((((next - range.min) % span) + span) % span);
}
