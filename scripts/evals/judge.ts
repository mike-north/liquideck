/**
 * Judging a finished run: the runner's checks on the project the agent left,
 * the prediction check, and the results file's mechanical parts.
 *
 * The checks are the fixture runner's own, pointed at the run: the change is
 * the difference between the baseline and the project. One check is the
 * eval's: `keys`, which finds the scenario's keys by what they show, serves
 * them the scenario's counts and presses them (see `truth.ts`).
 *
 * The prediction check observes every question first, so the reader is
 * asked about the events exactly as the deck receives them, then dispatches
 * the reader (or takes answers supplied, as the workspace test does) and
 * scores each answer against the observation (see `prediction.ts`). A
 * whole-deck scenario is graded by its instruments instead of probed keys
 * (`whole-deck.ts`), so it has no `keys` check or prediction; its reader
 * takes the reading test. Retained dispatch evidence closes that reader's
 * only attempt, even if it never produced a usable reply.
 *
 * Every check that runs the project's code (`keys`, `tests`, the
 * observations) runs it through a {@link ProjectRunner}: `score.ts` gives
 * the sealed one (`sealed-runner.ts`), and only a test of this repository's
 * own projects gives the trusted one. A check read through a runner that
 * broke its protocol is a failure, and so is every observation.
 */

import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { checkDiffInScope, checkProjectPlaces, checkTests } from "../fixtures/checks.ts";
import type { LoadedDeck } from "../fixtures/deck.ts";
import type { ProjectRunner } from "../fixtures/project-runner.ts";
import { isRecord } from "../fixtures/scenario.ts";
import { changedScopePaths } from "../fixtures/workdir.ts";
import { assertClaudeExecutable, readerArgs, readerReply, runClaude, sessionEnv } from "./claude.ts";
import type { ClaudeExecutable } from "./claude.ts";
import { accuracy, scoreQuestion } from "./prediction.ts";
import { installPublicationFile, readPublicationFile } from "./immutable-file.ts";
import { checkReach } from "./reach.ts";
import type { Answer, QuestionResult } from "./prediction.ts";
import type { CheckVerdict, CountKeysResults, ReadingAnswer, RunFacts, WholeDeckResults } from "./results.ts";
import type { RunPaths, RunRecord } from "./run-dir.ts";
import type { AgentScenario, CountKeysScenario } from "./scenario.ts";
import { assertObserverCwd, OBSERVER_CWD } from "./subject-end.ts";
import { checkKeys, inScoringZone, locateKeys, observe } from "./truth.ts";
import type { DeliveredEvent, Located, Observation } from "./truth.ts";
import type { GradeTotals } from "./whole-deck.ts";
import type { ReaderScope } from "./reader-context.ts";
import { verifyWholeDeckReader } from "./whole-deck-reader.ts";

/** The finished deck as the runner loaded it, with the keys found on a count-keys run. */
export interface JudgedDeck {
  readonly loaded: LoadedDeck;
  readonly located: Located | undefined;
}

/** A failure as a line of a check's message. */
function why(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Run the checks on the finished project: `diff-in-scope`, `places`,
 * `keys` and `tests`, every one whatever the others found, and `reach`, which
 * only reports (see `reach.ts`) and is always `ok`. `keys` is `null`, not
 * judged, when a key's count follows data the runner cannot serve a count
 * through. The deck is loaded, as well as run, in `SCORING_ZONE`, so what
 * its modules make as they load is made in that zone. A whole-deck scenario
 * has no `keys` check. When the runner broke while the deck ran, `keys`
 * fails with why, whatever it found.
 *
 * @param paths - The run.
 * @param scenario - The scenario.
 * @param runner - Runs the project's code: the sealed runner for a run.
 * @returns The deck, when it loads, with the keys found; and every verdict.
 * The original load error is retained separately because a later broken-wire
 * verdict replaces the keys verdict without explaining the original load.
 */
export async function judgeProject(paths: RunPaths, scenario: AgentScenario, runner: ProjectRunner): Promise<{ deck: JudgedDeck | undefined; checks: CheckVerdict[]; loadError: string | undefined }> {
  const checks: CheckVerdict[] = [];
  checks.push(checkDiffInScope(await changedScopePaths(paths.baseline, paths.project), scenario.allowedPaths));
  checks.push(await checkProjectPlaces(paths.project));
  let deck: JudgedDeck | undefined;
  // Diagnostic cause is independent of the verdict's later trust decision.
  let loadError: string | undefined;
  try {
    // Loaded in the scoring zone too, so what a deck's modules make as they load (an Intl.DateTimeFormat, a date) is made in that zone.
    const loaded = await inScoringZone(() => runner.loadDeck());
    let located: Located | undefined;
    if (scenario.grading === "count-keys") {
      located = await locateKeys(loaded, scenario);
      checks.push(await checkKeys(loaded, scenario, located));
    }
    deck = { loaded, located };
  } catch (error: unknown) {
    loadError = why(error);
    checks.push({ check: "keys", ok: false, message: `keys: the deck could not be loaded: ${loadError}` });
  }
  const broken = runner.broken;
  if (broken !== undefined) {
    const keys = checks.findIndex((check) => check.check === "keys");
    checks.splice(keys === -1 ? checks.length : keys, keys === -1 ? 0 : 1, { check: "keys", ok: false, message: `keys: ${broken}` });
  }
  checks.push(await checkTests(runner));
  checks.push(await checkReach(paths, scenario.realApp));
  return { deck, checks, loadError };
}

/**
 * Deliver every question's events to a freshly started deck.
 *
 * @param runner - The runner the deck was loaded through; when it broke,
 * no observation stands and each question carries why.
 * @returns Each question's observation by id, or why it could not be made.
 */
export async function observeQuestions(loaded: LoadedDeck, scenario: CountKeysScenario, located: Located, runner: Pick<ProjectRunner, "broken">): Promise<Map<string, Observation | string>> {
  const observations = new Map<string, Observation | string>();
  for (const question of scenario.questions) {
    const key = located.keys.get(question.key);
    if (key === undefined) {
      const unreadable = located.unreadable.get(question.key);
      observations.set(question.id, unreadable === undefined ? `the ${question.key} key was not found` : `the runner cannot read the ${question.key} key: ${unreadable}`);
      continue;
    }
    try {
      observations.set(question.id, await observe(loaded, key, located, question));
    } catch (error: unknown) {
      observations.set(question.id, why(error));
    }
  }
  const broken = runner.broken;
  return broken === undefined ? observations : new Map(scenario.questions.map((question) => [question.id, broken]));
}

/** Each observed question's events as the deck received them, for the reader's prompt. */
export function deliveredEvents(observations: ReadonlyMap<string, Observation | string>): Map<string, readonly DeliveredEvent[]> {
  return new Map([...observations].flatMap(([id, observation]) => (typeof observation === "string" ? [] : [[id, observation.delivered] as const])));
}

/**
 * Score every question.
 *
 * @returns One result per question, in the scenario's order.
 */
export function scoreQuestions(scenario: CountKeysScenario, located: Located, observations: ReadonlyMap<string, Observation | string>, answers: ReadonlyMap<string, Answer>): QuestionResult[] {
  return scenario.questions.map((question) => {
    const key = located.keys.get(question.key);
    const slot = key === undefined ? undefined : `${String(key.slot.row)},${String(key.slot.column)}`;
    return scoreQuestion(question, slot, observations.get(question.id) ?? "not observed", answers.get(question.id));
  });
}

/**
 * Whether any dispatch destination holds evidence of a whole-deck reader
 * attempt. An interrupted or older attempt can leave output without its
 * marker. Scoring checks this before running the deck, and dispatch checks
 * it again before claiming the reader. Invalid artifacts also refuse reuse.
 * @internal
 */
export async function hasWholeDeckReaderAttempt(reader: string): Promise<boolean> {
  for (const name of ["dispatch-attempt.json", "prompt.md", "native-output.json", "result.json", "stderr.txt", "launch-error.json"]) {
    if (await readPublicationFile(join(reader, name)) !== null) {
      return true;
    }
  }
  return false;
}

/**
 * Dispatch the reader on the finished project, once, under the run's
 * reader configuration, on the scenario's model, and keep the prompt and
 * the reply in `reader/`.
 *
 * @param paths - The run.
 * @param model - The scenario's model.
 * @param prompt - The questions.
 * @param schema - The JSON Schema the reply must follow.
 * @param options - Optional study executable identity, checked before any reader artifact is created.
 * @returns The reply as parsed JSON, and a line describing the dispatch for the results.
 * @throws Error when the dispatch fails or its reply cannot be read.
 */
export async function dispatchReader(paths: RunPaths, model: string, prompt: string, schema: unknown, scope?: ReaderScope, options: { readonly executable?: ClaudeExecutable } = {}): Promise<{ reply: unknown; dispatch: string }> {
  if (options.executable !== undefined) await assertClaudeExecutable(options.executable);
  // A real current whole-deck run cannot fall back to the subject's broader
  // role. Synthetic count-key helper calls may have no run record at all.
  const recorded: unknown = await readFile(paths.record, "utf8").then((text) => { const value: unknown = JSON.parse(text); return value; }, (error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  });
  if (isRecord(recorded) && recorded["scenario"] === "whole-deck" && recorded["arm"] === "jsx" && scope === undefined) throw new Error("A current whole-deck run requires its prepared whole-deck reader scope.");
  if (isRecord(recorded) && recorded["scenario"] === "whole-deck" && recorded["arm"] === "jsx" && scope !== undefined && recorded["readerContextSha256"] !== scope.contextSha256) throw new Error("The supplied scope does not match the prepared reader context digest.");
  const targetPrompt = `Read only the study project at this absolute path: ${paths.project}. Use absolute target paths for every read.\n\n${prompt}`;
  if (scope !== undefined) await verifyWholeDeckReader(paths, scope, targetPrompt);
  await mkdir(paths.reader, { recursive: true });
  assertObserverCwd();
  if (scope !== undefined) {
    if (await hasWholeDeckReaderAttempt(paths.reader)) {
      throw new Error("This whole-deck reader already has retained native output or a dispatch attempt; another reader call is refused.");
    }
    // Native work is one attempt, even when it fails before a parseable
    // answer. Publication recovery consumes retained bytes, never this call.
    try {
      await writeFile(join(paths.reader, "dispatch-attempt.json"), `${JSON.stringify({ contextSha256: scope.contextSha256, promptSha256: createHash("sha256").update(targetPrompt).digest("hex"), model, schema, ...(options.executable === undefined ? {} : { executable: options.executable }) })}\n`, { flag: "wx" });
    } catch (error: unknown) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new Error("This whole-deck reader already has a retained dispatch attempt; another reader call is refused.", { cause: error });
      throw error;
    }
  }
  await writeFile(join(paths.reader, "prompt.md"), targetPrompt, scope === undefined ? undefined : { flag: "wx" });
  const output = await runClaude(readerArgs(paths, model, schema, undefined, scope), { cwd: OBSERVER_CWD, env: { ...sessionEnv(paths.readerConfig, paths.readerHome), ...(scope === undefined ? {} : { CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1" }) }, input: targetPrompt, ...(options.executable === undefined ? {} : { executable: options.executable }) }).catch(async (error: unknown) => {
    if (scope !== undefined) await writeFile(join(paths.reader, "launch-error.json"), `${JSON.stringify({ error: why(error) })}\n`, { flag: "wx" });
    throw error;
  });
  if (scope === undefined) await writeFile(join(paths.reader, "result.json"), output.stdout);
  else {
    // Install the complete native receipt first: even a later per-stream
    // publication failure retains stdout, stderr, exit and reported cost.
    await installPublicationFile(join(paths.reader, "native-output.json"), `${JSON.stringify(output)}\n`);
    await installPublicationFile(join(paths.reader, "result.json"), output.stdout);
    await installPublicationFile(join(paths.reader, "stderr.txt"), output.stderr);
  }
  if (output.inputError !== undefined) {
    throw new Error(`the reader's dispatch failed writing its prompt (exit ${String(output.code)}): ${output.inputError}\n${output.stderr || output.stdout}`);
  }
  if (output.code !== 0) {
    throw new Error(`the reader's dispatch exited ${String(output.code)}:\n${output.stderr || output.stdout}`);
  }
  const { reply, result } = readerReply(output.stdout);
  const usage = result["modelUsage"];
  const models = Object.keys(isRecord(usage) ? usage : {}).join(", ");
  const cost = typeof result["total_cost_usd"] === "number" ? result["total_cost_usd"].toFixed(2) : "?";
  return { reply, dispatch: `deck-kit:reader, session ${String(result["session_id"])}, model ${models}, US$${cost}` };
}

/** The dispatch a count-keys results file records when no question could be observed. */
export const NOT_DISPATCHED = "not dispatched: no question could be observed, so there was nothing to ask the reader";

/**
 * The reader's reply on a count-keys run. The reader is asked only about
 * questions that were observed, since an unobserved one cannot be scored;
 * when none was, it is not dispatched at all (a prompt with no questions
 * asks it nothing), and every question is left unscored with the reason it
 * was not observed.
 *
 * @param observed - How many questions were observed, and so are asked.
 * @param ask - Dispatches the reader, or reads its supplied answers.
 */
export async function askReader(observed: number, ask: () => Promise<{ reply: unknown; dispatch: string }>): Promise<{ reply: unknown; dispatch: string }> {
  return observed === 0 ? { reply: { answers: [] }, dispatch: NOT_DISPATCHED } : ask();
}

/** Read a reply a person or a test supplied in the reader's answer form, as parsed JSON. */
export async function suppliedReply(file: string): Promise<unknown> {
  return JSON.parse(await readFile(file, "utf8"));
}

/** The run's facts, from its record. */
export function runFacts(record: RunRecord): RunFacts {
  const sum = (pick: (turn: RunRecord["turns"][number]) => number): number => record.turns.reduce((total, turn) => total + pick(turn), 0);
  const firstTurn = record.turns[0];
  const lastTurn = record.turns.at(-1);
  return {
    date: firstTurn === undefined ? null : firstTurn.startedAt.slice(0, 10),
    claudeCodeVersion: record.claudeCodeVersion ?? null,
    model: record.model ?? null,
    userTurns: record.turns.length,
    modelTurns: sum((turn) => turn.modelTurns),
    wallClockMinutes: Math.round(sum((turn) => turn.durationMs) / 60_000),
    // Each turn records the session's running total, so the run's cost is the last one, never a sum.
    costUsd: lastTurn === undefined ? null : Math.round(lastTurn.costUsd * 100) / 100,
    commit: record.commit,
  };
}

/**
 * The results of a count-keys run with the runner's parts filled: the run's
 * facts from its record, the checks, and the prediction.
 * The hand-scored parts are kept as they are.
 */
export function fillResults(
  results: CountKeysResults,
  record: RunRecord,
  checks: readonly CheckVerdict[],
  questions: readonly QuestionResult[],
  dispatch: string,
): CountKeysResults {
  const score = accuracy(questions);
  return {
    ...results,
    run: runFacts(record),
    checks: [...checks],
    prediction: {
      accuracy: score.accuracy ?? null,
      right: score.right,
      scored: score.scored,
      asked: score.asked,
      dispatch,
      questions: questions.map((question) => ({
        id: question.id,
        asked: question.asked,
        slot: question.slot ?? null,
        delivered: question.delivered,
        answer: question.answer ?? null,
        observed: question.observed ?? null,
        right: question.right ?? null,
        simulator: question.simulator,
        note: question.note ?? null,
      })),
    },
  };
}

/**
 * The results of a whole-deck run with the runner's parts filled: the run's
 * facts, the checks, the reader's answers to the reading test when it has
 * been dispatched, and the grades' totals once a grader has written them.
 * The hand-scored parts are kept, and so are answers or totals not given
 * this time.
 */
export function fillWholeDeck(
  results: WholeDeckResults,
  record: RunRecord,
  checks: readonly CheckVerdict[],
  reading: { readonly answers: readonly ReadingAnswer[]; readonly dispatch: string } | undefined,
  totals: GradeTotals | undefined,
): WholeDeckResults {
  return {
    ...results,
    run: runFacts(record),
    checks: [...checks],
    delivered: totals?.delivered ?? results.delivered,
    readingTest: {
      ...results.readingTest,
      ...(reading === undefined ? {} : { answers: [...reading.answers], dispatch: reading.dispatch }),
      ...(totals === undefined ? {} : totals.reading),
    },
  };
}
