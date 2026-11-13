/**
 * Whole-deck publication composes exact-byte artifact installation and the
 * existing sealed source-end publication. Its own intent binds mappings,
 * observations and source-only predictions; recovery completes missing
 * files without executing a project, replaying observations or calling a
 * reader. Conflicts preserve original bytes, including hand grades.
 */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";

import type { RuntimeSource } from "../fixtures/deck.ts";
import { isRecord } from "../fixtures/scenario.ts";
import { publishAdmittedScored, recoverScored } from "./evidence-publication.ts";
import { installPublicationFile, readPublicationFile } from "./immutable-file.ts";
import { resultsProblems } from "./results.ts";
import { readRunRecord } from "./run-dir.ts";
import type { RunPaths, SubjectEnd } from "./run-dir.ts";
import { readAgentScenario } from "./scenario.ts";
import { assertObserverCwd, assertScored, assertSubjectUnchanged, OBSERVER_CWD, prepareScored } from "./subject-end.ts";
import { applyWholeDeckGrades } from "./whole-deck-grades.ts";
import type { MappedSourceInspection } from "./whole-deck-mapping.ts";
import { parseMappedSourceInspection, validateWholeDeckMapping } from "./whole-deck-mapping.ts";
import { parseWholeDeckObservations, wholeDeckCoverage } from "./whole-deck-observation.ts";
import { captureWholeDeckProcessInputs, parseWholeDeckProcessInputs } from "./whole-deck-process.ts";
import { WHOLE_DECK_CONTRACT } from "./whole-deck-protocol.ts";
import { verifyWholeDeckReader } from "./whole-deck-reader.ts";
import { wholeDeckResultsFile } from "./whole-deck-target.ts";
import { parseReadingAnswers, readInstruments, readingPrompt } from "./whole-deck.ts";
import { decodeValue, encodeValue } from "./wire.ts";

/** A complete sealed packet is retained before any result becomes visible. */
export interface WholeDeckPacket {
  readonly mapping: string;
  readonly observations: string;
  readonly predictions: string;
  readonly results: string;
  readonly process: string;
}
/** Fixed artifact destinations are code-owned, never paths taken from a journal. */
const ARTIFACTS = { mapping: "whole-deck-mapping.json", observations: "whole-deck-observations.json", predictions: "whole-deck-predictions.json", process: "whole-deck-process-inputs.json" } as const;
/** A journal binds both destination states and every sealed artifact exactly. */
interface WholeDeckIntent {
  readonly contract: typeof WHOLE_DECK_CONTRACT;
  readonly subjectEnd: SubjectEnd;
  readonly runRecordSha256: string;
  readonly resultsFile: string;
  /** Exact raw target bytes at score admission, or absence; later edits never redefine this preimage. */
  readonly before: string | null;
  readonly packet: WholeDeckPacket;
  readonly admission: string;
  readonly claims: string;
  readonly proof: string;
}
/** Hash raw bytes so even formatting-only mutation is visible at finalization. */
function digest(value: string): string { return createHash("sha256").update(value).digest("hex"); }
/** A known filename cannot be redirected by a retained journal. */
function journal(paths: RunPaths): string { return join(paths.dir, "whole-deck-publication.json"); }

/** Validate the packet using only retained source identities/data and frozen reader inputs, never replay. */
async function packetProblems(paths: RunPaths, end: SubjectEnd, file: string, packet: WholeDeckPacket, admission: string): Promise<void> {
  const record = await readRunRecord(paths);
  const scenario = await readAgentScenario(join(OBSERVER_CWD, "scenarios", record.scenario));
  if (record.arm !== "jsx" || record.scenario !== "whole-deck" || scenario.grading !== "whole-deck" || scenario.study === undefined || !isDeepStrictEqual(record.subjectEnd, end) || record.readerContextSha256 === undefined) throw new Error("Only a frozen current whole-deck run can publish observations.");
  const admitted: unknown = decodeValue(JSON.parse(admission));
  if (!isRecord(admitted) || !isDeepStrictEqual(Object.keys(admitted).sort(), ["contract", "subjectEnd", "runRecordSha256", "mappingSha256", "readerContextSha256", "sources", "inspections"].sort()) || admitted["contract"] !== WHOLE_DECK_CONTRACT || !isDeepStrictEqual(admitted["subjectEnd"], end) || admitted["runRecordSha256"] !== digest(await readFile(paths.record, "utf8")) || admitted["mappingSha256"] !== digest(packet.mapping) || admitted["readerContextSha256"] !== record.readerContextSha256 || !Array.isArray(admitted["sources"])) throw new Error("Whole-deck observations do not match retained admitted source identities and frozen inputs.");
  const faces = admitted["sources"].map((entry: unknown) => {
    if (!isRecord(entry) || Object.keys(entry).sort().join(",") !== "keep,name,shape" || typeof entry["name"] !== "string" || !isRecord(entry["shape"])) throw new Error("Invalid admitted source face.");
    const keep = entry["keep"];
    if (keep !== null && (typeof keep !== "number" || !Number.isSafeInteger(keep) || keep < 1)) throw new Error("Invalid admitted source kind.");
    return { name: entry["name"], shape: entry["shape"], ...(keep === null ? {} : { keep }), patch: () => { throw new Error("Recovery never patches a source."); } };
  });
  if (!Array.isArray(admitted["inspections"])) throw new Error("Missing retained public source inspection evidence.");
  const inspections = admitted["inspections"].map((value: unknown) => parseMappedSourceInspection(value));
  validateWholeDeckMapping(JSON.parse(packet.mapping), faces, inspections);
  const observed = parseWholeDeckObservations(decodeValue(JSON.parse(packet.observations)), packet.mapping);
  parseWholeDeckProcessInputs(JSON.parse(packet.process));
  if (packet.process !== await captureWholeDeckProcessInputs(paths)) throw new Error("Retained whole-deck process inputs changed after sealing.");
  const predictions: unknown = JSON.parse(packet.predictions);
  if (!isRecord(predictions) || !isDeepStrictEqual(Object.keys(predictions).sort(), ["answers", "contextSha256", "dispatch", "receipt"].sort()) || predictions["contextSha256"] !== record.readerContextSha256 || typeof predictions["dispatch"] !== "string") throw new Error("Predictions do not retain the original prepared reader scope.");
  const instruments = await readInstruments(scenario);
  if (!Array.isArray(predictions["answers"]) || predictions["answers"].some((answer: unknown) => !isRecord(answer) || Object.keys(answer).sort().join(",") !== "fires,id,shows,where")) throw new Error("Predictions must retain the exact reader JSON schema.");
  const answers = parseReadingAnswers({ answers: predictions["answers"] });
  if (!isDeepStrictEqual(answers.map((answer) => answer.id), instruments.questions.map((question) => question.id)) || answers.length !== observed.questions.length) throw new Error("Predictions must retain all exact question identities.");
  const results: unknown = JSON.parse(packet.results);
  if (resultsProblems(results, scenario).length > 0 || !isRecord(results) || !isRecord(results["run"]) || results["run"]["commit"] !== record.commit || !isRecord(results["readingTest"]) || !isDeepStrictEqual(results["readingTest"]["answers"], answers) || results["readingTest"]["dispatch"] !== predictions["dispatch"] || !isDeepStrictEqual(results["readingTest"]["coverage"], wholeDeckCoverage(observed))) throw new Error("Whole-deck result differs from the retained sealed run/predictions.");
  const scope = { project: paths.project, pluginDir: join(paths.reader, "plugin"), contextSha256: record.readerContextSha256 };
  const prompt = `Read only the study project at this absolute path: ${paths.project}. Use absolute target paths for every read.\n\n${readingPrompt(instruments.questions)}`;
  await verifyWholeDeckReader(paths, scope, prompt);
  const receipt = predictions["receipt"];
  if (!isRecord(receipt) || Object.keys(receipt).sort().join(",") !== "kind,output,prompt,stderr" || receipt["prompt"] !== prompt || typeof receipt["output"] !== "string" || typeof receipt["stderr"] !== "string" || receipt["kind"] !== "native" && receipt["kind"] !== "supplied") throw new Error("Predictions require the original reader input and native/supplied output receipt.");
  if (receipt["kind"] === "native") {
    if (await readPublicationFile(join(paths.reader, "native-output.json")) !== receipt["output"] || await readPublicationFile(join(paths.reader, "stderr.txt")) !== receipt["stderr"]) throw new Error("Native reader output/cost receipt changed.");
    const native: unknown = JSON.parse(receipt["output"]);
    if (!isRecord(native) || native["stdout"] !== await readPublicationFile(join(paths.reader, "result.json")) || await readPublicationFile(join(paths.reader, "prompt.md")) !== prompt || await readPublicationFile(join(paths.reader, "dispatch-attempt.json")) === null) throw new Error("Native reader attempt/output is incomplete.");
  } else if (!isDeepStrictEqual(parseReadingAnswers(JSON.parse(receipt["output"])), answers)) throw new Error("Supplied predictions differ from their retained raw JSON.");
  await assertSubjectUnchanged(paths, end);
  if (resolve(file) === paths.record) throw new Error("Results cannot replace their run record.");
}
/** Parse only the exact intent contract, then validate every retained byte before consulting it. */
async function retained(paths: RunPaths): Promise<WholeDeckIntent | undefined> {
  const text = await readPublicationFile(journal(paths));
  if (text === null) return undefined;
  const raw: unknown = JSON.parse(text);
  if (!isRecord(raw) || !isDeepStrictEqual(Object.keys(raw).sort(), ["contract", "subjectEnd", "runRecordSha256", "resultsFile", "before", "packet", "admission", "claims", "proof"].sort()) || raw["contract"] !== WHOLE_DECK_CONTRACT || !isRecord(raw["subjectEnd"]) || typeof raw["runRecordSha256"] !== "string" || typeof raw["resultsFile"] !== "string" || raw["before"] !== null && typeof raw["before"] !== "string" || !isRecord(raw["packet"]) || !isDeepStrictEqual(Object.keys(raw["packet"]).sort(), ["mapping", "observations", "predictions", "results", "process"].sort()) || Object.values(raw["packet"]).some((value) => typeof value !== "string") || typeof raw["admission"] !== "string" || typeof raw["claims"] !== "string" || typeof raw["proof"] !== "string") throw new Error("Malformed whole-deck publication intent.");
  return raw as unknown as WholeDeckIntent;
}
/** The original target preimage and raw artifacts share the sealed source-end identity; recovery cannot approve a different input. */
function claims(packet: WholeDeckPacket, admission: string, before: string | null): string {
  return `${JSON.stringify({ contract: WHOLE_DECK_CONTRACT, admissionSha256: digest(admission), targetBeforeSha256: before === null ? null : digest(before), artifacts: Object.fromEntries(Object.entries(ARTIFACTS).map(([key, name]) => [name, digest(packet[key as keyof typeof ARTIFACTS])])) })}\n`;
}
/** Verify all existing destinations before the first recovery write; completed evidence cannot be healed silently. */
async function validate(paths: RunPaths, end: SubjectEnd, file: string, intent: WholeDeckIntent): Promise<boolean> {
  if (!isDeepStrictEqual(intent.subjectEnd, end) || intent.resultsFile !== resolve(file) || intent.runRecordSha256 !== digest(await readFile(paths.record, "utf8")) || intent.claims !== claims(intent.packet, intent.admission, intent.before) || intent.proof !== await prepareScored(paths, end, file, intent.packet.results, intent.claims)) throw new Error("Whole-deck publication intent does not match this run/source/target.");
  if (await readPublicationFile(join(paths.dir, "whole-deck-admission.json")) !== intent.admission) throw new Error("Conflicting/corrupt retained whole-deck admission.");
  await packetProblems(paths, end, file, intent.packet, intent.admission);
  const proof = await readPublicationFile(join(paths.dir, "sealed-scored.json"));
  const complete = proof !== null;
  if (complete && proof !== intent.proof) throw new Error("Conflicting whole-deck sealed proof.");
  for (const [key, name] of Object.entries(ARTIFACTS)) {
    const actual = await readPublicationFile(join(paths.dir, name));
    const expected = intent.packet[key as keyof typeof ARTIFACTS];
    if (actual !== expected && (actual !== null || complete)) throw new Error("Conflicting/corrupt retained whole-deck evidence.");
  }
  for (const [name, expected] of [["mechanical-results.json", intent.packet.results], ["window-claims.json", intent.claims]]) {
    const actual = await readPublicationFile(join(paths.dir, String(name)));
    if (actual !== expected && (actual !== null || complete)) throw new Error("Conflicting retained sealed whole-deck mechanics.");
  }
  const target = await readPublicationFile(file);
  if (target !== intent.packet.results && target !== intent.before) {
    // A separately journaled final hand grade is not a scoring conflict;
    // its own immutable boundary validates that exact result below.
    const final = await retainedFinal(paths);
    if (!complete || final?.after !== target) throw new Error("Conflicting existing whole-deck result; original bytes are preserved.");
    if (await readPublicationFile(join(paths.dir, "whole-deck-grades.json")) === null) throw new Error("Completed whole-deck hand-grade evidence is missing/corrupt.");
    await validateFinalBinding(paths, end, file, intent.packet, final);
  } else if (complete && target !== intent.packet.results) throw new Error("Completed whole-deck results cannot revert to their pre-publication bytes.");
  return complete;
}
/** Finish only validated exact intent bytes, composing existing sealed recovery when its journal already exists. */
async function finish(paths: RunPaths, end: SubjectEnd, file: string, intent: WholeDeckIntent): Promise<void> {
  await installPublicationFile(journal(paths), `${JSON.stringify(intent)}\n`);
  for (const [key, name] of Object.entries(ARTIFACTS)) await installPublicationFile(join(paths.dir, name), intent.packet[key as keyof typeof ARTIFACTS]);
  if (!await recoverScored(paths, end, file)) await publishAdmittedScored(paths, end, file, intent.packet.results, intent.claims, intent.before);
}
/** Valid retained intent completes an interrupted publication with no producer callbacks. */
export async function recoverWholeDeckPublication(paths: RunPaths, end: SubjectEnd, givenFile: string): Promise<"none" | "recovered" | "complete"> {
  assertObserverCwd();
  const file = await wholeDeckResultsFile(paths, givenFile);
  const intent = await retained(paths);
  if (intent === undefined) return "none";
  if (await validate(paths, end, file, intent)) return "complete";
  await finish(paths, end, file, intent);
  return "recovered";
}
/** Publish complete sealed observations/predictions/results once, refusing conflicting retained intent. */
export async function prepareWholeDeckPublication(paths: RunPaths, end: SubjectEnd, givenFile: string, packet: WholeDeckPacket, admissionSha256: string, before: string | null): Promise<void> {
  assertObserverCwd();
  const file = await wholeDeckResultsFile(paths, givenFile);
  const admission = await readPublicationFile(join(paths.dir, "whole-deck-admission.json"));
  if (admission === null) throw new Error("Whole-deck observations require retained admitted mapping/source identities.");
  if (digest(admission) !== admissionSha256) throw new Error("The original checked admission digest changed before publication.");
  await packetProblems(paths, end, file, packet, admission);
  const existing = await retained(paths);
  if (existing !== undefined) throw new Error("A whole-deck publication intent is already retained; recover it without another scoring pass.");
  if (await readPublicationFile(file) !== before) throw new Error("The admitted whole-deck result target changed before publication; original bytes are preserved.");
  const intent: WholeDeckIntent = { contract: WHOLE_DECK_CONTRACT, subjectEnd: end, runRecordSha256: digest(await readFile(paths.record, "utf8")), resultsFile: resolve(file), before, packet, admission, claims: claims(packet, admission, before), proof: await prepareScored(paths, end, file, packet.results, claims(packet, admission, before)) };
  await validate(paths, end, file, intent);
  await installPublicationFile(journal(paths), `${JSON.stringify(intent)}\n`);
}

/** Complete a new packet's exact intent; all producer work precedes this publication boundary. */
export async function publishWholeDeck(paths: RunPaths, end: SubjectEnd, givenFile: string, packet: WholeDeckPacket, admissionSha256: string, before: string | null): Promise<void> {
  assertObserverCwd();
  const file = await wholeDeckResultsFile(paths, givenFile);
  await prepareWholeDeckPublication(paths, end, file, packet, admissionSha256, before);
  const intent = await retained(paths);
  if (intent === undefined) throw new Error("Missing prepared whole-deck publication intent.");
  await finish(paths, end, file, intent);
}

/** The original sealed bytes, verified before hand grading; they are never replaced by a final result. */
export async function retainedWholeDeckPacket(paths: RunPaths, end: SubjectEnd, givenFile: string): Promise<WholeDeckPacket> {
  assertObserverCwd();
  const file = await wholeDeckResultsFile(paths, givenFile);
  const intent = await retained(paths);
  if (intent === undefined || !await validate(paths, end, file, intent)) throw new Error("Whole-deck sealed publication must complete before final hand grading.");
  await assertScored(paths, end, file);
  return intent.packet;
}

/** Retain checked source identities/mapping before observations; neither recovery nor hand grading can reapprove them. */
export async function retainWholeDeckAdmission(paths: RunPaths, end: SubjectEnd, mapping: string, sources: readonly RuntimeSource[], inspections: readonly MappedSourceInspection[]): Promise<string> {
  assertObserverCwd();
  const record = await readRunRecord(paths);
  if (record.readerContextSha256 === undefined || !isDeepStrictEqual(record.subjectEnd, end)) throw new Error("Whole-deck admission requires original prepared inputs and subject-end evidence.");
  validateWholeDeckMapping(JSON.parse(mapping), sources, inspections);
  await assertSubjectUnchanged(paths, end);
  const admitted = `${JSON.stringify(encodeValue({ contract: WHOLE_DECK_CONTRACT, subjectEnd: end, runRecordSha256: digest(await readFile(paths.record, "utf8")), mappingSha256: digest(mapping), readerContextSha256: record.readerContextSha256, sources: sources.map((source) => ({ name: source.name, shape: source.shape, keep: inspections.find((entry) => entry.name === source.name)?.reading.retained ?? null })), inspections }))}\n`;
  await installPublicationFile(join(paths.dir, "whole-deck-admission.json"), admitted);
  await installPublicationFile(join(paths.dir, "whole-deck-mapping.json"), mapping);
  return digest(admitted);
}

/** A final judgment is another exact transaction; sealed facts and the first judgment remain immutable. */
interface WholeDeckFinalIntent {
  readonly contract: typeof WHOLE_DECK_CONTRACT;
  readonly subjectEnd: SubjectEnd;
  readonly runRecordSha256: string;
  readonly resultsFile: string;
  readonly mechanicalSha256: string;
  readonly before: string;
  readonly after: string;
  readonly evidence: string;
}
/** Parse a final hand intent without accepting producer callbacks, target paths or raw artifact replacements. */
async function retainedFinal(paths: RunPaths): Promise<WholeDeckFinalIntent | undefined> {
  const text = await readPublicationFile(join(paths.dir, "whole-deck-finalization.json"));
  if (text === null) return undefined;
  const raw: unknown = JSON.parse(text);
  if (!isRecord(raw) || !isDeepStrictEqual(Object.keys(raw).sort(), ["contract", "subjectEnd", "runRecordSha256", "resultsFile", "mechanicalSha256", "before", "after", "evidence"].sort()) || raw["contract"] !== WHOLE_DECK_CONTRACT || !isRecord(raw["subjectEnd"]) || ["runRecordSha256", "resultsFile", "mechanicalSha256", "before", "after", "evidence"].some((key) => typeof raw[key] !== "string")) throw new Error("Malformed retained whole-deck finalization intent.");
  return raw as unknown as WholeDeckFinalIntent;
}
/** Reproduce only hand-grade arithmetic from retained evidence; no project or reader runs. */
async function validateFinalBinding(paths: RunPaths, end: SubjectEnd, file: string, packet: WholeDeckPacket, final: WholeDeckFinalIntent): Promise<void> {
  if (!isDeepStrictEqual(final.subjectEnd, end) || final.resultsFile !== resolve(file) || final.runRecordSha256 !== digest(await readFile(paths.record, "utf8")) || final.mechanicalSha256 !== digest(packet.results) || final.before !== packet.results) throw new Error("Finalization intent conflicts with the retained sealed run.");
  const scenario = await readAgentScenario(join(OBSERVER_CWD, "scenarios", "whole-deck"));
  if (scenario.grading !== "whole-deck") throw new Error("Whole-deck finalization requires its current scenario.");
  if (final.after !== applyWholeDeckGrades(packet, end.manifestSha256, scenario, await readInstruments(scenario), JSON.parse(final.evidence))) throw new Error("Finalization intent differs from its retained original hand judgment.");
  const evidence = await readPublicationFile(join(paths.dir, "whole-deck-grades.json"));
  if (evidence !== null && evidence !== final.evidence) throw new Error("Conflicting/corrupt retained whole-deck hand grades.");
}
/** Publish an exact hand judgment once; repeats may finish interruption, never replace a historical judgment. */
export async function publishWholeDeckFinalization(paths: RunPaths, end: SubjectEnd, givenFile: string, after: string, evidence: string): Promise<void> {
  assertObserverCwd();
  const file = await wholeDeckResultsFile(paths, givenFile);
  const packet = await retainedWholeDeckPacket(paths, end, file);
  const final: WholeDeckFinalIntent = { contract: WHOLE_DECK_CONTRACT, subjectEnd: end, runRecordSha256: digest(await readFile(paths.record, "utf8")), resultsFile: resolve(file), mechanicalSha256: digest(packet.results), before: packet.results, after, evidence };
  const existing = await retainedFinal(paths);
  if (existing !== undefined && !isDeepStrictEqual(existing, final)) throw new Error("Final hand grading differs from the retained immutable original judgment.");
  await validateFinalBinding(paths, end, file, packet, final);
  const current = await readPublicationFile(file);
  if (current !== final.before && (existing === undefined || current !== final.after)) throw new Error("Conflicting existing whole-deck hand grades; original bytes are preserved.");
  await installPublicationFile(join(paths.dir, "whole-deck-finalization.json"), `${JSON.stringify(final)}\n`);
  await installPublicationFile(join(paths.dir, "whole-deck-grades.json"), final.evidence);
  await installPublicationFile(file, final.after, final.before);
}
/** A validated retained hand intent can complete missing publication artifacts without another grading input. */
export async function recoverWholeDeckFinalization(paths: RunPaths, end: SubjectEnd, givenFile: string): Promise<boolean> {
  assertObserverCwd();
  const file = await wholeDeckResultsFile(paths, givenFile);
  const final = await retainedFinal(paths);
  if (final === undefined) return false;
  const packet = await retainedWholeDeckPacket(paths, end, file);
  await validateFinalBinding(paths, end, file, packet, final);
  await publishWholeDeckFinalization(paths, end, file, final.after, final.evidence);
  return true;
}
