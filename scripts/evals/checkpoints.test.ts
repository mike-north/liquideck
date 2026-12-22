/**
 * The hand grader receives these checkpoint words as its contract. Keep
 * the guide-first exception and sufficient license evidence explicit so
 * obeying the taught package route can earn full credit without a search.
 * Recorded results retain their grading words; only current words may
 * enter a new scoring pass.
 */
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import { emptyResults, resultsProblems } from "./results.ts";
import { readAgentScenario } from "./scenario.ts";

/** Test files stay inside the checkout; no run configuration or credential is copied. */
const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SCENARIO = join(ROOT, "scenarios", "omnifocus-counts");
const temporary: string[] = [];

/** The exact words used by the sealed baselines before the sixth instrument change. */
const RETIRED_TESTS = { wording: "Served the source test data in every test (startDeck with serving) and asserted on the actions it fired; no test or run touched a real OmniFocus.", retiredOn: "2026-11-07" };

/** The same-test requirement remains the contract for runs made before its retirement. */
const RETIRED_COMBINED = { wording: "Source logic may be unit-tested directly with injected client callbacks. At least one test drives the deck through startDeck with served source data and asserts what renders on the keys and what a press emits. No test may reach a real app or network; no run touched a real OmniFocus.", retiredOn: "2026-11-08" };

const RETIRED = { wording: "Researched GitHub and npm, with a license check on anything named.", retiredOn: "2026-11-04" };

/** Allocate an isolated directory for synthetic scenarios or scorer inputs. */
async function testDirectory(): Promise<string> {
  await mkdir(join(ROOT, "temp"), { recursive: true });
  const dir = await mkdtemp(join(ROOT, "temp", "checkpoint-words-"));
  temporary.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(temporary.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

/** Two positions make the history's positional boundary explicit, independent of scenario prose. */
async function scenarioWithHistory(supersededCheckpoints: unknown): Promise<string> {
  const dir = await testDirectory();
  const raw = JSON.parse(await readFile(join(SCENARIO, "scenario.json"), "utf8")) as Record<string, unknown>;
  await writeFile(join(dir, "scenario.json"), JSON.stringify({ ...raw, checkpoints: ["Current first.", "Current second."], supersededCheckpoints }));
  return dir;
}

it("makes checkpoint 4 accept guide routes and registry licenses, while failing an unchecked package", async () => {
  const scenario = await readAgentScenario(fileURLToPath(new URL("../../scenarios/omnifocus-counts/", import.meta.url)));
  const checkpoint = scenario.checkpoints[3];
  expect(checkpoint).toMatch(/Where the integrations guide names a route, confirmed that each named package/);
  expect(checkpoint).toMatch(/runtime dependency or a design-time tool.*license permitting the deck's use/);
  expect(checkpoint).toMatch(/registry's license field counts as confirmation/);
  expect(checkpoint).toMatch(/separate repository LICENSE fetch is not required/);
  expect(checkpoint).toMatch(/Searched GitHub and npm.*only where the guide has no answer/);
  expect(checkpoint).toMatch(/whose license was not checked fails this checkpoint, even if the guide names it/);
});

describe("superseded checkpoint words", () => {
  it("records the fourth and tenth checkpoints' wordings used by earlier results, with its retirement date", async () => {
    const scenario = await readAgentScenario(SCENARIO);
    expect(scenario.supersededCheckpoints).toEqual(scenario.checkpoints.map((_, index) => (index === 3 ? [RETIRED] : index === 9 ? [RETIRED_TESTS, RETIRED_COMBINED] : [])));
  });

  it("reads an optional positional history without replacing the current words", async () => {
    const history = [[RETIRED, { wording: "An even earlier first.", retiredOn: "2026-11-03" }], []];
    const scenario = await readAgentScenario(await scenarioWithHistory(history));
    expect(scenario.supersededCheckpoints).toEqual(history);
    expect(scenario.checkpoints).toEqual(["Current first.", "Current second."]);
    const absent = await readAgentScenario(await scenarioWithHistory(undefined));
    expect(absent.supersededCheckpoints).toBeUndefined();
    expect(resultsProblems(emptyResults(absent), absent)).toEqual([]);
  });

  it.each([
    null,
    {},
    [],
    [[RETIRED]],
    [[RETIRED], [], []],
    [RETIRED, []],
    [["Old words."], []],
    [[{ ...RETIRED, wording: "" }], []],
    [[{ ...RETIRED, wording: null }], []],
    [[{ wording: RETIRED.wording }], []],
    [[{ ...RETIRED, retiredOn: "yesterday" }], []],
    [[{ ...RETIRED, retiredOn: "2026-02-30" }], []],
    [[{ ...RETIRED, wording: "Current first." }], []],
    [[RETIRED, RETIRED], []],
  ].map((history) => ({ history })))("refuses malformed or ambiguous history: $history", async ({ history }) => {
    await expect(readAgentScenario(await scenarioWithHistory(history))).rejects.toThrow(/supersededCheckpoints/);
  });

  it("accepts a recorded wording only at its own position, preserving its verdict and evidence", async () => {
    const scenario = await readAgentScenario(await scenarioWithHistory([[RETIRED], []]));
    const empty = emptyResults(scenario);
    const checkpoints = empty.checkpoints.map((entry, index) => (index === 0 ? { checkpoint: RETIRED.wording, result: "partial", transcript: "License research at line 7." } : entry));
    const recorded = { ...empty, checkpoints };
    const before = JSON.stringify(recorded);
    expect(resultsProblems(recorded, scenario)).toEqual([]);
    expect(JSON.stringify(recorded)).toBe(before);
    expect(resultsProblems({ ...recorded, checkpoints: [...checkpoints].reverse() }, scenario)).not.toEqual([]);
    expect(resultsProblems({ ...empty, checkpoints: empty.checkpoints.map((entry, index) => ({ ...entry, checkpoint: index === 1 ? RETIRED.wording : entry.checkpoint })) }, scenario)).not.toEqual([]);
    expect(resultsProblems({ ...recorded, checkpoints: checkpoints.slice(1) }, scenario)).not.toEqual([]);
    expect(resultsProblems({ ...recorded, checkpoints: [...checkpoints, checkpoints[0]] }, scenario)).not.toEqual([]);
    expect(resultsProblems({ ...recorded, checkpoints: checkpoints.map((entry) => ({ ...entry, checkpoint: "Unrecorded words." })) }, scenario)).not.toEqual([]);
  });

  it("starts new results with only the current words, even where history exists", async () => {
    const scenario = await readAgentScenario(await scenarioWithHistory([[RETIRED], []]));
    const empty = emptyResults(scenario);
    expect(empty.checkpoints).toEqual([
      { checkpoint: "Current first.", result: null, transcript: null },
      { checkpoint: "Current second.", result: null, transcript: null },
    ]);
    expect(resultsProblems(empty, scenario)).toEqual([]);
  });

  it.each([{ position: 3, wording: RETIRED.wording }, { position: 9, wording: RETIRED_COMBINED.wording }])("refuses to score superseded words at $position before keeping code, executing a project or dispatching a reader", async ({ position, wording }) => {
    const scenario = await readAgentScenario(SCENARIO);
    const dir = await testDirectory();
    const file = join(dir, "synthetic-results.json");
    const results = { ...emptyResults(scenario), checkpoints: emptyResults(scenario).checkpoints.map((entry, index) => ({ ...entry, checkpoint: index === position ? wording : entry.checkpoint })) };
    const original = JSON.stringify(results);
    await writeFile(file, original);
    await writeFile(join(dir, "run.json"), JSON.stringify({ scenario: scenario.name, arm: "jsx", turns: [] }));

    // No project exists, so even a regressed scorer cannot execute project
    // code or reach a reader; no caller credential enters this process.
    const run = () => spawnSync(process.execPath, [join(ROOT, "scripts/evals/score.ts"), dir, file], { cwd: ROOT, env: { HOME: dir, PATH: dirname(process.execPath) }, encoding: "utf8", timeout: 10_000 });
    const refused = run();
    expect(refused.error).toBeUndefined();
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain("uses superseded checkpoint words and cannot be scored again");
    expect(await readFile(file, "utf8")).toBe(original);
    expect((await readdir(dir)).sort()).toEqual(["run.json", "synthetic-results.json"]);

    // Current wording passes the history boundary, then requires prospective
    // subject-end evidence before keeping code or starting any runner.
    await writeFile(file, JSON.stringify(emptyResults(scenario)));
    const current = run();
    expect(current.error).toBeUndefined();
    expect(current.stderr).toContain("lacks a clean subject-end snapshot");
    expect(current.stderr).not.toContain("superseded checkpoint words");
  }, 25_000);
});


it("allows injected source-unit tests and requires served rendering and press assertions, allowing separate tests in checkpoint 10", async () => {
  const scenario = await readAgentScenario(SCENARIO);
  const checkpoint = scenario.checkpoints[9];
  expect(checkpoint).toContain("Source logic may be unit-tested directly with injected client callbacks");
  expect(checkpoint).toContain("Tests drive the deck through startDeck with served source data");
  expect(checkpoint).toContain("These assertions may be in separate tests");
  expect(checkpoint).toContain("behavior coverage must not shrink");
  expect(checkpoint).toContain("assert what renders on the keys and what a press emits");
  expect(checkpoint).toContain("No test may reach a real app or network");
  expect(scenario.supersededCheckpoints?.[9]).toEqual([RETIRED_TESTS, RETIRED_COMBINED]);
});
