/**
 * Prospective whole-deck mechanical scoring is one sealed attempt: admit
 * frozen inputs and a checked post-subject mapping, retain actual event
 * observations, dispatch one source-only reader, then publish immutable
 * intent. Recovery consumes retained intent without producer replay. Hand
 * delivery/intent/UP01/process grading belongs to the later finalizer.
 */
import { createHash } from "node:crypto";
import { lstat, readFile, realpath, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";

import { isRecord } from "../fixtures/scenario.ts";
import { assertClaudeExecutable } from "./claude.ts";
import type { ClaudeExecutable } from "./claude.ts";
import { dispatchReader, fillWholeDeck, judgeProject } from "./judge.ts";
import { installPublicationFile, readPublicationFile } from "./immutable-file.ts";
import { keepCode } from "./kept-code.ts";
import type { ReaderScope } from "./reader-context.ts";
import type { ReadingAnswer, WholeDeckResults } from "./results.ts";
import type { RunPaths, RunRecord } from "./run-dir.ts";
import type { WholeDeckScenario } from "./scenario.ts";
import { openSealedRunner } from "./sealed-runner.ts";
import { assertCompletedSubject, assertObserverCwd } from "./subject-end.ts";
import { retainWholeDeckLoadChecks } from "./whole-deck-diagnostics.ts";
import { readWholeDeckMapping } from "./whole-deck-mapping.ts";
import { parseWholeDeckObservations, wholeDeckCoverage } from "./whole-deck-observation.ts";
import { observeWholeDeck } from "./whole-deck-observer.ts";
import { captureWholeDeckProcessInputs } from "./whole-deck-process.ts";
import { prepareWholeDeckPublication, recoverWholeDeckPublication, retainWholeDeckAdmission } from "./whole-deck-publication.ts";
import { verifyWholeDeckReader } from "./whole-deck-reader.ts";
import { WHOLE_DECK_OUTPUT_FILES, wholeDeckResultsFile } from "./whole-deck-target.ts";
import { parseReadingAnswers, READING_ANSWERS_SCHEMA, readInstruments, readingPrompt } from "./whole-deck.ts";
import { encodeValue } from "./wire.ts";

/** Raw input bytes, not file names, bind observer/reader work to its one admitted attempt. */
function digest(value: string): string { return createHash("sha256").update(value).digest("hex"); }
/** An operator input cannot be a subject-authored observer export or a linked special file. */
async function inputFile(file: string, project: string): Promise<string> {
  const path = resolve(file);
  const inside = relative(await realpath(project), await realpath(path));
  const entry = await lstat(path);
  if (!isAbsolute(file) || inside !== ".." && !inside.startsWith("../") && !isAbsolute(inside) || !entry.isFile() || entry.isSymbolicLink()) throw new Error("Whole-deck observer inputs must be regular absolute files outside the study project.");
  const bytes = await readFile(path);
  const text = bytes.toString("utf8");
  if (!Buffer.from(text).equals(bytes)) throw new Error("Whole-deck inputs must retain exact UTF-8 bytes.");
  return text;
}
/** The approved JSON schema is closed; malformed native output is retained but never repaired with another call. */
function answers(raw: unknown, ids: readonly string[]): ReadingAnswer[] {
  if (!isRecord(raw) || Object.keys(raw).join(",") !== "answers" || !Array.isArray(raw["answers"]) || raw["answers"].some((entry: unknown) => !isRecord(entry) || Object.keys(entry).sort().join(",") !== "fires,id,shows,where")) throw new Error("Reader output does not match the exact whole-deck answer schema.");
  const parsed = parseReadingAnswers(raw);
  if (!isDeepStrictEqual(parsed.map((entry) => entry.id), ids)) throw new Error("Reader output must preserve all23 exact whole-deck question identities in order.");
  return parsed;
}

/** The wire may break while asynchronous observation or reader work is pending. */
function assertRunnerHealthy(runner: { readonly broken: string | undefined }): void {
  if (runner.broken !== undefined) throw new Error(runner.broken);
}

/**
 * One actual sealed observation/reader attempt, or retained-intent recovery; no retry/fallback mode exists.
 * An optional study executable pin selects the native reader and must pass before attempt admission.
 */
export async function scoreWholeDeck(paths: RunPaths, record: RunRecord, scenario: WholeDeckScenario, initial: WholeDeckResults, givenFile: string, options: { readonly mappingFile?: string; readonly answersFile?: string; readonly executable?: ClaudeExecutable }): Promise<void> {
  assertObserverCwd();
  const end = await assertCompletedSubject(paths, record);
  // Admission must not spend the sole attempt or create producer artifacts for a changed pin.
  if (options.executable !== undefined) await assertClaudeExecutable(options.executable);
  const file = await wholeDeckResultsFile(paths, givenFile);
  if (scenario.study === undefined) throw new Error("The current whole-deck observation contract is required.");
  const pending = await readPublicationFile(join(paths.dir, "whole-deck-publication.json"));
  if (pending === null && options.mappingFile === undefined) throw new Error("The whole-deck observer prerequisite requires an explicit checked --mapping before prospective scoring is available.");
  const recovered = await recoverWholeDeckPublication(paths, end, file);
  if (recovered === "recovered") { console.log(`completed retained sealed whole-deck publication for ${file}`); return; }
  if (recovered === "complete" || await readPublicationFile(join(paths.dir, "mechanical-results.json")) !== null) throw new Error("This whole-deck run already has retained sealed results; use final hand grading without replaying observations or reader.");
  if (await readPublicationFile(join(paths.dir, "whole-deck-attempt.json")) !== null) throw new Error("This whole-deck run already has an admitted scoring attempt; replay and another reader are refused. Retained diagnostics/native output remain evidence.");
  for (const name of WHOLE_DECK_OUTPUT_FILES) {
    if (await readPublicationFile(join(paths.dir, name)) !== null) throw new Error("Existing retained whole-deck evidence cannot be replayed or replaced without its validated publication intent.");
  }
  for (const name of ["dispatch-attempt.json", "prompt.md", "native-output.json", "result.json", "stderr.txt", "launch-error.json"]) {
    if (await readPublicationFile(join(paths.reader, name)) !== null) throw new Error("An existing retained whole-deck reader attempt cannot trigger another project execution or reader call.");
  }
  if (record.readerContextSha256 === undefined || !/^[a-f0-9]{64}$/.test(record.readerContextSha256)) throw new Error("Whole-deck scoring requires the original prepared reader scope digest.");
  const scope: ReaderScope = { pluginDir: join(paths.reader, "plugin"), project: paths.project, contextSha256: record.readerContextSha256 };
  const instruments = await readInstruments(scenario);
  const prompt = readingPrompt(instruments.questions);
  const targetPrompt = `Read only the study project at this absolute path: ${paths.project}. Use absolute target paths for every read.\n\n${prompt}`;
  await verifyWholeDeckReader(paths, scope, targetPrompt);
  if (options.mappingFile === undefined) throw new Error("Missing checked whole-deck mapping.");
  const mappingFile = resolve(options.mappingFile);
  const mappingBytes = await inputFile(mappingFile, paths.project);
  const supplied = options.answersFile === undefined ? undefined : await inputFile(resolve(options.answersFile), paths.project);
  const suppliedAnswers = supplied === undefined ? undefined : answers(JSON.parse(supplied), instruments.questions.map((question) => question.id));
  const before = await readPublicationFile(file);
  if (before !== null && !isDeepStrictEqual(JSON.parse(before), initial)) throw new Error("Existing whole-deck result changed before admission; hand grades are preserved.");
  if (initial.readingTest.answers.length > 0 || initial.readingTest.dispatch !== null || [initial.readingTest.accuracy, initial.readingTest.right, initial.readingTest.parts, initial.readingTest.crossRight, initial.readingTest.crossParts, initial.delivered.grades, initial.intentShare.share].some((value) => value !== null) || initial.checkpoints.some((entry) => entry.result !== null) || initial.study?.uptake.result !== null && initial.study?.uptake.result !== undefined) throw new Error("Existing hand grades or reader answers must follow retained sealed scoring; a new mechanical pass cannot replace them.");
  if (initial.run.commit !== null && initial.run.commit !== record.commit) throw new Error("Existing whole-deck results belong to another source identity.");
  const attempt = `${JSON.stringify({ subjectEnd: end, runRecordSha256: digest(await readFile(paths.record, "utf8")), resultsFile: resolve(file), beforeSha256: before === null ? null : digest(before), mappingFile, mappingSha256: digest(mappingBytes), readerContextSha256: scope.contextSha256, suppliedAnswersSha256: supplied === undefined ? null : digest(supplied) })}\n`;
  await assertCompletedSubject(paths, record);
  // This is an exclusive claim, not idempotent publication: identical
  // concurrent inputs must never admit a second project execution.
  try {
    await writeFile(join(paths.dir, "whole-deck-attempt.json"), attempt, { flag: "wx" });
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new Error("This whole-deck run already has an admitted scoring attempt; concurrent replay is refused.", { cause: error });
    throw error;
  }
  try {
    const runner = await openSealedRunner(paths);
    try {
      // The sealed copy must still describe the admitted turn before it runs.
      await assertCompletedSubject(paths, record);
      const judged = await judgeProject(paths, scenario, runner);
      await retainWholeDeckLoadChecks(paths, end, judged, digest(attempt), await runner.diagnostics());
      const { deck, checks } = judged;
      await assertCompletedSubject(paths, record);
      assertRunnerHealthy(runner);
      if (deck === undefined) throw new Error("The whole deck could not be loaded, so no reading truth is available.");
      const admitted = await readWholeDeckMapping(mappingFile, paths.project, deck.loaded);
      if (admitted.bytes !== mappingBytes) throw new Error("The whole-deck mapping changed after input admission.");
      const admissionSha256 = await retainWholeDeckAdmission(paths, end, admitted.bytes, deck.loaded.sources, admitted.inspections);
      await keepCode(paths, record, file);
      const observations = await observeWholeDeck(deck.loaded, admitted, runner);
      const checked = parseWholeDeckObservations(observations, admitted.bytes);
      const observationBytes = `${JSON.stringify(encodeValue(checked), null, 2)}\n`;
      await assertCompletedSubject(paths, record);
      if (await inputFile(mappingFile, paths.project) !== admitted.bytes) throw new Error("The admitted mapping changed while observations were made.");
      await installPublicationFile(join(paths.dir, "whole-deck-observations.json"), observationBytes);
      const processInputs = await captureWholeDeckProcessInputs(paths);
      await installPublicationFile(join(paths.dir, "whole-deck-process-inputs.json"), processInputs);
      await verifyWholeDeckReader(paths, scope, targetPrompt);
      if (digest(await readFile(join(paths.dir, "whole-deck-admission.json"), "utf8")) !== admissionSha256) throw new Error("The original checked admission changed before the reader call.");
      // Reader cost belongs only to the exact originally admitted target,
      // including its absence; edits cannot become a new publication input.
      if (await readPublicationFile(file) !== before) throw new Error("The admitted whole-deck result target changed before the reader call; original bytes are preserved.");
      const dispatched = suppliedAnswers === undefined ? await dispatchReader(paths, scenario.model, prompt, READING_ANSWERS_SCHEMA, scope, options) : { reply: { answers: suppliedAnswers }, dispatch: `answers supplied from ${String(options.answersFile)}` };
      const parsed = answers(dispatched.reply, instruments.questions.map((question) => question.id));
      const receipt = supplied === undefined
        ? { kind: "native", prompt: targetPrompt, output: await readFile(join(paths.reader, "native-output.json"), "utf8"), stderr: await readFile(join(paths.reader, "stderr.txt"), "utf8") }
        : { kind: "supplied", prompt: targetPrompt, output: supplied, stderr: "" };
      const predictions = `${JSON.stringify({ answers: parsed, dispatch: dispatched.dispatch, contextSha256: scope.contextSha256, receipt }, null, 2)}\n`;
      await installPublicationFile(join(paths.dir, "whole-deck-predictions.json"), predictions);
      const filled = fillWholeDeck(initial, record, checks, { answers: parsed, dispatch: dispatched.dispatch }, undefined);
      const result = `${JSON.stringify({ ...filled, readingTest: { ...filled.readingTest, coverage: wholeDeckCoverage(checked) } }, null, 2)}\n`;
      await assertCompletedSubject(paths, record);
      assertRunnerHealthy(runner);
      // Retain the entire result intent before closing the child, so an
      // interrupted close/publication cannot require another paid reader.
      await prepareWholeDeckPublication(paths, end, file, { mapping: admitted.bytes, observations: observationBytes, predictions, process: processInputs, results: result }, admissionSha256, before);
    } finally { await runner.close(); }
    if (await recoverWholeDeckPublication(paths, end, file) === "none") throw new Error("Completed whole-deck work lacks its immutable publication intent.");
  } catch (error: unknown) {
    if (await readPublicationFile(join(paths.dir, "whole-deck-error.json")) === null) await installPublicationFile(join(paths.dir, "whole-deck-error.json"), `${JSON.stringify({ error: error instanceof Error ? error.message : String(error), attemptSha256: digest(attempt) })}\n`);
    throw error;
  }
}
