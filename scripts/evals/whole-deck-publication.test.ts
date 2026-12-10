/** Whole-deck publication recovers retained intent without another execution or reader. */
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { createWholeDeckFixture } from "./whole-deck-fixture.ts";
import { emptyResults } from "./results.ts";
import { runPaths } from "./run-dir.ts";
import { readAgentScenario } from "./scenario.ts";
import { OBSERVER_CWD } from "./subject-end.ts";
import { syntheticTurn } from "./synthetic-turn.ts";
import { publishWholeDeck, recoverWholeDeckPublication, retainWholeDeckAdmission } from "./whole-deck-publication.ts";
import { freezeWholeDeckReader } from "./whole-deck-reader.ts";
import { readInstruments, readingPrompt } from "./whole-deck.ts";
import { loadDeck } from "../fixtures/load-deck.ts";
import { readWholeDeckMapping } from "./whole-deck-mapping.ts";
import { observeWholeDeck } from "./whole-deck-observer.ts";
import { wholeDeckCoverage } from "./whole-deck-observation.ts";
import { inScoringZone } from "./truth.ts";
import { captureWholeDeckProcessInputs } from "./whole-deck-process.ts";
import { encodeValue } from "./wire.ts";

const fault = vi.hoisted(() => ({ file: "", editAfter: "", target: "", replacement: "" }));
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
function sameFileBytes(actual: readonly Buffer[], expected: readonly Buffer[]): boolean {
  return actual.length === expected.length && actual.every((bytes, index) => {
    const original = expected[index];
    return original !== undefined && bytes.equals(original);
  });
}

/** Only a minimal sealed packet is needed here; the observer fixture independently proves all actual traces. */
async function setup(complete = false) {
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

describe("immutable whole-deck publication", () => {
  it("refuses an incomplete observation corpus before changing a target or retained evidence", async () => {
    const { paths, end, file, packet, admissionSha256, admittedBefore } = await setup(); const original = await readFile(file);
    await expect(publishWholeDeck(paths, end, file, packet, admissionSha256, admittedBefore)).rejects.toThrow(/observations|corpus|contract/i);
    expect(await readFile(file)).toEqual(original);
    expect(await recoverWholeDeckPublication(paths, end, file)).toBe("none");
  });
});


it.each(["whole-deck-publication.json", "whole-deck-observations.json", "whole-deck-predictions.json", "scoring-publication.json", "mechanical-results.json", "window-claims.json", "sealed-scored.json"])("completes an interrupted %s from retained exact intent with no producer callbacks", async (boundary) => {
  const { paths, end, file, packet, admissionSha256, admittedBefore } = await setup(true);
  const original = await readFile(file);
  fault.file = join(paths.dir, boundary);
  await expect(publishWholeDeck(paths, end, file, packet, admissionSha256, admittedBefore)).rejects.toThrow(/synthetic whole-deck publication interruption/);
  const state = await recoverWholeDeckPublication(paths, end, file);
  expect(state).toBe(boundary === "sealed-scored.json" ? "complete" : "recovered");
  expect(await readFile(file, "utf8")).toBe(packet.results);
  expect(await readFile(join(paths.dir, "whole-deck-observations.json"), "utf8")).toBe(packet.observations);
  expect(await recoverWholeDeckPublication(paths, end, file)).toBe("complete");
  await expect(publishWholeDeck(paths, end, file, packet, admissionSha256, admittedBefore)).rejects.toThrow(/already retained/);
  expect(await readFile(file)).not.toEqual(original);
}, 60_000);

it.each(["corrupt evidence", "conflicting target", "incomplete source end", "changed frozen role"])("preserves every original byte when recovery finds %s", async (failure) => {
  const { paths, end, file, packet, admissionSha256, admittedBefore } = await setup(true);
  fault.file = join(paths.dir, "mechanical-results.json");
  await expect(publishWholeDeck(paths, end, file, packet, admissionSha256, admittedBefore)).rejects.toThrow(/interruption/);
  if (failure === "corrupt evidence") await writeFile(join(paths.dir, "whole-deck-observations.json"), "corrupt retained observations");
  if (failure === "conflicting target") await writeFile(file, "hand grades must remain byte-identical");
  if (failure === "incomplete source end") await writeFile(join(paths.dir, "subject-end.json"), "{}");
  if (failure === "changed frozen role") await writeFile(join(paths.reader, "plugin/agents/reader.md"), "changed role");
  const before = await Promise.all([file, join(paths.dir, "whole-deck-observations.json"), join(paths.dir, "mechanical-results.json")].map((name) => readFile(name)));
  await expect(recoverWholeDeckPublication(paths, end, file)).rejects.toThrow();
  const after = await Promise.all([file, join(paths.dir, "whole-deck-observations.json"), join(paths.dir, "mechanical-results.json")].map((name) => readFile(name)));
  expect(sameFileBytes(after, before)).toBe(true);
}, 60_000);

/** One literal synthetic hand judgment is reused across interruption boundaries, never regenerated from a rerun. */
async function handGrades(input: Awaited<ReturnType<typeof setup>>) {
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

it("finalizes all hand grades from retained sealed evidence while preserving raw mechanics and refusing a different historical judgment", async () => {
  const input = await setup(true);
  const { paths, end, file, packet, admissionSha256, admittedBefore } = input;
  await publishWholeDeck(paths, end, file, packet, admissionSha256, admittedBefore);
  const evidence = await handGrades(input);
  const immutable = await Promise.all(["mechanical-results.json", "whole-deck-observations.json", "whole-deck-predictions.json", "sealed-scored.json"].map((name) => readFile(join(paths.dir, name))));
  const { finalizeWholeDeck } = await import("./whole-deck-finalization.ts");
  await finalizeWholeDeck(paths, file, evidence);
  const result = JSON.parse(await readFile(file, "utf8")) as Record<string, unknown>;
  expect(result["delivered"]).toMatchObject({ items: 255, delivered: 255, share: 1 });
  expect(result["readingTest"]).toMatchObject({ parts: 67, right: 67, accuracy: 1, coverage: { original: { eligible: 70, scored: 67 }, rt23: { eligible: 4, scored: 4, right: 4 } } });
  expect(result["process"]).toEqual({ original: { eligible: 6, pass: 6, fail: 0, partial: 0, unknown: 0 }, extended: { eligible: 9, pass: 6, fail: 0, partial: 3, unknown: 0 } });
  expect(result["study"]).toMatchObject({ uptake: { id: "UP01", result: "partial" } });
  expect(sameFileBytes(await Promise.all(["mechanical-results.json", "whole-deck-observations.json", "whole-deck-predictions.json", "sealed-scored.json"].map((name) => readFile(join(paths.dir, name)))), immutable)).toBe(true);
  const final = await readFile(file);
  await finalizeWholeDeck(paths, file, evidence);
  expect(await readFile(file)).toEqual(final);
  await expect(finalizeWholeDeck(paths, file, { ...evidence, uptake: { ...evidence.uptake, result: "pass" } })).rejects.toThrow(/differs|conflict|immutable|retained/i);
  expect(await readFile(file)).toEqual(final);
  expect(await recoverWholeDeckPublication(paths, end, file)).toBe("complete");
}, 60_000);


it.each(["whole-deck-finalization.json", "whole-deck-grades.json", "results.json"])("recovers final hand publication after %s without another grading input or producer", async (boundary) => {
  const input = await setup(true); const { paths, end, file, packet, admissionSha256, admittedBefore } = input;
  await publishWholeDeck(paths, end, file, packet, admissionSha256, admittedBefore);
  const evidence = await handGrades(input);
  const { finalizeWholeDeck } = await import("./whole-deck-finalization.ts");
  const { recoverWholeDeckFinalization } = await import("./whole-deck-publication.ts");
  const raw = await readFile(join(paths.dir, "whole-deck-observations.json"));
  fault.file = join(paths.dir, boundary);
  await expect(finalizeWholeDeck(paths, file, evidence)).rejects.toThrow(/synthetic whole-deck publication interruption/);
  await expect(recoverWholeDeckFinalization(paths, end, file)).resolves.toBe(true);
  expect(JSON.parse(await readFile(file, "utf8"))).toMatchObject({ delivered: { items: 255, delivered: 255 }, study: { uptake: { id: "UP01", result: "partial" } } });
  expect((await readFile(join(paths.dir, "whole-deck-observations.json"))).equals(raw)).toBe(true);
  const final = await readFile(file);
  await recoverWholeDeckFinalization(paths, end, file);
  expect(await readFile(file)).toEqual(final);
}, 60_000);

it("rejects invalid hand identities and unavailable truth before changing any result or grade artifact", async () => {
  const input = await setup(true); const { paths, file, packet, admissionSha256, admittedBefore } = input;
  await publishWholeDeck(paths, input.end, file, packet, admissionSha256, admittedBefore);
  const evidence = await handGrades(input);
  const { finalizeWholeDeck } = await import("./whole-deck-finalization.ts");
  const original = await readFile(file);
  const world = structuredClone(evidence); const worldPart = world.parts.find((part) => part.part === "RT16.fires.1");
  if (worldPart === undefined) throw new Error("world part missing"); worldPart.right = true;
  const wrongCheckpoint = structuredClone(evidence); const first = wrongCheckpoint.checkpoints[0];
  if (first === undefined) throw new Error("checkpoint missing"); first.checkpoint = "substituted wording";
  for (const invalid of [world, wrongCheckpoint, { ...evidence, uptake: { ...evidence.uptake, id: "UP02" } }, { ...evidence, processInputsSha256: "0".repeat(64) }, { ...evidence, checks: [] }, { ...evidence, parts: evidence.parts.slice(1) }]) {
    await expect(finalizeWholeDeck(paths, file, invalid)).rejects.toThrow(); expect(await readFile(file)).toEqual(original);
  }
  await expect(readFile(join(paths.dir, "whole-deck-finalization.json"))).rejects.toThrow(/ENOENT/);
}, 60_000);

it.each(["target", "raw observations", "hand grades"])("preserves corrupt/conflicting %s instead of repairing or regrading completed hand results", async (kind) => {
  const input = await setup(true); const { paths, end, file, packet, admissionSha256, admittedBefore } = input;
  await publishWholeDeck(paths, end, file, packet, admissionSha256, admittedBefore);
  const { finalizeWholeDeck } = await import("./whole-deck-finalization.ts");
  const { recoverWholeDeckFinalization } = await import("./whole-deck-publication.ts");
  await finalizeWholeDeck(paths, file, await handGrades(input));
  const target = kind === "target" ? file : join(paths.dir, kind === "raw observations" ? "whole-deck-observations.json" : "whole-deck-grades.json");
  await writeFile(target, "corrupt bytes and manual grades must be preserved");
  const before = await Promise.all([target, file, join(paths.dir, "mechanical-results.json")].map((name) => readFile(name)));
  await expect(recoverWholeDeckFinalization(paths, end, file)).rejects.toThrow();
  expect(sameFileBytes(await Promise.all([target, file, join(paths.dir, "mechanical-results.json")].map((name) => readFile(name))), before)).toBe(true);
}, 60_000);

it("refuses an admission changed after its original checked digest was returned, before approving publication", async () => {
  const { createHash } = await import("node:crypto");
  const { paths, end, file, packet, admittedBefore } = await setup(true);
  const admission = join(paths.dir, "whole-deck-admission.json");
  const original = await readFile(admission, "utf8");
  const expected = createHash("sha256").update(original).digest("hex");
  await writeFile(admission, `${original} `);
  const before = await readFile(file);
  await expect(publishWholeDeck(paths, end, file, packet, expected, admittedBefore)).rejects.toThrow(/admission.*digest|admission.*changed/i);
  expect(await readFile(file)).toEqual(before);
  expect(await readFile(admission, "utf8")).toBe(`${original} `);
}, 60_000);

it("rejects changed target bytes against the original admitted target before preparing a publication intent", async () => {
  const { paths, end, file, packet, admissionSha256, admittedBefore } = await setup(true);
  const edited = "Human result edit before whole publication\n"; await writeFile(file, edited);
  await expect(publishWholeDeck(paths, end, file, packet, admissionSha256, admittedBefore)).rejects.toThrow(/target|result.*changed|conflict/i);
  expect(await readFile(file, "utf8")).toBe(edited);
  expect(await recoverWholeDeckPublication(paths, end, file)).toBe("none");
}, 60_000);

it("preserves an edit after whole intent retention before the composed sealed publisher can read the target", async () => {
  const { paths, end, file, packet, admissionSha256, admittedBefore } = await setup(true);
  const edited = "Human result edit between publication boundaries\n";
  fault.editAfter = join(paths.dir, "whole-deck-publication.json"); fault.target = file; fault.replacement = edited;
  await expect(publishWholeDeck(paths, end, file, packet, admissionSha256, admittedBefore)).rejects.toThrow(/target|result.*changed|conflict/i);
  expect(await readFile(file, "utf8")).toBe(edited);
  const retained = JSON.parse(await readFile(join(paths.dir, "whole-deck-publication.json"), "utf8")) as { before: string; claims: string };
  expect(retained.before).toBe(admittedBefore);
  const { createHash } = await import("node:crypto");
  expect(JSON.parse(retained.claims)).toMatchObject({ targetBeforeSha256: createHash("sha256").update(admittedBefore).digest("hex") });
  await expect(recoverWholeDeckPublication(paths, end, file)).rejects.toThrow(/target|result|conflict/i);
  expect(await readFile(file, "utf8")).toBe(edited);
}, 60_000);
