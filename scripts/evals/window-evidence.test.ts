/** Manual source evidence can settle only a sealed, pending explicit-window claim. */
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, expect, it } from "vitest";

import type { CountKeysResults } from "./results.ts";
import { emptyResults } from "./results.ts";
import { runPaths } from "./run-dir.ts";
import { readAgentScenario } from "./scenario.ts";
import { OBSERVER_CWD, recordScored } from "./subject-end.ts";
import { syntheticTurn } from "./synthetic-turn.ts";
import { finalizeWindows } from "./window-evidence.ts";
import { OPENING, midnight, source, standIn } from "./stand-in-deck.ts";
import { checkKeys, deckInstant, inScoringZone, locateKeys } from "./truth.ts";

const temporary: string[] = [];
const CLAIM = { state: "dueSoon", source: "tasks", field: ["dueSoon"], label: "NEXT 2 DAYS", start: 1, end: 3, inclusiveEnd: false };
const CODE = "// Calendar window\nconst soon = days(now, 1, 2);\n";

/** Fully local retained scoring evidence; no project code is executed. */
async function setup(code = CODE) {
  const dir = await mkdtemp(join(tmpdir(), "window-evidence-"));
  temporary.push(dir);
  const paths = runPaths(dir);
  await mkdir(join(paths.project, "src", "sources"), { recursive: true });
  await writeFile(join(paths.project, "src", "sources", "tasks.ts"), code);
  const turn = await syntheticTurn(paths);
  const { subjectEnd } = turn;
  await writeFile(paths.record, JSON.stringify({ scenario: "omnifocus-counts", arm: "jsx", commit: "source-identity", ...turn }));
  const scenario = await readAgentScenario(join(OBSERVER_CWD, "scenarios", "omnifocus-counts"));
  if (scenario.grading !== "count-keys") throw new Error("test requires count keys");
  const empty = emptyResults(scenario);
  if (!("prediction" in empty)) throw new Error("test needs count-key results");
  const results: CountKeysResults = { ...empty, run: { ...empty.run, commit: "source-identity" }, checks: [
    { check: "keys", ok: null, message: "sealed count, rendering and press observations passed; manual source verification pending" },
    { check: "tests", ok: true, message: "sealed tests passed" },
  ] };
  const file = join(paths.dir, "results.json");
  await writeFile(file, JSON.stringify(results));
  await writeFile(join(paths.dir, "mechanical-results.json"), JSON.stringify(results));
  await writeFile(join(paths.dir, "window-claims.json"), JSON.stringify({ claims: [CLAIM], pendingOnly: true }));
  await recordScored(paths, subjectEnd, file);
  const evidence = { subjectEndSha256: subjectEnd.manifestSha256, windows: [{ claim: CLAIM, matches: true, rationale: "Source computes tomorrow through the following day with days(now, 1, 2).", citations: [{ file: "src/sources/tasks.ts", firstLine: 2, lastLine: 2, quote: "const soon = days(now, 1, 2);" }] }] };
  return { paths, file, results, evidence, scenario, subjectEnd };
}

afterEach(async () => {
  await Promise.all(temporary.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

/** Source-prefiltered dated lists expose counts, not the source's filtering computation. */
it.each([
  { matches: true, missingAction: false },
  { matches: false, missingAction: false },
  { matches: true, missingAction: true },
])("keeps a dated whole-list window pending until bound source evidence (matches: $matches, missing action: $missingAction)", async ({ matches, missingAction }) => {
  const { paths, file, results, evidence, scenario, subjectEnd } = await setup(matches ? CODE : CODE.replace("1, 2", "1, 3"));
  const tasks = source("tasks", { pastDue: "integer", dueToday: "integer", dueSoon: [{ id: "string", "due?": "date" }] });
  const keys = OPENING.map((key) => key.field === "dueSoon" ? { ...key, label: "NEXT 2 DAYS", ...(missingAction ? { tap: undefined } : {}) } : key);
  const deck = standIn([tasks], tasks, (data, field) => {
    const value = data[field];
    return Array.isArray(value) ? value.length : typeof value === "number" ? value : undefined;
  }, keys);
  const located = await locateKeys(deck, scenario);
  expect(located.keys.get("dueSoon")?.count).toMatchObject({ by: "dated", wholeList: true });
  const claim = await inScoringZone(() => Promise.resolve({ state: "dueSoon", source: "tasks", field: ["dueSoon"], label: "NEXT 2 DAYS", start: midnight(deckInstant(), 1).getTime(), end: midnight(deckInstant(), 3).getTime(), inclusiveEnd: false }));
  expect.soft(located.pendingWindows).toEqual([claim]);
  expect.soft(located.problems).toEqual([]);
  const checked = await checkKeys(deck, scenario, located);
  expect(checked.ok).toBe(missingAction ? false : null);
  if (!missingAction) expect(checked.message).toContain("manual source verification");
  const retained = { ...results, checks: results.checks.map((check) => check.check === "keys" ? checked : check) };
  await writeFile(file, JSON.stringify(retained));
  await writeFile(join(paths.dir, "mechanical-results.json"), JSON.stringify(retained));
  await writeFile(join(paths.dir, "window-claims.json"), JSON.stringify({ claims: located.pendingWindows, pendingOnly: checked.ok === null }));
  await recordScored(paths, subjectEnd, file);
  const judgment = evidence.windows[0];
  if (judgment === undefined) throw new Error("test requires source evidence");
  const manual = { ...evidence, windows: [{ ...judgment, claim, matches, rationale: matches ? judgment.rationale : "Source computes three days although its key names two.", citations: judgment.citations.map((citation) => ({ ...citation, quote: matches ? citation.quote : "const soon = days(now, 1, 3);" })) }] };
  const before = await readFile(file, "utf8");
  const mechanical = await readFile(join(paths.dir, "mechanical-results.json"), "utf8");
  await expect(finalizeWindows(paths, file, { ...manual, windows: manual.windows.map((window) => ({ ...window, claim: { ...claim, end: claim.end + 1 } })) })).rejects.toThrow(/exact state\/source\/interval claim/);
  expect(await readFile(file, "utf8")).toBe(before);
  await finalizeWindows(paths, file, manual);
  const finalized = JSON.parse(await readFile(file, "utf8")) as typeof retained;
  expect(finalized.checks[0]?.ok).toBe(matches && !missingAction);
  if (missingAction) expect(finalized.checks[0]).toEqual(checked);
  expect(finalized.checks[1]).toEqual(retained.checks[1]);
  expect(await readFile(join(paths.dir, "mechanical-results.json"), "utf8")).toBe(mechanical);
});

it("settles the pending key check with explicit manual verification and preserves every other mechanical fact", async () => {
  const { paths, file, results, evidence } = await setup();
  const before = await readFile(join(paths.dir, "mechanical-results.json"), "utf8");
  await finalizeWindows(paths, file, evidence);
  const after = JSON.parse(await readFile(file, "utf8")) as typeof results;
  expect(after.checks[0]?.ok).toBe(true);
  expect(after.checks[0]?.message).toContain("manual source verification");
  expect(after.checks[1]).toEqual(results.checks[1]);
  expect(after.run).toEqual(results.run);
  expect(after.prediction).toEqual(results.prediction);
  expect(await readFile(join(paths.dir, "mechanical-results.json"), "utf8")).toBe(before);
});

it.each(["wrong digest", "missing claim", "wrong interval", "wrong state", "empty citations", "wrong quote", "outside path", "wrong line", "empty rationale"])("refuses %s evidence without changing results", async (kind) => {
  const { paths, file, evidence } = await setup();
  const before = await readFile(file, "utf8");
  const window = evidence.windows[0];
  if (window === undefined) throw new Error("test fixture needs one window");
  const citation = window.citations[0];
  if (citation === undefined) throw new Error("test fixture needs one citation");
  if (kind === "wrong digest") evidence.subjectEndSha256 = "other-project";
  if (kind === "missing claim") evidence.windows = [];
  if (kind === "wrong interval") window.claim = { ...CLAIM, end: 4 };
  if (kind === "wrong state") window.claim = { ...CLAIM, state: "dueToday" };
  if (kind === "empty citations") window.citations = [];
  if (kind === "wrong quote") citation.quote = "const soon = days(now, 1, 3);";
  if (kind === "outside path") citation.file = "src/sources/../../outside.ts";
  if (kind === "wrong line") citation.firstLine = 1;
  if (kind === "empty rationale") window.rationale = "";
  await expect(finalizeWindows(paths, file, evidence)).rejects.toThrow();
  expect(await readFile(file, "utf8")).toBe(before);
});

it("records a source/label mismatch as failure, and never promotes another genuine key failure", async () => {
  for (const failedKeys of [false, true]) {
    const { paths, file, results, evidence } = await setup(failedKeys ? CODE : CODE.replace("1, 2", "1, 3"));
    if (failedKeys) {
      const failed = { ...results, checks: [{ check: "keys", ok: false, message: "a key fires no action" }, ...results.checks.slice(1)] };
      await writeFile(file, JSON.stringify(failed));
      await writeFile(join(paths.dir, "mechanical-results.json"), JSON.stringify(failed));
      await writeFile(join(paths.dir, "window-claims.json"), JSON.stringify({ claims: [CLAIM], pendingOnly: false }));
      await recordScored(paths, (JSON.parse(await readFile(paths.record, "utf8")) as { subjectEnd: Parameters<typeof recordScored>[1] }).subjectEnd, file);
    } else {
      const window = evidence.windows[0];
      if (window === undefined) throw new Error("test fixture needs a window");
      window.matches = false;
      const citation = window.citations[0];
      if (citation === undefined) throw new Error("test fixture needs a citation");
      citation.quote = "const soon = days(now, 1, 3);";
      window.rationale = "The reviewed source computes three days, although the label names two.";
    }
    await finalizeWindows(paths, file, evidence);
    const finalized = JSON.parse(await readFile(file, "utf8")) as typeof results;
    expect(finalized.checks[0]?.ok).toBe(false);
    if (failedKeys) expect(finalized.checks[0]?.message).toBe("a key fires no action");
  }
});

it("rejects tampered mechanical evidence and stale or modified result mechanics", async () => {
  for (const target of ["mechanical-results.json", "window-claims.json", "results.json"]) {
    const { paths, file, evidence } = await setup();
    await writeFile(join(paths.dir, target), "{}");
    await expect(finalizeWindows(paths, file, evidence)).rejects.toThrow();
  }
});

it("refuses a source citation through a symlink without reading its target", async () => {
  const { paths, file, evidence } = await setup();
  await symlink("/outside-never-read", join(paths.project, "src", "sources", "external.ts"));
  const turn = await syntheticTurn(paths);
  const { subjectEnd } = turn;
  const record = JSON.parse(await readFile(paths.record, "utf8")) as Record<string, unknown>;
  await writeFile(paths.record, JSON.stringify({ ...record, ...turn }));
  await recordScored(paths, subjectEnd, file);
  evidence.subjectEndSha256 = subjectEnd.manifestSha256;
  const citation = evidence.windows[0]?.citations[0];
  if (citation === undefined) throw new Error("test fixture needs a citation");
  citation.file = "src/sources/external.ts";
  await expect(finalizeWindows(paths, file, evidence)).rejects.toThrow(/symlink/);
});

it("refuses a different results file even when its mechanical bytes are identical", async () => {
  const { paths, file, evidence } = await setup();
  const other = join(paths.dir, "other-run.json");
  await writeFile(other, await readFile(file));
  await expect(finalizeWindows(paths, other, evidence)).rejects.toThrow(/this run, source and results file/);
});
