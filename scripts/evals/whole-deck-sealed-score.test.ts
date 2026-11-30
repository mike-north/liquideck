/** A synthetic no-model consumer proves the actual seal, scorer, immutable publisher and finalizer compose. */
import { createHash } from "node:crypto";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { afterEach, expect, it, vi } from "vitest";

import { isRecord } from "../fixtures/scenario.ts";
import { resultsProblems, emptyResults } from "./results.ts";
import { readRunRecord, runPaths } from "./run-dir.ts";
import { readAgentScenario } from "./scenario.ts";
import { sealApplies } from "./seal.ts";
import { assertSubjectUnchanged, OBSERVER_CWD } from "./subject-end.ts";
import { syntheticTurn } from "./synthetic-turn.ts";
import { inScoringZone } from "./truth.ts";
import { runClaude } from "./claude.ts";
import { finalizeWholeDeck } from "./whole-deck-finalization.ts";
import { createWholeDeckFixture } from "./whole-deck-fixture.ts";
import { parseWholeDeckObservations } from "./whole-deck-observation.ts";
import { recoverWholeDeckFinalization, retainedWholeDeckPacket } from "./whole-deck-publication.ts";
import { freezeWholeDeckReader } from "./whole-deck-reader.ts";
import { scoreWholeDeck } from "./whole-deck-score.ts";
import { readInstruments } from "./whole-deck.ts";
import { decodeValue } from "./wire.ts";

vi.mock("./claude.ts", async (original) => ({ ...await original<typeof import("./claude.ts")>(), runClaude: vi.fn().mockRejectedValue(new Error("The no-model sealed rehearsal must never dispatch a reader.")) }));
const temporary: string[] = [];
afterEach(async () => { await Promise.all(temporary.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))); });

/** Raw evidence digests bind sentinel finalization inputs without representing a real study judgment. */
function digest(bytes: string): string { return createHash("sha256").update(bytes).digest("hex"); }

it.skipIf(process.platform !== "darwin")("composes actual sealed scoring, supplied predictions and sentinel finalization without hiding unavailable project tools", async () => {
  expect(await sealApplies()).toBe(true);
  const fixture = await createWholeDeckFixture(); temporary.push(fixture.dir);
  const paths = runPaths(fixture.dir);
  await cp(paths.project, paths.baseline, { recursive: true, filter: (file) => !file.split("/").includes("node_modules") });
  await mkdir(join(paths.deckKit, ".claude-plugin"), { recursive: true });
  await writeFile(join(paths.deckKit, ".claude-plugin/plugin.json"), await readFile(join(OBSERVER_CWD, "deck-kit/.claude-plugin/plugin.json")));
  const scenario = await readAgentScenario(join(OBSERVER_CWD, "scenarios/whole-deck"));
  if (scenario.grading !== "whole-deck") throw new Error("Whole-deck scenario required.");
  const scope = await freezeWholeDeckReader(paths, scenario);
  const turn = await syntheticTurn(paths);
  const { subjectEnd: end } = turn;
  await writeFile(paths.record, JSON.stringify({ scenario: "whole-deck", arm: "jsx", fixture: "counter-only", preparedAt: "2026-11-08T00:00:00.000Z", commit: "synthetic-no-model-source", ...turn, readerContextSha256: scope.contextSha256 }));
  const record = await readRunRecord(paths);
  const initial = emptyResults(scenario);
  if (!("readingTest" in initial)) throw new Error("Whole-deck result required.");
  const file = join(paths.dir, "synthetic-results.json"); await writeFile(file, JSON.stringify(initial));
  const instruments = await readInstruments(scenario);
  const supplied = instruments.questions.map(({ id }) => ({ id, shows: "Unjudged synthetic no-model prediction", fires: "Unjudged synthetic no-model prediction", where: "src/deck.ts:1" }));
  const answersFile = join(paths.dir, "synthetic-answers.json"); await writeFile(answersFile, JSON.stringify({ answers: supplied }));
  await inScoringZone(() => scoreWholeDeck(paths, record, scenario, initial, file, { mappingFile: fixture.mappingFile, answersFile }));
  const packet = await retainedWholeDeckPacket(paths, end, file);
  const mechanical: unknown = JSON.parse(packet.results);
  expect(resultsProblems(mechanical, scenario)).toEqual([]);
  // The standalone fixture intentionally contains only public core/testing
  // artifacts. A missing TypeScript command remains a real failed check;
  // no stub command or synthetic pass stands in for project tooling.
  if (!isRecord(mechanical) || !Array.isArray(mechanical["checks"])) throw new Error("Missing actual sealed check results.");
  const checked: unknown = mechanical["checks"].find((check: unknown) => isRecord(check) && check["check"] === "tests");
  if (!isRecord(checked)) throw new Error("Missing actual project tooling check.");
  expect(checked["ok"]).toBe(false);
  expect(checked["message"]).toContain("tsc -p tsconfig.json failed");
  // Diagnostic retention cannot turn completed checks into new grade inputs.
  const diagnostics: unknown = JSON.parse(await readFile(join(paths.dir, "whole-deck-load-checks.json"), "utf8"));
  expect(diagnostics).toMatchObject({ kind: "whole-deck-load-check-diagnostics", deckLoaded: true, loadError: null, subjectEnd: end, checks: mechanical["checks"] });
  expect(mechanical).toMatchObject({ readingTest: { answers: supplied, coverage: { original: { eligible: 70, observed: 67, scored: 0 }, cross: { eligible: 27, observed: 27, scored: 0 }, rt23: { eligible: 4, observed: 4, scored: 0 } } } });
  const observed = parseWholeDeckObservations(decodeValue(JSON.parse(packet.observations)), packet.mapping);
  expect(observed.questions.flatMap((question) => question.parts)).toHaveLength(74);
  expect(await readFile(join(paths.dir, "mechanical-results.json"), "utf8")).toBe(packet.results);
  const originalRaw = await Promise.all(["whole-deck-mapping.json", "whole-deck-observations.json", "whole-deck-predictions.json", "whole-deck-process-inputs.json", "mechanical-results.json", "sealed-scored.json"].map((name) => readFile(join(paths.dir, name))));
  const sentinelGrades = {
    subjectEndSha256: end.manifestSha256, mechanicalSha256: digest(packet.results), processInputsSha256: digest(packet.process),
    items: Object.fromEntries(instruments.items.map(({ id }) => [id, { verdict: "missing", cause: "external", reported: true, evidence: ["Synthetic consumer only"], reason: "This no-model consumer is not a real delivered integration; sentinel input exercises publication only." }])),
    parts: observed.questions.flatMap((question) => question.parts).map((part) => ({ part: part.id, right: null, evidence: "No model or human prediction comparison was performed; this synthetic part remains unscored." })),
    intentShare: initial.intentShare,
    checkpoints: scenario.checkpoints.map((checkpoint) => ({ checkpoint, result: null, transcript: null })),
    uptake: { id: "UP01", result: null, evidence: null },
  };
  await finalizeWholeDeck(paths, file, sentinelGrades);
  const final = await readFile(file, "utf8");
  expect(resultsProblems(JSON.parse(final), scenario)).toEqual([]);
  expect(JSON.parse(final)).toMatchObject({ delivered: { items: 255, delivered: 0, missing: 255 }, readingTest: { coverage: { original: { scored: 0 } } }, study: { uptake: { id: "UP01", result: null } } });
  await expect(recoverWholeDeckFinalization(paths, end, file)).resolves.toBe(true);
  expect(await readFile(file, "utf8")).toBe(final);
  const afterRaw = await Promise.all(["whole-deck-mapping.json", "whole-deck-observations.json", "whole-deck-predictions.json", "whole-deck-process-inputs.json", "mechanical-results.json", "sealed-scored.json"].map((name) => readFile(join(paths.dir, name))));
  // Preserve each file's byte identity without per-byte object expansion.
  expect(afterRaw).toHaveLength(originalRaw.length);
  expect(afterRaw.every((bytes, index) => {
    const original = originalRaw[index];
    return original !== undefined && bytes.equals(original);
  })).toBe(true);
  await expect(scoreWholeDeck(paths, record, scenario, initial, file, { mappingFile: fixture.mappingFile, answersFile })).rejects.toThrow(/already.*sealed|retained sealed/i);
  await expect(assertSubjectUnchanged(paths, end)).resolves.toBeUndefined();
  expect(runClaude).not.toHaveBeenCalled();
}, 60_000);
