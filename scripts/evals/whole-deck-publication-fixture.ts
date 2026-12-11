/**
 * Isolated publication inputs and filesystem faults for one test file.
 * Import this fixture before the test file's publication and filesystem bindings.
 */
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, vi } from "vitest";
import { createWholeDeckFixture } from "./whole-deck-fixture.ts";
import { emptyResults } from "./results.ts";
import { runPaths } from "./run-dir.ts";
import { readAgentScenario } from "./scenario.ts";
import { OBSERVER_CWD } from "./subject-end.ts";
import { syntheticTurn } from "./synthetic-turn.ts";
import { retainWholeDeckAdmission } from "./whole-deck-publication.ts";
import { freezeWholeDeckReader } from "./whole-deck-reader.ts";
import { readInstruments, readingPrompt } from "./whole-deck.ts";
import { readWholeDeckMapping } from "./whole-deck-mapping.ts";
import { observeWholeDeck } from "./whole-deck-observer.ts";
import { wholeDeckCoverage } from "./whole-deck-observation.ts";
import { inScoringZone } from "./truth.ts";
import { captureWholeDeckProcessInputs } from "./whole-deck-process.ts";
import { encodeValue } from "./wire.ts";
import type { LoadedDeck } from "../fixtures/deck.ts";

/** Inject filesystem interruptions for a single test, after the selected write commits. */
const fault = vi.hoisted(() => ({ file: "", editAfter: "", target: "", replacement: "" }));
export { fault };
vi.mock("node:fs/promises", async (original) => {
  const actual = await original<typeof import("node:fs/promises")>();
  return { ...actual, link: async (...args: Parameters<typeof actual.link>) => {
    await actual.link(...args);
    if (args[1] === fault.editAfter) { fault.editAfter = ""; await actual.writeFile(fault.target, fault.replacement); }
    if (String(args[1]) === fault.file) { fault.file = ""; throw new Error("synthetic whole-deck publication interruption"); }
  }, rename: async (...args: Parameters<typeof actual.rename>) => {
    await actual.rename(...args);
    if (String(args[1]) === fault.file) { fault.file = ""; throw new Error("synthetic whole-deck publication interruption"); }
  } };
});
const temporary: string[] = [];
afterEach(async () => { fault.file = ""; fault.editAfter = ""; fault.target = ""; fault.replacement = ""; await Promise.all(temporary.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))); });

/** Retained files require exact per-file bytes; generic deep equality expands large Buffers into per-byte entries. */
export function sameFileBytes(actual: readonly Buffer[], expected: readonly Buffer[]): boolean {
  return actual.length === expected.length && actual.every((bytes, index) => {
    const original = expected[index];
    return original !== undefined && bytes.equals(original);
  });
}

/**
 * Prepare the retained evidence for one publication attempt. The test supplies
 * the trusted loader for its own fixture project when it needs a complete packet.
 */
export async function preparePublication(loadDeck: (project: string, bundle: string) => Promise<LoadedDeck>, complete = false) {
  const fixture = await createWholeDeckFixture(); temporary.push(fixture.dir);
  const paths = runPaths(fixture.dir);
  await mkdir(join(paths.deckKit, ".claude-plugin"), { recursive: true });
  await writeFile(join(paths.deckKit, ".claude-plugin/plugin.json"), await readFile(join(OBSERVER_CWD, "deck-kit/.claude-plugin/plugin.json")));
  const scenario = await readAgentScenario(join(OBSERVER_CWD, "scenarios/whole-deck"));
  if (scenario.grading !== "whole-deck") throw new Error("whole-deck required");
  const scope = await freezeWholeDeckReader(paths, scenario);
  const loaded = complete ? await inScoringZone(() => loadDeck(fixture.project, join(fixture.dir, "publication.mjs"))) : undefined;
  const admitted = loaded === undefined ? undefined : await readWholeDeckMapping(fixture.mappingFile, fixture.project, loaded);
  const observed = loaded === undefined || admitted === undefined ? undefined : await inScoringZone(() => observeWholeDeck(loaded, admitted));
  const turn = await syntheticTurn(paths);
  const { subjectEnd: end } = turn;
  await writeFile(paths.record, JSON.stringify({ scenario: "whole-deck", arm: "jsx", commit: "synthetic-source", ...turn, readerContextSha256: scope.contextSha256 }));
  const empty = emptyResults(scenario);
  const answers = (await readInstruments(scenario)).questions.map(({ id }) => ({ id, shows: "synthetic prediction", fires: "synthetic prediction", where: "src/deck.ts:1" }));
  if (!("readingTest" in empty)) throw new Error("whole-deck required");
  const results = JSON.stringify({ ...empty, run: { ...empty.run, commit: "synthetic-source" }, readingTest: { ...empty.readingTest, answers, dispatch: "supplied synthetic answers", ...(observed === undefined ? {} : { coverage: wholeDeckCoverage(observed) }) } });
  const file = join(paths.dir, "results.json"); await writeFile(file, JSON.stringify(empty));
  const prompt = `Read only the study project at this absolute path: ${paths.project}. Use absolute target paths for every read.\n\n${readingPrompt((await readInstruments(scenario)).questions)}`;
  const packet = { process: await captureWholeDeckProcessInputs(paths), mapping: await readFile(fixture.mappingFile, "utf8"), observations: observed === undefined ? "{}" : JSON.stringify(encodeValue(observed)), predictions: JSON.stringify({ answers, dispatch: "supplied synthetic answers", contextSha256: scope.contextSha256, receipt: { kind: "supplied", prompt, output: JSON.stringify({ answers }), stderr: "" } }), results };
  const admissionSha256 = loaded !== undefined && admitted !== undefined ? await retainWholeDeckAdmission(paths, end, packet.mapping, loaded.sources, admitted.inspections) : "";
  return { paths, end, file, packet, admissionSha256, admittedBefore: JSON.stringify(empty) };
}

/** One literal synthetic hand judgment is reused across interruption boundaries, never regenerated from a rerun. */
export async function handGrades(input: Awaited<ReturnType<typeof preparePublication>>) {
  const { createHash } = await import("node:crypto");
  const { decodeValue } = await import("./wire.ts");
  const { parseWholeDeckObservations } = await import("./whole-deck-observation.ts");
  const { end, packet } = input;
  const scenario = await readAgentScenario(join(OBSERVER_CWD, "scenarios/whole-deck"));
  if (scenario.grading !== "whole-deck") throw new Error("whole-deck required");
  const observations = parseWholeDeckObservations(decodeValue(JSON.parse(packet.observations)), packet.mapping);
  const instruments = await readInstruments(scenario);
  return {
    subjectEndSha256: end.manifestSha256,
    mechanicalSha256: createHash("sha256").update(packet.results).digest("hex"),
    processInputsSha256: createHash("sha256").update(packet.process).digest("hex"),
    items: Object.fromEntries(instruments.items.map(({ id }) => [id, { verdict: "delivered", evidence: ["src/deck.ts:1"], reason: "Synthetic hand judgment used only to prove finalization aggregation." }])),
    parts: observations.questions.flatMap((question) => question.parts).map((part) => ({ part: part.id, right: part.status === "observed" ? true : null, evidence: "Compared retained trace with retained synthetic prediction; no static key." })),
    intentShare: { share: 1, intentLines: 1, plumbingLines: 0, plumbing: [] },
    checkpoints: scenario.checkpoints.map((checkpoint, index) => ({ checkpoint, result: index < 6 ? "pass" : "partial", transcript: "whole-deck-process-inputs.json: retained synthetic provenance or explicit absence." })),
    uptake: { id: "UP01", result: "partial", evidence: "Synthetic fixture retains lifecycle coverage; authored-test uptake is a separate hand assessment." },
  };
}
