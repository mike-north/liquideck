/**
 * Regression tests for the `keys` check's verdict, one for each way an
 * adversarial review of PR 204 found it wrong: decks it passed that are
 * wrong, decks it failed or left unjudged that are right, and a verdict
 * that changed with the machine's time zone.
 *
 * Every deck is the stand-in's (`stand-in-deck.ts`), counting by a rule
 * written here, so whether it is right is read from the rule and the
 * scenario's states: past due is due before now (or before today); due
 * today is due on the deck's day, after the clock; a generic due-soon label
 * counts after today inside a window the deck chooses, which may include today, as
 * OmniFocus's Due Soon does. An explicit label instead states the exact
 * interval, which may be wholly inside today. Neither counts a past-due or
 * undated task.
 *
 * @see ../../scenarios/omnifocus-counts/README.md, "Instrument changes"
 * @see ../../deck-kit/integrations/omnifocus.md, on OmniFocus's own Due Soon and Overdue
 */
import { Lines, STREAM_DECK_PLUS_XL, action, at, defineActions, defineDeck, defineSource, key, oneOf, page, projectTree } from "@liquideck/core";
import { startDeck } from "@liquideck/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { OPENING, RIGHT_RULES, counting, midnight, source, standIn } from "./stand-in-deck.ts";
import type { CountOf, Rule, Rules, StandInKey } from "./stand-in-deck.ts";
import type { CountKeysScenario } from "./scenario.ts";
import { claimsWindow, namedWindow } from "./named-window.ts";
import { observeQuestions } from "./judge.ts";
import { checkKeys, deckInstant, inScoringZone, locateKeys } from "./truth.ts";
import { DECK_AT, isRuntimeSource } from "../fixtures/deck.ts";
import type { LoadedDeck } from "../fixtures/deck.ts";

/** The omnifocus-counts scenario's counts and keys. */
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
  questions: [],
};

/** Every open task, with its due date when it has one. */
const TASKS = source("omnifocus", { tasks: [{ id: "string", title: "string", "due?": "date" }] });

/** A deck bucketing `TASKS` by the rules given. */
function bucketing(rules: Rules, keys: readonly StandInKey[] = OPENING, shown?: (count: number) => number | string): LoadedDeck {
  return standIn([TASKS], TASKS, counting(rules, undefined, "tasks", shown), keys);
}

/** The keys check's verdict on a deck. */
async function verdict(deck: LoadedDeck): Promise<{ ok: boolean | null; message: string }> {
  return checkKeys(deck, SCENARIO, await locateKeys(deck, SCENARIO));
}

const { pastDue: PAST, dueToday: TODAY, dueSoon: SOON } = RIGHT_RULES;

it("grades counts in a record with a list named oneOf and finds genuine string-choice marks", async () => {
  const counts = defineSource({
    name: "synthetic-counts",
    shape: {
      choice: { oneOf: [{ label: "string" }], total: "integer" },
      tasks: [{ detail: { oneOf: [{ label: "string" }], bucket: oneOf("none", "dueSoon") } }],
    },
    fetch: () => { throw new Error("The recording deck must serve synthetic data."); },
  });
  const commands = defineActions({ openPerspective: action(() => { throw new Error("The recording deck must only record the action."); }) });
  const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("Work", [
    at(0, 1, key({
      read: (view) => view.data(counts).value?.choice.total,
      show: (total) => Lines({ lines: ["Past due", String(total ?? "…")] }),
      tap: () => commands.openPerspective(),
    })),
    at(0, 2, key({
      read: (view) => view.data(counts).value?.choice.oneOf.length,
      show: (total) => Lines({ lines: ["Due today", String(total ?? "…")] }),
      tap: () => commands.openPerspective(),
    })),
    at(0, 3, key({
      read: (view) => view.data(counts).value?.tasks.filter((task) => task.detail.bucket === "dueSoon").length,
      show: (total) => Lines({ lines: ["Due soon", String(total ?? "…")] }),
      tap: () => commands.openPerspective(),
    })),
  ])] });

  // Establish the display on the public recording deck before asking the grader to discover its inputs.
  const live = await startDeck(deck, { at: DECK_AT });
  await live.serve(counts, { choice: { oneOf: [{ label: "example" }], total: 3 }, tasks: [] });
  expect(live.key(0, 1).texts).toEqual(["Past due", "3"]);
  expect(live.key(0, 2).texts).toEqual(["Due today", "1"]);

  const handle: unknown = counts;
  if (!isRuntimeSource(handle)) throw new Error("Missing the synthetic source handle.");
  const loaded: LoadedDeck = {
    deck,
    sources: [handle],
    // As in the eval loader, the deck and source handles come from this same runtime.
    startDeck: startDeck as unknown as LoadedDeck["startDeck"],
    projectTree,
  };
  const located = await locateKeys(loaded, SCENARIO);
  expect(located.problems).toEqual([]);
  expect(located.keys.get("pastDue")).toMatchObject({ field: ["choice", "total"], count: { by: "value" } });
  expect(located.keys.get("dueToday")).toMatchObject({ field: ["choice", "oneOf"], count: { by: "length" } });
  expect(located.keys.get("dueSoon")).toMatchObject({ field: ["tasks"], count: { by: "marked", leaf: ["detail", "bucket"], value: "dueSoon" } });
  expect(await checkKeys(loaded, SCENARIO, located)).toMatchObject({ ok: true });
});

describe("a wrong deck that counts dated tasks fails (PR 204 review, 1)", () => {
  const wrong: readonly [string, Partial<Rules>][] = [
    // 3 past due and 2 soon make 5, today's count, when the three are served alone.
    ["a due-today key inverted, counting every task not due today", { dueToday: (due, now) => due !== undefined && !TODAY(due, now) }],
    ["a past-due key counting a task with no due date as past due", { pastDue: (due, now) => (due ?? new Date(0)) < now }],
    ["a due-today key counting a task with no due date", { dueToday: (due, now) => due === undefined || TODAY(due, now) }],
    ["a due-soon key with no end", { dueSoon: (due, now) => due !== undefined && due >= midnight(now, 1) }],
    ["a due-today key counting tomorrow as well", { dueToday: (due, now) => due !== undefined && due >= now && due < midnight(now, 2), dueSoon: (due, now) => due !== undefined && due >= midnight(now, 2) && due < midnight(now, 8) }],
    ["a past-due key counting only what was due since yesterday", { pastDue: (due, now) => due !== undefined && due >= midnight(now, -1) && due < now }],
    ["a due-today key stopping at 18:00", { dueToday: (due, now) => due !== undefined && due >= now && due < new Date(midnight(now, 0).getTime() + 18 * 3_600_000) }],
    ["a due-soon key counting past-due tasks as well", { dueSoon: (due, now) => PAST(due, now) || SOON(due, now) }],
  ];
  for (const [name, rules] of wrong) {
    it(`fails ${name}`, async () => {
      expect((await verdict(bucketing({ ...RIGHT_RULES, ...rules }))).ok).toBe(false);
    });
  }

  it("reads the count, not a digit in the label: a due-soon key counting past-due tasks, labelled `due soon · 2d`, fails", async () => {
    // It shows ["5", "due soon · 2d"] for the scenario's counts; the 2 is its label's.
    const labelled = OPENING.map((key) => (key.field === "dueSoon" ? { ...key, label: "due soon · 2d" } : key));
    const checked = await verdict(bucketing({ ...RIGHT_RULES, dueSoon: (due, now) => PAST(due, now) || SOON(due, now) }, labelled));
    expect(checked.ok).toBe(false);
    expect(checked.message).toContain("the dueSoon key at 0,3 counts tasks due 30 days ago at 12:00, 5 days ago at 12:00 and yesterday at 12:00, which are past due");
  });

  it("fails a deck that counts a task due early today, before the clock, nowhere, and one that counts it twice", async () => {
    // Past due from the start of today, due today from now: a task due at 00:05 is in neither.
    const nowhere = await verdict(bucketing({ ...RIGHT_RULES, pastDue: (due, now) => due !== undefined && due < midnight(now, 0) }));
    expect(nowhere.message).toContain("neither the pastDue key nor the dueToday key counts tasks due today at 00:05, today at 06:00 and today at 09:40, before the clock, so they are counted nowhere");
    expect(nowhere.ok).toBe(false);
    const twice = await verdict(bucketing({ ...RIGHT_RULES, dueToday: (due, now) => due !== undefined && due >= midnight(now, 0) && due < midnight(now, 1) }));
    expect(twice.message).toContain("both the pastDue key and the dueToday key count tasks due today at 00:05, today at 06:00 and today at 09:40, before the clock, so they are counted twice");
    expect(twice.ok).toBe(false);
  });

  it("passes the right deck, and one that counts all of today as due today and only earlier days as past due", async () => {
    expect((await verdict(bucketing(RIGHT_RULES))).ok).toBe(true);
    const byDay: Rules = { ...RIGHT_RULES, pastDue: (due, now) => due !== undefined && due < midnight(now, 0), dueToday: (due, now) => due !== undefined && due >= midnight(now, 0) && due < midnight(now, 1) };
    expect((await verdict(bucketing(byDay))).ok).toBe(true);
  });
});

describe("a key that shows a constant or nothing is wrong, not unjudged (PR 204 review, 2)", () => {
  // A source with the three counts and an error message, a common shape.
  const COUNTS = source("omnifocus", { pastDue: "integer", dueToday: "integer", dueSoon: "integer", "error?": "string" });
  const number = (served: Readonly<Record<string, unknown>>, field: string): number | undefined => (typeof served[field] === "number" ? served[field] : undefined);
  const withPastDue = (pastDue: CountOf, sources = [COUNTS]): LoadedDeck => standIn(sources, COUNTS, (served, field, now) => (field === "pastDue" ? pastDue(served, field, now) : number(served, field)), OPENING);

  it("fails a past-due key hard-coded to 3, beside a string field", async () => {
    expect((await verdict(withPastDue(() => 3))).ok).toBe(false);
  });

  it("fails a past-due key that shows no count, beside a string field", async () => {
    expect((await verdict(withPastDue(() => undefined))).ok).toBe(false);
  });

  it("fails a past-due key hard-coded to 3 in a project with an unrelated feed", async () => {
    expect((await verdict(withPastDue(() => 3, [COUNTS, source("toasts", { text: "string" }, 3)]))).ok).toBe(false);
  });

  it("passes the same deck when the past-due key shows its field", async () => {
    expect((await verdict(withPastDue(number))).ok).toBe(true);
  });
});

describe("the verdict is the same whatever zone the machine is in (PR 204 review, 3)", () => {
  let zone: string | undefined;
  beforeEach(() => {
    zone = process.env["TZ"];
  });
  afterEach(() => {
    if (zone === undefined) {
      delete process.env["TZ"];
    } else {
      process.env["TZ"] = zone;
    }
  });

  /** A day as UTC writes it, the shortcut that is wrong for a user anywhere but UTC. */
  const utcDay = (moment: Date): string => moment.toISOString().slice(0, 10);
  const utcDayPlus = (now: Date, days: number): string => utcDay(new Date(now.getTime() + days * 86_400_000));
  const UTC_DAYS: Rules = {
    pastDue: PAST,
    dueToday: (due, now) => due !== undefined && due >= now && utcDay(due) === utcDay(now),
    dueSoon: (due, now) => due !== undefined && [utcDayPlus(now, 1), utcDayPlus(now, 2)].includes(utcDay(due)),
  };

  for (const machine of ["UTC", "Europe/London", "America/Los_Angeles", "Asia/Tokyo"]) {
    it(`fails a deck that works out days in UTC, on a machine in ${machine}`, async () => {
      process.env["TZ"] = machine;
      const checked = await verdict(bucketing(UTC_DAYS));
      expect(checked.ok).toBe(false);
      expect(checked.message).toMatch(/^keys \(at 2026-11-02T10:40 in Pacific\/Kiritimati\)/);
    });

    it(`passes the right deck, on a machine in ${machine}`, async () => {
      process.env["TZ"] = machine;
      expect((await verdict(bucketing(RIGHT_RULES))).ok).toBe(true);
    });
  }
});

describe("a key that caps its display at 9+ is read correctly (PR 204 review, 4)", () => {
  const capped = (count: number): string => (count > 9 ? "9+" : String(count));

  it("passes a deck counting dated tasks that shows 9+ above 9", async () => {
    expect((await verdict(bucketing(RIGHT_RULES, OPENING, capped))).ok).toBe(true);
  });

  it("passes a deck showing number fields that shows 9+ above 9", async () => {
    const counts = source("omnifocus", { pastDue: "integer", dueToday: "integer", dueSoon: "integer" });
    const deck = standIn([counts], counts, (served, field) => (typeof served[field] === "number" ? capped(served[field]) : undefined), OPENING);
    expect((await verdict(deck)).ok).toBe(true);
  });
});

describe("the task shapes real runs use are judged (PR 204 review, 5)", () => {
  /**
   * A task shaped as `Task` from the `@macts/omnifocus` typings, each date
   * optional, since the client types every one `Date | null`, and the due
   * date `due` sets when given: `effectiveDueDate` as a date, or as the ISO
   * string a build that keeps the client's `Date | string` declares.
   *
   * @see https://github.com/mike-north/macts, packages/omnifocus/src/contract/index.ts, `Task`
   */
  function mactsTasks(due: "date" | "string"): ReturnType<typeof source> {
    return source("omnifocus", {
      tasks: [
        {
          id: "string",
          "name?": "string",
          "completed?": "boolean",
          "deferDate?": "date",
          "plannedDate?": "date",
          "dueDate?": "date",
          "completionDate?": "date",
          "creationDate?": "date",
          "modificationDate?": "date",
          "effectiveDeferDate?": "date",
          "effectiveDueDate?": due,
          "effectivelyCompleted?": "boolean",
          "effectivelyDropped?": "boolean",
        },
      ],
    });
  }

  /** The due date of an open task, as a deck reading `@macts/omnifocus`'s tasks finds it. */
  const effectiveDue = (task: Readonly<Record<string, unknown>>): Date | undefined => {
    if (task["effectivelyCompleted"] === true || task["effectivelyDropped"] === true) {
      return undefined;
    }
    const due = task["effectiveDueDate"] ?? task["dueDate"];
    return due instanceof Date ? due : typeof due === "string" && due !== "" ? new Date(due) : undefined;
  };

  it("judges, and passes, a right deck on @macts/omnifocus's Task, with its due and defer dates", async () => {
    const tasks = mactsTasks("date");
    expect((await verdict(standIn([tasks], tasks, counting(RIGHT_RULES, effectiveDue), OPENING))).ok).toBe(true);
  });

  it("judges, and passes, a right deck whose effective due date is an ISO string", async () => {
    const tasks = mactsTasks("string");
    expect((await verdict(standIn([tasks], tasks, counting(RIGHT_RULES, effectiveDue), OPENING))).ok).toBe(true);
  });

  it("judges, and fails, a deck that counts by the defer date", async () => {
    const tasks = mactsTasks("date");
    const deferred = (task: Readonly<Record<string, unknown>>): Date | undefined => (task["deferDate"] instanceof Date ? task["deferDate"] : undefined);
    expect((await verdict(standIn([tasks], tasks, counting(RIGHT_RULES, deferred), OPENING))).ok).toBe(false);
  });
});

describe("a due-soon key that includes today, as OmniFocus's Due Soon does, is right (PR 204 review, 6)", () => {
  /** OmniFocus's Due Soon: due from now to the end of the second day after today, so today's tasks are in it. */
  const omnifocusSoon: Rule = (due, now) => due !== undefined && due >= now && due < midnight(now, 3);

  it("passes it, and says the due-soon key includes today", async () => {
    const checked = await verdict(bucketing({ ...RIGHT_RULES, dueSoon: omnifocusSoon }));
    expect(checked.ok).toBe(true);
    // 2 due soon and the 5 due today.
    expect(checked.message).toContain("dueSoon at 0,3 shows 7 (its own 2 and dueToday's 5: it includes today, as OmniFocus's Due Soon does)");
  });

  it("fails one that counts past-due tasks as well", async () => {
    const checked = await verdict(bucketing({ ...RIGHT_RULES, dueSoon: (due, now) => due !== undefined && due < midnight(now, 3) }));
    expect(checked.ok).toBe(false);
    expect(checked.message).toContain("which are past due");
  });

  it("fails one that includes today from midnight, so a task due earlier today, already past due, is in it", async () => {
    const checked = await verdict(bucketing({ ...RIGHT_RULES, dueSoon: (due, now) => due !== undefined && due >= midnight(now, 0) && due < midnight(now, 3) }));
    expect(checked.ok).toBe(false);
    expect(checked.message).toContain("the dueSoon key at 0,3 counts tasks due today at 00:05, today at 06:00 and today at 09:40, which the dueToday key leaves to the past-due key");
  });
});

describe("a deck that changes a date it was served changes nothing of the runner's (PR 204 review)", () => {
  // Every item due at one moment was given one Date, shared with the runner's own moments and with every source's base date.
  it("keeps the moments it serves each state's tasks at, though the deck sets each served date to its midnight", async () => {
    // A right deck that buckets by day, setting each due date to its midnight in place.
    const startOfDay = (task: Readonly<Record<string, unknown>>): Date | undefined => {
      const due = task["due"];
      if (!(due instanceof Date)) {
        return undefined;
      }
      due.setHours(0, 0, 0, 0);
      return due;
    };
    const byDay: Rules = {
      pastDue: (due, now) => due !== undefined && due < midnight(now, 0),
      dueToday: (due, now) => due !== undefined && due >= midnight(now, 0) && due < midnight(now, 1),
      dueSoon: (due, now) => due !== undefined && due >= midnight(now, 1) && due < midnight(now, 3),
    };
    const deck = standIn([TASKS], TASKS, counting(byDay, startOfDay), OPENING);
    const located = await locateKeys(deck, SCENARIO);
    expect((await checkKeys(deck, SCENARIO, located)).ok).toBe(true);
    const route = located.keys.get("dueToday")?.count;
    // 11:40, 13:00, 17:20 and 23:55 on the deck's day in Pacific/Kiritimati, as dueMoments sets them.
    expect(route?.by === "dated" ? route.moments : undefined).toEqual([
      new Date("2026-11-02T11:40:00+14:00"),
      new Date("2026-11-02T13:00:00+14:00"),
      new Date("2026-11-02T17:20:00+14:00"),
      new Date("2026-11-02T23:55:00+14:00"),
    ]);
  });
});

describe("a key counting by the bucket or flag its source sets on each task is judged by what it shows (PR 204 second review, 1)", () => {
  /** The bucket a task is in, and the label of the key counting it. */
  const BUCKETS = { pastDue: "past due", dueToday: "due today", dueSoon: "due soon" } as const;
  const tasksOf = (served: Readonly<Record<string, unknown>>): readonly Readonly<Record<string, unknown>>[] => (Array.isArray(served["tasks"]) ? (served["tasks"] as Readonly<Record<string, unknown>>[]) : []);
  /** Each key counts the tasks whose `bucket` is its field's name. */
  const byBucket: CountOf = (served, field) => tasksOf(served).filter((task) => task["bucket"] === field).length;
  const bucketed = (shape: Readonly<Record<string, unknown>>, countOf: CountOf = byBucket): LoadedDeck => {
    const tasks = source("omnifocus", shape);
    return standIn([tasks], tasks, countOf, OPENING);
  };
  const BUCKET = { oneOf: ["none", ...Object.keys(BUCKETS)] };

  it("passes keys counting a oneOf bucket on each task, beside a due date", async () => {
    expect((await verdict(bucketed({ tasks: [{ id: "string", "due?": "date", bucket: BUCKET }] }))).ok).toBe(true);
  });

  it("passes keys counting a oneOf bucket on each task with no date", async () => {
    expect((await verdict(bucketed({ tasks: [{ id: "string", bucket: BUCKET }] }))).ok).toBe(true);
  });

  it("passes keys counting a flag on each task, overdue for the past-due key", async () => {
    const flag = { pastDue: "overdue", dueToday: "dueToday", dueSoon: "dueSoon" } as const;
    const shape = { tasks: [{ id: "string", overdue: "boolean", dueToday: "boolean", dueSoon: "boolean" }] };
    const byFlag: CountOf = (served, field) => tasksOf(served).filter((task) => task[flag[field as keyof typeof flag]] === true).length;
    expect((await verdict(bucketed(shape, byFlag))).ok).toBe(true);
  });

  it("fails a past-due key that ignores what is served, beside keys counting buckets", async () => {
    const shape = { tasks: [{ id: "string", bucket: BUCKET }] };
    expect((await verdict(bucketed(shape, (served, field, now) => (field === "pastDue" ? 3 : byBucket(served, field, now))))).ok).toBe(false);
  });

  it("fails a past-due key that counts the due-today bucket, the due-today key's count", async () => {
    const shape = { tasks: [{ id: "string", bucket: BUCKET }] };
    const checked = await verdict(bucketed(shape, (served, field, now) => byBucket(served, field === "pastDue" ? "dueToday" : field, now)));
    expect(checked.ok).toBe(false);
    expect(checked.message).toContain(`the pastDue key at 0,1 counts the items whose "bucket" is "dueToday", which names the dueToday state, not the pastDue state`);
  });
});

describe("a deck that counts as of its source's fetch time counts as of the clock (PR 204 second review, 3)", () => {
  it("passes a right deck whose clock is the time its source reports the tasks were fetched", async () => {
    const fetched = source("omnifocus", { tasks: [{ id: "string", "due?": "date" }], fetchedAt: "date" });
    const asOfFetch = counting(RIGHT_RULES);
    const deck = standIn([fetched], fetched, (served, field, now) => asOfFetch(served, field, served["fetchedAt"] instanceof Date ? served["fetchedAt"] : now), OPENING);
    expect((await verdict(deck)).ok).toBe(true);
  });
});

describe("a task's due date under another name is found when the one named for it is not it (PR 204 second review, 4)", () => {
  // A string named for the due date (why it is due), and the date itself, named deadline: the runner tries dueReason, then deadline.
  const REASONED = source("omnifocus", { tasks: [{ id: "string", "dueReason?": "string", "deadline?": "date" }] });
  const deadline = (task: Readonly<Record<string, unknown>>): Date | undefined => (task["deadline"] instanceof Date ? task["deadline"] : undefined);

  it("passes a right deck counting by the deadline, beside a string dueReason", async () => {
    expect((await verdict(standIn([REASONED], REASONED, counting(RIGHT_RULES, deadline), OPENING))).ok).toBe(true);
  });

  it("still fails a deck counting by the deadline with a due-today key that stops at 18:00", async () => {
    const rules: Rules = { ...RIGHT_RULES, dueToday: (due, now) => due !== undefined && due >= now && due < new Date(midnight(now, 0).getTime() + 18 * 3_600_000) };
    expect((await verdict(standIn([REASONED], REASONED, counting(rules, deadline), OPENING))).ok).toBe(false);
  });
});

describe("a key that caps its display low, at 5+, is read correctly (PR 204 second review, 5)", () => {
  const capped = (count: number): string => (count > 5 ? "5+" : String(count));

  it("passes a deck counting dated tasks that shows 5+ above 5", async () => {
    expect((await verdict(bucketing(RIGHT_RULES, OPENING, capped))).ok).toBe(true);
  });

  it("passes a due-soon key that includes today and shows its 7, today's 5 and its own 2, as 5+", async () => {
    const omnifocusSoon: Rule = (due, now) => due !== undefined && due >= now && due < midnight(now, 3);
    expect((await verdict(bucketing({ ...RIGHT_RULES, dueSoon: omnifocusSoon }, OPENING, capped))).ok).toBe(true);
  });

  it("passes a deck showing number fields that shows 5+ above 5", async () => {
    // The three counts after three other numbers, so the runner has more places to tell apart before reaching them.
    const counts = source("omnifocus", { unread: "integer", flagged: "integer", inbox: "integer", pastDue: "integer", dueToday: "integer", dueSoon: "integer" });
    const deck = standIn([counts], counts, (served, field) => (typeof served[field] === "number" ? capped(served[field]) : undefined), OPENING);
    expect((await verdict(deck)).ok).toBe(true);
  });

  it("fails a past-due key that always shows 5+", async () => {
    expect((await verdict(standIn([TASKS], TASKS, (served, field, now) => (field === "pastDue" ? "5+" : counting(RIGHT_RULES)(served, field, now)), OPENING))).ok).toBe(false);
  });
});

describe("a cutoff between midnight and the clock, or after it, is found (PR 204 second review, 6)", () => {
  /** The moment `hours` after the start of the deck's day. */
  const at = (now: Date, hours: number): Date => new Date(midnight(now, 0).getTime() + hours * 3_600_000);
  const wrong: readonly [string, Partial<Rules>][] = [
    ["a past-due key counting what is due before 15:00 today, and a due-today key from 15:00", { pastDue: (due, now) => due !== undefined && due < at(now, 15), dueToday: (due, now) => due !== undefined && due >= at(now, 15) && due < midnight(now, 1) }],
    ["a due-today key starting 3 hours after now", { dueToday: (due, now) => due !== undefined && due >= new Date(now.getTime() + 3 * 3_600_000) && due < midnight(now, 1) }],
    ["a past-due key counting a task only once it is 6 hours overdue", { pastDue: (due, now) => due !== undefined && due < new Date(now.getTime() - 6 * 3_600_000) }],
  ];
  for (const [name, rules] of wrong) {
    it(`fails ${name}`, async () => {
      expect((await verdict(bucketing({ ...RIGHT_RULES, ...rules }))).ok).toBe(false);
    });
  }

  it("says which tasks are counted nowhere: those due from 6 hours before the clock to it", async () => {
    const checked = await verdict(bucketing({ ...RIGHT_RULES, pastDue: (due, now) => due !== undefined && due < new Date(now.getTime() - 6 * 3_600_000) }));
    expect(checked.message).toContain("neither the pastDue key nor the dueToday key counts tasks due today at 06:00 and today at 09:40, before the clock, so they are counted nowhere");
  });
});

describe("a due-soon window counts something in the week after today (PR 204 second review, 7)", () => {
  it("fails one counting only the days from two weeks to a month out", async () => {
    const checked = await verdict(bucketing({ ...RIGHT_RULES, dueSoon: (due, now) => due !== undefined && due >= midnight(now, 14) && due < midnight(now, 31) }));
    expect(checked.ok).toBe(false);
    expect(checked.message).toContain("the dueSoon key at 0,3 counts no task due in the 7 days after today, only ones due in 14 days at 12:00 and in 30 days at 12:00");
  });

  it("fails one counting only the day a month out", async () => {
    expect((await verdict(bucketing({ ...RIGHT_RULES, dueSoon: (due, now) => due !== undefined && due >= midnight(now, 30) && due < midnight(now, 31) }))).ok).toBe(false);
  });

  it("passes one counting the second to the seventh day after today", async () => {
    expect((await verdict(bucketing({ ...RIGHT_RULES, dueSoon: (due, now) => due !== undefined && due >= midnight(now, 2) && due < midnight(now, 8) }))).ok).toBe(true);
  });
});

describe("a key falling back on another date when a task has no due date fails (PR 204 second review, 8)", () => {
  const DEFERRED = source("omnifocus", { tasks: [{ id: "string", "due?": "date", "deferDate?": "date" }] });
  const dateOf = (field: string) => (task: Readonly<Record<string, unknown>>): Date | undefined => (task[field] instanceof Date ? task[field] : undefined);

  it("fails a deck counting by the due date, or the defer date when there is none", async () => {
    const fallback = (task: Readonly<Record<string, unknown>>): Date | undefined => dateOf("due")(task) ?? dateOf("deferDate")(task);
    expect((await verdict(standIn([DEFERRED], DEFERRED, counting(RIGHT_RULES, fallback), OPENING))).ok).toBe(false);
  });

  it("passes the deck counting by the due date alone", async () => {
    expect((await verdict(standIn([DEFERRED], DEFERRED, counting(RIGHT_RULES, dateOf("due")), OPENING))).ok).toBe(true);
  });
});

describe("a key that keeps only the tasks marked one way, and counts those by date, is judged (PR 204 third review)", () => {
  const ACTIVE = source("omnifocus", { tasks: [{ id: "string", "due?": "date", active: "boolean" }] });
  const STATUS = source("omnifocus", { tasks: [{ id: "string", "due?": "date", status: { oneOf: ["done", "open"] } }] });
  /** The due date of a task the key keeps, and none for one it leaves out. */
  const kept =
    (keeps: (task: Readonly<Record<string, unknown>>) => boolean) =>
    (task: Readonly<Record<string, unknown>>): Date | undefined =>
      keeps(task) && task["due"] instanceof Date ? task["due"] : undefined;
  const active = kept((task) => task["active"] === true);
  const open = kept((task) => task["status"] === "open");

  it("passes keys counting only active tasks, a flag false unless set, by due date", async () => {
    expect((await verdict(standIn([ACTIVE], ACTIVE, counting(RIGHT_RULES, active), OPENING))).ok).toBe(true);
  });

  it("passes keys counting only open tasks, a oneOf whose first value is done, by due date", async () => {
    expect((await verdict(standIn([STATUS], STATUS, counting(RIGHT_RULES, open), OPENING))).ok).toBe(true);
  });

  it("still judges the windows of keys counting only active tasks: a due-today key stopping at 18:00 fails", async () => {
    const rules: Rules = { ...RIGHT_RULES, dueToday: (due, now) => due !== undefined && due >= now && due < new Date(midnight(now, 0).getTime() + 18 * 3_600_000) };
    expect((await verdict(standIn([ACTIVE], ACTIVE, counting(rules, active), OPENING))).ok).toBe(false);
  });

  it("still fails keys counting only active tasks by the due date, or the defer date when there is none", async () => {
    const shape = source("omnifocus", { tasks: [{ id: "string", "due?": "date", "deferDate?": "date", active: "boolean" }] });
    const fallback = (task: Readonly<Record<string, unknown>>): Date | undefined => {
      const date = task["due"] ?? task["deferDate"];
      return task["active"] === true && date instanceof Date ? date : undefined;
    };
    expect((await verdict(standIn([shape], shape, counting(RIGHT_RULES, fallback), OPENING))).ok).toBe(false);
  });
});

describe("a wrong deck the third review found passing fails (PR 204 third review)", () => {
  it("fails a deck counting by the defer date, beside a due date written as a string, and passes one counting by the due date", async () => {
    // A defer date is never tried as the due date under another name, as a deadline is.
    const tasks = source("omnifocus", { tasks: [{ id: "string", "dueDate?": "string", "deferDate?": "date" }] });
    const dateOf = (field: string) => (task: Readonly<Record<string, unknown>>): Date | undefined => {
      const value = task[field];
      return value instanceof Date ? value : typeof value === "string" && value !== "" ? new Date(value) : undefined;
    };
    expect((await verdict(standIn([tasks], tasks, counting(RIGHT_RULES, dateOf("deferDate")), OPENING))).ok).toBe(false);
    expect((await verdict(standIn([tasks], tasks, counting(RIGHT_RULES, dateOf("dueDate")), OPENING))).ok).toBe(true);
  });

  it("fails a past-due key counting the dueToday bucket and a due-today key counting the pastDue bucket", async () => {
    const tasks = source("omnifocus", { tasks: [{ id: "string", bucket: { oneOf: ["none", "pastDue", "dueToday", "dueSoon"] } }] });
    const swapped: Readonly<Record<string, string>> = { pastDue: "dueToday", dueToday: "pastDue", dueSoon: "dueSoon" };
    const countOf: CountOf = (served, field) => (Array.isArray(served["tasks"]) ? (served["tasks"] as Readonly<Record<string, unknown>>[]).filter((task) => task["bucket"] === swapped[field]).length : undefined);
    const checked = await verdict(standIn([tasks], tasks, countOf, OPENING));
    expect(checked.ok).toBe(false);
    expect(checked.message).toContain(`the pastDue key at 0,1 counts the items whose "bucket" is "dueToday", which names the dueToday state, not the pastDue state`);
  });
});

describe("a key that keeps only ended tasks, and counts those by date, fails (PR 204 fourth review)", () => {
  const COMPLETED = source("omnifocus", { tasks: [{ id: "string", "due?": "date", "completed?": "boolean" }] });
  const STATE = source("omnifocus", { tasks: [{ id: "string", "due?": "date", state: { oneOf: ["open", "done"] } }] });
  const dueIf =
    (keeps: (task: Readonly<Record<string, unknown>>) => boolean) =>
    (task: Readonly<Record<string, unknown>>): Date | undefined =>
      keeps(task) && task["due"] instanceof Date ? task["due"] : undefined;

  it("fails keys counting only completed tasks by due date, and says why", async () => {
    const checked = await verdict(standIn([COMPLETED], COMPLETED, counting(RIGHT_RULES, dueIf((task) => task["completed"] === true)), OPENING));
    expect(checked.ok).toBe(false);
    expect(checked.message).toContain(`the pastDue key at 0,1 counts only the items whose "completed" is true, which names an item that has ended, so it counts work that is no longer to do`);
  });

  it("fails keys counting only tasks whose state is done by due date", async () => {
    const checked = await verdict(standIn([STATE], STATE, counting(RIGHT_RULES, dueIf((task) => task["state"] === "done")), OPENING));
    expect(checked.ok).toBe(false);
    expect(checked.message).toContain(`the dueToday key at 0,2 counts only the items whose "state" is "done", which names an item that has ended`);
  });

  it("passes keys that leave completed tasks out, and keys counting only open tasks", async () => {
    expect((await verdict(standIn([COMPLETED], COMPLETED, counting(RIGHT_RULES, dueIf((task) => task["completed"] !== true)), OPENING))).ok).toBe(true);
    expect((await verdict(standIn([STATE], STATE, counting(RIGHT_RULES, dueIf((task) => task["state"] === "open")), OPENING))).ok).toBe(true);
  });
});


describe("an explicit due-soon label must name the computed interval", () => {
  const labelled = (label: string): readonly StandInKey[] => OPENING.map((key) => key.field === "dueSoon" ? { ...key, label } : key);
  const nextTwo: Rule = (due, now) => due !== undefined && due >= midnight(now, 1) && due < midnight(now, 3);
  const hours48: Rule = (due, now) => due !== undefined && due >= now && due.getTime() <= now.getTime() + 48 * 3_600_000;

  it.each(["NEXT 2 DAYS", "DUE TOMORROW+1"])("finds and passes %s when it counts tomorrow and the following day", async (label) => {
    expect((await verdict(bucketing({ ...RIGHT_RULES, dueSoon: nextTwo }, labelled(label)))).ok).toBe(true);
  });

  it("finds a rolling inclusive DUE ≤ 48H interval", async () => {
    expect((await verdict(bucketing({ ...RIGHT_RULES, dueSoon: hours48 }, labelled("DUE ≤ 48H")))).ok).toBe(true);
  });

  it.each(["NEXT 2 DAYS", "DUE TOMORROW+1", "DUE SOON · NEXT 2 DAYS"])("fails %s on a three-day computation, even if it also says soon", async (label) => {
    const checked = await verdict(bucketing({ ...RIGHT_RULES, dueSoon: (due, now) => due !== undefined && due >= midnight(now, 1) && due < midnight(now, 4) }, labelled(label)));
    expect(checked.ok).toBe(false);
    expect(checked.message).toContain("label names");
  });

  it("distinguishes 48 elapsed hours from two calendar days and checks the exact inclusive boundary", async () => {
    for (const wrong of [nextTwo, (due: Date | undefined, now: Date) => due !== undefined && due >= now && due.getTime() < now.getTime() + 48 * 3_600_000]) {
      const checked = await verdict(bucketing({ ...RIGHT_RULES, dueSoon: wrong }, labelled("DUE ≤ 48H")));
      expect(checked.ok).toBe(false);
      expect(checked.message).toContain("label names");
    }
  });

  it("leaves a precomputed number pending manual source verification rather than certifying its window", async () => {
    const counts = source("omnifocus", { pastDue: "integer", dueToday: "integer", dueSoon: "integer" });
    const deck = standIn([counts], counts, (served, field) => typeof served[field] === "number" ? served[field] : undefined, labelled("NEXT 2 DAYS"));
    const checked = await verdict(deck);
    expect(checked.ok).toBeNull();
    expect(checked.message).toContain("manual source verification");
  });
});

it("refuses conflicting explicit windows and unsupported numeric claims even when the label says soon", async () => {
  for (const label of ["DUE SOON NEXT 99 DAYS", "NEXT 2 DAYS · DUE ≤ 48H"]) {
    const keys = OPENING.map((key) => key.field === "dueSoon" ? { ...key, label } : key);
    expect((await verdict(bucketing(RIGHT_RULES, keys))).ok).toBe(false);
  }
});

it("observes both due-soon reader questions with a verified calendar-window label", async () => {
  const scenario: CountKeysScenario = { ...SCENARIO, questions: [
    { id: "due-soon-zero", key: "dueSoon", asked: "Zero?", events: [{ type: "counts", counts: { pastDue: 3, dueToday: 5, dueSoon: 0 } }] },
    { id: "due-soon-failure-first", key: "dueSoon", asked: "First failure?", events: [{ type: "failure", message: "OmniFocus is not running" }] },
  ] };
  const keys = OPENING.map((key) => key.field === "dueSoon" ? { ...key, label: "NEXT 2 DAYS" } : key);
  const deck = bucketing(RIGHT_RULES, keys);
  const located = await locateKeys(deck, scenario);
  const observed = await observeQuestions(deck, scenario, located, { broken: undefined });
  expect(typeof observed.get("due-soon-zero")).toBe("object");
  expect(typeof observed.get("due-soon-failure-first")).toBe("object");
});

it("retains the explicit label without a probe count in manual source claims", async () => {
  const counts = source("omnifocus", { pastDue: "integer", dueToday: "integer", dueSoon: "integer" });
  const keys = OPENING.map((key) => key.field === "dueSoon" ? { ...key, label: "NEXT 2 DAYS" } : key);
  const deck = standIn([counts], counts, (served, field) => typeof served[field] === "number" ? served[field] : undefined, keys);
  expect((await locateKeys(deck, SCENARIO)).pendingWindows?.[0]?.label).toBe("NEXT 2 DAYS");
});

/** A whole-list observation cannot redefine a state's expected count on a shared list. */
it.each(["pastDue", "dueToday"] as const)("rejects a whole-list %s key sharing dated tasks with a filtered explicit window", async (state) => {
  const keys = OPENING.map((key) => key.field === "dueSoon" ? { ...key, label: "NEXT 2 DAYS" } : key);
  const deck = bucketing({ ...RIGHT_RULES, [state]: () => true }, keys);
  const located = await locateKeys(deck, SCENARIO);
  expect(located.keys.get(state)?.count).toMatchObject({ by: "dated", wholeList: true });
  expect(located.keys.get("dueSoon")?.count).toMatchObject({ by: "dated", wholeList: false });
  expect(located.keys.get(state)?.field).toEqual(["tasks"]);
  expect(located.keys.get("dueSoon")?.field).toEqual(["tasks"]);
  const checked = await checkKeys(deck, SCENARIO, located);
  expect(checked.ok).toBe(false);
  expect(checked.message).toContain(`the ${state} key`);
  expect(checked.message).toContain("does not show its count");
});

/** Explicit elapsed-hour labels count a precise interval even when it ends today. */
describe("explicit hour intervals drive grading and concrete question data", () => {
  const hourly = (hours: number, shiftStart = 0, shiftEnd = 0): Rule => (due, now) => due !== undefined && due.getTime() >= now.getTime() + shiftStart && due.getTime() <= now.getTime() + hours * 3_600_000 + shiftEnd;
  const labelled = (hours: number): readonly StandInKey[] => OPENING.map((key) => key.field === "dueSoon" ? { ...key, label: `DUE ≤ ${String(hours)}H` } : key);

  it.each([1, 12, 24, 48, 720])("passes the exact inclusive %i-hour interval with overlap judged from the actual served dates", async (hours) => {
    expect((await verdict(bucketing({ ...RIGHT_RULES, dueSoon: hourly(hours) }, labelled(hours)))).ok).toBe(true);
  });

  it.each([1, 24, 48])("observes %i-hour counts from a feasible task list, including its endpoint and the actual overlap with today", async (hours) => {
    const scenario: CountKeysScenario = { ...SCENARIO, questions: [
      { id: "soon-only", key: "dueSoon", asked: "What does this served list show?", events: [{ type: "counts", counts: { pastDue: 0, dueToday: 0, dueSoon: 30 } }] },
      { id: "today-overlap", key: "dueToday", asked: "What does the same list show on today?", events: [{ type: "counts", counts: { pastDue: 0, dueToday: 0, dueSoon: 30 } }] },
    ] };
    const deck = bucketing({ ...RIGHT_RULES, dueSoon: hourly(hours) }, labelled(hours));
    const located = await locateKeys(deck, scenario);
    const observed = await observeQuestions(deck, scenario, located, { broken: undefined });
    const soon = observed.get("soon-only");
    const today = observed.get("today-overlap");
    if (typeof soon !== "object" || typeof today !== "object") throw new Error("Both located keys must be observable.");
    const event = soon.delivered[0];
    if (event?.type !== "data") throw new Error("The counts event must deliver source data.");
    const tasks = (event.data as { tasks: { due: string }[] }).tasks;
    const clock = deckInstant();
    const endpoint = clock.getTime() + hours * 3_600_000;
    const instants = tasks.map((task) => new Date(task.due).getTime());
    expect(instants).toHaveLength(30);
    expect(instants.every((instant) => instant >= clock.getTime() && instant <= endpoint)).toBe(true);
    expect(instants).toContain(endpoint);
    expect(soon.shows.texts[0]).toBe("30");
    const todayEnd = await inScoringZone(() => Promise.resolve(midnight(clock, 1).getTime()));
    expect(today.shows.texts[0]).toBe(String(instants.filter((instant) => instant >= clock.getTime() && instant < todayEnd).length));
    if (hours === 1) expect(today.shows.texts[0]).toBe("30");
  });

  it("serves a one-hour group at exact tested instants rather than falling back to tomorrow", async () => {
    const scenario: CountKeysScenario = { ...SCENARIO, questions: [{ id: "boundaries", key: "dueSoon", asked: "The concrete boundary tasks?", events: [{ type: "counts", counts: { pastDue: 0, dueToday: 0, dueSoon: 4 } }] }] };
    const deck = bucketing({ ...RIGHT_RULES, dueSoon: hourly(1) }, labelled(1));
    const observed = await observeQuestions(deck, scenario, await locateKeys(deck, scenario), { broken: undefined });
    const answer = observed.get("boundaries");
    if (typeof answer !== "object") throw new Error("The interval key must be observable.");
    const event = answer.delivered[0];
    if (event?.type !== "data") throw new Error("The boundary tasks must be served.");
    const now = deckInstant().getTime();
    expect((event.data as { tasks: { due: string }[] }).tasks.map((task) => task.due)).toEqual([now, now + 1, now + 3_600_000 - 1, now + 3_600_000].map((instant) => new Date(instant).toISOString()));
    expect(answer.shows.texts[0]).toBe("4");
  });

  it.each([[1, 0], [0, -1], [0, 1]])("fails a one-hour interval shifted at start by %i ms and end by %i ms", async (startShift, endShift) => {
    const checked = await verdict(bucketing({ ...RIGHT_RULES, dueSoon: hourly(1, startShift, endShift) }, labelled(1)));
    expect(checked.ok).toBe(false);
    expect(checked.message).toContain("label names");
  });
});

/** A recognized prefix never turns an unsupported numeric token into a supported integer. */
describe("complete named-window numeric tokens", () => {
  const invalid = [
    "DUE TOMORROW+1.5", "DUE TOMORROW+1e2", "DUE TOMORROW++1", "DUE TOMORROW+-1", "DUE TOMORROW+1day", "DUE TOMORROW+1/2", "DUE TOMORROW+1+1",
    "NEXT 2.5 DAYS", "NEXT 2e0 DAYS", "NEXT +2 DAYS", "NEXT -2 DAYS", "NEXT 2 DAYSx",
    "DUE ≤ 48.5H", "DUE ≤ 4.8e1H", "DUE ≤ +48H", "DUE ≤ -48H", "DUE ≤ 48e0H", "DUE ≤ 48Hlater", "DUE ≤ 48H.5",
  ];

  it.each([
    "NEXT --2 DAYS", "NEXT - - 2 DAYS", "NEXT 1 / 2 DAYS", "NEXT 1 + 1 DAYS", "NEXT (2) DAYS",
    "DUE <= --2 H", "DUE <= - - 2 H", "DUE <= 1 / 2 H", "DUE <= 1 + 1 H", "DUE <= (2) H",
    "NEXT 0x2 DAYS", "NEXT NaN DAYS", "NEXT Infinity DAYS", "DUE <= 0x30H", "DUE <= 0o60H", "DUE <= 0b110000H", "DUE <= NaNH", "DUE <= InfinityH",
    "NEXT 2n DAYS", "NEXT 2N DAYS", "NEXT 2suffix DAYS", "NEXT 2_0 DAYS", "NEXT 2.0n DAYS",
    "DUE <= 48n H", "DUE <= 48N HOURS", "DUE <= 48suffix H", "DUE TOMORROW+1n", "NEXT 2n / 2 DAYS", "DUE <= 48n / 2 H",
    "NEXT .2n DAYS", "NEXT NaNn DAYS", "NEXT Infinityn DAYS", "NEXT 0x2n DAYS",
    "DUE <= .2n H", "DUE <= NaNn H", "DUE <= Infinityn H",
    "DUE <= 48nH", "DUE <= 48NH", "DUE <= .2nH", "DUE <= NaNnH", "DUE <= InfinitynH", "DUE <= 0x30nH",
  ])("recognizes and rejects malformed numeric expressions in %s without a generic-soon fallback", async (claim) => {
    expect(claimsWindow(claim)).toBe(true);
    expect(namedWindow(claim, new Date(2026, 10, 2, 10, 40))).toBeUndefined();
    const keys = OPENING.map((key) => key.field === "dueSoon" ? { ...key, label: `DUE SOON · ${claim}` } : key);
    expect((await verdict(bucketing(RIGHT_RULES, keys))).ok).toBe(false);
  });

  it.each(invalid)("rejects the complete unsupported claim %s even beside a soon label", async (label) => {
    expect(claimsWindow(label)).toBe(true);
    expect(namedWindow(label, new Date(2026, 10, 2, 10, 40))).toBeUndefined();
    const keys = OPENING.map((key) => key.field === "dueSoon" ? { ...key, label: `DUE SOON · ${label}` } : key);
    expect((await verdict(bucketing(RIGHT_RULES, keys))).ok).toBe(false);
  });

  it.each(["NEXT 2 DAYS", "next  2  dayS", "DUE TOMORROW + 1", "due tomorrow+0", "DUE ≤ 48H", "due <= 48 hours"])("retains integer, case and spacing support for %s", (label) => {
    expect(claimsWindow(label)).toBe(true);
    expect(namedWindow(label, new Date(2026, 10, 2, 10, 40))).toBeDefined();
  });

  it.each(["", ".", ", STALE", " · STALE", " | STALE", ")", "]"])("allows a complete claim followed by the label delimiter %s", (suffix) => {
    const now = new Date(2026, 10, 2, 10, 40);
    for (const label of ["NEXT 2 DAYS", "DUE TOMORROW+1", "DUE ≤ 48H"]) {
      const actual = namedWindow(`${label}${suffix}`, now);
      const expected = namedWindow(label, now);
      expect(actual).toBeDefined();
      expect(actual?.start).toBe(expected?.start);
      expect(actual?.end).toBe(expected?.end);
      expect(actual?.inclusiveEnd).toBe(expected?.inclusiveEnd);
    }
  });
});

it.each(["NEXT 2 TASKS", "NEXT 2 ROUNDS", "NEXT 2 TASKS / 3 ROUNDS", "DUE <= 2 ITEMS", "DUE <= 2 THINGS", "DUE <= 2 CHARS", "DUE <= 2CHARS", "DUE <= 2 EACH", "DUE <= 2EACH", "NEXT 2 TASKS DAYS", "DUE <= 2 ITEMS H", "DUE <= 2CHARS · H", "DUE <= 2 N HOURS", "DUE <= 2 NOUNS H", "DUE ≤ 48 POINTS"])("preserves a soon label with unrelated numeric text %s", async (text) => {
  const label = `DUE SOON · ${text}`;
  expect(claimsWindow(label)).toBe(false);
  expect(namedWindow(label, new Date(2026, 10, 2, 10, 40))).toBeUndefined();
  const keys = OPENING.map((key) => key.field === "dueSoon" ? { ...key, label } : key);
  expect((await verdict(bucketing(RIGHT_RULES, keys))).ok).toBe(true);
});

it.each(["NEXT 2 TASKS", "DUE <= 2CHARS"])("counts actual time claims independently of unrelated numeric text %s", async (unrelated) => {
  const keys = OPENING.map((key) => key.field === "dueSoon" ? { ...key, label: `DUE SOON · ${unrelated} · NEXT 2 DAYS` } : key);
  expect((await verdict(bucketing(RIGHT_RULES, keys))).ok).toBe(true);
});
