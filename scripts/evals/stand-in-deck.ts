/**
 * A stand-in for a project's test deck, for the tests of the truth and the
 * `keys` check (`truth.test.ts`, `keys-check.test.ts`).
 *
 * It behaves as the test deck's contract says a test deck does: data
 * reaches the deck only when served (or, for a feed, emitted), a failure
 * marks it stale, presses record actions and run none, and its clock is the
 * `at` it is started with, read as a local time. It runs a deck of up to
 * three keys, each counting one field of one source by a rule the test
 * writes, so every expected value a test asserts is read from that rule,
 * not from what the harness returns.
 */
import type { LoadedDeck, RuntimeFired, RuntimeSource } from "../fixtures/deck.ts";

/** A source as the runtime makes one: its name, its shape and `patch`; a feed also has `keep`. */
export function source(name: string, shape: Record<string, unknown>, keep?: number): RuntimeSource {
  return { name, shape, ...(keep === undefined ? {} : { keep }), patch: () => ({ source: name }) };
}

/** A key of the stand-in deck: where it is, its label, the field it counts, and what a tap fires. */
export interface StandInKey {
  readonly row: number;
  readonly column: number;
  readonly label: string;
  readonly field: string;
  readonly tap: RuntimeFired | undefined;
}

/** The stand-in deck's keys: a label, the field it counts, and what a tap fires; the due-soon key fires nothing. */
export const KEYS: readonly StandInKey[] = [
  { row: 0, column: 1, label: "past due", field: "pastDue", tap: { action: "openPerspective", payload: "Past Due" } },
  { row: 0, column: 2, label: "due today", field: "dueToday", tap: { action: "openPerspective", payload: "Today" } },
  { row: 0, column: 3, label: "due soon", field: "dueSoon", tap: undefined },
];

/** The same keys, every one of which opens a perspective on a tap. */
export const OPENING: readonly StandInKey[] = KEYS.map((key) => ({ ...key, tap: key.tap ?? { action: "openPerspective", payload: "Due Soon" } }));

/** A tree the stand-in draws: a count and a label, as texts, with the glow. */
export interface StandInTree {
  readonly texts: readonly string[];
  readonly glow: number;
}

/**
 * How a stand-in key's count is worked out, from the data the source the
 * keys read was served (for a feed, `{ events }`, its events in order), the
 * key's field, and the deck's clock. A number is shown as it is, a string
 * (such as `9+`) as written; `undefined` shows no count.
 */
export type CountOf = (served: Readonly<Record<string, unknown>>, field: string, now: Date) => number | string | undefined;

/**
 * The stand-in for the test deck, running the deck of `keys` on `counted`'s
 * data: a key shows `…` before data, its count once served, `(stale)` after
 * a failure, and glows when the count is above zero; a tap fires its
 * action, a hold does nothing.
 *
 * @param sources - The sources the project defines.
 * @param counted - The source the keys read.
 * @param countOf - The count a key shows.
 * @param keys - The deck's keys.
 */
export function standIn(sources: readonly RuntimeSource[], counted: RuntimeSource, countOf: CountOf, keys: readonly StandInKey[] = KEYS): LoadedDeck {
  return {
    deck: "the stand-in deck",
    sources,
    startDeck: (_deck, options) => {
      const now = new Date(options.at);
      const data = new Map<string, Record<string, unknown>>();
      const events = new Map<string, unknown[]>();
      const stale = new Set<string>();
      const fired: RuntimeFired[] = [];
      const tree = (row: number, column: number): StandInTree | null => {
        const key = keys.find((entry) => entry.row === row && entry.column === column);
        if (key === undefined) {
          return null;
        }
        const emitted = events.get(counted.name);
        const served = counted.keep === undefined ? data.get(counted.name) : emitted === undefined ? undefined : { events: emitted };
        const count = served === undefined ? undefined : countOf(served, key.field, now);
        const text = count === undefined ? "…" : String(count);
        const lit = typeof count === "number" ? count > 0 : count !== undefined && count !== "0";
        return { texts: [text, stale.has(counted.name) ? `${key.label} (stale)` : key.label], glow: lit ? 1 : 0 };
      };
      return Promise.resolve({
        page: "Work",
        key: (row: number, column: number) => ({
          shows: tree(row, column),
          texts: tree(row, column)?.texts ?? [],
          tap: () => {
            const action = keys.find((entry) => entry.row === row && entry.column === column)?.tap;
            if (action !== undefined) {
              fired.push(action);
            }
            return Promise.resolve();
          },
          hold: () => Promise.resolve(),
        }),
        fired,
        serve: (served: RuntimeSource, value: unknown) => {
          if (served.keep !== undefined) {
            throw new TypeError(`a feed's data is its events; ${served.name} cannot be served one record`);
          }
          data.set(served.name, value as Record<string, unknown>);
          stale.delete(served.name);
          return Promise.resolve();
        },
        fail: (failed: RuntimeSource) => {
          stale.add(failed.name);
          return Promise.resolve();
        },
        emit: (feed: RuntimeSource, event: unknown) => {
          if (feed.keep === undefined) {
            throw new TypeError(`a polled source is served; ${feed.name} cannot emit an event`);
          }
          events.set(feed.name, [...(events.get(feed.name) ?? []), event].slice(-feed.keep));
          return Promise.resolve();
        },
        // The stand-in shows what was served or failed at once, so a fetch started by a replug changes nothing.
        replug: () => Promise.resolve(),
      });
    },
    projectTree: (tree: unknown) => {
      const drawn = tree as StandInTree | null;
      return { texts: drawn?.texts ?? [], color: drawn === null ? undefined : "#ff3b30", glow: drawn?.glow ?? 0, moves: undefined };
    },
  };
}

/** The local midnight starting the day `days` after `now`'s. */
export function midnight(now: Date, days: number): Date {
  const day = new Date(now);
  day.setDate(day.getDate() + days);
  day.setHours(0, 0, 0, 0);
  return day;
}

/** Whether a task, by its due date (none for a task with no due date) and the deck's clock, is in a key's count. */
export type Rule = (due: Date | undefined, now: Date) => boolean;

/** A rule for each of the three keys' fields. */
export interface Rules {
  readonly pastDue: Rule;
  readonly dueToday: Rule;
  readonly dueSoon: Rule;
}

/**
 * The rules of a right deck, as jsx-03 had them: past due is due before
 * now; due today is due from now to midnight; due soon is due in the two
 * days after today. A task with no due date is in no count.
 */
export const RIGHT_RULES: Rules = {
  pastDue: (due, now) => due !== undefined && due < now,
  dueToday: (due, now) => due !== undefined && due >= now && due < midnight(now, 1),
  dueSoon: (due, now) => due !== undefined && due >= midnight(now, 1) && due < midnight(now, 3),
};

/** A task's due date, as the stand-in's keys read it: its `due` field when that is a `Date`. */
export const dueField = (task: Readonly<Record<string, unknown>>): Date | undefined => (task["due"] instanceof Date ? task["due"] : undefined);

/**
 * How stand-in keys count the tasks of a list by when they are due, as a
 * deck that buckets them by date does: each key's field names its rule.
 *
 * @param rules - The rule of each key.
 * @param dueOf - How a key reads a task's due date.
 * @param list - The list of tasks in the served data.
 * @param shown - How a count is written on the key.
 */
export function counting(
  rules: Rules,
  dueOf: (task: Readonly<Record<string, unknown>>) => Date | undefined = dueField,
  list = "tasks",
  shown: (count: number) => number | string = (count) => count,
): CountOf {
  return (served, field, now) => {
    const tasks = served[list];
    const rule = (rules as unknown as Readonly<Record<string, Rule | undefined>>)[field];
    if (!Array.isArray(tasks) || rule === undefined) {
      return undefined;
    }
    return shown((tasks as Readonly<Record<string, unknown>>[]).filter((task) => rule(dueOf(task), now)).length);
  };
}
