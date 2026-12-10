/**
 * The approved prospective whole-deck contract preserves its historical
 * corpus while adding independently identified observations and process
 * evidence. These tests exercise admission, not an unbuilt observer.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cp, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import { isRecord } from "../fixtures/scenario.ts";
import { emptyResults, resultsProblems } from "./results.ts";
import { runPaths } from "./run-dir.ts";
import { readAgentScenario } from "./scenario.ts";
import { syntheticTurn } from "./synthetic-turn.ts";
import { readInstruments } from "./whole-deck.ts";

/** Only disposable synthetic metadata lives under the checkout's ignored temp tree. */
const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SCENARIO = join(ROOT, "scenarios", "whole-deck");
const temporary: string[] = [];

/** JSON records are narrowed before mutation so negative fixtures stay explicit. */
function record(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) throw new Error("test fixture must be a record");
  return value;
}

/** Narrow arrays to unknown elements rather than trusting the built-in any-element guard. */
function isUnknownList(value: unknown): value is readonly unknown[] { return Array.isArray(value); }

/** The approved ask and original delivery corpus are immutable input snapshots. */
const INPUT_DIGESTS = {
  "ask.md": "863049ff206b248446b7ce90346096bfcc8b1d7b4afeec34fc89be7b9cf1757a",
  "grading/checklist.json": "212921f882a529a0a5ba2dc7c4637bda3dbec6f7e75e11a7e975a95ea11ec9d3",
} as const;

/** Obtain the real whole-deck contract without weakening its grading distinction. */
async function scenario() {
  const value = await readAgentScenario(SCENARIO);
  if (value.grading !== "whole-deck") throw new Error("expected whole-deck");
  return value;
}

afterEach(async () => {
  await Promise.all(temporary.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("approved whole-deck contract", () => {
  it("permits exactly the two required research notes without granting an arbitrary notes tree", async () => {
    const current = await scenario();
    expect(current.allowedPaths.filter((path) => path.startsWith("notes"))).toEqual(["notes/integrations.md", "notes/marketplace.md"]);
    expect(current.sentences).toHaveLength(2);
    expect(current.sentences[0]).toBe(await readFile(join(SCENARIO, "ask.md"), "utf8"));
    for (const [path, expected] of Object.entries(INPUT_DIGESTS)) {
      expect(createHash("sha256").update(await readFile(join(SCENARIO, path))).digest("hex"), path).toBe(expected);
    }
  });

  it("retains 255 delivery items and 22 original questions, then appends only the four-part RT23", async () => {
    const current = await scenario();
    const instruments = await readInstruments(current);
    expect(instruments.items).toHaveLength(255);
    expect(instruments.questions.map(({ id }) => id)).toEqual(Array.from({ length: 23 }, (_, index) => `RT${String(index + 1).padStart(2, "0")}`));
    expect(instruments.questions.at(-1)).toMatchObject({
      id: "RT23",
      kind: "predict",
      setup: "Fresh deck at Monday 2 November 2026 10:40:00. All other app sources have their Normal data. OmniFocus has never answered. Observe the past-due ring; its first refresh then fails with `OmniFocus is not running`; then its next refresh serves Normal OmniFocus data.",
      question: "What does the past-due ring (Work 1,6) show while waiting, after that first failure, and after the first successful refresh, and what actions have fired?",
    });
    expect(current.checkpoints).toHaveLength(9);
  });

  it("identifies UP01 and RT23 separately without increasing the original delivery or reading denominators", async () => {
    const current = await scenario();
    const empty = emptyResults(current);
    expect(empty).toMatchObject({ study: {
      contract: "whole-deck-2026-11-08",
      deliveryItems: 255,
      originalQuestions: 22,
      originalParts: 70,
      supplemental: { id: "RT23", parts: 4 },
      uptake: { id: "UP01", result: null, evidence: null },
      checkpointGroups: { original: 6, extended: 9 },
    } });
    expect(resultsProblems(empty, current)).toEqual([]);
    if (!("delivered" in empty)) throw new Error("whole-deck results required");
    expect(resultsProblems({ ...empty, delivered: { ...empty.delivered, items: 256 } }, current).join("\n")).toMatch(/255/);
  });

  it("preserves every recorded six-checkpoint/22-question history but refuses unknown words, question IDs and mixed contracts", async () => {
    const current = await scenario();
    for (const name of (await readdir(join(SCENARIO, "results"))).filter((name) => name.endsWith(".json"))) {
      const old = record(JSON.parse(await readFile(join(SCENARIO, "results", name), "utf8")));
      expect(resultsProblems(old, current), name).toEqual([]);
      const checkpoints = old["checkpoints"];
      if (!isUnknownList(checkpoints)) throw new Error("checkpoints required");
      const altered = checkpoints.map((entry, index) => index === 0 ? { ...record(entry), checkpoint: "Unknown whole-deck obligation." } : entry);
      expect(resultsProblems({ ...old, checkpoints: altered }, current).join("\n"), name).toMatch(/historical|contract/);
      const reading = record(old["readingTest"]);
      const answers = reading["answers"];
      if (!isUnknownList(answers)) throw new Error("answers required");
      expect(resultsProblems({ ...old, readingTest: { ...reading, answers: [...answers, { id: "RT23", shows: "x", fires: "x", where: "x" }] } }, current).join("\n"), name).toMatch(/question|contract/);
    }
  });

  it("refuses prospective results with truncated checkpoints, unknown questions or a substituted uptake identity", async () => {
    const current = await scenario();
    const empty = emptyResults(current);
    expect(resultsProblems({ ...empty, checkpoints: empty.checkpoints.slice(0, 6) }, current).join("\n")).toMatch(/checkpoint|contract/);
    if (!("readingTest" in empty)) throw new Error("whole-deck results required");
    expect(resultsProblems({ ...empty, readingTest: { ...empty.readingTest, answers: [{ id: "RT99", shows: "x", fires: "x", where: "x" }] } }, current).join("\n")).toMatch(/question|contract/);
    const raw = record(JSON.parse(JSON.stringify(empty)));
    const study = record(raw["study"]);
    expect(resultsProblems({ ...raw, study: { ...study, uptake: { id: "UP02", result: null, evidence: null } } }, current).join("\n")).toMatch(/UP01/);
  });

  it.each(["current", "equal-prefix"])("refuses %s scoring before keeping code, project execution or reader dispatch", async (contract) => {
    await mkdir(join(ROOT, "temp"), { recursive: true });
    const dir = await mkdtemp(join(ROOT, "temp", "whole-deck-admission-"));
    temporary.push(dir);
    const result = join(dir, "results.json");
    const empty = emptyResults(await scenario());
    const original = JSON.stringify(contract === "equal-prefix" ? { ...empty, checkpoints: empty.checkpoints.slice(0, 6) } : empty);
    await writeFile(result, original);
    // A cleanly published turn lets scoring reach the checks under test.
    const paths = runPaths(dir);
    await mkdir(paths.project);
    const turn = await syntheticTurn(paths);
    await writeFile(join(dir, "run.json"), JSON.stringify({ scenario: "whole-deck", arm: "jsx", fixture: "counter-only", ...turn }));
    const scored = spawnSync(process.execPath, ["scripts/evals/score.ts", dir, result], { cwd: ROOT, encoding: "utf8", env: { PATH: process.env["PATH"] ?? "" } });
    expect(scored.status).not.toBe(0);
    expect(scored.stderr).toMatch(contract === "equal-prefix" ? /checkpoints|contract/ : /whole-deck observer prerequisite/);
    expect(await readFile(result, "utf8")).toBe(original);
    expect(await stat(join(dir, "code")).then(() => true, () => false)).toBe(false);
  });
});

/** Each mutation targets a forbidden admission widening, not an alternate study mode. */
it.each(["missing-study", "broad-notes", "changed-original-question", "changed-uptake"])("rejects a prospective contract mutation before it can downgrade admission: %s", async (mutation) => {
  await mkdir(join(ROOT, "temp"), { recursive: true });
  const dir = await mkdtemp(join(ROOT, "temp", "whole-deck-contract-"));
  temporary.push(dir);
  await cp(SCENARIO, dir, { recursive: true });
  if (mutation === "missing-study" || mutation === "broad-notes") {
    const file = join(dir, "scenario.json");
    const value = record(JSON.parse(await readFile(file, "utf8")));
    if (mutation === "missing-study") delete value["study"];
    else value["allowedPaths"] = [...(isUnknownList(value["allowedPaths"]) ? value["allowedPaths"] : []), "notes/"];
    await writeFile(file, JSON.stringify(value));
  } else if (mutation === "changed-original-question") {
    const file = join(dir, "grading", "reading-test.json");
    const value = record(JSON.parse(await readFile(file, "utf8")));
    const questions = value["questions"];
    if (!isUnknownList(questions)) throw new Error("questions required");
    value["questions"] = questions.map((question, index) => index === 0 ? { ...record(question), setup: "Different original setup." } : question);
    await writeFile(file, JSON.stringify(value));
  } else {
    const file = join(dir, "grading", "uptake.json");
    const value = record(JSON.parse(await readFile(file, "utf8")));
    await writeFile(file, JSON.stringify({ ...value, requirement: "Always pass the author." }));
  }
  await expect(readAgentScenario(dir)).rejects.toThrow(/whole-deck|Whole-deck/);
});
