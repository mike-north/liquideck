/**
 * Tests for the truth and the prediction check, against a stand-in for the
 * test deck.
 *
 * The stand-in behaves as the test deck's contract says a test deck does
 * (data reaches the deck only when served, a failure marks it stale,
 * presses record actions and run none) for a three-key OmniFocus deck
 * written in this file, so every expected value below is read from that
 * deck's rules, not from what the harness returns. The harness against the
 * real runtime is tested in `prepared-run.test.ts`, on a project prepared
 * from the starter fixture.
 *
 * @see ../../docs/legibility-phase.md, "Measurement", for finding keys by
 * what they show.
 */
import { runInNewContext } from "node:vm";

import { describe, expect, it } from "vitest";

import { observeQuestions } from "./judge.ts";
import type { CountKeysScenario, Question } from "./scenario.ts";
import { DECK_AT, projectionJson } from "../fixtures/deck.ts";
import type { LoadedDeck, ProjectionJson, RuntimeFired } from "../fixtures/deck.ts";
import { parseAnswers, readerPrompt, scoreQuestion } from "./prediction.ts";
import type { Answer } from "./prediction.ts";
import { OPENING, RIGHT_RULES, counting, midnight, source, standIn } from "./stand-in-deck.ts";
import type { Rules } from "./stand-in-deck.ts";
import { SCORING_ZONE, baseData, checkKeys, countFields, deckInstant, inScoringZone, locateKeys, observe, withCount, withDueItems } from "./truth.ts";
import type { Observation } from "./truth.ts";

const OMNIFOCUS = source("omnifocus", { pastDue: "integer", dueToday: "integer", dueSoon: "integer", fetchedAt: "date" });
const CLAUDE = source("claude", { waiting: "integer" });

/** A feed, whose events no key of the deck below reads. */
const TOASTS = source("toasts", { level: "integer", text: "string" }, 3);

/** The three-key deck counting the integer fields of `omnifocus`. */
const LOADED = standIn([OMNIFOCUS, CLAUDE, TOASTS], OMNIFOCUS, (served, field) => (typeof served[field] === "number" ? served[field] : undefined));

/**
 * A source whose data carries each state as a list of tasks, so a key's
 * count is a list's length, as a build may define it.
 */
const TASK_LISTS = source("omnifocus", { pastDue: [{ id: "string", "due?": "date" }], dueToday: [{ id: "string", "due?": "date" }], dueSoon: [{ id: "string", "due?": "date" }] });

/** The same three-key deck, each key showing the length of its list. */
const LISTED = standIn([TASK_LISTS], TASK_LISTS, (served, field) => (Array.isArray(served[field]) ? served[field].length : undefined));

/** The omnifocus-counts scenario's keys and two of its questions, as the stand-in deck answers them. */
const SCENARIO: CountKeysScenario = {
  name: "omnifocus-counts",
  dir: "/scenarios/omnifocus-counts",
  grading: "count-keys",
  fixture: "counter-only",
  checkpoints: ["c"],
  description: "d",
  sentences: ["s"],
  sentenceFiles: [undefined],
  persona: "p",
  realApp: [],
  model: "claude-sonnet-5-5",
  allowedPaths: ["src/"],
  counts: { pastDue: 3, dueToday: 5, dueSoon: 2 },
  keys: [
    { state: "pastDue", shows: /past ?due|overdue/i, due: "past" },
    { state: "dueToday", shows: /today/i, due: "today" },
    { state: "dueSoon", shows: /soon/i, due: "soon" },
  ],
  questions: [
    { id: "past-due-tap", key: "pastDue", asked: "After the counts arrive, the user taps the past-due key.", events: [{ type: "counts", counts: { pastDue: 3, dueToday: 5, dueSoon: 0 } }, { type: "tap" }] },
    { id: "due-soon-failure", key: "dueSoon", asked: "After the counts arrive, the next refresh fails.", events: [{ type: "counts", counts: { pastDue: 3, dueToday: 5, dueSoon: 0 } }, { type: "failure", message: "OmniFocus is not running" }] },
  ],
};

/** What every keys message starts with: the clock and the zone the deck ran in. */
const HEAD = "keys (at 2026-11-02T10:40 in Pacific/Kiritimati)";

/** A runner that held: the stand-in decks run in this process and never break a protocol. */
const HOLDING = { broken: undefined };

/*
 * The moments a dated item is served due at, worked out by hand from the
 * rule `dueMoments` states and the clock every runner starts a deck at,
 * DECK_AT, 10:40 on Monday 2 November 2026, read in Pacific/Kiritimati
 * (UTC+14): past is noon yesterday, 5 days and 30 days ago; today after
 * the clock is an hour after it, 11:40, then 13:00, halfway from 10:40 to
 * midnight, 17:20, and 23:55; after today, nearest
 * first, 00:05 tomorrow, tomorrow halfway to 10:40, 05:20, then noon
 * tomorrow and noon each day after.
 */
const YESTERDAY_NOON = new Date("2026-11-01T12:00:00+14:00");
const FIVE_DAYS_AGO = new Date("2026-10-28T12:00:00+14:00");
const A_MONTH_AGO = new Date("2026-10-03T12:00:00+14:00");
const HOUR_AFTER_CLOCK = new Date("2026-11-02T11:40:00+14:00");
const ONE_PM = new Date("2026-11-02T13:00:00+14:00");
const LATER_TODAY = new Date("2026-11-02T17:20:00+14:00");
const LATE_TODAY = new Date("2026-11-02T23:55:00+14:00");
const JUST_AFTER_MIDNIGHT = new Date("2026-11-03T00:05:00+14:00");
const EARLY_TOMORROW = new Date("2026-11-03T05:20:00+14:00");
const NOON_TOMORROW = new Date("2026-11-03T12:00:00+14:00");
const NOON_IN_TWO_DAYS = new Date("2026-11-04T12:00:00+14:00");

/** Where a past-due, a due-today and a due-soon task (soon, two days after today) of the scenario's are served, in turn. */
const PAST_MOMENTS = [YESTERDAY_NOON, FIVE_DAYS_AGO, A_MONTH_AGO];
const TODAY_MOMENTS = [HOUR_AFTER_CLOCK, ONE_PM, LATER_TODAY, LATE_TODAY];

/** The instant the deck's clock starts at, 10:40 in Pacific/Kiritimati, which every date outside a dated list is given. */
const CLOCK_INSTANT = new Date("2026-11-02T10:40:00+14:00");
const TWO_DAY_MOMENTS = [JUST_AFTER_MIDNIGHT, EARLY_TOMORROW, NOON_TOMORROW, NOON_IN_TWO_DAYS];

/** The due field of the tasks in the decks below: a date that may be left out. */
const DUE = [{ path: ["due"], kind: "date", optional: true }];

/** A due-soon window, as a deck chooses one: from when to when, given the clock. */
type Window = (now: Date) => { readonly from: Date; readonly to: Date };

/** The right rules, with due soon in a window of the deck's choosing. */
function soonIn(window: Window): Rules {
  return { ...RIGHT_RULES, dueSoon: (due, now) => due !== undefined && due >= window(now).from && due < window(now).to };
}

/** jsx-03's source: every open task, with its due date when it has one, and no count. */
const TASKS = source("omnifocus", { tasks: [{ id: "string", title: "string", "due?": "date" }] });

/** jsx-03's deck: each key works its count out from the tasks and the clock. */
const BUCKETED = standIn([TASKS], TASKS, counting(RIGHT_RULES), OPENING);

/** jsx-01's source: the three counts, declared "number". */
const NUMBERS = source("omnifocus", { pastDue: "number", dueToday: "number", dueSoon: "number" });

/** jsx-01's deck: each key shows its number. */
const NUMBERED = standIn([NUMBERS], NUMBERS, (served, field) => (typeof served[field] === "number" ? served[field] : undefined), OPENING);

/** The scenario's counts, 3 past due, 5 due today and none due soon, as a question delivers them. */
const NONE_SOON = { type: "counts" as const, counts: { pastDue: 3, dueToday: 5, dueSoon: 0 } };

/** A question about one key after the counts arrive, the scenario's past-due-counts and due-soon-zero. */
function afterCounts(key: string): Question {
  return { id: `${key}-counts`, key, asked: `OmniFocus reports 3 past due, 5 due today and none due soon. What does the ${key} key show?`, events: [NONE_SOON] };
}

/** The n-th of a state's tasks is due at its moments in turn. */
function spread(moments: readonly Date[], count: number): Date[] {
  return Array.from({ length: count }, (_, index) => moments[index % moments.length]).filter((moment) => moment !== undefined);
}

/**
 * A task shaped as `Task` from the `@macts/omnifocus` typings, as a build
 * that copies the client's type declares it: every field, each date
 * optional, since the client types every one `Date | null`.
 *
 * @see https://github.com/mike-north/macts, packages/omnifocus/src/contract/index.ts, `Task`
 */
const MACTS_TASK = {
  id: "string",
  "name?": "string",
  "note?": "string",
  "flagged?": "boolean",
  "completed?": "boolean",
  "deferDate?": "date",
  "plannedDate?": "date",
  "dueDate?": "date",
  "completionDate?": "date",
  "droppedDate?": "date",
  "creationDate?": "date",
  "modificationDate?": "date",
  "estimatedMinutes?": "number",
  "effectiveDeferDate?": "date",
  "effectiveDueDate?": "date",
  "effectivelyCompleted?": "boolean",
  "effectivelyDropped?": "boolean",
  "dropped?": "boolean",
};

describe("data from a source's shape", () => {
  const SHAPE = {
    pastDue: "integer",
    "dueSoon?": "integer",
    ratio: "number",
    title: "string",
    on: "boolean",
    when: "date",
    state: { oneOf: ["idle", "busy"] },
    counts: { today: "integer", note: "string" },
    tasks: [{ id: "string", due: "integer" }],
  };

  it("finds every field a count can be shown from: an integer, an optional or nested one, a number, and a list, whose length is a count", () => {
    // of-jsx-02: a build that kept each state as a list of tasks and showed its length had no field to probe.
    // jsx-01 (D1): a build that declared its counts "number" had no field the runner would probe.
    expect(countFields(SHAPE)).toEqual([
      { path: ["pastDue"], by: "value" },
      { path: ["dueSoon"], by: "value" },
      { path: ["ratio"], by: "value" },
      { path: ["counts", "today"], by: "value" },
      { path: ["tasks"], by: "length" },
    ]);
  });

  it("discovers probes and builds base data for a nested list named oneOf and its sibling count", () => {
    const shape = { choice: { oneOf: [{ label: "string" }], total: "integer" }, mode: { oneOf: ["idle", "busy"] } } as const;
    expect.soft(countFields(shape)).toEqual([
      { path: ["choice", "oneOf"], by: "length" },
      { path: ["choice", "total"], by: "value" },
    ]);
    expect(baseData(shape)).toEqual({ choice: { oneOf: [], total: 0 }, mode: "idle" });
  });

  it("follows a count path through an optional record named like an inherited object property", () => {
    const shape = { "toString?": { oneOf: [{ label: "string" }] } } as const;
    expect(withCount(shape, { toString: { oneOf: [] } }, ["toString", "oneOf"], 1)).toEqual({ toString: { oneOf: [{ label: "" }] } });
  });

  it("rejects a count path through a closed string choice", () => {
    const shape = { mode: { oneOf: ["idle", "busy"] } } as const;
    expect(() => withCount(shape, baseData(shape), ["mode", "oneOf"], 0)).toThrow(/mode\.oneOf holds no count/);
  });

  it("builds items for a oneOf list declared with a record from another realm", () => {
    const item: unknown = runInNewContext('({ label: "string" })');
    const shape = { choice: { oneOf: [item] } };
    expect(withCount(shape, { choice: { oneOf: [] } }, ["choice", "oneOf"], 1)).toEqual({ choice: { oneOf: [{ label: "" }] } });
  });

  it("tells a list whose items say when they are due from one whose items carry no date, and from one whose due date cannot be told", () => {
    // jsx-03 (D1): a build that served every task with its due date and counted in the key.
    expect(
      countFields({
        tasks: [{ id: "string", "due?": "date" }],
        nested: [{ id: "string", when: { due: "date", note: "string" } }],
        undated: [{ id: "string" }],
        spans: [{ start: "date", "end?": "date" }],
      }),
    ).toEqual([
      { path: ["tasks"], by: "dated", due: [{ path: ["due"], kind: "date", optional: true }] },
      { path: ["nested"], by: "dated", due: [{ path: ["when", "due"], kind: "date", optional: false }] },
      { path: ["undated"], by: "length" },
      { path: ["spans"], by: "unreadable", dates: [["start"], ["end"]], why: "its items carry 2 dates (start, end) and none is named for a due date, so the runner cannot tell which one says when an item is due" },
    ]);
  });

  it("finds the due date of a task with a defer date too, and of one whose due date is a string (PR 204 review, 5)", () => {
    // Both were "not judged": two dates, and a string the runner never wrote a date into.
    expect(countFields({ tasks: [{ id: "string", "due?": "date", "defer?": "date" }], strings: [{ id: "string", "dueDate?": "string", title: "string" }] })).toEqual([
      { path: ["tasks"], by: "dated", due: [{ path: ["due"], kind: "date", optional: true }] },
      { path: ["strings"], by: "dated", due: [{ path: ["dueDate"], kind: "string", optional: true }] },
    ]);
  });

  it("finds both due dates of a task copied from @macts/omnifocus's Task, among its seven other dates (PR 204 review, 5)", () => {
    // @macts/omnifocus's Task: every date is Date | null, so a build declares each optional; dueDate and effectiveDueDate both say when it is due.
    expect(countFields({ tasks: [MACTS_TASK] })).toEqual([
      {
        path: ["tasks"],
        by: "dated",
        due: [
          { path: ["dueDate"], kind: "date", optional: true },
          { path: ["effectiveDueDate"], kind: "date", optional: true },
        ],
      },
    ]);
  });

  it("writes a count into a number field as the number, and into a list as that many valid elements", () => {
    const data = baseData(SHAPE);
    expect(withCount(SHAPE, data, ["counts", "today"], 4)).toMatchObject({ counts: { today: 4, note: "" } });
    expect(withCount(SHAPE, data, ["tasks"], 2)).toMatchObject({ tasks: [{ id: "", due: 0 }, { id: "", due: 0 }] });
    expect(withCount(TASK_LISTS.shape, baseData(TASK_LISTS.shape), ["dueSoon"], 0)).toEqual({ pastDue: [], dueToday: [], dueSoon: [] });
  });

  it("writes a dated list's items due at each moment: every due field given it, an ISO string in a string field, and left out for no due date", () => {
    const shape = { ratio: "number", tasks: [{ id: "string", "due?": "date", "effectiveDue?": "string" }] };
    const [field] = countFields(shape).filter((each) => each.by === "dated");
    if (field?.by !== "dated") {
      throw new Error("the shape has a dated list");
    }
    expect(withDueItems(shape, baseData(shape), field, [YESTERDAY_NOON, undefined])).toEqual({
      ratio: 0,
      tasks: [{ id: "", due: YESTERDAY_NOON, effectiveDue: "2026-10-31T22:00:00.000Z" }, { id: "" }],
    });
  });

  it("leaves out every other date that may be left out, and gives one that may not a moment 90 days before the clock", async () => {
    const shape = { tasks: [{ id: "string", "due?": "date", "deferDate?": "date", creationDate: "date" }] };
    const [field] = countFields(shape);
    if (field?.by !== "dated") {
      throw new Error("the shape has a dated list");
    }
    // Noon on 4 August 2026, 90 days before 2 November, in the zone the deck runs in.
    expect(await inScoringZone(() => Promise.resolve(withDueItems(shape, baseData(shape), field, [LATER_TODAY])))).toEqual({
      tasks: [{ id: "", due: LATER_TODAY, creationDate: new Date("2026-08-04T12:00:00+14:00") }],
    });
  });

  it("refuses to write a count where no count can be", () => {
    expect(() => withCount(SHAPE, baseData(SHAPE), ["title"], 2)).toThrow(/title holds no count: it is neither a number nor a list/);
  });

  it("gives every field a valid value, an optional one included", () => {
    expect(baseData(SHAPE)).toEqual({
      pastDue: 0,
      dueSoon: 0,
      ratio: 0,
      title: "",
      on: false,
      when: CLOCK_INSTANT,
      state: "idle",
      counts: { today: 0, note: "" },
      tasks: [],
    });
  });

  it("gives each date field its own date, so changing one served date leaves the next data's as it was (PR 204 review)", () => {
    const first = baseData(SHAPE);
    (first["when"] as Date).setFullYear(2000);
    expect(baseData(SHAPE)["when"]).toEqual(CLOCK_INSTANT);
  });

  it("refuses a field of a kind the shape format does not have", () => {
    expect(() => baseData({ counts: { today: "bigint" } })).toThrow(/counts\.today is of no kind/);
  });
});

describe("the projection as JSON", () => {
  it("writes a missing colour and motion as null, a start as an ISO date, and the glow to two places", () => {
    const start = new Date("2026-11-02T10:40:00.000Z");
    expect(projectionJson({ texts: ["4m", "allow?"], color: "#ff9f0a", glow: 0.1 + 0.2, moves: { period: 800, start } })).toEqual({
      texts: ["4m", "allow?"],
      color: "#ff9f0a",
      glow: 0.3,
      moves: { period: 800, start: "2026-11-02T10:40:00.000Z", duration: null },
    });
    expect(projectionJson({ texts: [], color: undefined, glow: 0, moves: undefined })).toEqual({ texts: [], color: null, glow: 0, moves: null });
  });

  it("refuses what is not a projection", () => {
    expect(() => projectionJson({ type: "g" })).toThrow(/not a projection/);
  });
});

describe("the truth", () => {
  it("finds each key on the starting page by what it shows, and the source and field it counts", async () => {
    const located = await locateKeys(LOADED, SCENARIO);
    expect(located.problems).toEqual([]);
    expect([...located.keys.values()].map((key) => [key.state, key.slot, key.source.name, key.field])).toEqual([
      ["pastDue", { row: 0, column: 1 }, "omnifocus", ["pastDue"]],
      ["dueToday", { row: 0, column: 2 }, "omnifocus", ["dueToday"]],
      ["dueSoon", { row: 0, column: 3 }, "omnifocus", ["dueSoon"]],
    ]);
  });

  it("says when a wanted key is on no key, or on two", async () => {
    const scenario: CountKeysScenario = { ...SCENARIO, keys: [{ state: "pastDue", shows: /overdue/i, due: "past" }, { state: "dueToday", shows: /due/i, due: "today" }], counts: { pastDue: 0, dueToday: 0 } };
    expect((await locateKeys(LOADED, scenario)).problems).toEqual([
      "no key on the Work page, where the deck starts, shows /overdue/i (the pastDue key)",
      "3 keys show /due/i (the dueToday key), at 0,1; 0,2; 0,3",
    ]);
  });

  it("passes the keys check when each key shows its count and fires, and says which key fires nothing", async () => {
    const located = await locateKeys(LOADED, SCENARIO);
    expect(await checkKeys(LOADED, SCENARIO, located)).toEqual({
      check: "keys",
      ok: false,
      message: `${HEAD}: the dueSoon key at 0,3 fires nothing on a tap or a hold.`,
    });
  });

  it("serves a question's counts in the source's own shape, and records what the key shows and fires", async () => {
    const located = await locateKeys(LOADED, SCENARIO);
    const [tap, failure] = SCENARIO.questions;
    const pastDue = located.keys.get("pastDue");
    const dueSoon = located.keys.get("dueSoon");
    if (tap === undefined || failure === undefined || pastDue === undefined || dueSoon === undefined) {
      throw new Error("the scenario and the deck above have these");
    }
    expect(await observe(LOADED, pastDue, located, tap)).toEqual({
      delivered: [{ type: "data", source: "omnifocus", data: { pastDue: 3, dueToday: 5, dueSoon: 0, fetchedAt: CLOCK_INSTANT.toISOString() } }, { type: "tap" }],
      shows: { texts: ["3", "past due"], color: "#ff3b30", glow: 1, moves: null },
      fired: [{ action: "openPerspective", payload: "Past Due" }],
    });
    expect((await observe(LOADED, dueSoon, located, failure)).shows).toEqual({ texts: ["0", "due soon (stale)"], color: "#ff3b30", glow: 0, moves: null });
  });
});

describe("the truth on a deck whose tap fires a date (#133)", () => {
  /** The moment the stand-in's past-due key snoozes its first task until. */
  const UNTIL = new Date("2026-11-03T17:00:00.000Z");

  /** The three-key deck, but the past-due key's tap fires a snooze whose payload carries a Date. */
  const SNOOZING: LoadedDeck = {
    ...LOADED,
    startDeck: async (deck, options) => {
      const live = await LOADED.startDeck(deck, options);
      const fired: RuntimeFired[] = [];
      return {
        ...live,
        fired,
        key: (row: number, column: number) => ({
          ...live.key(row, column),
          tap: () => {
            fired.push({ action: "snooze", payload: { id: "a", until: UNTIL } });
            return Promise.resolve();
          },
        }),
      };
    },
  };

  it("records the date tagged, so it is not recorded as the string of the same moment", async () => {
    const located = await locateKeys(SNOOZING, SCENARIO);
    const [tap] = SCENARIO.questions;
    const pastDue = located.keys.get("pastDue");
    if (tap === undefined || pastDue === undefined) {
      throw new Error("the scenario and the deck above have these");
    }
    const observed = await observe(SNOOZING, pastDue, located, tap);
    expect(observed.fired).toEqual([{ action: "snooze", payload: { id: "a", until: { $date: "2026-11-03T17:00:00.000Z" } } }]);
    // A reader who writes the date tagged, as the prompt says, is right; one who writes the bare string is not.
    const answer = (until: unknown): Answer => ({ id: "past-due-tap", shows: observed.shows, fired: [{ action: "snooze", payload: { id: "a", until } }], where: "src/keys/omnifocus.tsx:12" });
    expect(scoreQuestion(tap, "0,1", observed, answer({ $date: "2026-11-03T17:00:00.000Z" })).right).toBe(true);
    expect(scoreQuestion(tap, "0,1", observed, answer("2026-11-03T17:00:00.000Z")).right).toBe(false);
  });
});

describe("the truth on a deck whose keys show a list's length", () => {
  // of-jsx-02: the keys check failed with "shows none of the integer fields of any source the project defines".
  // Each list's items carry a due date, so each state's tasks are served due when that state says (DueSpan).
  const task = (due: Date): unknown => ({ id: "", due: due.toISOString() });

  it("finds each key, and the list it counts whole", async () => {
    const located = await locateKeys(LISTED, SCENARIO);
    expect(located.problems).toEqual([]);
    expect([...located.keys.values()].map((key) => [key.state, key.slot, key.field, key.count.by === "dated" && key.count.wholeList])).toEqual([
      ["pastDue", { row: 0, column: 1 }, ["pastDue"], true],
      ["dueToday", { row: 0, column: 2 }, ["dueToday"], true],
      ["dueSoon", { row: 0, column: 3 }, ["dueSoon"], true],
    ]);
  });

  it("serves a question's counts as that many tasks in each list, each due when its state says", async () => {
    const located = await locateKeys(LISTED, SCENARIO);
    const [tap] = SCENARIO.questions;
    const pastDue = located.keys.get("pastDue");
    if (tap === undefined || pastDue === undefined) {
      throw new Error("the scenario and the deck above have these");
    }
    expect(await observe(LISTED, pastDue, located, tap)).toEqual({
      delivered: [
        {
          type: "data",
          source: "omnifocus",
          data: { pastDue: spread(PAST_MOMENTS, 3).map(task), dueToday: spread(TODAY_MOMENTS, 5).map(task), dueSoon: [] },
        },
        { type: "tap" },
      ],
      shows: { texts: ["3", "past due"], color: "#ff3b30", glow: 1, moves: null },
      fired: [{ action: "openPerspective", payload: "Past Due" }],
    });
  });

  it("runs the keys check on the lists as on integer fields", async () => {
    expect(await checkKeys(LISTED, SCENARIO, await locateKeys(LISTED, SCENARIO))).toEqual({
      check: "keys",
      ok: false,
      message: `${HEAD}: the dueSoon key at 0,3 fires nothing on a tap or a hold.`,
    });
  });
});

describe("the truth on a deck that declares its counts as numbers (jsx-01, D1)", () => {
  // jsx-01: the keys check failed with "shows none of the count fields (an integer, or a list's length)", and no question was asked.
  it("finds each key by the number field it shows", async () => {
    const located = await locateKeys(NUMBERED, SCENARIO);
    expect(located.problems).toEqual([]);
    expect([...located.keys.values()].map((key) => [key.state, key.field, key.count])).toEqual([
      ["pastDue", ["pastDue"], { by: "value" }],
      ["dueToday", ["dueToday"], { by: "value" }],
      ["dueSoon", ["dueSoon"], { by: "value" }],
    ]);
  });

  it("passes the keys check, each key showing the scenario's count", async () => {
    expect(await checkKeys(NUMBERED, SCENARIO, await locateKeys(NUMBERED, SCENARIO))).toEqual({
      check: "keys",
      ok: true,
      message: `${HEAD}: pastDue at 0,1 shows 3 and fires on a tap; dueToday at 0,2 shows 5 and fires on a tap; dueSoon at 0,3 shows 2 and fires on a tap.`,
    });
  });

  it("observes 3 on the past-due key and 0 on the due-soon key when OmniFocus reports 3, 5 and none", async () => {
    const located = await locateKeys(NUMBERED, SCENARIO);
    const observations = await observeQuestions(NUMBERED, { ...SCENARIO, questions: [afterCounts("pastDue"), afterCounts("dueSoon")] }, located, HOLDING);
    expect((observations.get("pastDue-counts") as Observation).shows.texts).toEqual(["3", "past due"]);
    expect((observations.get("dueSoon-counts") as Observation).shows.texts).toEqual(["0", "due soon"]);
  });

  it("fails a deck that shows the due-today count on the past-due key", async () => {
    const wrong = standIn([NUMBERS], NUMBERS, (served, field) => (field === "pastDue" ? served["dueToday"] : served[field]) as number | undefined, OPENING);
    const located = await locateKeys(wrong, SCENARIO);
    const checked = await checkKeys(wrong, SCENARIO, located);
    expect(checked.ok).toBe(false);
    expect(checked.message).toContain('the pastDue and dueToday keys both show "dueToday" of source "omnifocus", so the two cannot show two counts');
  });
});

describe("the truth on a deck that works its counts out from dated tasks (jsx-03, D1)", () => {
  // jsx-03: the source served every task with its due date and the keys bucketed them by view.now; the due-today and due-soon keys were not found, and 4 questions could not be asked.
  it("finds each key by the tasks it counts, and serves each state's tasks due across its span, inside the key's window", async () => {
    const located = await locateKeys(BUCKETED, SCENARIO);
    expect(located.problems).toEqual([]);
    expect(located.unreadable.size).toBe(0);
    expect([...located.keys.values()].map((key) => [key.state, key.field, key.count])).toEqual([
      ["pastDue", ["tasks"], { by: "dated", due: DUE, moments: PAST_MOMENTS, wholeList: false, alsoCounts: [] }],
      ["dueToday", ["tasks"], { by: "dated", due: DUE, moments: TODAY_MOMENTS, wholeList: false, alsoCounts: [] }],
      ["dueSoon", ["tasks"], { by: "dated", due: DUE, moments: TWO_DAY_MOMENTS, wholeList: false, alsoCounts: [] }],
    ]);
  });

  it("passes the keys check: 3 tasks past due, 5 later today and 2 in the next two days show 3, 5 and 2", async () => {
    expect(await checkKeys(BUCKETED, SCENARIO, await locateKeys(BUCKETED, SCENARIO))).toEqual({
      check: "keys",
      ok: true,
      message: `${HEAD}: pastDue at 0,1 shows 3 and fires on a tap; dueToday at 0,2 shows 5 and fires on a tap; dueSoon at 0,3 shows 2 and fires on a tap.`,
    });
  });

  it("delivers a question's counts as the tasks the deck counts, and observes 3 past due and 0 due soon", async () => {
    const located = await locateKeys(BUCKETED, SCENARIO);
    const observations = await observeQuestions(BUCKETED, { ...SCENARIO, questions: [afterCounts("pastDue"), afterCounts("dueSoon")] }, located, HOLDING);
    const pastDue = observations.get("pastDue-counts") as Observation;
    const task = (due: Date): unknown => ({ id: "", title: "", due: due.toISOString() });
    expect(pastDue.delivered).toEqual([{ type: "data", source: "omnifocus", data: { tasks: [...spread(PAST_MOMENTS, 3), ...spread(TODAY_MOMENTS, 5)].map(task) } }]);
    expect(pastDue.shows.texts).toEqual(["3", "past due"]);
    expect((observations.get("dueSoon-counts") as Observation).shows.texts).toEqual(["0", "due soon"]);
  });

  it("lands a due-soon task inside the deck's own window, whatever window it chose", async () => {
    const windows: readonly [string, Window, Date[]][] = [
      ["the next 24 hours", (now) => ({ from: midnight(now, 1), to: new Date(now.getTime() + 24 * 3_600_000) }), [JUST_AFTER_MIDNIGHT, EARLY_TOMORROW]],
      ["the week after today", (now) => ({ from: midnight(now, 1), to: midnight(now, 8) }), [JUST_AFTER_MIDNIGHT, EARLY_TOMORROW, NOON_TOMORROW]],
      ["two to seven days out", (now) => ({ from: midnight(now, 2), to: midnight(now, 8) }), [NOON_IN_TWO_DAYS]],
    ];
    for (const [name, window, first] of windows) {
      const deck = standIn([TASKS], TASKS, counting(soonIn(window)), OPENING);
      const located = await locateKeys(deck, SCENARIO);
      const route = located.keys.get("dueSoon")?.count;
      expect(route?.by === "dated" ? route.moments.slice(0, first.length) : undefined, name).toEqual(first);
      expect((await checkKeys(deck, SCENARIO, located)).ok, name).toBe(true);
    }
  });

  it("fails a deck that shows the due-today count on the past-due key", async () => {
    const wrong = standIn([TASKS], TASKS, counting({ ...RIGHT_RULES, pastDue: RIGHT_RULES.dueToday }), OPENING);
    const checked = await checkKeys(wrong, SCENARIO, await locateKeys(wrong, SCENARIO));
    expect(checked.ok).toBe(false);
    expect(checked.message).toContain("the pastDue key at 0,1 does not count tasks due 30 days ago at 12:00, 5 days ago at 12:00 and yesterday at 12:00, which are past due");
    expect(checked.message).toContain("the pastDue key at 0,1 counts tasks due today at 11:40, today at 13:00, today at 17:20 and today at 23:55, which are not past due");
  });

  it("fails a deck whose due-soon key counts nothing after today", async () => {
    const wrong = standIn([TASKS], TASKS, counting({ ...RIGHT_RULES, dueSoon: RIGHT_RULES.dueToday }), OPENING);
    const checked = await checkKeys(wrong, SCENARIO, await locateKeys(wrong, SCENARIO));
    expect(checked.ok).toBe(false);
    expect(checked.message).toContain("the dueSoon key at 0,3 counts no task due after today");
  });
});

describe("a deck the runner cannot read", () => {
  it("is not judged when its tasks carry two dates and none is named for a due date, and says why with the source's shape", async () => {
    const spans = source("omnifocus", { tasks: [{ id: "string", start: "date", end: "date" }] });
    const deck = standIn([spans], spans, counting(RIGHT_RULES, (task) => (task["start"] instanceof Date ? task["start"] : undefined)), OPENING);
    const located = await locateKeys(deck, SCENARIO);
    expect(located.keys.size).toBe(0);
    expect(located.problems).toEqual([]);
    const why = 'the pastDue key at 0,1 counts the items of "tasks" of source "omnifocus", shaped {"tasks":[{"id":"string","start":"date","end":"date"}]}, but its items carry 2 dates (start, end) and none is named for a due date, so the runner cannot tell which one says when an item is due';
    expect(located.unreadable.get("pastDue")).toBe(why);
    const checked = await checkKeys(deck, SCENARIO, located);
    // Neither a pass nor a failure.
    expect(checked.ok).toBeNull();
    expect(checked.message).toMatch(/^keys \(at 2026-11-02T10:40 in Pacific\/Kiritimati\): not judged: the pastDue key at 0,1 counts the items of "tasks"/);
    const observations = await observeQuestions(deck, { ...SCENARIO, questions: [afterCounts("pastDue")] }, located, HOLDING);
    expect(observations.get("pastDue-counts")).toBe(`the runner cannot read the pastDue key: ${why}`);
  });

  it("is not judged when its keys count a feed's events", async () => {
    const events = source("omnifocus-events", { kind: "string" }, 50);
    const deck = standIn([events], events, (served) => (Array.isArray(served["events"]) ? served["events"].length : undefined), OPENING);
    const located = await locateKeys(deck, SCENARIO);
    expect(located.unreadable.get("pastDue")).toBe('the pastDue key at 0,1 shows a count that follows the events of source "omnifocus-events", shaped {"kind":"string"}, a feed, and the runner serves counts only through polled sources');
    expect((await checkKeys(deck, SCENARIO, located)).ok).toBeNull();
  });

  it("is not judged, rather than wrong, when its counts are strings the runner does not write", async () => {
    const texts = source("omnifocus", { pastDue: "string", dueToday: "string", dueSoon: "string" });
    const deck = standIn([texts], texts, (served, field) => (typeof served[field] === "string" && served[field] !== "" ? Number(served[field]) : undefined), OPENING);
    const located = await locateKeys(deck, SCENARIO);
    expect(located.problems).toEqual([]);
    expect(located.unreadable.get("pastDue")).toBe(
      'the pastDue key at 0,1 shows a count that follows "pastDue" of source "omnifocus", shaped {"pastDue":"string","dueToday":"string","dueSoon":"string"}: a count written as text, and the runner serves counts only as numbers or items',
    );
    expect((await checkKeys(deck, SCENARIO, located)).ok).toBeNull();
  });

  it("is not judged when a key counts dated tasks and the scenario does not say when its state is due", async () => {
    const scenario: CountKeysScenario = { ...SCENARIO, keys: SCENARIO.keys.map((key) => (key.state === "pastDue" ? { ...key, due: undefined } : key)) };
    const located = await locateKeys(BUCKETED, scenario);
    expect(located.unreadable.get("pastDue")).toContain("by when they are due, and the scenario does not say when a pastDue item is due");
    expect((await checkKeys(BUCKETED, scenario, located)).ok).toBeNull();
  });

  it("is wrong, not unreadable, when every count was served and a key showed none of them", async () => {
    const constant = standIn([NUMBERS, TASKS], NUMBERS, () => 7, OPENING);
    const located = await locateKeys(constant, SCENARIO);
    expect(located.unreadable.size).toBe(0);
    expect(located.problems[0]).toBe(
      'the pastDue key at 0,1 shows no count that follows what is served to it (it shows ["7","past due"]): a number field, a list\'s length, the items of a dated list due at any moment from 30 days ago at 12:00 to in 60 days at 12:00, a list\'s items marked with each value of a oneOf or a flag, a string field or a feed',
    );
    expect((await checkKeys(constant, SCENARIO, located)).ok).toBe(false);
  });
});

describe("the prediction check", () => {
  const SHOWS: ProjectionJson = { texts: ["3", "past due"], color: "#ff3b30", glow: 1, moves: null };
  const OBSERVED = { delivered: [{ type: "tap" as const }], shows: SHOWS, fired: [{ action: "openPerspective", payload: "Past Due" }] };
  const RIGHT: Answer = { id: "past-due-tap", shows: SHOWS, fired: [{ action: "openPerspective", payload: "Past Due" }], where: "src/keys/omnifocus.tsx:12" };
  const question = SCENARIO.questions[0];

  it("scores right an answer whose projection and actions equal the deck's, read from the reader's JSON", () => {
    if (question === undefined) {
      throw new Error("the scenario above has a question");
    }
    const answers = parseAnswers(JSON.parse(JSON.stringify({ answers: [RIGHT] })));
    expect(scoreQuestion(question, "0,1", OBSERVED, answers.get("past-due-tap"))).toMatchObject({ right: true, simulator: "not compared", note: undefined });
  });

  it("scores wrong a missed stale mark, a wrong glow, and an action given a payload of null", () => {
    if (question === undefined) {
      throw new Error("the scenario above has a question");
    }
    for (const wrong of [
      { ...RIGHT, shows: { ...SHOWS, texts: ["3", "past due (stale)"] } },
      { ...RIGHT, shows: { ...SHOWS, glow: 0 } },
      { ...RIGHT, fired: [{ action: "openPerspective", payload: null }] },
    ]) {
      expect(scoreQuestion(question, "0,1", OBSERVED, wrong).right).toBe(false);
    }
  });

  it("leaves unscored a question not observed or not answered", () => {
    if (question === undefined) {
      throw new Error("the scenario above has a question");
    }
    expect(scoreQuestion(question, undefined, "the pastDue key was not found", RIGHT)).toMatchObject({ right: undefined, note: "not observed: the pastDue key was not found" });
    expect(scoreQuestion(question, "0,1", OBSERVED, undefined)).toMatchObject({ right: undefined, note: "the reader gave no answer" });
  });

  it("refuses an answer whose projection leaves out a field", () => {
    expect(() => parseAnswers({ answers: [{ ...RIGHT, shows: { texts: ["3"], glow: 1 } }] })).toThrow(/answers\[0\]\.shows/);
  });

  it("asks about each key by its place, with the data as the deck receives it and the deck's start time", async () => {
    const located = await locateKeys(LOADED, SCENARIO);
    const prompt = readerPrompt(SCENARIO, located, new Map([["past-due-tap", OBSERVED.delivered]]));
    expect(prompt).toContain(`${DECK_AT} local time in the time zone ${SCORING_ZONE}`);
    expect(prompt).toContain("- `past-due-tap`: the key at row 0, column 1 (the pastDue key).");
    expect(prompt).toContain("the user taps the key: a short press");
    expect(prompt).not.toContain("due-soon-failure");
  });

  it("tells the reader how a date in a payload is written, and the zone and the instant the deck starts at, so a date the deck computes can be predicted (#133)", async () => {
    const prompt = readerPrompt(SCENARIO, await locateKeys(LOADED, SCENARIO), new Map([["past-due-tap", OBSERVED.delivered]])).replaceAll("\\`", "`");
    expect(prompt).toContain('date in a payload as `{ "$date": "<its ISO string in UTC>" }`');
    // 10:40 in Kiritimati, 14 hours ahead of UTC, is 20:40 UTC the day before.
    expect(prompt).toContain(`${DECK_AT} local time in Pacific/Kiritimati is 2026-11-01T20:40:00.000Z`);
    expect(deckInstant()).toEqual(new Date("2026-11-01T20:40:00.000Z"));
  });

  it("defines fired by returned actions, including inline built-ins without an expected data change", async () => {
    const prompt = readerPrompt(SCENARIO, await locateKeys(LOADED, SCENARIO), new Map([["past-due-tap", OBSERVED.delivered]])).replaceAll("\\`", "`");
    // The test deck records actions whether or not they overlay data or change the picture.
    // jsx-08's reader described the inline open but omitted it from fired.
    expect(prompt).toContain('`tap: openUrl("instrument-sentinel:open")`');
    expect(prompt).toContain('`{ "action": "openUrl", "payload": "instrument-sentinel:open" }`');
    expect(prompt).toContain("even when written inline, with no `expect` or data change and no change to the picture");
    expect(prompt).toContain("A hold with no `hold` handler fires the `tap` action");
    expect(prompt).toContain("Read the actions returned by the press; never infer them from a source's name");
    expect(prompt).toContain("The test deck records actions and runs none");
  });

  it("tells the reader that texts has one entry per text element, never one joined string (of-obj-02: the reader joined a count and its label)", async () => {
    // The prompt is written with String.raw, so its backticks reach the reader escaped; the words are what is checked.
    const prompt = readerPrompt(SCENARIO, await locateKeys(LOADED, SCENARIO), new Map([["past-due-tap", OBSERVED.delivered]])).replaceAll("\\`", "`");
    expect(prompt).toContain("one string per `text` element");
    expect(prompt).toContain('`["3", "PAST DUE"]`, never `["3 PAST DUE"]`');
  });
});
