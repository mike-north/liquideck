/**
 * Command-line entry point for judging a finished run.
 *
 * Usage: `node scripts/evals/score.ts <run-dir> <results-file> [--answers <file>] [--grades <file>] [--mapping <file>]`
 *
 * Runs the checks on the project the agent left and fills the results
 * file's mechanical parts, keeping its hand-scored ones. It first validates
 * the clean turn's subject-end evidence and refuses replacement of retained count-key
 * evidence without changing any old artifact. Once a new pass is admitted it
 * keeps a copy of the project's `src` and `test` in `code/<run>/` beside the
 * results file (see `kept-code.ts`), so the code the results describe is the
 * code the agent left, and outlives the run directory. Every check that runs
 * the project's code runs it sealed (see `sealed-runner.ts`); on a machine
 * where the seal cannot apply, it refuses to score. A run or a results
 * file on an arm of history (see `arms.ts`), or a results file with
 * superseded checkpoint words, is refused: it is kept as it was recorded,
 * never scored again. The shape check's acceptance of former words is
 * solely for preserving past evidence, not for grading new work.
 *
 * - **count-keys**: observes every prediction question on the test deck,
 *   dispatches the reader once, or reads its answers from `--answers` in the
 *   reader's answer form, and scores each answer.
 * - **whole-deck**: requires a checked observer `--mapping`, retains every
 *   supported recording-world part, dispatches the frozen source-only reader
 *   once (or retains `--answers`), then publishes immutable sealed intent.
 *   Final hand grading uses `finalize-whole-deck.ts`; recovery never reruns
 *   observations or a paid reader. Historical inputs remain unscored.
 *
 * The reader's dispatch is a model call under the run's reader
 * configuration, so the shell must hold a credential (see `claude.ts`).
 */
import { readFile, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { ARM } from "./arms.ts";
import { publishScored, recoverScored } from "./evidence-publication.ts";
import { askReader, deliveredEvents, dispatchReader, fillResults, fillWholeDeck, judgeProject, observeQuestions, scoreQuestions, suppliedReply } from "./judge.ts";
import { keepCode } from "./kept-code.ts";
import { ANSWERS_SCHEMA, parseAnswers, readerPrompt } from "./prediction.ts";
import { emptyResults, resultsProblems } from "./results.ts";
import type { CountKeysResults, Results, WholeDeckResults } from "./results.ts";
import { readRunRecord, runPaths } from "./run-dir.ts";
import { openSealedRunner } from "./sealed-runner.ts";
import { readAgentScenario } from "./scenario.ts";
import { assertCompletedSubject, assertObserverCwd, beginScoring, recordScored } from "./subject-end.ts";
import { scoreWholeDeck } from "./whole-deck-score.ts";
import { READING_ANSWERS_SCHEMA, parseReadingAnswers, readInstruments, readingPrompt, totalGrades } from "./whole-deck.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { values, positionals } = parseArgs({ allowPositionals: true, options: { answers: { type: "string" }, grades: { type: "string" }, mapping: { type: "string" } } });
const [givenDir, givenResults] = positionals;
const dir = givenDir === undefined ? undefined : resolve(givenDir);
const resultsFile = givenResults === undefined ? undefined : resolve(givenResults);

/** The reader's reply: dispatched once, or supplied from a file. */
async function reply(prompt: () => string, schema: unknown, model: string, paths: ReturnType<typeof runPaths>): Promise<{ reply: unknown; dispatch: string }> {
  return values.answers === undefined ? dispatchReader(paths, model, prompt(), schema) : { reply: await suppliedReply(values.answers), dispatch: `answers supplied from ${values.answers}` };
}

if (dir === undefined || resultsFile === undefined) {
  console.error("usage: node scripts/evals/score.ts <run-dir> <results-file> [--answers <file>] [--grades <file>] [--mapping <file>]");
  process.exitCode = 2;
} else {
  assertObserverCwd();
  const paths = runPaths(dir);
  const record = await readRunRecord(paths);
  if (record.arm !== ARM) {
    throw new Error(`${dir} was run on the ${record.arm} arm, which is kept as history and not scored.`);
  }
  const scenario = await readAgentScenario(join(root, "scenarios", record.scenario));
  const results = JSON.parse(await readFile(resultsFile, "utf8").catch(() => JSON.stringify(emptyResults(scenario)))) as Results;
  const problems = resultsProblems(results, scenario);
  if (problems.length > 0) {
    throw new Error(`${resultsFile} is not a results file of ${scenario.name}:\n${problems.join("\n")}`);
  }
  if (results.arm !== ARM) {
    throw new Error(`${resultsFile} is of a run on the ${results.arm} arm, which is kept as history and not scored again.`);
  }
  // The runner preserves hand grades, so rescoring an old rubric would mix
  // current mechanical scores with grades made under a different contract.
  if (results.checkpoints.length !== scenario.checkpoints.length || results.checkpoints.some((entry, index) => entry.checkpoint !== scenario.checkpoints[index])) {
    throw new Error(`${resultsFile} uses superseded checkpoint words and cannot be scored again. Past results keep their original words and grades.`);
  }

  if (scenario.grading === "whole-deck" && scenario.study !== undefined) {
    if (values.grades !== undefined) throw new Error("Final whole-deck hand grades follow sealed scoring; use finalize-whole-deck.ts with retained evidence.");
    await scoreWholeDeck(paths, record, scenario, results as WholeDeckResults, resultsFile, { ...(values.mapping === undefined ? {} : { mappingFile: resolve(values.mapping) }), ...(values.answers === undefined ? {} : { answersFile: resolve(values.answers) }) });
  } else {
    if (values.mapping !== undefined) throw new Error("--mapping belongs only to prospective whole-deck observation.");

  // Refusals must preserve the original code, receipt and truth. Admit a
  // genuinely new pass before any operation that invalidates or replaces them.
  const end = await assertCompletedSubject(paths, record);
  const recovered = scenario.grading === "count-keys" && await recoverScored(paths, end, resultsFile);
  if (recovered) {
    console.log(`completed retained sealed evidence publication for ${resultsFile}`);
  } else {
    if (scenario.grading === "count-keys" && await stat(join(paths.dir, "mechanical-results.json")).then(() => true, (error: unknown) => { if ((error as NodeJS.ErrnoException).code === "ENOENT") return false; throw error; })) throw new Error("This prospective run already has retained sealed results; finalize pending windows without rerunning scoring.");
    await beginScoring(paths);
    const keptCode = await keepCode(paths, record, resultsFile);
    console.log(`  kept ${keptCode.kept.map((name) => `project/${name}`).join(" and ")} in ${keptCode.dir}`);
    for (const { path, why } of keptCode.leftOut) {
      console.log(`  not kept: project/${path}, ${why}`);
    }
    const runner = await openSealedRunner(paths);
    let pendingWindows: unknown = { claims: [], pendingOnly: false };
    let scoredResults: string | undefined;
    try {
      // The sealed runner copies the project before any of those copies are evaluated.
      await assertCompletedSubject(paths, record);
      const { deck, checks } = await judgeProject(paths, scenario, runner);
      for (const check of checks) {
        console.log(`  ${check.ok === null ? "n/a " : check.ok ? "ok  " : "FAIL"}  ${check.message}`);
      }

      if (scenario.grading === "whole-deck") {
        const instruments = await readInstruments(scenario);
        const reading =
          values.answers === undefined && values.grades !== undefined
            ? undefined
            : await reply(() => readingPrompt(instruments.questions), READING_ANSWERS_SCHEMA, scenario.model, paths).then(({ reply: answers, dispatch }) => ({ answers: parseReadingAnswers(answers), dispatch }));
        const totals = values.grades === undefined ? undefined : totalGrades(JSON.parse(await readFile(values.grades, "utf8")), values.grades, instruments);
        const filled = fillWholeDeck(results as WholeDeckResults, record, checks, reading, totals);
        await assertCompletedSubject(paths, record);
        await writeFile(resultsFile, `${JSON.stringify(filled, null, 2)}\n`);
        console.log(
          `reading test: ${String(filled.readingTest.answers.length)} answer(s) recorded; delivered: ${filled.delivered.delivered === null ? "not graded yet" : `${String(filled.delivered.delivered)} of ${String(filled.delivered.items)}`}; results written to ${resultsFile}`,
        );
      } else if (deck?.located === undefined) {
        throw new Error("the deck did not load, so no question can be observed.");
      } else {
        const { loaded, located } = deck;
        pendingWindows = { claims: located.pendingWindows ?? [], pendingOnly: checks.find((check) => check.check === "keys")?.ok === null && located.unreadable.size === 0 && (located.pendingWindows?.length ?? 0) > 0 };
        const observations = await observeQuestions(loaded, scenario, located, runner);
        const delivered = deliveredEvents(observations);
        await assertCompletedSubject(paths, record);
        const { reply: answers, dispatch } = await askReader(delivered.size, () => reply(() => readerPrompt(scenario, located, delivered), ANSWERS_SCHEMA, scenario.model, paths));
        const filled = fillResults(results as CountKeysResults, record, checks, scoreQuestions(scenario, located, observations, parseAnswers(answers)), dispatch);
        await assertCompletedSubject(paths, record);
        scoredResults = `${JSON.stringify(filled, null, 2)}\n`;
        for (const question of filled.prediction.questions) {
          console.log(`  ${question.right === true ? "right" : question.right === false ? "WRONG" : "unscored"}  ${question.id}${question.note === null ? "" : ` (${question.note})`}`);
        }
        console.log(`prediction: ${String(filled.prediction.right)} of ${String(filled.prediction.scored)} right; results prepared for ${resultsFile}`);
      }
    } finally {
      await runner.close();
    }
    if (scenario.grading === "count-keys") {
      if (scoredResults === undefined) throw new Error("Missing completed sealed results.");
      await publishScored(paths, end, resultsFile, scoredResults, `${JSON.stringify(pendingWindows, null, 2)}\n`);
    } else {
      await writeFile(join(paths.dir, "mechanical-results.json"), await readFile(resultsFile));
      await writeFile(join(paths.dir, "window-claims.json"), `${JSON.stringify(pendingWindows, null, 2)}\n`);
      await recordScored(paths, end, resultsFile);
    }
  }
  }
}
