/**
 * A deck's reaction to entering a state, independent of where its controls show.
 * Definitions carry no entry history: each running deck owns that memory.
 */
import { callerLocation } from "./caller-location.js";
import type { Press } from "./controls.js";
import type { View } from "./types.js";

/** The bundler requires proven metadata; unbundled hosts retain local function identity. */
declare const __LIQUIDECK_REQUIRE_READING_IDENTITY__: boolean;

/**
 * What a reaction reads and performs, for {@link reaction}.
 *
 * @typeParam Item - The entry's identity, compared with `===`.
 *
 * @public
 */
export interface ReactionSpec<Item extends string | number> {
  /**
   * Identity used both in logs and to match a reaction through a push. Omission
   * uses the file and line of `reaction(...)`: moving that call starts fresh.
   * Reactions sharing a name cannot carry history and both start fresh.
   */
  readonly name?: string;
  /**
   * The current item, tracked like a control's read. Only a change to
   * something it read causes another read. This is drawing: making UI state
   * with `state(...)` is refused. A throw at mount makes `mountDeck`
   * throw and dispose connections it opened. Later throws leave the item
   * unchanged and log once per consecutive reason as
   * `the reaction <name>: <why>` (see {@link MountOptions.log}).
   *
   * Leave source values unchanged, including nested records and dates. Other
   * controls and reactions read those same objects; actions return new values.
   *
   * Items use `===`: `NaN` is different from itself, so returning it
   * enters again on each later tracked read.
   *
   * @param view - Data, deck UI state, the page and the clock.
   * @returns An entry's identity, or `undefined` while in none.
   */
  read(view: View): Item | undefined;
  /**
   * What to perform on a different, defined item, after the effects of
   * whatever changed it. Receives the item and current view as a press does.
   * Clock walks enter only at their endpoint. An uncommitted or retired
   * deck does not enter.
   *
   * A refused set performs nothing and logs `the reaction <name>: <why>`.
   * An effect that throws logs the same line; effects before it may have
   * happened. A failed run logs `<action> failed: <why>`. All count as the
   * entry and are not retried. A refused kept-data change logs
   * `<action> was not performed: <source>: <why>`, or
   * `<action> was not performed: <source> could not be read: <why>` when its
   * data is unavailable. That line names the action and source; the other
   * effects in the entry still run (see {@link MountOptions.log}).
   */
  readonly enter: Press<Item>;
}

/**
 * Work the deck starts when a derived item enters a state, such as turning on
 * desk lights when meeting mode begins. It performs effects as a press does and
 * belongs in `reactions` in {@link DeckSpec}. {@link reaction} describes its start
 * and failure rules.
 *
 * @public
 */
export interface Reaction {
  /** Distinguishes a reaction from a control or an effect. */
  readonly kind: "reaction";
}

/** The spec behind a reaction, with its item type erased at the runtime boundary. */
interface Definition {
  /** The diagnostic and hand-over name, with an authored call site when omitted. */
  readonly name: string;
  /** Build-stamped dependency identity, or an identity local to this exact read function. */
  readonly reading: string;
  /** A bundled read without analysis must never be compared as an established contract. */
  readonly readingFailure: string | undefined;
  /** The author's read and press, sharing the same item type. */
  readonly spec: ReactionSpec<string | number>;
}

/** Definitions are immutable identities; entry history belongs to the running deck. */
const definitions = new WeakMap<Reaction, Definition>();
/** Unbundled reads match only the same function object; closure text cannot identify its values. */
const readings = new WeakMap<ReactionSpec<string | number>["read"], string>();

/**
 * The definition a reaction was made from.
 *
 * @param value - A reaction in a deck's list.
 * @returns Its named, type-erased definition.
 * @throws TypeError when it was not made by `reaction(...)`.
 *
 * @internal
 */
export function reactionDefinition(value: Reaction): Definition {
  const found = definitions.get(value);
  if (found === undefined) throw new TypeError("This reaction was not made by reaction(...).");
  return found;
}

/**
 * Make what the deck does on entering a state, whatever page is showing.
 * List it once in `reactions` in {@link DeckSpec}. A different defined item
 * from `read` enters; `undefined` means none. Items use `===`, so
 * `NaN` enters on each later tracked read. Put a mode's entry effects here
 * once; its presses change the mode without repeating that work.
 *
 * What it finds at mount, at a fresh {@link Handover.commit}, or in a polled
 * or kept source's first successful report is a starting point, not an
 * entry. A source that fails from the start and first answers mid-state
 * also gives a starting point, so nothing fires for it. A push can continue
 * matching reactions from the predecessor's {@link ReactionHistory} instead;
 * {@link Handover.commit} describes that hand-over. A feed starts
 * with empty data at its first connection attempt; later emitted events
 * can enter, including after an initial connection failure.
 *
 * A failed reaction is not retried for that entry. Refused or throwing
 * entry effects log `the reaction <name>: <why>`, except refused kept-data
 * changes, which name the action and source as {@link ReactionSpec.enter}
 * describes. Failed runs log `<action> failed: <why>`. See {@link ReactionSpec.read} for a throwing
 * read, and {@link ReactionSpec.enter} for effect admission.
 *
 * Choose a distinct, stable name for continuity across pushes. Its item
 * continues only while the read, its helpers and captured constants keep
 * their meaning. Captured values are treated as fixed at declaration;
 * leave source data unchanged. A captured mutable or reassigned binding,
 * an enclosing function parameter or an unresolved import starts fresh on push.
 *
 * Must the work happen even if the deck was not running when the state
 * began? A reaction cannot recover an entry missed while the deck was down.
 * UI that follows data is derived in a control's `read`, not copied into UI
 * state here.
 *
 * @example
 * ```tsx
 * export const meetingLights = reaction({
 *   name: "meeting lights",
 *   read: (view) =>
 *     meetingNow(view.data(calendar).value, view.state(meeting), view.now).on
 *       ? "meeting"
 *       : undefined,
 *   enter: [
 *     setLight({ light: "keyL", on: true }),
 *     setLight({ light: "keyR", on: true }),
 *   ],
 * });
 * ```
 *
 * @param spec - How to read the item, its entry effects and its log name.
 * @returns The reaction, for `reactions` in {@link DeckSpec}.
 *
 * @public
 */
export function reaction<Item extends string | number>(spec: ReactionSpec<Item>): Reaction;

// Only the build tool supplies the extra arguments, after author type checking.
// Keeping it off the public overload preserves the spec object and its receiver
// without exposing metadata as an author-maintained identity or copying getters.
export function reaction<Item extends string | number>(spec: ReactionSpec<Item>, readingIdentity?: string, readingName?: string): Reaction {
  const value: Reaction = Object.freeze({ kind: "reaction" });
  // Retain the function only as a WeakMap key; execution still uses the spec
  // as its receiver, so identity must not replace it with a bound function.
  // eslint-disable-next-line @typescript-eslint/unbound-method
  const read = spec.read;
  let reading = readingIdentity ?? readings.get(read);
  const readingFailure = typeof __LIQUIDECK_REQUIRE_READING_IDENTITY__ !== "undefined" && __LIQUIDECK_REQUIRE_READING_IDENTITY__ && readingIdentity === undefined ? "its reading could not be established" : undefined;
  if (reading === undefined) {
    reading = `local:${globalThis.crypto.randomUUID()}`;
    readings.set(read, reading);
  }
  // Erase the item only at storage: read and enter always remain paired.
  definitions.set(value, { name: spec.name ?? readingName ?? callerLocation(import.meta.url, "reaction"), reading, readingFailure, spec: spec as unknown as ReactionSpec<string | number> });
  return value;
}
