/** Interrupted evidence publication completes exact retained bytes without replaying a run. */
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { isRecord } from "../fixtures/scenario.ts";
import { emptyResults } from "./results.ts";
import type { CountKeysResults } from "./results.ts";
import { runPaths } from "./run-dir.ts";
import { readAgentScenario } from "./scenario.ts";
import { OPENING, source, standIn } from "./stand-in-deck.ts";
import { assertScored, OBSERVER_CWD, recordScored } from "./subject-end.ts";
import { syntheticTurn } from "./synthetic-turn.ts";
import { finalizeWindows } from "./window-evidence.ts";

/** Faults act at visible-file boundaries, regardless of the atomic filesystem operation used. */
const faults = vi.hoisted(() => ({ target: "", after: false, partialResult: false }));
const producers = vi.hoisted(() => ({ open: vi.fn(), judge: vi.fn(), observe: vi.fn(), reader: vi.fn(), keep: vi.fn() }));
vi.mock("./sealed-runner.ts", async (original) => ({ ...await original<typeof import("./sealed-runner.ts")>(), openSealedRunner: producers.open }));
vi.mock("./judge.ts", async (original) => ({ ...await original<typeof import("./judge.ts")>(), judgeProject: producers.judge, observeQuestions: producers.observe, dispatchReader: producers.reader }));
vi.mock("./kept-code.ts", async (original) => ({ ...await original<typeof import("./kept-code.ts")>(), keepCode: producers.keep }));
vi.mock("node:fs/promises", async (original) => {
  const actual = await original<typeof import("node:fs/promises")>();
  const stop = (target: string, after: boolean) => {
    if (faults.target === target && faults.after === after) {
      faults.target = "";
      throw new Error("synthetic publication interruption");
    }
  };
  return {
    ...actual,
    writeFile: async (...args: Parameters<typeof actual.writeFile>) => {
      const target = typeof args[0] === "string" ? args[0] : "";
      stop(target, false);
      let value: unknown;
      try { value = JSON.parse(typeof args[1] === "string" ? args[1] : ""); } catch { value = undefined; }
      if (faults.partialResult && isRecord(value) && Array.isArray(value["checks"]) && value["checks"].some((check: unknown) => isRecord(check) && check["check"] === "keys" && check["ok"] === true)) {
        faults.partialResult = false;
        await actual.writeFile(args[0], "{");
        throw new Error("synthetic partial result write");
      }
      await actual.writeFile(...args);
      stop(target, true);
    },
    link: async (...args: Parameters<typeof actual.link>) => { stop(String(args[1]), false); await actual.link(...args); stop(String(args[1]), true); },
    rename: async (...args: Parameters<typeof actual.rename>) => { stop(String(args[1]), false); await actual.rename(...args); stop(String(args[1]), true); },
  };
});

const temporary: string[] = [];
const originalArgv = process.argv;
const originalExit = process.exitCode;
const CLAIM = { state: "dueSoon", source: "tasks", field: ["dueSoon"], label: "NEXT 2 DAYS", start: 1, end: 3, inclusiveEnd: false };

/** Snapshot every synthetic retained file, including journals and kept evidence. */
async function bytes(dir: string): Promise<Record<string, string>> {
  const found: Record<string, string> = {};
  const visit = async (path: string, name: string): Promise<void> => {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const child = join(path, entry.name);
      const relative = `${name}${entry.name}`;
      if (entry.isDirectory()) await visit(child, `${relative}/`);
      else found[relative] = (await readFile(child)).toString("base64");
    }
  };
  await visit(dir, "");
  return found;
}

/** Only local frozen source and valid prospective records are constructed. */
async function setup(manual = false, message = "manual source verification pending") {
  const dir = await mkdtemp(join(tmpdir(), "publication-"));
  temporary.push(dir);
  const paths = runPaths(dir);
  await mkdir(join(paths.project, "src", "sources"), { recursive: true });
  await writeFile(join(paths.project, "src", "sources", "tasks.ts"), "// Calendar window\nconst soon = days(now, 1, 2);\n");
  const turn = await syntheticTurn(paths);
  const { subjectEnd: end } = turn;
  await writeFile(paths.record, JSON.stringify({ scenario: "omnifocus-counts", arm: "jsx", commit: "sentinel-source", ...turn }));
  const scenario = await readAgentScenario(join(OBSERVER_CWD, "scenarios/omnifocus-counts"));
  if (scenario.grading !== "count-keys") throw new Error("test requires count keys");
  const empty = emptyResults(scenario);
  if (!("prediction" in empty)) throw new Error("test requires count-key results");
  const results: CountKeysResults = { ...empty, run: { ...empty.run, commit: "sentinel-source" }, checks: manual ? [{ check: "keys", ok: null, message }] : [] };
  const file = join(paths.dir, "results.json");
  await writeFile(file, JSON.stringify(results));
  const tasks = source("tasks", { dueSoon: "integer" });
  producers.open.mockResolvedValue({ project: paths.project, broken: undefined, loadDeck: vi.fn().mockRejectedValue(new Error("no execution")), node: vi.fn().mockRejectedValue(new Error("no execution")), close: vi.fn().mockResolvedValue(undefined) });
  producers.judge.mockResolvedValue({ deck: { loaded: standIn([tasks], tasks, () => 0, OPENING), located: { keys: new Map(), problems: [], unreadable: new Map(), pendingWindows: [CLAIM] } }, checks: [{ check: "keys", ok: null, message }] });
  producers.observe.mockResolvedValue(new Map());
  producers.keep.mockResolvedValue({ dir: join(paths.dir, "code/results"), kept: [], leftOut: [] });
  process.argv = [process.execPath, join(OBSERVER_CWD, "scripts/evals/score.ts"), paths.dir, file];
  if (manual) {
    await writeFile(join(paths.dir, "mechanical-results.json"), JSON.stringify(results));
    await writeFile(join(paths.dir, "window-claims.json"), JSON.stringify({ claims: [CLAIM], pendingOnly: true }));
    await recordScored(paths, end, file);
  }
  const evidence = { subjectEndSha256: end.manifestSha256, windows: [{ claim: CLAIM, matches: true, rationale: "Source computes the two named calendar days.", citations: [{ file: "src/sources/tasks.ts", firstLine: 2, lastLine: 2, quote: "const soon = days(now, 1, 2);" }] }] };
  return { paths, file, end, evidence };
}

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  faults.target = ""; faults.after = false; faults.partialResult = false;
  producers.reader.mockRejectedValue(new Error("A test must never dispatch a reader."));
});
afterEach(async () => {
  process.argv = originalArgv;
  process.exitCode = originalExit;
  faults.target = ""; faults.partialResult = false;
  await Promise.all(temporary.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

it.each(["scoring-publication.json", "mechanical-results.json", "sealed-scored.json"])("completes interruption after %s visibility without another execution, observation or reader", async (boundary) => {
  const { paths, file, end } = await setup();
  faults.target = join(paths.dir, boundary); faults.after = true;
  await expect(import("./score.ts")).rejects.toThrow(/synthetic publication interruption/);
  const mechanical = await readFile(join(paths.dir, "mechanical-results.json")).catch(() => undefined);
  vi.resetModules();
  if (boundary === "sealed-scored.json") await expect(import("./score.ts")).rejects.toThrow(/already has retained sealed results/);
  else await expect(import("./score.ts")).resolves.toBeDefined();
  if (mechanical !== undefined) expect(await readFile(join(paths.dir, "mechanical-results.json"))).toEqual(mechanical);
  await expect(assertScored(paths, end, file)).resolves.toBeUndefined();
  expect(producers.open).toHaveBeenCalledOnce();
  expect(producers.judge).toHaveBeenCalledOnce();
  expect(producers.observe).toHaveBeenCalledOnce();
  expect(producers.keep).toHaveBeenCalledOnce();
  expect(producers.reader).not.toHaveBeenCalled();
  const before = await bytes(paths.dir);
  vi.resetModules();
  await expect(import("./score.ts")).rejects.toThrow(/already has retained sealed results/);
  expect(await bytes(paths.dir)).toEqual(before);
});

it.each(["before replacement", "partial staging write"])("finishes manual publication after %s without truncating or replacing retained evidence", async (kind) => {
  const { paths, file, end, evidence } = await setup(true);
  const original = await readFile(file, "utf8");
  const mechanical = await readFile(join(paths.dir, "mechanical-results.json"));
  const receipt = await readFile(join(paths.dir, "sealed-scored.json"));
  if (kind === "before replacement") faults.target = file;
  else faults.partialResult = true;
  await expect(finalizeWindows(paths, file, evidence)).rejects.toThrow(/synthetic/);
  expect(await readFile(file, "utf8")).toBe(original);
  const retainedEvidence = await readFile(join(paths.dir, "window-evidence.json"));
  await finalizeWindows(paths, file, evidence);
  expect((JSON.parse(await readFile(file, "utf8")) as CountKeysResults).checks[0]?.ok).toBe(true);
  expect(await readFile(join(paths.dir, "window-evidence.json"))).toEqual(retainedEvidence);
  expect(await readFile(join(paths.dir, "mechanical-results.json"))).toEqual(mechanical);
  expect(await readFile(join(paths.dir, "sealed-scored.json"))).toEqual(receipt);
  await expect(assertScored(paths, end, file)).resolves.toBeUndefined();
  expect(producers.open).not.toHaveBeenCalled();
  expect(producers.reader).not.toHaveBeenCalled();
});

it.each(["mechanical-results.json", "run.json", "results.json", "project/src/sources/tasks.ts"])("refuses a conflicting %s before any recovery writes", async (target) => {
  const { paths } = await setup();
  faults.target = join(paths.dir, "mechanical-results.json"); faults.after = true;
  await expect(import("./score.ts")).rejects.toThrow(/synthetic publication interruption/);
  await writeFile(join(paths.dir, target), "conflicting retained bytes");
  const before = await bytes(paths.dir);
  vi.resetModules();
  await expect(import("./score.ts")).rejects.toThrow();
  expect(await bytes(paths.dir)).toEqual(before);
  expect(producers.open).toHaveBeenCalledOnce();
  expect(producers.reader).not.toHaveBeenCalled();
});

it("refuses changed manual evidence after interruption and preserves every retained byte", async () => {
  const { paths, file, evidence } = await setup(true);
  faults.target = file;
  await expect(finalizeWindows(paths, file, evidence)).rejects.toThrow(/synthetic/);
  const before = await bytes(paths.dir);
  await expect(finalizeWindows(paths, file, { ...evidence, windows: evidence.windows.map((window) => ({ ...window, matches: false })) })).rejects.toThrow();
  expect(await bytes(paths.dir)).toEqual(before);
});

/** An intent is bound to the caller and frozen run, never authority for a new destination. */
it.each(["results path", "subject end", "run digest", "artifact bytes"])("refuses edited intent %s before any recovery writes", async (kind) => {
  const { paths, file, end } = await setup();
  faults.target = join(paths.dir, "scoring-publication.json"); faults.after = true;
  await expect(import("./score.ts")).rejects.toThrow(/synthetic publication interruption/);
  const target = join(paths.dir, "scoring-publication.json");
  const intent = JSON.parse(await readFile(target, "utf8")) as Record<string, unknown>;
  if (kind === "results path") intent["resultsFile"] = join(paths.dir, "unrelated-results.json");
  if (kind === "subject end") intent["subjectEnd"] = { ...end, manifestSha256: "wrong-subject" };
  if (kind === "run digest") intent["runRecordSha256"] = "wrong-run";
  if (kind === "artifact bytes") intent["mechanical"] = "edited retained output";
  await writeFile(target, JSON.stringify(intent));
  const before = await bytes(paths.dir);
  vi.resetModules();
  await expect(import("./score.ts")).rejects.toThrow();
  expect(await bytes(paths.dir)).toEqual(before);
  expect(producers.open).toHaveBeenCalledOnce();
  expect(producers.reader).not.toHaveBeenCalled();
  expect(await readFile(file, "utf8")).not.toBe("edited retained output");
});

it("revalidates an identical completed manual judgment without rewriting any byte", async () => {
  const { paths, file, evidence } = await setup(true);
  await finalizeWindows(paths, file, evidence);
  const before = await bytes(paths.dir);
  await finalizeWindows(paths, file, evidence);
  expect(await bytes(paths.dir)).toEqual(before);
});

it("refuses a repeated manual judgment after hand grading and preserves those fields", async () => {
  const { paths, file, evidence } = await setup(true);
  await finalizeWindows(paths, file, evidence);
  const result = JSON.parse(await readFile(file, "utf8")) as CountKeysResults;
  await writeFile(file, JSON.stringify({ ...result, intentShare: { ...result.intentShare, share: 0.5, intentLines: 1, plumbingLines: 1 } }));
  const before = await bytes(paths.dir);
  await expect(finalizeWindows(paths, file, evidence)).rejects.toThrow(/Conflicting publication result bytes/);
  expect(await bytes(paths.dir)).toEqual(before);
});

it("refuses invalid UTF-8 artifact bytes even when decoding would equal the intended text", async () => {
  const { paths } = await setup(false, "pending \uFFFD");
  faults.target = join(paths.dir, "mechanical-results.json"); faults.after = true;
  await expect(import("./score.ts")).rejects.toThrow(/synthetic publication interruption/);
  const file = join(paths.dir, "mechanical-results.json");
  const original = await readFile(file);
  const position = original.indexOf(Buffer.from("\uFFFD"));
  expect(position).toBeGreaterThanOrEqual(0);
  await writeFile(file, Buffer.concat([original.subarray(0, position), Buffer.from([255]), original.subarray(position + 3)]));
  const before = await bytes(paths.dir);
  vi.resetModules();
  await expect(import("./score.ts")).rejects.toThrow();
  expect(await bytes(paths.dir)).toEqual(before);
  expect(producers.open).toHaveBeenCalledOnce();
});
