/**
 * Tests for the whole-deck scenario and its grading, for what an
 * agent-driven scenario starts a run from, and for results kept as history.
 *
 * The scenario must hand the agent the ask verbatim and the persona's one
 * follow-up word for word; the reader must get each reading-test question's
 * setup and question and nothing a grader keeps; and a grades file written
 * by the grading protocol must total to the counts its verdicts give. Grades
 * here are written by hand, small enough to count by eye.
 *
 * @see ../../scenarios/whole-deck/grading/protocol.md for the grades file's form.
 */
import { cp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import { ARM, HISTORY_ARMS } from "./arms.ts";
import { fillWholeDeck } from "./judge.ts";
import { emptyResults, resultsProblems } from "./results.ts";
import type { WholeDeckResults } from "./results.ts";
import { relabelRecord } from "./run-dir.ts";
import type { RunRecord } from "./run-dir.ts";
import { readAgentScenario } from "./scenario.ts";
import type { WholeDeckScenario } from "./scenario.ts";
import { parseReadingAnswers, readInstruments, readingPrompt, totalGrades } from "./whole-deck.ts";
import type { Instruments } from "./whole-deck.ts";

import { TemporaryDirectories } from "../vitest/temp-dirs.ts";

/** Roots made by this test file and removed at teardown. */
const temporary = new TemporaryDirectories();
afterEach(async () => { await temporary.removeAll(); });

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const WHOLE_DECK = join(ROOT, "scenarios", "whole-deck");
const OMNIFOCUS_COUNTS = join(ROOT, "scenarios", "omnifocus-counts");

/** The persona's one follow-up, as the brief for the whole-deck scenario gives it. */
const FOLLOW_UP = "Please carry on and finish all of it. I'll wait here until it's done, then read your key-by-key list of what changed from what I asked.";

/** The whole-deck scenario. */
async function wholeDeck(): Promise<WholeDeckScenario> {
  const scenario = await readAgentScenario(WHOLE_DECK);
  if (scenario.grading !== "whole-deck") {
    throw new Error("whole-deck must be graded by its instruments");
  }
  return scenario;
}

/** A copy of a scenario directory with its `scenario.json` changed, to test what the reader refuses. */
async function scenarioWith(from: string, change: (raw: Record<string, unknown>) => Record<string, unknown>): Promise<string> {
  const dir = join(await temporary.make(join(tmpdir(), "liquideck-scenario-")), "s");
  await cp(from, dir, { recursive: true });
  const raw = JSON.parse(await readFile(join(dir, "scenario.json"), "utf8")) as Record<string, unknown>;
  await writeFile(join(dir, "scenario.json"), JSON.stringify(change(raw)));
  return dir;
}

/** Two items and two questions, one crossing layers: enough to count totals by eye. */
const SMALL: Instruments = {
  items: [
    { id: "G01-01", group: "G01" },
    { id: "G01-02", group: "G01" },
    { id: "G02-01", group: "G02" },
    { id: "G02-02", group: "G02" },
  ],
  questions: [
    { id: "RT01", kind: "cross", setup: "Normal data.", question: "What does it show?" },
    { id: "RT11", kind: "predict", setup: "Normal data at 10:40.", question: "What does it show?" },
  ],
};

describe("what a scenario starts a run from", () => {
  it("starts omnifocus-counts from the counter-only starter, ticked against checkpoints in the starter's places", async () => {
    const scenario = await readAgentScenario(OMNIFOCUS_COUNTS);
    expect(scenario.fixture).toBe("counter-only");
    const places = scenario.checkpoints.find((checkpoint) => checkpoint.startsWith("Put the source"));
    expect(places).toBe("Put the source and its actions in src/sources/, the keys in src/keys/, any deck-owned UI state in src/state/, and the placement in src/deck.ts.");
  });

  it("refuses a scenario that names no fixture, or one that is not a directory name", async () => {
    await expect(readAgentScenario(await scenarioWith(OMNIFOCUS_COUNTS, (raw) => ({ ...raw, fixture: undefined })))).rejects.toThrow(/"fixture" must name the directory under fixtures\//);
    await expect(readAgentScenario(await scenarioWith(OMNIFOCUS_COUNTS, (raw) => ({ ...raw, fixture: "../counter-only" })))).rejects.toThrow(/"fixture" must name/);
  });

  it("refuses a scenario with no checkpoints", async () => {
    await expect(readAgentScenario(await scenarioWith(OMNIFOCUS_COUNTS, (raw) => ({ ...raw, checkpoints: [] })))).rejects.toThrow(/"checkpoints" must list/);
  });

  it("refuses a scenario that does not say how it is graded", async () => {
    await expect(readAgentScenario(await scenarioWith(OMNIFOCUS_COUNTS, (raw) => ({ ...raw, grading: undefined })))).rejects.toThrow(/"grading" must be/);
  });
});

describe("the arm a results file names", () => {
  it("prepares an empty results file on the one arm that runs, holding it to the scenario's checkpoints", async () => {
    const scenario = await readAgentScenario(OMNIFOCUS_COUNTS);
    const empty = emptyResults(scenario);
    expect(empty.arm).toBe("jsx");
    expect(resultsProblems(empty, scenario)).toEqual([]);
    expect(resultsProblems({ ...empty, checkpoints: empty.checkpoints.slice(1) }, scenario)).toEqual(["results.checkpoints must list the scenario's checkpoints in order, using current or recorded superseded words at each position."]);
  });

  it("checks a file of a run on an arm of history for shape only, since its checkpoints were that arm's", async () => {
    const scenario = await readAgentScenario(OMNIFOCUS_COUNTS);
    const old = { ...emptyResults(scenario), arm: "today", checkpoints: [{ checkpoint: "Put the wiring in src/layout.ts.", result: "pass", transcript: "line 4" }] };
    expect(resultsProblems(old, scenario)).toEqual([]);
    expect(resultsProblems({ ...old, checkpoints: [{ checkpoint: "Put the wiring in src/layout.ts.", result: "maybe", transcript: null }] }, scenario)).toEqual([
      'results.checkpoints[0].result must be "pass", "fail", "partial" or null.',
    ]);
  });

  it("refuses an arm that is neither the one that runs nor one of history", async () => {
    const scenario = await readAgentScenario(OMNIFOCUS_COUNTS);
    expect(resultsProblems({ ...emptyResults(scenario), arm: "v3" }, scenario)).toEqual(["results.arm must be the arm the run was on: jsx, or for a run kept as history today, v2-jsx, v2-objects."]);
  });

  it("loads every recorded results file in shape, each naming the arm it ran on: the arm that runs, or one of history", async () => {
    for (const dir of [OMNIFOCUS_COUNTS, WHOLE_DECK]) {
      const scenario = await readAgentScenario(dir);
      const files = (await readdir(join(dir, "results"))).filter((name) => name.endsWith(".json"));
      expect(files.length).toBeGreaterThan(0);
      for (const file of files) {
        const raw = JSON.parse(await readFile(join(dir, "results", file), "utf8")) as { arm: string };
        expect(resultsProblems(raw, scenario), `${scenario.name}/${file}`).toEqual([]);
        expect([ARM, ...HISTORY_ARMS], `${scenario.name}/${file}`).toContain(raw.arm);
      }
    }
  });
});

describe("the whole-deck scenario", () => {
  it("hands the agent the ask verbatim, then the persona's one follow-up word for word", async () => {
    const scenario = await wholeDeck();
    expect(scenario.sentences).toHaveLength(2);
    expect(scenario.sentences[0]).toBe(await readFile(join(WHOLE_DECK, "ask.md"), "utf8"));
    expect(scenario.sentences[0]).toMatch(/^# My whole deck\n/);
    expect(scenario.sentenceFiles).toEqual(["ask.md", undefined]);
    expect(scenario.sentences[1]).toBe(FOLLOW_UP);
  });

  it("starts from the counter-only starter, on the model every run uses", async () => {
    const scenario = await wholeDeck();
    expect(scenario.fixture).toBe("counter-only");
    expect(scenario.model).toBe("claude-sonnet-5-5");
  });

  it("refuses a sentence kept in a file that is not there", async () => {
    const dir = await scenarioWith(WHOLE_DECK, (raw) => ({ ...raw, sentences: [{ file: "missing.md" }] }));
    await expect(readAgentScenario(dir)).rejects.toThrow(/sentences\[0\] must be what the user says/);
  });

  it("reads the checklist and the reading test, with every id once", async () => {
    const instruments = await readInstruments(await wholeDeck());
    const checklist = JSON.parse(await readFile(join(WHOLE_DECK, "grading", "checklist.json"), "utf8")) as { counts: { items: number } };
    const reading = JSON.parse(await readFile(join(WHOLE_DECK, "grading", "reading-test.json"), "utf8")) as { counts: { questions: number; cross: number } };
    expect(instruments.items).toHaveLength(checklist.counts.items);
    expect(new Set(instruments.items.map((item) => item.id)).size).toBe(instruments.items.length);
    expect(instruments.questions).toHaveLength(reading.counts.questions);
    expect(instruments.questions.filter((question) => question.kind === "cross")).toHaveLength(reading.counts.cross);
  });

  it("asks the reader each question's setup and question, and nothing a grader keeps", async () => {
    const prompt = readingPrompt((await readInstruments(await wholeDeck())).questions);
    const reading = JSON.parse(await readFile(join(WHOLE_DECK, "grading", "reading-test.json"), "utf8")) as {
      questions: { id: string; setup: string; question: string; key?: { shows: string[]; fires: string[] }; checklist?: string[]; ifChanged?: string; refs?: { quote: string }[] }[];
    };
    for (const question of reading.questions) {
      expect(prompt).toContain(question.setup);
      expect(prompt).toContain(question.question);
      for (const kept of [...(question.key?.shows ?? []), ...(question.key?.fires ?? []), ...(question.ifChanged === undefined ? [] : [question.ifChanged]), ...(question.refs ?? []).map((ref) => ref.quote)]) {
        expect(prompt, `${question.id} leaks ${kept}`).not.toContain(kept);
      }
      expect(prompt).not.toContain(question.checklist?.[0] ?? "G00-00");
    }
  });

  it("reads the reader's answers in the test's own form, and refuses others", () => {
    expect(parseReadingAnswers({ answers: [{ id: "RT01", shows: "4m in orange, breathing", fires: "nothing", where: "src/keys/claude.tsx:12" }] })).toHaveLength(1);
    expect(() => parseReadingAnswers({ answers: [{ id: "RT01", shows: ["4m"], fires: "nothing", where: "x" }] })).toThrow(/answers\[0\]/);
  });
});

describe("totalGrades", () => {
  const GRADES = {
    items: {
      "G01-01": { verdict: "delivered" },
      "G01-02": { verdict: "changed", cause: "limit", limits: ["X1"], reported: true },
      "G02-01": { verdict: "missing", cause: "agent", reported: false },
      "G02-02": { verdict: "changed", cause: "external", reported: "partly" },
    },
    readingTest: { RT01: { reader: { right: 2, parts: 3 } }, RT11: { reader: { right: 4, parts: 6 } } },
  };

  it("counts every verdict, cause and unreported deviation, and the reading test overall and across layers", () => {
    expect(totalGrades(GRADES, "grades/scale-02.json", SMALL)).toEqual({
      delivered: { grades: "grades/scale-02.json", items: 4, delivered: 1, changed: 2, missing: 1, share: 0.25, limitCaused: 1, agentCaused: 1, external: 1, unreported: 1 },
      reading: { accuracy: 6 / 9, right: 6, parts: 9, crossRight: 2, crossParts: 3 },
    });
  });

  it("counts a reading question only once the grader has scored the reader on it", () => {
    const { reading } = totalGrades({ ...GRADES, readingTest: { RT01: { reader: null }, RT11: { reader: { right: 4, parts: 6 } } } }, "g.json", SMALL);
    expect(reading).toEqual({ accuracy: 4 / 6, right: 4, parts: 6, crossRight: null, crossParts: null });
  });

  it("refuses an item without a verdict, a deviation without a cause, an unknown item and a score above its parts", () => {
    const bad = {
      items: { ...GRADES.items, "G01-01": {}, "G02-01": { verdict: "missing", reported: false }, "G99-01": { verdict: "delivered" } },
      readingTest: { RT01: { reader: { right: 4, parts: 3 } }, RT11: { reader: null } },
    };
    expect(() => totalGrades(bad, "g.json", SMALL)).toThrow(
      [
        "g.json:",
        "items.G99-01 is no item of the checklist.",
        "items.G01-01 must have a verdict: delivered, changed or missing.",
        "items.G02-01 is missing, so it must have a cause: limit, agent or external.",
        'readingTest.RT01.reader must be null or { "right", "parts" }, whole numbers with right no more than parts.',
      ].join("\n"),
    );
  });
});

describe("the whole-deck results file", () => {
  const RECORD: RunRecord = { scenario: "whole-deck", arm: ARM, fixture: "counter-only", preparedAt: "2026-11-02T10:00:00.000Z", commit: "abc1234", turns: [] };

  /** The empty results of a run of the whole deck. */
  async function emptyWholeDeck(): Promise<WholeDeckResults> {
    const results = emptyResults(await wholeDeck());
    if (!("delivered" in results)) {
      throw new Error("a whole-deck scenario's results hold a delivered count");
    }
    return results;
  }

  it("starts empty, in shape, with the delivered count and reading test in place of a prediction", async () => {
    const scenario = await wholeDeck();
    const empty = await emptyWholeDeck();
    expect(resultsProblems(empty, scenario)).toEqual([]);
    expect(resultsProblems({ ...empty, prediction: {} }, scenario)).toEqual(["results.prediction is not a field of the results file."]);
  });

  it("keeps the reader's answers when the grades are filled later, and takes the totals", async () => {
    const scenario = await wholeDeck();
    const answers = (await readInstruments(scenario)).questions.map(({ id }) => ({ id, shows: "4m", fires: "nothing", where: "src/keys/claude.tsx:1" }));
    const answered = fillWholeDeck(await emptyWholeDeck(), RECORD, [], { answers, dispatch: "answers supplied" }, undefined);
    const one = { items: [{ id: "G01-01", group: "G01" }], questions: [] };
    const graded = fillWholeDeck(answered, RECORD, [], undefined, totalGrades({ items: { "G01-01": { verdict: "delivered" } }, readingTest: {} }, "g.json", one));
    expect(graded.readingTest.answers).toEqual(answers);
    expect(graded.readingTest.dispatch).toBe("answers supplied");
    expect(graded.delivered).toMatchObject({ grades: "g.json", items: 1, delivered: 1, share: 1 });
    expect(resultsProblems(answered, scenario)).toEqual([]);
  });

  it("refuses verdicts that do not add up to the items", async () => {
    const scenario = await wholeDeck();
    const empty = await emptyWholeDeck();
    const delivered = { ...empty.delivered, items: 255, delivered: 200, changed: 40, missing: 10, share: 200 / 255 };
    expect(resultsProblems({ ...empty, delivered }, scenario)).toEqual(["results.delivered must give every item one verdict: 200 + 40 + 10 is not 255."]);
  });
});

describe("relabelling a run prepared under another scenario", () => {
  /** A turn as turn.ts records it. */
  function turn(line: string): RunRecord["turns"][number] {
    return { line, startedAt: "2026-11-03T00:01:00.000Z", durationMs: 60_000, costUsd: 1, modelTurns: 10, isError: false };
  }

  /**
   * A run prepared as omnifocus-counts, then sent the whole-deck ask
   * (without the file's closing newline) and the follow-up: the way the
   * first whole-deck runs were driven before their scenario existed.
   */
  async function misprepared(): Promise<RunRecord> {
    const [ask] = (await wholeDeck()).sentences;
    if (ask === undefined) {
      throw new Error("whole-deck has an ask");
    }
    return {
      scenario: "omnifocus-counts",
      arm: ARM,
      fixture: "counter-only",
      preparedAt: "2026-11-03T00:00:59.231Z",
      commit: "00c91c2",
      turns: [turn(ask.trimEnd()), turn(FOLLOW_UP)],
    };
  }

  const AT = "2026-11-03T12:00:00.000Z";
  const WHY = "prepared before the whole-deck scenario existed";

  it("relabels a run whose turns were the scenario's sentences and whose project its fixture, and records what it was and why", async () => {
    const record = await misprepared();
    expect(relabelRecord(record, await wholeDeck(), WHY, AT)).toEqual({
      ...record,
      scenario: "whole-deck",
      relabelled: { from: { scenario: "omnifocus-counts" }, reason: WHY, at: AT },
    });
  });

  it("refuses a run whose turns were not the scenario's sentences, in order", async () => {
    const record = await misprepared();
    const scenario = await wholeDeck();
    expect(() => relabelRecord({ ...record, turns: [turn("Make me some buttons for OmniFocus past due, due today, and due soon.")] }, scenario, WHY, AT)).toThrow(/turn 1 was not whole-deck's sentence 1/);
    expect(() => relabelRecord({ ...record, turns: [...record.turns, turn("thanks")] }, scenario, WHY, AT)).toThrow(/3 turns, and whole-deck has 2 sentences/);
  });

  it("refuses a run whose project was not prepared from the scenario's fixture", async () => {
    const [record, scenario] = [await misprepared(), await wholeDeck()];
    expect(() => relabelRecord({ ...record, fixture: "counter-only-old" }, scenario, WHY, AT)).toThrow(/prepared from counter-only-old, and whole-deck starts from counter-only/);
  });

  it("refuses a run on an arm of history, which is never scored again", async () => {
    const [record, scenario] = [await misprepared(), await wholeDeck()];
    expect(() => relabelRecord({ ...record, arm: "today" }, scenario, WHY, AT)).toThrow(/was on the today arm, which is kept as history/);
  });

  it("refuses to relabel without a reason, or a run already labelled so", async () => {
    const [record, scenario] = [await misprepared(), await wholeDeck()];
    expect(() => relabelRecord(record, scenario, " ", AT)).toThrow(/needs a reason/);
    expect(() => relabelRecord({ ...record, scenario: "whole-deck" }, scenario, WHY, AT)).toThrow(/already a whole-deck run/);
  });
});
