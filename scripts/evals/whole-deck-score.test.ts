/** Prospective scoring binds actual observations before one mocked reader and recovers without producer replay. */
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { loadDeck } from "../fixtures/load-deck.ts";
import { runClaude } from "./claude.ts";
import { dispatchReader } from "./judge.ts";
import { createWholeDeckFixture } from "./whole-deck-fixture.ts";
import { emptyResults, resultsProblems } from "./results.ts";
import { readRunRecord, runPaths } from "./run-dir.ts";
import { readAgentScenario } from "./scenario.ts";
import { freezeSubject, OBSERVER_CWD } from "./subject-end.ts";
import { syntheticTurn } from "./synthetic-turn.ts";
import { freezeWholeDeckReader } from "./whole-deck-reader.ts";
import { scoreWholeDeck } from "./whole-deck-score.ts";
import { readInstruments, readingPrompt } from "./whole-deck.ts";
import { inScoringZone } from "./truth.ts";

const producers = vi.hoisted(() => ({ open: vi.fn(), judge: vi.fn(), keep: vi.fn(), close: vi.fn(), fault: "", overlapMapping: "", mappingReads: 0, both: Promise.resolve(), opened: Promise.resolve(), releaseBoth: (): void => { /* Replaced by each overlap test's resolver. */ }, releaseOpen: (): void => { /* Replaced by each overlap test's resolver. */ } }));
vi.mock("./sealed-runner.ts", async (original) => ({ ...await original<typeof import("./sealed-runner.ts")>(), openSealedRunner: producers.open }));
vi.mock("./judge.ts", async (original) => ({ ...await original<typeof import("./judge.ts")>(), judgeProject: producers.judge }));
vi.mock("./kept-code.ts", async (original) => ({ ...await original<typeof import("./kept-code.ts")>(), keepCode: producers.keep }));
vi.mock("./claude.ts", async (original) => ({ ...await original<typeof import("./claude.ts")>(), runClaude: vi.fn().mockRejectedValue(new Error("A test must never call a real reader.")) }));
vi.mock("node:fs/promises", async (original) => {
  const actual = await original<typeof import("node:fs/promises")>();
  return { ...actual, readFile: async (...args: Parameters<typeof actual.readFile>) => {
    if (args[0] === producers.overlapMapping) {
      producers.mappingReads += 1;
      if (producers.mappingReads === 1) await producers.both;
      else if (producers.mappingReads === 2) { producers.releaseBoth(); await producers.opened; }
    }
    return actual.readFile(...args);
  }, link: async (...args: Parameters<typeof actual.link>) => {
    await actual.link(...args);
    if (String(args[1]) === producers.fault) { producers.fault = ""; throw new Error("synthetic score publication interruption"); }
  } };
});
const temporary: string[] = [];
beforeEach(() => { vi.clearAllMocks(); vi.mocked(runClaude).mockReset().mockRejectedValue(new Error("A test must never call a real reader.")); producers.fault = ""; producers.overlapMapping = ""; producers.mappingReads = 0; vi.stubEnv("CLAUDE_CODE_OAUTH_TOKEN", "sentinel-not-a-credential"); });
afterEach(async () => { vi.unstubAllEnvs(); await Promise.all(temporary.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))); });

/** Build only a synthetic system-temp consumer; no real study is prepared or launched. */
async function setup() {
  const fixture = await createWholeDeckFixture(); temporary.push(fixture.dir);
  const paths = runPaths(fixture.dir);
  const scenario = await readAgentScenario(join(OBSERVER_CWD, "scenarios/whole-deck"));
  if (scenario.grading !== "whole-deck") throw new Error("whole-deck required");
  await mkdir(join(paths.deckKit, ".claude-plugin"), { recursive: true });
  await writeFile(join(paths.deckKit, ".claude-plugin/plugin.json"), await readFile(join(OBSERVER_CWD, "deck-kit/.claude-plugin/plugin.json")));
  const scope = await freezeWholeDeckReader(paths, scenario);
  const loaded = await inScoringZone(() => loadDeck(fixture.project, join(fixture.dir, "score.mjs")));
  const turn = await syntheticTurn(paths);
  await writeFile(paths.record, JSON.stringify({ scenario: "whole-deck", arm: "jsx", fixture: "counter-only", preparedAt: "2026-11-08T00:00:00.000Z", commit: "synthetic-source", ...turn, readerContextSha256: scope.contextSha256 }));
  const record = await readRunRecord(paths);
  const initial = emptyResults(scenario);
  if (!("readingTest" in initial)) throw new Error("whole-deck required");
  const file = join(paths.dir, "results.json"); await writeFile(file, JSON.stringify(initial));
  const answers = (await readInstruments(scenario)).questions.map(({ id }) => ({ id, shows: "synthetic source prediction", fires: "synthetic source prediction", where: "src/deck.ts:1" }));
  const answersFile = join(paths.dir, "supplied-reader-answers.json"); await writeFile(answersFile, JSON.stringify({ answers }));
  producers.open.mockResolvedValue({ broken: undefined, close: producers.close, diagnostics: () => Promise.resolve({ outputTail: "", exit: null, broken: null }) }); producers.close.mockResolvedValue(undefined);
  producers.judge.mockResolvedValue({ deck: { loaded, located: undefined }, checks: [] });
  producers.keep.mockResolvedValue({ dir: "synthetic-kept-code", kept: [], leftOut: [] });
  return { fixture, paths, scenario, scope, record, initial, file, answersFile, answers };
}

it("seals74actual parts, preserves original prepared reader scope, and dispatches only one counted sentinel reader", async () => {
  const { fixture, paths, scenario, scope, record, initial, file, answers } = await setup();
  const executable = { path: join(fixture.dir, "synthetic-reader"), sha256: createHash("sha256").update("synthetic binary only").digest("hex") };
  await writeFile(executable.path, "synthetic binary only");
  vi.mocked(runClaude).mockResolvedValueOnce({ code: 0, stdout: JSON.stringify({ structured_output: { answers }, session_id: "sentinel-session", modelUsage: { "claude-sonnet-5-5": {} }, total_cost_usd: 0.37 }), stderr: "sentinel native stderr" });
  await inScoringZone(() => scoreWholeDeck(paths, record, scenario, initial, file, { mappingFile: fixture.mappingFile, executable }));
  const result = JSON.parse(await readFile(file, "utf8")) as Record<string, unknown>;
  expect(resultsProblems(result, scenario)).toEqual([]);
  expect(result["readingTest"]).toMatchObject({ answers, coverage: { original: { eligible: 70, observed: 67, scored: 0 }, rt23: { eligible: 4, observed: 4 } } });
  expect(vi.mocked(runClaude).mock.calls[0]?.[1].executable).toEqual(executable);
  expect(JSON.parse(await readFile(join(paths.reader, "dispatch-attempt.json"), "utf8"))).toMatchObject({ executable });
  const argv = vi.mocked(runClaude).mock.calls[0]?.[0] ?? [];
  expect(argv[argv.indexOf("--plugin-dir") + 1]).toBe(scope.pluginDir);
  const prompt = vi.mocked(runClaude).mock.calls[0]?.[1]?.input ?? "";
  expect(prompt).toContain("RT23"); expect(prompt).not.toContain("observer-mapping"); expect(prompt).not.toContain("UP01");
  expect(await readFile(join(paths.reader, "native-output.json"), "utf8")).toContain("0.37");
  await expect(scoreWholeDeck(paths, record, scenario, initial, file, { mappingFile: fixture.mappingFile })).rejects.toThrow(/already.*sealed|retained sealed/i);
  expect(runClaude).toHaveBeenCalledOnce(); expect(producers.open).toHaveBeenCalledOnce();
}, 60_000);

it("completes retained publication without another execution, observation or reader, including supplied-answer runs", async () => {
  const { fixture, paths, scenario, record, initial, file, answersFile } = await setup();
  producers.fault = join(paths.dir, "mechanical-results.json");
  await expect(inScoringZone(() => scoreWholeDeck(paths, record, scenario, initial, file, { mappingFile: fixture.mappingFile, answersFile }))).rejects.toThrow(/synthetic score publication interruption/);
  const kept = await readFile(join(paths.dir, "whole-deck-observations.json"));
  // Exact byte preservation must reject even one-byte corruption. Native
  // comparison avoids expanding a large Buffer into per-byte object entries.
  const changed = Buffer.from(kept); changed.writeUInt8(changed.readUInt8(0) ^ 1, 0);
  expect(changed.equals(kept)).toBe(false);
  await scoreWholeDeck(paths, record, scenario, initial, file, {});
  expect((await readFile(join(paths.dir, "whole-deck-observations.json"))).equals(kept)).toBe(true);
  expect(producers.open).toHaveBeenCalledOnce(); expect(producers.judge).toHaveBeenCalledOnce(); expect(runClaude).not.toHaveBeenCalled();
}, 60_000);

it.each(["bad-mapping", "altered-role", "source-write", "incomplete-source-end"])("rejects %s before any sentinel reader call while retaining original result bytes", async (failure) => {
  const { fixture, paths, scenario, record, initial, file, answersFile } = await setup();
  if (failure === "bad-mapping") await writeFile(fixture.mappingFile, '{"contract":"invented","sources":[]}');
  if (failure === "altered-role") await writeFile(join(paths.reader, "plugin/agents/reader.md"), "changed role");
  if (failure === "source-write") {
    producers.judge.mockImplementationOnce(async () => { await writeFile(join(paths.project, "src/planted.ts"), "post-subject write"); return { deck: undefined, checks: [] }; });
  }
  if (failure === "incomplete-source-end") await writeFile(join(paths.dir, "subject-end.json"), "{}");
  const before = await readFile(file);
  await expect(scoreWholeDeck(paths, record, scenario, initial, file, { mappingFile: fixture.mappingFile, answersFile })).rejects.toThrow();
  expect(await readFile(file)).toEqual(before); expect(runClaude).not.toHaveBeenCalled();
  if (failure === "bad-mapping") expect(await readFile(join(paths.dir, "whole-deck-error.json"), "utf8")).toMatch(/mapping/i);
}, 60_000);


it("preserves pre-existing hand grades by refusing a new mechanical pass before executing or calling a reader", async () => {
  const { fixture, paths, scenario, record, initial, file } = await setup();
  const graded = { ...initial, readingTest: { ...initial.readingTest, accuracy: 1, right: 70, parts: 70 } };
  await writeFile(file, JSON.stringify(graded)); const before = await readFile(file);
  await expect(scoreWholeDeck(paths, record, scenario, graded, file, { mappingFile: fixture.mappingFile })).rejects.toThrow(/hand grades|already graded|sealed scoring/i);
  expect(await readFile(file)).toEqual(before); expect(producers.open).not.toHaveBeenCalled(); expect(runClaude).not.toHaveBeenCalled();
});

it("retains malformed paid-reader output/cost and refuses replay after the one counted sentinel call", async () => {
  const { fixture, paths, scenario, record, initial, file } = await setup();
  vi.mocked(runClaude).mockResolvedValueOnce({ code: 0, stdout: JSON.stringify({ structured_output: { answers: [] }, total_cost_usd: 0.48, session_id: "failed-sentinel" }), stderr: "sentinel native stderr" });
  await expect(inScoringZone(() => scoreWholeDeck(paths, record, scenario, initial, file, { mappingFile: fixture.mappingFile }))).rejects.toThrow(/all23|question identities/);
  expect(await readFile(join(paths.reader, "native-output.json"), "utf8")).toContain("0.48");
  const native = await readFile(join(paths.reader, "result.json"));
  await expect(scoreWholeDeck(paths, record, scenario, initial, file, { mappingFile: fixture.mappingFile })).rejects.toThrow(/already.*attempt|replay/i);
  expect(await readFile(join(paths.reader, "result.json"))).toEqual(native);
  expect(runClaude).toHaveBeenCalledOnce(); expect(producers.open).toHaveBeenCalledOnce();
}, 60_000);


it("admits only one overlapping scoring caller before any project execution, even with identical frozen input bytes", async () => {
  const { fixture, paths, scenario, record, initial, file, answersFile } = await setup();
  producers.overlapMapping = fixture.mappingFile;
  producers.both = new Promise<void>((resolve) => { producers.releaseBoth = resolve; });
  producers.opened = new Promise<void>((resolve) => { producers.releaseOpen = resolve; });
  producers.open.mockImplementationOnce(() => { producers.releaseOpen(); return Promise.resolve({ broken: undefined, close: producers.close, diagnostics: () => Promise.resolve({ outputTail: "", exit: null, broken: null }) }); });
  const first = inScoringZone(() => scoreWholeDeck(paths, record, scenario, initial, file, { mappingFile: fixture.mappingFile, answersFile }));
  const second = scoreWholeDeck(paths, record, scenario, initial, file, { mappingFile: fixture.mappingFile, answersFile });
  const results = await Promise.allSettled([first, second]);
  expect(results.filter((entry) => entry.status === "fulfilled")).toHaveLength(1);
  expect(results.filter((entry) => entry.status === "rejected")).toHaveLength(1);
  expect(producers.open).toHaveBeenCalledOnce(); expect(producers.judge).toHaveBeenCalledOnce(); expect(runClaude).not.toHaveBeenCalled();
}, 60_000);

it("refuses leftover raw evidence before executing a new pass, preserving the existing bytes", async () => {
  const { fixture, paths, scenario, record, initial, file, answersFile } = await setup();
  const artifact = join(paths.dir, "whole-deck-observations.json"); await writeFile(artifact, "retained incomplete evidence");
  await expect(scoreWholeDeck(paths, record, scenario, initial, file, { mappingFile: fixture.mappingFile, answersFile })).rejects.toThrow(/retained|existing|conflict/i);
  expect(producers.open).not.toHaveBeenCalled(); expect(runClaude).not.toHaveBeenCalled();
  expect(await readFile(artifact, "utf8")).toBe("retained incomplete evidence");
});

it.each(["dispatch-attempt.json", "prompt.md", "native-output.json", "result.json", "stderr.txt", "launch-error.json"])(
  "refuses scoring and reader dispatch when %s is the only retained reader artifact",
  async (name) => {
    const { fixture, paths, scenario, scope, record, initial, file } = await setup();
    const artifact = join(paths.reader, name);
    // An interrupted attempt can leave an empty file at any reader destination.
    await writeFile(artifact, "");
    const readerEntries = await readdir(paths.reader);
    const prompt = readingPrompt((await readInstruments(scenario)).questions);

    await expect(scoreWholeDeck(paths, record, scenario, initial, file, { mappingFile: fixture.mappingFile }))
      .rejects.toThrow("An existing retained whole-deck reader attempt cannot trigger another project execution or reader call.");
    await expect(dispatchReader(paths, scenario.model, prompt, {}, scope))
      .rejects.toThrow("This whole-deck reader already has retained native output or a dispatch attempt; another reader call is refused.");

    expect(producers.open).not.toHaveBeenCalled();
    expect(runClaude).not.toHaveBeenCalled();
    expect(await readdir(paths.reader)).toEqual(readerEntries);
    expect(await readFile(artifact, "utf8")).toBe("");
  },
);

it("refuses a result destination inside the frozen study project before execution or reader cost", async () => {
  const { fixture, paths, scenario, record, initial, answersFile } = await setup();
  const inside = join(paths.project, "results.json"); await writeFile(inside, JSON.stringify(initial));
  const end = { ...await freezeSubject(paths, new Date().toISOString()), turnNumber: record.turns.length };
  const updated = { ...record, subjectEnd: end }; await writeFile(paths.record, JSON.stringify(updated));
  const before = await readFile(inside);
  await expect(inScoringZone(() => scoreWholeDeck(paths, updated, scenario, initial, inside, { mappingFile: fixture.mappingFile, answersFile }))).rejects.toThrow(/outside|protected|project/i);
  expect(await readFile(inside)).toEqual(before); expect(producers.open).not.toHaveBeenCalled(); expect(runClaude).not.toHaveBeenCalled();
}, 60_000);

it("rejects supplied observer answers reached through a linked parent inside the frozen project", async () => {
  const { fixture, paths, scenario, record, initial, file, answersFile } = await setup();
  const subjectAnswers = join(paths.project, "subject-answers.json");
  await writeFile(subjectAnswers, await readFile(answersFile));
  const end = { ...await freezeSubject(paths, new Date().toISOString()), turnNumber: record.turns.length };
  const updated = { ...record, subjectEnd: end }; await writeFile(paths.record, JSON.stringify(updated));
  const linked = join(fixture.dir, "linked-project"); await symlink(paths.project, linked);
  await expect(scoreWholeDeck(paths, updated, scenario, initial, file, { mappingFile: fixture.mappingFile, answersFile: join(linked, "subject-answers.json") })).rejects.toThrow(/outside|project/i);
  expect(producers.open).not.toHaveBeenCalled(); expect(runClaude).not.toHaveBeenCalled();
});

/** Result admission is exact bytes/absence; a later edit is never reapproved as publication input. */
it.each(["existing", "absent"])("preserves an %s target edited during producer work and refuses reader cost", async (state) => {
  const { fixture, paths, scenario, record, initial, file, answers } = await setup();
  if (state === "absent") await rm(file);
  const edited = `${JSON.stringify({ ...initial, intentShare: { share: 0.5, evidence: "Human edit during observation" } })}\n`;
  producers.keep.mockImplementationOnce(async () => { await writeFile(file, edited); return { dir: "synthetic-kept-code", kept: [], leftOut: [] }; });
  vi.mocked(runClaude).mockResolvedValueOnce({ code: 0, stdout: JSON.stringify({ structured_output: { answers }, total_cost_usd: 0.41 }), stderr: "sentinel stderr" });
  await expect(inScoringZone(() => scoreWholeDeck(paths, record, scenario, initial, file, { mappingFile: fixture.mappingFile }))).rejects.toThrow(/target|result.*changed|conflict/i);
  expect(await readFile(file, "utf8")).toBe(edited);
  expect(runClaude).not.toHaveBeenCalled();
  await expect(scoreWholeDeck(paths, record, scenario, initial, file, { mappingFile: fixture.mappingFile })).rejects.toThrow(/attempt|replay|retained/i);
  expect(producers.open).toHaveBeenCalledOnce();
}, 60_000);

it("preserves a target edited during the sole native reader, retaining paid output and refusing all replay", async () => {
  const { fixture, paths, scenario, record, initial, file, answers } = await setup();
  const edited = `${JSON.stringify({ ...initial, intentShare: { share: 0.75, evidence: "Human edit during reader" } })}\n`;
  vi.mocked(runClaude).mockImplementationOnce(async () => {
    await writeFile(file, edited);
    return { code: 0, stdout: JSON.stringify({ structured_output: { answers }, total_cost_usd: 0.62, session_id: "target-conflict-reader" }), stderr: "Retained target conflict sentinel stderr" };
  });
  await expect(inScoringZone(() => scoreWholeDeck(paths, record, scenario, initial, file, { mappingFile: fixture.mappingFile }))).rejects.toThrow(/target|result.*changed|conflict/i);
  expect(await readFile(file, "utf8")).toBe(edited);
  const native = await readFile(join(paths.reader, "native-output.json"), "utf8");
  expect(native).toContain("0.62"); expect(native).toContain("target-conflict-reader");
  expect(await readFile(join(paths.reader, "stderr.txt"), "utf8")).toContain("Retained target conflict");
  expect(await readFile(join(paths.reader, "dispatch-attempt.json"), "utf8")).not.toBe("");
  await expect(scoreWholeDeck(paths, record, scenario, initial, file, { mappingFile: fixture.mappingFile })).rejects.toThrow(/attempt|replay|retained/i);
  expect(await readFile(file, "utf8")).toBe(edited);
  expect(await readFile(join(paths.reader, "native-output.json"), "utf8")).toBe(native);
  expect(runClaude).toHaveBeenCalledOnce(); expect(producers.open).toHaveBeenCalledOnce();
}, 60_000);

/** Pin admission precedes all project work and new evidence; even unrelated retained bytes survive refusal. */
it("rejects a mismatched scoring executable before any attempt or producer artifact", async () => {
  const { fixture, paths, scenario, record, initial, file } = await setup();
  const executable = { path: join(fixture.dir, "synthetic-reader"), sha256: "0".repeat(64) };
  await writeFile(executable.path, "synthetic binary only");
  const before = await readdir(paths.dir); const readerBefore = await readdir(paths.reader); const resultBefore = await readFile(file);
  await expect(scoreWholeDeck(paths, record, scenario, initial, file, { mappingFile: fixture.mappingFile, executable })).rejects.toThrow(/executable.*(?:sha|digest)/i);
  expect(producers.open).not.toHaveBeenCalled(); expect(runClaude).not.toHaveBeenCalled();
  expect(await readdir(paths.dir)).toEqual(before); expect(await readdir(paths.reader)).toEqual(readerBefore);
  expect(await readFile(file)).toEqual(resultBefore);
});
