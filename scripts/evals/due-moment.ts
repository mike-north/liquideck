/** Shared temporal probes used by date sweeps and explicit-window endpoint checks. */

/**
 * Where a moment falls for the scenario's states, from the deck's clock:
 *
 * - `undated`: no due date at all;
 * - `past`: due on an earlier day;
 * - `early today`: due today before the clock, which a deck may count as
 *   past due or as due today, but not as both or neither;
 * - `today`: due today after the clock;
 * - `after today`: due on a later day, from tomorrow to a month out, where a
 *   deck's soon window lies;
 * - `far`: due two months out, too far to be soon.
 */
export type Placing = "undated" | "past" | "early today" | "today" | "after today" | "far";

/** A moment an item is served due at, with words for it, and where it falls. */
export interface DueMoment {
  /** The moment, or `undefined` for an item with no due date. */
  readonly at: Date | undefined;
  /** When it is, in words: `yesterday at 12:00`. */
  readonly name: string;
  /** The day it falls on, counted from the clock's: 0 today, 1 tomorrow, -1 yesterday; `undefined` with no due date. */
  readonly days: number | undefined;
  /** Where it falls for the scenario's states. */
  readonly placing: Placing;
}
