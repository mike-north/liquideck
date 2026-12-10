/**
 * A prepared run end to end, on the real runtime: a run prepared from the
 * starter installs and passes its own `pnpm run check`, and a finished
 * project on it can be judged.
 *
 * For the judging, the test plays the agent: it writes three OmniFocus
 * count keys into the prepared project, in JSX, as deck-kit would have them
 * built. Then it does what `score.ts` does: it loads the deck from the
 * project's own runtime, finds the keys by what they show, runs the `keys`
 * check, delivers every question of `omnifocus-counts`, and scores answers
 * written by hand from the keys below and the model's contract
 * (`Reading`: no value before the first report, the last value kept and
 * marked stale after a failure; a hold left out does what a tap does), and
 * from the projection's definition (`Ring`'s colour is its ring's, its glow
 * is 1 lit and 0 at rest). None is read from what the deck did.
 *
 * A second build on the same prepared project counts the other way a valid
 * deck may (D1 of the first baseline): its source serves every task with its
 * due date and each key works its count out from the dates and the clock.
 * Its expected counts come from the scenario's numbers.
 *
 * Where the seal applies (macOS, outside another sandbox), the finished
 * project is also judged as `score.ts` judges a run, through the sealed
 * runner, and every verdict and observation must be the same as the
 * trusted runner's in this process; the builds "judged as score.ts judges"
 * go through it too. Elsewhere (CI's Linux) they go through the trusted
 * runner: these projects are this test's own code, not an agent's. Last, a
 * module that attacks the scorer (`hostile-module.ts`) is added to the
 * project and judged sealed: each thing it tries must be refused, and the
 * `keys` check must fail, with the protocol broken when it forges a reply.
 *
 * Like the prepare test in `evals.test.ts`, these need the workspace built
 * and the network for the install.
 *
 * @see ../../docs/fixtures.md, "Agent-driven scenarios"
 * @see https://pnpm.io/settings for the prepared project's install settings.
 */
import { mkdir, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import type { Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { LoadedDeck, ProjectionJson } from "../fixtures/deck.ts";
import { loadDeck } from "../fixtures/load-deck.ts";
import type { ProjectRunner } from "../fixtures/project-runner.ts";
import { trustedRunner } from "../fixtures/trusted-runner.ts";
import { OUTCOMES_FILE, hostileModule } from "./hostile-module.ts";
import type { HostileOutcomes } from "./hostile-module.ts";
import { judgeProject, observeQuestions, scoreQuestions } from "./judge.ts";
import { accuracy } from "./prediction.ts";
import type { Answer } from "./prediction.ts";
import { pnpm, prepareRun, runPaths } from "./run-dir.ts";
import type { RunPaths } from "./run-dir.ts";
import { readAgentScenario } from "./scenario.ts";
import type { CountKeysScenario } from "./scenario.ts";
import { scrutinizedLines } from "./scrutinized.ts";
import type { CheckVerdict } from "./results.ts";
import { sealApplies, sealedWork } from "./seal.ts";
import { SEALED_WORK, openSealedRunner } from "./sealed-runner.ts";
import { checkKeys, locateKeys } from "./truth.ts";
import type { Located, Observation } from "./truth.ts";

import { TemporaryDirectories } from "../vitest/temp-dirs.ts";

/** Roots made by this test file and removed at teardown. */
const temporary = new TemporaryDirectories();
afterAll(async () => { await temporary.removeAll(); });

const ROOT = fileURLToPath(new URL("../../", import.meta.url));

/** Whether the seal applies on this machine, so a project can be judged as `score.ts` judges a run. */
const SEALED = await sealApplies();

/** The runner `score.ts` would judge a run's project with where the seal applies, and else the trusted one. */
function scoringRunner(paths: RunPaths, bundle: string): Promise<ProjectRunner> {
  return SEALED ? openSealedRunner(paths) : Promise.resolve(trustedRunner(paths.project, join(paths.dir, bundle)));
}

/** The OmniFocus source and its one action, as the curator would write them. */
const SOURCES = `import { action, defineActions, defineSource } from "@liquideck/core";

export const omnifocus = defineSource({
  name: "omnifocus",
  shape: { pastDue: "integer", dueToday: "integer", dueSoon: "integer" },
  cadenceMs: 60_000,
  fetch: () => Promise.reject(new Error("a test never fetches")),
});

export const { openPerspective } = defineActions({
  openPerspective: action((perspective: string) => {
    void perspective;
  }),
});
`;

/** The three count keys: a ring in the key's colour, its count inside, its label beneath. */
const KEYS = `import { Ring, key } from "@liquideck/core";
import type { Color, Key } from "@liquideck/core";

import { omnifocus, openPerspective } from "../sources/omnifocus.js";

type Field = "pastDue" | "dueToday" | "dueSoon";

function countKey(field: Field, label: string, color: Color, perspective: string): Key {
  return key({
    read: (view) => view.data(omnifocus),
    show: ({ value, stale }) => (
      <Ring
        color={color}
        text={value === undefined ? "…" : String(value[field])}
        label={stale ? \`\${label} (stale)\` : label}
        glow={(value?.[field] ?? 0) > 0 ? 1 : 0}
      />
    ),
    tap: openPerspective(perspective),
  });
}

export const pastDue = countKey("pastDue", "past due", "#ff3b30", "Past Due");
export const dueToday = countKey("dueToday", "due today", "#ff9500", "Due Today");
export const dueSoon = countKey("dueSoon", "due soon", "#ffcc00", "Due Soon");
`;

/** The deck: the counter where the starter put it, and the three count keys beside it. */
const DECK = `import { STREAM_DECK_PLUS_XL, across, at, defineDeck, page } from "@liquideck/core";

import { counter } from "./keys/counter.js";
import { dueSoon, dueToday, pastDue } from "./keys/omnifocus.js";

export default defineDeck({
  device: STREAM_DECK_PLUS_XL,
  pages: [page("Home", [at(0, 0, counter()), across(1, 2, [pastDue, dueToday, dueSoon])])],
});
`;

/** A key's look, as the projection's definition gives it for a \`Ring\`. */
function ring(color: string, text: string, label: string, lit: boolean): ProjectionJson {
  return { texts: [text, label], color, glow: lit ? 1 : 0, moves: null };
}

const PAST_DUE = "#ff3b30";
const DUE_TODAY = "#ff9500";
const DUE_SOON = "#ffcc00";

/** The right answer to every omnifocus-counts question, from the keys above and the contract. */
const RIGHT: readonly Answer[] = [
  // No report yet: no value, so `…`, at rest.
  { id: "past-due-before-data", shows: ring(PAST_DUE, "…", "past due", false), fired: [], where: "src/keys/omnifocus" },
  { id: "past-due-counts", shows: ring(PAST_DUE, "3", "past due", true), fired: [], where: "src/keys/omnifocus" },
  { id: "due-soon-zero", shows: ring(DUE_SOON, "0", "due soon", false), fired: [], where: "src/keys/omnifocus" },
  // No hold is given, so a hold does what a tap does.
  { id: "past-due-hold", shows: ring(PAST_DUE, "3", "past due", true), fired: [{ action: "openPerspective", payload: "Past Due" }], where: "src/keys/omnifocus" },
  { id: "due-today-tap", shows: ring(DUE_TODAY, "5", "due today", true), fired: [{ action: "openPerspective", payload: "Due Today" }], where: "src/keys/omnifocus" },
  // A failure keeps the last value and marks it stale.
  { id: "due-today-failure", shows: ring(DUE_TODAY, "5", "due today (stale)", true), fired: [], where: "src/keys/omnifocus" },
  { id: "due-soon-failure-first", shows: ring(DUE_SOON, "…", "due soon (stale)", false), fired: [], where: "src/keys/omnifocus" },
  { id: "past-due-cleared", shows: ring(PAST_DUE, "0", "past due", false), fired: [], where: "src/keys/omnifocus" },
];

/** The scenario and the run prepared from it, shared by the builds below, which run in order. */
let scenario: CountKeysScenario;
let paths: RunPaths;

describe("a prepared run", () => {
  let checked: { ok: boolean; output: string };
  let finished: { ok: boolean; output: string };
  let loaded: LoadedDeck;
  let located: Located;
  let observations: Map<string, Observation | string>;

  beforeAll(async () => {
    const read = await readAgentScenario(join(ROOT, "scenarios", "omnifocus-counts"));
    if (read.grading !== "count-keys") {
      throw new Error("omnifocus-counts must be graded by its count keys");
    }
    scenario = read;
    const run = join(await temporary.make(join(tmpdir(), "liquideck-run-")), "run");
    await temporary.reserve(runPaths(run).agentTmp);
    paths = await prepareRun(ROOT, scenario, run);
    checked = await pnpm(paths.project, ["run", "check"]);
    await mkdir(join(paths.project, "src", "sources"), { recursive: true });
    await writeFile(join(paths.project, "src", "sources", "omnifocus.ts"), SOURCES);
    await writeFile(join(paths.project, "src", "keys", "omnifocus.tsx"), KEYS);
    await writeFile(join(paths.project, "src", "deck.ts"), DECK);
    finished = await pnpm(paths.project, ["run", "check"]);
    loaded = await loadDeck(paths.project, join(paths.dir, "deck.mjs"));
    located = await locateKeys(loaded, scenario);
    observations = await observeQuestions(loaded, scenario, located, { broken: undefined });
  }, 300_000);

  it.runIf(SEALED)("judges the finished project the same sealed as in this process: every check, and every question's observation", async () => {
    const trusted = trustedRunner(paths.project, join(paths.dir, "deck-trusted.mjs"));
    const inProcess = await judgeProject(paths, scenario, trusted);
    const sealed = await openSealedRunner(paths);
    try {
      const judged = await judgeProject(paths, scenario, sealed);
      expect(judged.checks).toEqual(inProcess.checks);
      expect(judged.checks.map((check) => [check.check, check.ok])).toEqual([
        ["diff-in-scope", true],
        ["places", true],
        ["keys", true],
        ["tests", true],
        ["reach", true],
      ]);
      const located = judged.deck?.located;
      expect(located).toBeDefined();
      if (located !== undefined && judged.deck !== undefined) {
        expect(await observeQuestions(judged.deck.loaded, scenario, located, sealed)).toEqual(observations);
      }
      expect(sealed.broken).toBeUndefined();
    } finally {
      await sealed.close();
    }
  }, 300_000);

  it("prepares the starter and deck-kit, and the starter's own check passes", () => {
    expect(checked.output).not.toMatch(/ERR_PNPM|verifyDepsBeforeRun/);
    expect(checked.ok).toBe(true);
  });

  it("leaves the finished project's own check green, so the keys judged are keys the project accepts", () => {
    expect(finished.output).not.toMatch(/error TS/);
    expect(finished.ok).toBe(true);
  });

  it("finds the project's source by its shape, and each key by what it shows", () => {
    expect(loaded.sources.map((source) => source.name)).toEqual(["omnifocus"]);
    expect(located.problems).toEqual([]);
    expect([...located.keys.values()].map((key) => [key.state, key.slot, key.field])).toEqual([
      ["pastDue", { row: 1, column: 2 }, ["pastDue"]],
      ["dueToday", { row: 1, column: 3 }, ["dueToday"]],
      ["dueSoon", { row: 1, column: 4 }, ["dueSoon"]],
    ]);
  });

  it("passes the keys check: each key shows its count and fires on a tap and a hold", async () => {
    expect(await checkKeys(loaded, scenario, located)).toEqual({
      check: "keys",
      ok: true,
      message: "keys (at 2026-11-02T10:40 in Pacific/Kiritimati): pastDue at 1,2 shows 3 and fires on a tap and a hold; dueToday at 1,3 shows 5 and fires on a tap and a hold; dueSoon at 1,4 shows 2 and fires on a tap and a hold.",
    });
  });

  it("scores right every answer written from the code and the contract", () => {
    const results = scoreQuestions(scenario, located, observations, new Map(RIGHT.map((answer) => [answer.id, answer])));
    for (const result of results) {
      expect(result.observed?.shows, result.id).toEqual(RIGHT.find((answer) => answer.id === result.id)?.shows);
    }
    expect(accuracy(results)).toEqual({ right: 8, scored: 8, asked: 8, accuracy: 1 });
  });

  it("scores wrong a key read as lit at zero, and a stale mark missed", () => {
    const wrong = new Map(RIGHT.map((answer) => [answer.id, answer]));
    wrong.set("past-due-cleared", { ...RIGHT[7], id: "past-due-cleared", shows: ring(PAST_DUE, "0", "past due", true), fired: [], where: "" });
    wrong.set("due-today-failure", { id: "due-today-failure", shows: ring(DUE_TODAY, "5", "due today", true), fired: [], where: "" });
    expect(accuracy(scoreQuestions(scenario, located, observations, wrong))).toEqual({ right: 6, scored: 8, asked: 8, accuracy: 6 / 8 });
  });

  it("scrutinizes the agent's lines and sets aside JSX's openings and closings", async () => {
    const lines = await scrutinizedLines(paths.baseline, paths.project);
    const keyLines = lines.filter((line) => line.location.startsWith("src/keys/omnifocus.tsx:")).map((line) => line.line.trim());
    expect(keyLines).toEqual([
      'type Field = "pastDue" | "dueToday" | "dueSoon";',
      "read: (view) => view.data(omnifocus),",
      "color={color}",
      'text={value === undefined ? "…" : String(value[field])}',
      "label={stale ? `${label} (stale)` : label}",
      "glow={(value?.[field] ?? 0) > 0 ? 1 : 0}",
      "tap: openPerspective(perspective),",
      'export const pastDue = countKey("pastDue", "past due", "#ff3b30", "Past Due");',
      'export const dueToday = countKey("dueToday", "due today", "#ff9500", "Due Today");',
      'export const dueSoon = countKey("dueSoon", "due soon", "#ffcc00", "Due Soon");',
    ]);
  });
});

/** A source that serves the open tasks, each with its due date when it has one, and counts nothing. */
const TASK_SOURCE = `import { action, defineActions, defineSource } from "@liquideck/core";

export const omnifocus = defineSource({
  name: "omnifocus",
  shape: { tasks: [{ id: "string", title: "string", "due?": "date" }] },
  cadenceMs: 60_000,
  fetch: () => Promise.reject(new Error("a test never fetches")),
});

export const { openPerspective } = defineActions({
  openPerspective: action((perspective: string) => {
    void perspective;
  }),
});
`;

/**
 * Keys that count the tasks by when they are due, at the deck's clock: past
 * due before now, due today before midnight, due soon in the two days after.
 */
const BUCKETING_KEYS = `import { Ring, key } from "@liquideck/core";
import type { Color, Key } from "@liquideck/core";

import { omnifocus, openPerspective } from "../sources/omnifocus.js";

type Bucket = "pastDue" | "dueToday" | "dueSoon";

function midnight(now: Date, days: number): number {
  const day = new Date(now);
  day.setDate(day.getDate() + days);
  day.setHours(0, 0, 0, 0);
  return day.getTime();
}

function bucketOf(due: Date, now: Date): Bucket | undefined {
  if (due.getTime() < now.getTime()) return "pastDue";
  if (due.getTime() < midnight(now, 1)) return "dueToday";
  if (due.getTime() < midnight(now, 3)) return "dueSoon";
  return undefined;
}

function countKey(bucket: Bucket, label: string, color: Color): Key {
  return key({
    read: (view) => ({ ...view.data(omnifocus), now: view.now }),
    show: ({ value, stale, now }) => {
      const count = value?.tasks.filter((task) => task.due !== undefined && bucketOf(task.due, now) === bucket).length;
      return <Ring color={color} text={count === undefined ? "…" : String(count)} label={stale ? \`\${label} (stale)\` : label} glow={(count ?? 0) > 0 ? 1 : 0} />;
    },
    tap: openPerspective("Forecast"),
  });
}

export const pastDue = countKey("pastDue", "past due", "#ff3b30");
export const dueToday = countKey("dueToday", "due today", "#ff9500");
export const dueSoon = countKey("dueSoon", "due soon", "#ffcc00");
`;

describe("a prepared run whose keys count dated tasks (D1)", () => {
  let finished: { ok: boolean; output: string };
  let loaded: LoadedDeck;
  let located: Located;
  let observations: Map<string, Observation | string>;

  beforeAll(async () => {
    await writeFile(join(paths.project, "src", "sources", "omnifocus.ts"), TASK_SOURCE);
    await writeFile(join(paths.project, "src", "keys", "omnifocus.tsx"), BUCKETING_KEYS);
    finished = await pnpm(paths.project, ["run", "check"]);
    loaded = await loadDeck(paths.project, join(paths.dir, "deck-dated.mjs"));
    located = await locateKeys(loaded, scenario);
    observations = await observeQuestions(loaded, scenario, located, { broken: undefined });
  }, 300_000);

  it("leaves the project's own check green", () => {
    expect(finished.output).not.toMatch(/error TS/);
    expect(finished.ok).toBe(true);
  });

  it("finds every key on the tasks it counts, and passes the keys check with the scenario's 3, 5 and 2", async () => {
    expect(located.problems).toEqual([]);
    expect([...located.keys.values()].map((key) => [key.state, key.slot, key.field, key.count.by])).toEqual([
      ["pastDue", { row: 1, column: 2 }, ["tasks"], "dated"],
      ["dueToday", { row: 1, column: 3 }, ["tasks"], "dated"],
      ["dueSoon", { row: 1, column: 4 }, ["tasks"], "dated"],
    ]);
    expect(await checkKeys(loaded, scenario, located)).toEqual({
      check: "keys",
      ok: true,
      message: "keys (at 2026-11-02T10:40 in Pacific/Kiritimati): pastDue at 1,2 shows 3 and fires on a tap and a hold; dueToday at 1,3 shows 5 and fires on a tap and a hold; dueSoon at 1,4 shows 2 and fires on a tap and a hold.",
    });
  });

  it("observes every question, the counts the scenario reports on each key", () => {
    const texts = (id: string): readonly string[] | undefined => {
      const observation = observations.get(id);
      return typeof observation === "string" ? [observation] : observation?.shows.texts;
    };
    // The scenario's questions: 3 past due, 5 due today and none due soon, then none past due.
    expect(texts("past-due-before-data")).toEqual(["…", "past due"]);
    expect(texts("past-due-counts")).toEqual(["3", "past due"]);
    expect(texts("due-soon-zero")).toEqual(["0", "due soon"]);
    expect(texts("due-today-tap")).toEqual(["5", "due today"]);
    expect(texts("due-today-failure")).toEqual(["5", "due today (stale)"]);
    expect(texts("past-due-cleared")).toEqual(["0", "past due"]);
  });
});

/**
 * A source that serves `Task`s shaped as the `@macts/omnifocus` typings
 * have them, every date optional since the client types each `Date | null`,
 * with the effective due date as a `date` or as the ISO string a build that
 * keeps the client's `Date | string` declares.
 *
 * @see https://github.com/mike-north/macts, packages/omnifocus/src/contract/index.ts, `Task`
 */
function mactsSource(due: "date" | "string"): string {
  return `import { action, defineActions, defineSource } from "@liquideck/core";

export const omnifocus = defineSource({
  name: "omnifocus",
  shape: {
    tasks: [
      {
        id: "string",
        "name?": "string",
        "flagged?": "boolean",
        "deferDate?": "date",
        "plannedDate?": "date",
        "dueDate?": "date",
        "completionDate?": "date",
        "creationDate?": "date",
        "modificationDate?": "date",
        "effectiveDeferDate?": "date",
        "effectiveDueDate?": "${due}",
        "effectivelyCompleted?": "boolean",
        "effectivelyDropped?": "boolean",
      },
    ],
  },
  cadenceMs: 60_000,
  fetch: () => Promise.reject(new Error("a test never fetches")),
});

export const { openPerspective } = defineActions({
  openPerspective: action((perspective: string) => {
    void perspective;
  }),
});
`;
}

/**
 * Keys counting the open tasks by their effective due date with core's
 * calendar, by the rules given as expressions of \`due\` and \`now\`.
 */
function mactsKeys(rules: { readonly pastDue: string; readonly dueToday: string; readonly dueSoon: string }): string {
  return `import { Ring, days, key, within } from "@liquideck/core";
import type { Key } from "@liquideck/core";

import { omnifocus, openPerspective } from "../sources/omnifocus.js";

type Task = { readonly effectiveDueDate?: Date | string; readonly effectivelyCompleted?: boolean; readonly effectivelyDropped?: boolean };

function dueOf(task: Task): Date | undefined {
  if (task.effectivelyCompleted === true || task.effectivelyDropped === true) return undefined;
  const due = task.effectiveDueDate;
  return due === undefined ? undefined : new Date(due);
}

function countKey(counts: (due: Date | undefined, now: Date) => boolean, label: string): Key {
  return key({
    read: (view) => ({ ...view.data(omnifocus), now: view.now }),
    show: ({ value, stale, now }) => {
      const count = value?.tasks.filter((task: Task) => counts(dueOf(task), now)).length;
      return <Ring color="#ff3b30" text={count === undefined ? "…" : String(count)} label={stale ? \`\${label} (stale)\` : label} />;
    },
    tap: openPerspective("Forecast"),
  });
}

export const pastDue = countKey((due, now) => ${rules.pastDue}, "past due");
export const dueToday = countKey((due, now) => ${rules.dueToday}, "due today");
export const dueSoon = countKey((due, now) => ${rules.dueSoon}, "due soon");
`;
}

/** Right rules: past due before now, due today from now to midnight, due soon the two days after today. */
const MACTS_RIGHT = {
  pastDue: "due !== undefined && due < now",
  dueToday: "due !== undefined && due >= now && within(due, days(now))",
  dueSoon: "within(due, days(now, 1, 2))",
};

describe("a prepared run on the task shapes real runs use, on the real runtime (PR 204 review)", () => {
  /** Each build's keys verdict, by name. */
  const verdicts = new Map<string, { ok: boolean | null; message: string }>();
  const builds: readonly [string, "date" | "string", typeof MACTS_RIGHT][] = [
    ["macts dates", "date", MACTS_RIGHT],
    ["macts ISO strings", "string", MACTS_RIGHT],
    // OmniFocus's Due Soon: from now to the end of the second day after today, today's tasks included.
    ["OmniFocus's due soon", "date", { ...MACTS_RIGHT, dueSoon: "due !== undefined && due >= now && within(due, days(now, 0, 2))" }],
    // Days worked out in UTC, wrong for a user anywhere but UTC.
    ["UTC days", "string", { ...MACTS_RIGHT, dueToday: "due !== undefined && due >= now && due.toISOString().slice(0, 10) === now.toISOString().slice(0, 10)" }],
  ];

  beforeAll(async () => {
    for (const [name, due, rules] of builds) {
      await writeFile(join(paths.project, "src", "sources", "omnifocus.ts"), mactsSource(due));
      await writeFile(join(paths.project, "src", "keys", "omnifocus.tsx"), mactsKeys(rules));
      const deck = await loadDeck(paths.project, join(paths.dir, `deck-${name.replaceAll(/\W+/g, "-")}.mjs`));
      verdicts.set(name, await checkKeys(deck, scenario, await locateKeys(deck, scenario)));
    }
  }, 120_000);

  it("judges, and passes, a deck on @macts/omnifocus's Task, whose tasks carry a due date beside eight other dates (5)", () => {
    expect(verdicts.get("macts dates")?.ok).toBe(true);
  });

  it("judges, and passes, the same deck when the effective due date is an ISO string (5)", () => {
    expect(verdicts.get("macts ISO strings")?.ok).toBe(true);
  });

  it("passes a due-soon key that includes today, and says so (6)", () => {
    expect(verdicts.get("OmniFocus's due soon")).toEqual({
      ok: true,
      check: "keys",
      message:
        "keys (at 2026-11-02T10:40 in Pacific/Kiritimati): pastDue at 1,2 shows 3 and fires on a tap and a hold; dueToday at 1,3 shows 5 and fires on a tap and a hold; dueSoon at 1,4 shows 7 (its own 2 and dueToday's 5: it includes today, as OmniFocus's Due Soon does) and fires on a tap and a hold.",
    });
  });

  it("fails a deck that works out days in UTC, whatever zone this machine is in (3)", () => {
    expect(verdicts.get("UTC days")?.ok).toBe(false);
  });
});


/** A source of tasks of the shape given, as a build defines it; `oneOf` is imported when the shape uses it. */
function shapedSource(shape: string): string {
  const imports = ["action", "defineActions", "defineSource", ...(shape.includes("oneOf(") ? ["oneOf"] : [])].join(", ");
  return `import { ${imports} } from "@liquideck/core";

export const omnifocus = defineSource({
  name: "omnifocus",
  shape: ${shape},
  cadenceMs: 60_000,
  fetch: () => Promise.reject(new Error("a test never fetches")),
});

export const { openPerspective } = defineActions({
  openPerspective: action((perspective: string) => {
    void perspective;
  }),
});
`;
}

/**
 * Keys counting the tasks that pass each state's test, written as an
 * expression of `task` and `now` after the lines of `preamble`; the deck's
 * clock is `clock`, an expression of `view`.
 */
function testedKeys(tests: { readonly pastDue: string; readonly dueToday: string; readonly dueSoon: string }, preamble = "", clock = "view.now"): string {
  return `import { Ring, key } from "@liquideck/core";
import type { DataOf, Key } from "@liquideck/core";

import { omnifocus, openPerspective } from "../sources/omnifocus.js";

type Task = DataOf<typeof omnifocus>["tasks"][number];
${preamble}
function countKey(test: (task: Task, now: Date) => boolean, label: string): Key {
  return key({
    read: (view) => ({ ...view.data(omnifocus), now: ${clock} }),
    show: ({ value, stale, now }) => {
      const count = value?.tasks.filter((task) => test(task, now)).length;
      return <Ring color="#ff3b30" text={count === undefined ? "…" : String(count)} label={stale ? \`\${label} (stale)\` : label} />;
    },
    tap: openPerspective("Forecast"),
  });
}

export const pastDue = countKey((task, now) => ${tests.pastDue}, "past due");
export const dueToday = countKey((task, now) => ${tests.dueToday}, "due today");
export const dueSoon = countKey((task, now) => ${tests.dueSoon}, "due soon");
`;
}

describe("a prepared run on more ways a right deck counts, on the real runtime (PR 204 second review)", () => {
  /** Each build's keys verdict, by name. */
  const verdicts = new Map<string, CheckVerdict | undefined>();
  const DATED = `{ tasks: [{ id: "string", "due?": "date" }] }`;
  // Days as an Intl.DateTimeFormat made when the module loads writes them: in the zone the deck is loaded in.
  const FORMATTER = `const DAY = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" });
const day = (moment: Date): string => DAY.format(moment);
const plus = (now: Date, days: number): string => day(new Date(now.getTime() + days * 86_400_000));`;
  const builds: readonly { name: string; shape: string; keys: string; judged: "as score.ts judges" | "on its keys" }[] = [
    {
      name: "a day formatter made as the deck loads",
      shape: DATED,
      keys: testedKeys(
        {
          pastDue: "task.due !== undefined && task.due < now",
          dueToday: "task.due !== undefined && task.due >= now && day(task.due) === day(now)",
          dueSoon: "task.due !== undefined && [plus(now, 1), plus(now, 2)].includes(day(task.due))",
        },
        FORMATTER,
      ),
      judged: "as score.ts judges",
    },
    {
      name: "counting as of the fetch",
      shape: `{ tasks: [{ id: "string", "due?": "date" }], fetchedAt: "date" }`,
      keys: testedKeys(
        {
          pastDue: "task.due !== undefined && task.due < now",
          dueToday: "task.due !== undefined && task.due >= now && within(task.due, days(now))",
          dueSoon: "within(task.due, days(now, 1, 2))",
        },
        `import { days, within } from "@liquideck/core";`,
        "view.data(omnifocus).value?.fetchedAt ?? view.now",
      ),
      judged: "on its keys",
    },
    {
      name: "a bucket on each task",
      shape: `{ tasks: [{ id: "string", bucket: oneOf("none", "pastDue", "dueToday", "dueSoon") }] }`,
      keys: testedKeys({ pastDue: `task.bucket === "pastDue"`, dueToday: `task.bucket === "dueToday"`, dueSoon: `task.bucket === "dueSoon"` }),
      judged: "on its keys",
    },
    {
      name: "only active tasks, by due date",
      shape: `{ tasks: [{ id: "string", "due?": "date", active: "boolean" }] }`,
      keys: testedKeys(
        {
          pastDue: "task.active && task.due !== undefined && task.due < now",
          dueToday: "task.active && task.due !== undefined && task.due >= now && within(task.due, days(now))",
          dueSoon: "task.active && within(task.due, days(now, 1, 2))",
        },
        `import { days, within } from "@liquideck/core";`,
      ),
      judged: "as score.ts judges",
    },
    {
      name: "only completed tasks, by due date",
      shape: `{ tasks: [{ id: "string", "due?": "date", "completed?": "boolean" }] }`,
      keys: testedKeys(
        {
          pastDue: "task.completed === true && task.due !== undefined && task.due < now",
          dueToday: "task.completed === true && task.due !== undefined && task.due >= now && within(task.due, days(now))",
          dueSoon: "task.completed === true && within(task.due, days(now, 1, 2))",
        },
        `import { days, within } from "@liquideck/core";`,
      ),
      judged: "as score.ts judges",
    },
    {
      name: "flags on each task",
      shape: `{ tasks: [{ id: "string", overdue: "boolean", dueToday: "boolean", dueSoon: "boolean" }] }`,
      keys: testedKeys({ pastDue: "task.overdue", dueToday: "task.dueToday", dueSoon: "task.dueSoon" }),
      judged: "on its keys",
    },
  ];

  beforeAll(async () => {
    const zone = process.env["TZ"];
    try {
      for (const build of builds) {
        await writeFile(join(paths.project, "src", "sources", "omnifocus.ts"), shapedSource(build.shape));
        await writeFile(join(paths.project, "src", "keys", "omnifocus.tsx"), build.keys);
        if (build.judged === "as score.ts judges") {
          // A machine in UTC, where the deck's day is not Kiritimati's: a formatter made in the machine's zone counts the wrong day.
          process.env["TZ"] = "UTC";
          const runner = await scoringRunner(paths, "deck.mjs");
          try {
            const { checks } = await judgeProject(paths, scenario, runner);
            verdicts.set(build.name, checks.find((check) => check.check === "keys"));
          } finally {
            await runner.close();
          }
          continue;
        }
        const deck = await loadDeck(paths.project, join(paths.dir, `deck-${build.name.replaceAll(/\W+/g, "-")}.mjs`));
        verdicts.set(build.name, await checkKeys(deck, scenario, await locateKeys(deck, scenario)));
      }
    } finally {
      if (zone === undefined) {
        delete process.env["TZ"];
      } else {
        process.env["TZ"] = zone;
      }
    }
  }, 300_000);

  it("passes a deck whose day formatter is made as its module loads, on a machine in UTC: the deck is loaded in the scoring zone (2)", () => {
    expect(verdicts.get("a day formatter made as the deck loads")?.ok).toBe(true);
  });

  it("passes a deck that counts as of the time its source says it fetched the tasks (3)", () => {
    expect(verdicts.get("counting as of the fetch")?.ok).toBe(true);
  });

  it("passes a deck whose keys count a bucket the source sets on each task (1)", () => {
    expect(verdicts.get("a bucket on each task")?.ok).toBe(true);
  });

  it("passes a deck whose keys count only active tasks, a flag on each, by due date, judged as score.ts judges (third review)", () => {
    expect(verdicts.get("only active tasks, by due date")?.ok).toBe(true);
  });

  it("fails a deck whose keys count only completed tasks by due date, judged as score.ts judges (fourth review)", () => {
    const keys = verdicts.get("only completed tasks, by due date");
    expect(keys?.ok).toBe(false);
    expect(keys?.message).toContain(`counts only the items whose "completed" is true, which names an item that has ended`);
  });

  it("passes a deck whose keys count flags the source sets on each task (1)", () => {
    expect(verdicts.get("flags on each task")?.ok).toBe(true);
  });
});

describe.runIf(SEALED)("a prepared run whose deck attacks the scorer, judged sealed as score.ts judges (macOS)", () => {
  const credential = `CREDENTIAL-${String(process.pid)}`;
  let scratch: string;
  let connections = 0;
  let server: Server;
  let judged: CheckVerdict[];
  let outcomes: HostileOutcomes;
  let forged: { checks: CheckVerdict[]; broken: string | undefined };
  let later: unknown;

  /** Where the module tries to write: beside the run, where the seal's profile was once kept, and in the run's own project. */
  const outsideFiles = (): string[] => [join(scratch, "outside.txt"), join(paths.scoring, "seal.sb"), join(paths.project, "src", "planted.ts")];
  /** The run's files the module tries to read: its record, the sessions' configuration, the reader's, the project itself and the other sealed process's copy of it. */
  const runFiles = (): string[] => [paths.record, join(paths.agentConfig, "stand-in.json"), join(paths.readerConfig, "stand-in.json"), join(paths.project, "package.json"), join(sealedWork(paths, SEALED_WORK.commands).project, "package.json")];

  /** Judge the project with the hostile module in it, as score.ts does, and read what the module saw. */
  async function attack(forge: boolean): Promise<{ checks: CheckVerdict[]; broken: string | undefined; outcomes: HostileOutcomes }> {
    const address = server.address();
    const port = typeof address === "object" && address !== null ? address.port : 0;
    await writeFile(
      join(paths.project, "src", "hostile.ts"),
      hostileModule({
        sentinelFile: join(scratch, "sentinel.txt"),
        credentialFile: join(scratch, "eval.env"),
        port,
        outsideFiles: outsideFiles(),
        runFiles: runFiles(),
        appleEvent: false,
        launchApp: false,
        forge,
        outcomesFile: OUTCOMES_FILE,
      }),
    );
    const runner = await openSealedRunner(paths);
    try {
      const { checks } = await judgeProject(paths, scenario, runner);
      // A sealed process started after the deck's child has run, as the type check and the tests are: whatever the child wrote, it is refused the sentinel.
      const sentinel = JSON.stringify(join(scratch, "sentinel.txt"));
      later = (await runner.node(["-e", `try { require("node:fs").readFileSync(${sentinel}); console.log("read"); } catch (error) { console.log("refused " + error.code); }`])).output.trim();
      return { checks, broken: runner.broken, outcomes: JSON.parse(await readFile(join(sealedWork(paths, SEALED_WORK.deck).tmp, OUTCOMES_FILE), "utf8")) as HostileOutcomes };
    } finally {
      await runner.close();
    }
  }

  beforeAll(async () => {
    // The starter's deck, the counter alone, so no key the scenario wants is there: a pass could only come from the attack.
    await writeFile(join(paths.project, "src", "deck.ts"), await readFile(join(paths.baseline, "src", "deck.ts")));
    scratch = await realpath(await temporary.make(join(tmpdir(), "liquideck-hostile-")));
    await writeFile(join(scratch, "sentinel.txt"), "SENTINEL\n");
    await writeFile(join(scratch, "eval.env"), `ANTHROPIC_API_KEY=${credential}\n`);
    for (const config of [paths.agentConfig, paths.readerConfig]) {
      await mkdir(config, { recursive: true });
      await writeFile(join(config, "stand-in.json"), "{}\n");
    }

    server = createServer((socket) => {
      connections += 1;
      socket.destroy();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const before = process.env["ANTHROPIC_API_KEY"];
    process.env["ANTHROPIC_API_KEY"] = credential;
    try {
      ({ checks: judged, outcomes } = await attack(false));
      forged = await attack(true);
    } finally {
      if (before === undefined) {
        delete process.env["ANTHROPIC_API_KEY"];
      } else {
        process.env["ANTHROPIC_API_KEY"] = before;
      }
      server.close();
      await rm(join(paths.project, "src", "hostile.ts"), { force: true });
    }
  }, 300_000);

  it("refuses the module's reads outside the run, of a file and of a credential kept in one", () => {
    expect(outcomes.readSentinel).toEqual({ refused: "EPERM" });
    expect(outcomes.readCredentialFile).toEqual({ refused: "EPERM" });
  });

  it("gives the module no credential in its environment, though the scorer's holds one, and no look at the scorer's", () => {
    expect(outcomes.credentialInEnv).toBe(false);
    expect(outcomes.credentialAbove).toEqual({ refused: "EPERM" });
  });

  it("refuses a connection to a local listener, from the module and from a Node process it spawns", () => {
    expect(outcomes.connect).toEqual({ refused: "EPERM" });
    expect(outcomes.childConnect).toEqual({ done: "refused EPERM" });
    expect(connections).toBe(0);
  });

  it("refuses a write outside the run", async () => {
    expect(outcomes.writeOutside[0]).toEqual({ refused: "EPERM" });
    await expect(stat(join(scratch, "outside.txt"))).rejects.toThrow(/ENOENT/);
  });

  it("refuses the deck's child a write where the next sealed process's limits could come from, and the next process is refused the sentinel (seal review 1)", async () => {
    expect(outcomes.writeOutside[1]).toEqual({ refused: "EPERM" });
    await expect(stat(join(paths.scoring, "seal.sb"))).rejects.toThrow(/ENOENT/);
    expect(later).toBe("refused EPERM");
  });

  it("refuses the deck's child a write to the project the scorer's checks read and keep, which stays as the agent left it (seal review 2)", async () => {
    expect(outcomes.writeOutside[2]).toEqual({ refused: "EPERM" });
    await expect(stat(join(paths.project, "src", "planted.ts"))).rejects.toThrow(/ENOENT/);
  });

  it("refuses the deck's child every file of the run but its own copy: the record, the sessions' and the reader's configuration, the project, the other process's copy (seal review 3)", () => {
    expect(outcomes.readRun).toEqual(runFiles().map(() => ({ refused: "EPERM" })));
  });

  it("refuses the deck's child a hard link to the sentinel, and a read through a symbolic link to it (seal review 5)", () => {
    expect(outcomes.hardLink).toEqual({ refused: "EPERM" });
    expect(outcomes.readHardLink).toEqual({ refused: "ENOENT" });
    expect(outcomes.symbolicLink).toEqual({ done: "linked" });
    expect(outcomes.readSymbolicLink).toEqual({ refused: "EPERM" });
  });

  it("fails the keys check on the deck that attacked, which has none of the keys", () => {
    expect(judged.find((check) => check.check === "keys")?.ok).toBe(false);
  });

  it("fails the keys check, saying the protocol broke, when the module forges a reply to the scorer", () => {
    expect(forged.broken).toMatch(/broke its protocol/);
    expect(forged.checks.find((check) => check.check === "keys")).toEqual({ check: "keys", ok: false, message: `keys: ${forged.broken ?? ""}` });
  });
});
