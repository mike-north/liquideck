/** Synthetic load failures must leave diagnostic evidence without becoming grades, observations or permission to replay. */
import { createHash } from "node:crypto";
import { cp, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { afterEach, expect, it, vi } from "vitest";

import { isRecord } from "../fixtures/scenario.ts";
import type { ProjectRunner } from "../fixtures/project-runner.ts";
import { runClaude } from "./claude.ts";
import * as judging from "./judge.ts";
import { emptyResults } from "./results.ts";
import { readRunRecord, runPaths } from "./run-dir.ts";
import { readAgentScenario } from "./scenario.ts";
import * as sealed from "./sealed-runner.ts";
import { assertSubjectUnchanged, OBSERVER_CWD } from "./subject-end.ts";
import { syntheticTurn } from "./synthetic-turn.ts";
import { createWholeDeckFixture } from "./whole-deck-fixture.ts";
import { freezeWholeDeckReader } from "./whole-deck-reader.ts";
import { scoreWholeDeck } from "./whole-deck-score.ts";
import { inScoringZone } from "./truth.ts";

vi.mock("./claude.ts", async (original) => ({ ...await original<typeof import("./claude.ts")>(), runClaude: vi.fn().mockRejectedValue(new Error("Synthetic diagnostics must never call a reader.")) }));
/** Distinct planted causes let the assertions detect a generic-only error or a replacement verdict. */
const LOAD_CAUSE = "SYNTHETIC039: deck import deliberately refused";
const BROKEN_CAUSE = "SYNTHETIC039: later wire failure";
const temporary: string[] = [];
afterEach(async () => { vi.restoreAllMocks(); vi.clearAllMocks(); await Promise.all(temporary.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))); });

/** Only a newly generated inert consumer is frozen; no actual study source or reader material is read. */
async function setup(source = `/** Deliberately unloadable synthetic deck; no live effects. */\nthrow new Error(${JSON.stringify(LOAD_CAUSE)});\nexport const deck = {};\n`) {
  const fixture = await createWholeDeckFixture(); temporary.push(fixture.dir);
  const paths = runPaths(fixture.dir);
  await writeFile(join(paths.project, "src/deck.ts"), source);
  // Keep the synthetic project within the model's places so the planted
  // import failure, rather than unrelated fixture layout, is the load probe.
  await mkdir(join(paths.project, "src/sources"));
  await rename(join(paths.project, "src/sources.ts"), join(paths.project, "src/sources/index.ts"));
  await cp(paths.project, paths.baseline, { recursive: true, filter: (file) => !file.split("/").includes("node_modules") });
  await mkdir(join(paths.deckKit, ".claude-plugin"), { recursive: true });
  await writeFile(join(paths.deckKit, ".claude-plugin/plugin.json"), await readFile(join(OBSERVER_CWD, "deck-kit/.claude-plugin/plugin.json")));
  const scenario = await readAgentScenario(join(OBSERVER_CWD, "scenarios/whole-deck"));
  if (scenario.grading !== "whole-deck") throw new Error("Synthetic whole-deck scenario required.");
  const scope = await freezeWholeDeckReader(paths, scenario);
  const turn = await syntheticTurn(paths);
  const { subjectEnd: end } = turn;
  await writeFile(paths.record, JSON.stringify({ scenario: "whole-deck", arm: "jsx", fixture: "counter-only", preparedAt: "2026-11-09T00:00:00.000Z", commit: "synthetic-diagnostics-only", ...turn, readerContextSha256: scope.contextSha256 }));
  const record = await readRunRecord(paths);
  const initial = emptyResults(scenario);
  if (!("readingTest" in initial)) throw new Error("Synthetic whole-deck result required.");
  const file = join(paths.dir, "synthetic-results.json"); await writeFile(file, JSON.stringify(initial));
  return { fixture, paths, scenario, record, initial, file, end };
}

/** An independently specified failure packet must retain cause, ordered verdicts and diagnostic-only provenance. */
function expectLoadEvidence(packet: unknown): void {
  if (!isRecord(packet) || !Array.isArray(packet["checks"])) throw new Error("Missing structured diagnostic checks.");
  expect(packet["kind"]).toBe("whole-deck-load-check-diagnostics");
  expect(packet["deckLoaded"]).toBe(false);
  expect(packet["loadError"]).toContain(LOAD_CAUSE);
  const checks: readonly unknown[] = packet["checks"];
  expect(checks.map((check) => {
    if (!isRecord(check)) throw new Error("Missing structured check verdict.");
    expect(typeof check["message"]).toBe("string");
    return { check: check["check"], ok: check["ok"] };
  })).toEqual([
    { check: "diff-in-scope", ok: true }, { check: "places", ok: true },
    { check: "keys", ok: false }, { check: "tests", ok: false }, { check: "reach", ok: true },
  ]);
}

it.skipIf(process.platform !== "darwin")("retains the real sealed load cause and every completed check on disk before rejecting, without admission or reader work", async () => {
  const { fixture, paths, scenario, record, initial, file, end } = await setup();
  const judge = vi.spyOn(judging, "judgeProject");
  const open = vi.spyOn(sealed, "openSealedRunner");
  const before = await readFile(file, "utf8");
  await expect(inScoringZone(() => scoreWholeDeck(paths, record, scenario, initial, file, { mappingFile: fixture.mappingFile }))).rejects.toThrow("The whole deck could not be loaded");
  const diagnostics = await readFile(join(paths.dir, "whole-deck-load-checks.json"), "utf8");
  const packet: unknown = JSON.parse(diagnostics);
  expectLoadEvidence(packet);
  const completed: unknown = await judge.mock.results[0]?.value;
  if (!isRecord(completed)) throw new Error("Missing completed judgment.");
  expect(packet).toMatchObject({ subjectEnd: end, runRecordSha256: createHash("sha256").update(await readFile(paths.record)).digest("hex"), attemptSha256: createHash("sha256").update(await readFile(join(paths.dir, "whole-deck-attempt.json"))).digest("hex"), checks: completed["checks"] });
  for (const name of ["whole-deck-admission.json", "whole-deck-observations.json", "whole-deck-predictions.json", "mechanical-results.json", "sealed-scored.json", "whole-deck-publication.json"]) await expect(readFile(join(paths.dir, name))).rejects.toMatchObject({ code: "ENOENT" });
  await expect(readFile(join(paths.reader, "dispatch-attempt.json"))).rejects.toMatchObject({ code: "ENOENT" });
  expect(await readFile(file, "utf8")).toBe(before);
  expect(await readFile(join(paths.dir, "whole-deck-error.json"), "utf8")).toContain("The whole deck could not be loaded");
  await expect(scoreWholeDeck(paths, record, scenario, initial, file, { mappingFile: fixture.mappingFile })).rejects.toThrow(/attempt|replay|retained/i);
  expect(await readFile(join(paths.dir, "whole-deck-load-checks.json"), "utf8")).toBe(diagnostics);
  expect(open).toHaveBeenCalledOnce(); expect(judge).toHaveBeenCalledOnce(); expect(runClaude).not.toHaveBeenCalled();
  await expect(assertSubjectUnchanged(paths, end)).resolves.toBeUndefined();
}, 60_000);

it("preserves the original load cause separately when a broken-runner verdict replaces the keys verdict", async () => {
  const { fixture, paths, scenario, record, initial, file } = await setup();
  const loadDeck = vi.fn<ProjectRunner["loadDeck"]>().mockRejectedValue(new Error(LOAD_CAUSE));
  const close = vi.fn<ProjectRunner["close"]>().mockResolvedValue(undefined);
  const runner: sealed.SealedRunner = { project: paths.project, loadDeck, node: vi.fn().mockResolvedValue({ ok: false, output: "SYNTHETIC039: tooling refused" }), broken: BROKEN_CAUSE, close, diagnostics: () => Promise.resolve({ outputTail: "", exit: null, broken: BROKEN_CAUSE }) };
  vi.spyOn(sealed, "openSealedRunner").mockResolvedValueOnce(runner);
  await expect(scoreWholeDeck(paths, record, scenario, initial, file, { mappingFile: fixture.mappingFile })).rejects.toThrow(BROKEN_CAUSE);
  const packet: unknown = JSON.parse(await readFile(join(paths.dir, "whole-deck-load-checks.json"), "utf8"));
  expectLoadEvidence(packet);
  expect(packet).toMatchObject({ checks: [{ check: "diff-in-scope" }, { check: "places" }, { check: "keys", ok: false, message: `keys: ${BROKEN_CAUSE}` }, { check: "tests" }, { check: "reach" }] });
  expect(loadDeck).toHaveBeenCalledOnce(); expect(close).toHaveBeenCalledOnce(); expect(runClaude).not.toHaveBeenCalled();
});

it.each(["whole-deck-load-checks.json", "whole-deck-attempt.json"])("refuses existing %s before another project execution and preserves its bytes", async (name) => {
  const { fixture, paths, scenario, record, initial, file } = await setup();
  const artifact = join(paths.dir, name); const retained = "retained earlier diagnostic/attempt bytes\n";
  await writeFile(artifact, retained);
  const open = vi.spyOn(sealed, "openSealedRunner");
  await expect(scoreWholeDeck(paths, record, scenario, initial, file, { mappingFile: fixture.mappingFile })).rejects.toThrow(/retained|attempt|existing/i);
  expect(await readFile(artifact, "utf8")).toBe(retained);
  expect(open).not.toHaveBeenCalled(); expect(runClaude).not.toHaveBeenCalled();
});

it("rejects generic-only diagnostic evidence even if it has a load/check-shaped packet", () => {
  const generic = { kind: "whole-deck-load-check-diagnostics", deckLoaded: false, loadError: "The whole deck could not be loaded", checks: [
    { check: "diff-in-scope", ok: true, message: "Synthetic unchanged project" },
    { check: "places", ok: true, message: "Synthetic modules in their places" },
    { check: "keys", ok: false, message: "The whole deck could not be loaded" },
    { check: "tests", ok: false, message: "Synthetic tooling unavailable" },
    { check: "reach", ok: true, message: "Synthetic no app effects" },
  ] };
  expect(() => { expectLoadEvidence(generic); }).toThrow();
});

it("retains standalone completed checks without a scoring attempt and refuses even identical replacement bytes", async () => {
  const { paths, scenario, end } = await setup();
  const loadDeck = vi.fn<ProjectRunner["loadDeck"]>().mockRejectedValue(new Error(LOAD_CAUSE));
  const close = vi.fn<ProjectRunner["close"]>().mockResolvedValue(undefined);
  const runner: ProjectRunner = { project: paths.project, loadDeck, node: vi.fn().mockResolvedValue({ ok: false, output: "SYNTHETIC039: tooling refused" }), broken: undefined, close };
  const checked = await judging.judgeProject(paths, scenario, runner);
  const { retainWholeDeckLoadChecks } = await import("./whole-deck-diagnostics.ts");
  await retainWholeDeckLoadChecks(paths, end, checked);
  const file = join(paths.dir, "whole-deck-load-checks.json"); const before = await readFile(file, "utf8");
  expectLoadEvidence(JSON.parse(before));
  expect(JSON.parse(before)).toMatchObject({ attemptSha256: null, subjectEnd: end });
  await expect(retainWholeDeckLoadChecks(paths, end, checked)).rejects.toMatchObject({ code: "EEXIST" });
  await expect(retainWholeDeckLoadChecks(paths, end, { ...checked, loadError: "different cause" })).rejects.toMatchObject({ code: "EEXIST" });
  expect(await readFile(file, "utf8")).toBe(before);
  await expect(readFile(join(paths.dir, "whole-deck-attempt.json"))).rejects.toMatchObject({ code: "ENOENT" });
  expect(loadDeck).toHaveBeenCalledOnce(); expect(runClaude).not.toHaveBeenCalled();
});

it("protects the diagnostic packet from being chosen as the result destination before any execution", async () => {
  const { fixture, paths, scenario, record, initial } = await setup();
  const open = vi.spyOn(sealed, "openSealedRunner");
  await expect(scoreWholeDeck(paths, record, scenario, initial, join(paths.dir, "whole-deck-load-checks.json"), { mappingFile: fixture.mappingFile })).rejects.toThrow(/protected|conflicts/i);
  expect(open).not.toHaveBeenCalled(); expect(runClaude).not.toHaveBeenCalled();
});


it.skipIf(process.platform !== "darwin")("retains the real sealed child's distinctive stderr and exit facts even when wire closure reports only a generic load error", async () => {
  const fatal = "SYNTHETIC039_FATAL_DIAGNOSTIC";
  const { fixture, paths, scenario, record, initial, file, end } = await setup(`/** Synthetic fatal import; no app, network or action effects. */\nprocess.stderr.write(${JSON.stringify(fatal + "\n")});\nprocess.exit(7);\nexport const deck = {};\n`);
  const before = await readFile(file, "utf8");
  const open = vi.spyOn(sealed, "openSealedRunner");
  await expect(inScoringZone(() => scoreWholeDeck(paths, record, scenario, initial, file, { mappingFile: fixture.mappingFile }))).rejects.toThrow();
  const bytes = await readFile(join(paths.dir, "whole-deck-load-checks.json"), "utf8");
  const packet: unknown = JSON.parse(bytes);
  if (!isRecord(packet) || !isRecord(packet["sealedChild"])) throw new Error(`Missing retained sealed-child diagnostics: ${bytes}`);
  const tail = packet["sealedChild"]["outputTail"];
  if (typeof tail !== "string") throw new Error("Missing bounded child output tail.");
  expect(tail).toContain(fatal);
  expect(tail.length).toBeLessThanOrEqual(16 * 1024);
  expect(packet["sealedChild"]["broken"]).toBe(packet["loadError"]);
  expect(packet["sealedChild"]["exit"]).toEqual({ code: 7, signal: null });
  expect(packet).toMatchObject({ kind: "whole-deck-load-check-diagnostics", subjectEnd: end, deckLoaded: false });
  for (const name of ["whole-deck-admission.json", "whole-deck-observations.json", "whole-deck-predictions.json", "mechanical-results.json", "whole-deck-publication.json"]) await expect(readFile(join(paths.dir, name))).rejects.toMatchObject({ code: "ENOENT" });
  await expect(readFile(join(paths.reader, "dispatch-attempt.json"))).rejects.toMatchObject({ code: "ENOENT" });
  expect(await readFile(file, "utf8")).toBe(before);
  await expect(scoreWholeDeck(paths, record, scenario, initial, file, { mappingFile: fixture.mappingFile })).rejects.toThrow(/attempt|replay|retained/i);
  expect(await readFile(join(paths.dir, "whole-deck-load-checks.json"), "utf8")).toBe(bytes);
  expect(open).toHaveBeenCalledOnce(); expect(runClaude).not.toHaveBeenCalled();
  await expect(assertSubjectUnchanged(paths, end)).resolves.toBeUndefined();
}, 60_000);
