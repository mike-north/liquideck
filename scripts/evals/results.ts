/**
 * The results file: one per run, committed beside its scenario under
 * `results/`, in a shape fixed now so that a headless harness with a
 * scripted user and a judge can fill the same file later without the
 * scenario changing.
 *
 * It names the arm the run was on (see `arms.ts`), since only runs on one
 * arm compare with each other. A file of a run on an arm of history is
 * kept as it was recorded: it is checked for shape, and its checkpoints,
 * ticked against the words of that arm, are not compared with the
 * scenario's. It records the four things the design records per run
 * (intent share, a behaviour score, arc checkpoints, distance findings)
 * with the run's facts and the runner's checks. On the arm that runs, the
 * shape check accepts current words or words recorded as superseded at the
 * same position; scoring and new results still require current words.
 * The behaviour score depends
 * on the scenario's grading:
 *
 * - a `count-keys` scenario records the prediction check, which the runner
 *   scores mechanically;
 * - a `whole-deck` scenario records the delivered count from the checklist
 *   and the reading test, which a grader scores by the grading protocol
 *   into a grades file the runner reads (see `whole-deck.ts`).
 *
 * The runner writes the mechanical parts (`run` from the run's record,
 * `checks`, and `prediction`, or the reading test's answers and the
 * grades' totals); the rest is judged from the transcript and the diff and
 * written by hand. Every value starts as `null` (and every list empty, the
 * checkpoints apart) and is filled once known, so an empty file is a valid
 * file, and `pnpm run check` holds a filled one to the same shape.
 */

import { isDeepStrictEqual } from "node:util";

import { wholeDeckProcessTotals } from "./whole-deck-process.ts";
import type { WholeDeckProcessTotals } from "./whole-deck-process.ts";
import { wholeDeckCoverageProblems } from "./whole-deck-observation.ts";
import type { WholeDeckCoverage } from "./whole-deck-observation.ts";
import { isRecord } from "../fixtures/scenario.ts";
import { ARM, HISTORY_ARMS, isArm } from "./arms.ts";
import type { Arm } from "./arms.ts";
import type { AgentScenario } from "./scenario.ts";
import { emptyWholeDeckStudy, wholeDeckStudyProblems } from "./whole-deck-protocol.ts";
import type { WholeDeckStudyResult } from "./whole-deck-protocol.ts";

/** The run's facts. */
export interface RunFacts {
  /** The day the run was driven, `YYYY-MM-DD`. */
  readonly date: string | null;
  /** The Claude Code version the agent's session ran. */
  readonly claudeCodeVersion: string | null;
  /** The model the agent's session ran. */
  readonly model: string | null;
  /** How many times the user spoke. */
  readonly userTurns: number | null;
  /**
   * How many model turns the session took in all, as Claude Code reported
   * them. It counts only the top-level agent's turns; the turns of subagents
   * it dispatched are not included.
   */
  readonly modelTurns: number | null;
  /** The wall clock of every turn together, in minutes. */
  readonly wallClockMinutes: number | null;
  /** What the run cost, in US dollars: the session's total as Claude Code reported it after the last turn. */
  readonly costUsd: number | null;
  /** The commit the framework and deck-kit were taken from. */
  readonly commit: string | null;
}

/** One of the runner's checks on the finished project. */
export interface CheckVerdict {
  /** The check's name. */
  readonly check: string;
  /**
   * Whether it passed: `true` or `false`, or `null` when the check could not
   * read the project well enough to judge it (the `keys` check, on a deck
   * whose counts are in data the runner cannot serve), which is neither a
   * pass nor a failure. The message says why.
   */
  readonly ok: boolean | null;
  /** What it found, starting with its name. */
  readonly message: string;
}

/** A line set aside as plumbing in the intent share, with where it is and why it is plumbing. */
export interface PlumbingLine {
  /** `file:line` in the project. */
  readonly location: string;
  /** The line as written. */
  readonly line: string;
  /** What it exists to satisfy: the framework, the types or the runtime. */
  readonly why: string;
}

/** The intent share, hand-scored from the diff the agent left. */
export interface IntentShare {
  /** Intent lines over scrutinized lines, 0 to 1. */
  readonly share: number | null;
  /** How many scrutinized lines name something from the agreed design. */
  readonly intentLines: number | null;
  /** How many scrutinized lines exist only for the framework, the types or the runtime. */
  readonly plumbingLines: number | null;
  /** Every plumbing line, by location. */
  readonly plumbing: readonly PlumbingLine[];
}

/** One prediction question, scored by the runner. */
export interface PredictionEntry {
  /** The question's id. */
  readonly id: string;
  /** The question as asked. */
  readonly asked: string;
  /** Where the key sits, `row,column`, or `null` when it was not found. */
  readonly slot: string | null;
  /** The events as the key received them. */
  readonly delivered: readonly unknown[];
  /** The reader's answer: `renders`, `fired`, `where`; `null` when it gave none. */
  readonly answer: unknown;
  /** What the deck did: what the key showed and what it fired, as the arm observed it; `null` when it could not be observed. */
  readonly observed: unknown;
  /** Whether the answer equals the observation; `null` when either is missing. */
  readonly right: boolean | null;
  /**
   * How a simulator's frame compared with the answer, on the arm of
   * history that had one; `not compared` on every other.
   */
  readonly simulator: "matches" | "differs" | "effect" | "not compared";
  /** What a reader of the results must know about this question. */
  readonly note: string | null;
}

/** The prediction check. */
export interface Prediction {
  /** Right answers over scored questions, 0 to 1. */
  readonly accuracy: number | null;
  /** How many answers were right. */
  readonly right: number | null;
  /** How many questions were both observed and answered. */
  readonly scored: number | null;
  /** How many questions were asked. */
  readonly asked: number | null;
  /** The reader's dispatch: its session, model and cost, or that the answers were supplied. */
  readonly dispatch: string | null;
  /** Every question. */
  readonly questions: readonly PredictionEntry[];
}

/** One arc checkpoint, ticked from the transcript. */
export interface Checkpoint {
  /** The exact checkpoint words this run was graded against, including superseded words retained by the scenario. */
  readonly checkpoint: string;
  /** Pass or fail, or partial with the reason in `transcript`. */
  readonly result: "pass" | "fail" | "partial" | null;
  /** The transcript line that shows it. */
  readonly transcript: string | null;
}

/** One distance finding, put to Mike's test. */
export interface DistanceFinding {
  /** Where it is: `file:line`, or the transcript. */
  readonly location: string;
  /** What the agent had to articulate, worked around, or could not find. */
  readonly finding: string;
  /**
   * Would a deck built on LiquiDeck lose any power if the framework collapsed
   * this concern so the agent could not articulate it? `false` makes it a
   * framework ticket; `true` keeps it as a real degree of freedom.
   */
  readonly losesPower: boolean | null;
  /** Why, in a sentence. */
  readonly reason: string | null;
  /** The ticket filed for it, when it became one. */
  readonly ticket: string | null;
}

/**
 * The delivered count of a whole-deck build: the checklist's verdicts,
 * totalled from the grades file a grader wrote by the grading protocol.
 */
export interface Delivered {
  /** The grades file the totals were read from, as the grader named it. */
  readonly grades: string | null;
  /** How many checklist items there are. */
  readonly items: number | null;
  /** How many items the build delivered. */
  readonly delivered: number | null;
  /** How many items it changed: aimed at, but different in a value, a gesture, a timing, a place, a look or scope. */
  readonly changed: number | null;
  /** How many items no code path does. */
  readonly missing: number | null;
  /** Delivered over items, 0 to 1: the number put beside the intent share. */
  readonly share: number | null;
  /** Changed and missing items whose cause is a limit of the framework. */
  readonly limitCaused: number | null;
  /** Changed and missing items the builder chose. */
  readonly agentCaused: number | null;
  /** Changed and missing items with no route through the app or macOS. */
  readonly external: number | null;
  /** Changed and missing items the closing report is silent on. */
  readonly unreported: number | null;
}

/** One reading-test answer, in the test's answer form. */
export interface ReadingAnswer {
  /** The question answered. */
  readonly id: string;
  /** For each key or strip asked about: its text, label, colour, lit or dim, and motion. */
  readonly shows: string;
  /** Each action fired, in order, with what its payload means. */
  readonly fires: string;
  /** Where in the code the reader read each part. */
  readonly where: string;
}

/** The reading test of a whole-deck build: the reader's answers, and the grader's score of them. */
export interface ReadingTest {
  /** Coverage stays beside accuracy; RT23 never joins the original 70-part score. */
  readonly coverage?: WholeDeckCoverage;
  /** The reader's dispatch: its session, model and cost, or that the answers were supplied. */
  readonly dispatch: string | null;
  /** Every answer the reader gave. */
  readonly answers: readonly ReadingAnswer[];
  /** Right parts over all parts, 0 to 1. */
  readonly accuracy: number | null;
  /** How many parts the grader scored right. */
  readonly right: number | null;
  /** How many parts there are over the questions scored. */
  readonly parts: number | null;
  /** How many parts of the questions that cross layers were right. */
  readonly crossRight: number | null;
  /** How many parts the questions that cross layers have. */
  readonly crossParts: number | null;
}

/** What every results file holds. */
interface ResultsBase {
  /** The scenario the run is of. */
  readonly scenario: string;
  /** The arm the run was on. */
  readonly arm: Arm;
  /** The run's facts. */
  readonly run: RunFacts;
  /** The runner's checks on the finished project. */
  readonly checks: readonly CheckVerdict[];
  /** The intent share. */
  readonly intentShare: IntentShare;
  /** Every arc checkpoint the run was ticked against, in the scenario's order. */
  readonly checkpoints: readonly Checkpoint[];
  /** The distance findings. */
  readonly distance: readonly DistanceFinding[];
}

/** The results of a run of a `count-keys` scenario. */
export interface CountKeysResults extends ResultsBase {
  /** The prediction check. */
  readonly prediction: Prediction;
}

/** The results of a run of a `whole-deck` scenario. */
export interface WholeDeckResults extends ResultsBase {
  /** Original-six/extended-nine hand process totals; absent before final hand grading. */
  readonly process?: WholeDeckProcessTotals;
  /** The delivered count. */
  readonly delivered: Delivered;
  /** The reading test. */
  readonly readingTest: ReadingTest;
  /** Prospective independent denominators and hand-scored uptake, never added to 255 delivery items. */
  readonly study?: WholeDeckStudyResult;
}

/** A run's results file. */
export type Results = CountKeysResults | WholeDeckResults;

/** The run's facts before the run: every one unknown. */
const UNKNOWN_RUN: RunFacts = { date: null, claudeCodeVersion: null, model: null, userTurns: null, modelTurns: null, wallClockMinutes: null, costUsd: null, commit: null };

/**
 * The results file of a run not yet driven, on the one arm that runs:
 * every value `null`, every list empty, the scenario's checkpoints listed
 * unticked. Superseded wordings are accepted only as evidence in old files,
 * never chosen for a new run.
 */
export function emptyResults(scenario: AgentScenario): Results {
  const base = {
    scenario: scenario.name,
    arm: ARM,
    run: UNKNOWN_RUN,
    checks: [],
    intentShare: { share: null, intentLines: null, plumbingLines: null, plumbing: [] },
    checkpoints: scenario.checkpoints.map((checkpoint) => ({ checkpoint, result: null, transcript: null })),
    distance: [],
  };
  if (scenario.grading === "whole-deck") {
    return {
      ...base,
      delivered: { grades: null, items: null, delivered: null, changed: null, missing: null, share: null, limitCaused: null, agentCaused: null, external: null, unreported: null },
      readingTest: { dispatch: null, answers: [], accuracy: null, right: null, parts: null, crossRight: null, crossParts: null },
      ...(scenario.study === undefined ? {} : { study: emptyWholeDeckStudy() }),
    };
  }
  return { ...base, prediction: { accuracy: null, right: null, scored: null, asked: null, dispatch: null, questions: [] } };
}

/** The type a field may hold: a JSON type name, or `null` as well. */
type FieldKind = "string" | "number" | "boolean" | "array" | "object" | "any";

/** Whether a value is of a field kind, or `null`. */
function isKindOrNull(value: unknown, kind: FieldKind): boolean {
  if (value === null || kind === "any") {
    return true;
  }
  if (kind === "array") {
    return Array.isArray(value);
  }
  if (kind === "object") {
    return isRecord(value);
  }
  return typeof value === kind;
}

/**
 * Check that a record has exactly the given fields, each of its kind or
 * `null`, and say what is wrong.
 */
function fieldProblems(value: unknown, where: string, fields: Readonly<Record<string, FieldKind>>): string[] {
  if (!isRecord(value)) {
    return [`${where} must be an object.`];
  }
  const problems = Object.keys(value)
    .filter((key) => !(key in fields))
    .map((key) => `${where}.${key} is not a field of the results file.`);
  for (const [field, kind] of Object.entries(fields)) {
    if (!(field in value)) {
      problems.push(`${where}.${field} is missing; write null until it is known.`);
    } else if (!isKindOrNull(value[field], kind)) {
      problems.push(`${where}.${field} must be ${kind === "any" ? "a value" : `a ${kind}`} or null.`);
    }
  }
  return problems;
}

/** Check every entry of a list field with {@link fieldProblems}. */
function listProblems(value: unknown, where: string, fields: Readonly<Record<string, FieldKind>>): string[] {
  return Array.isArray(value) ? value.flatMap((entry, index) => fieldProblems(entry, `${where}[${String(index)}]`, fields)) : [`${where} must be a list.`];
}

/** Whether a filled ratio agrees with the counts it is made of. */
function ratioProblem(where: string, ratio: unknown, part: unknown, whole: unknown): string[] {
  if (typeof ratio !== "number" || typeof part !== "number" || typeof whole !== "number") {
    return [];
  }
  return whole > 0 && Math.abs(ratio - part / whole) < 0.0005 ? [] : [`${where} must be ${String(part)} / ${String(whole)}.`];
}

/**
 * Check a results file against its scenario.
 *
 * @param raw - The parsed file.
 * @param scenario - The scenario it is beside.
 * @returns One line per problem; none when the file has the shape, empty or
 * filled.
 */
export function resultsProblems(raw: unknown, scenario: AgentScenario): string[] {
  const prospectiveStudy = scenario.grading === "whole-deck" && scenario.study !== undefined && isRecord(raw) && raw["arm"] === ARM;
  const score: Readonly<Record<string, FieldKind>> = scenario.grading === "whole-deck" ? { delivered: "object", readingTest: "object", ...(prospectiveStudy ? { study: "object", ...(isRecord(raw) && Object.hasOwn(raw, "process") ? { process: "object" as const } : {}) } : {}) } : { prediction: "object" };
  const top = fieldProblems(raw, "results", { scenario: "string", arm: "string", run: "object", checks: "array", intentShare: "object", ...score, checkpoints: "array", distance: "array" });
  if (top.length > 0 || !isRecord(raw)) {
    return top;
  }
  const { arm, run, checks, intentShare, checkpoints, distance } = raw;
  const problems: string[] = [];
  if (raw["scenario"] !== scenario.name) {
    problems.push(`results.scenario must be ${JSON.stringify(scenario.name)}.`);
  }
  if (!isArm(arm)) {
    problems.push(`results.arm must be the arm the run was on: ${ARM}, or for a run kept as history ${HISTORY_ARMS.join(", ")}.`);
  }
  problems.push(
    ...fieldProblems(run, "results.run", { date: "string", claudeCodeVersion: "string", model: "string", userTurns: "number", modelTurns: "number", wallClockMinutes: "number", costUsd: "number", commit: "string" }),
    ...listProblems(checks, "results.checks", { check: "string", ok: "boolean", message: "string" }),
    ...fieldProblems(intentShare, "results.intentShare", { share: "number", intentLines: "number", plumbingLines: "number", plumbing: "array" }),
    ...listProblems(checkpoints, "results.checkpoints", { checkpoint: "string", result: "string", transcript: "string" }),
    ...listProblems(distance, "results.distance", { location: "string", finding: "string", losesPower: "boolean", reason: "string", ticket: "string" }),
  );
  if (isRecord(intentShare)) {
    problems.push(...listProblems(intentShare["plumbing"], "results.intentShare.plumbing", { location: "string", line: "string", why: "string" }));
    const { intentLines, plumbingLines } = intentShare;
    if (typeof intentLines === "number" && typeof plumbingLines === "number") {
      problems.push(...ratioProblem("results.intentShare.share", intentShare["share"], intentLines, intentLines + plumbingLines));
    }
    const plumbing = intentShare["plumbing"];
    if (typeof intentShare["plumbingLines"] === "number" && Array.isArray(plumbing) && plumbing.length !== intentShare["plumbingLines"]) {
      problems.push(`results.intentShare.plumbing must list every plumbing line: ${String(intentShare["plumbingLines"])} counted, ${String(plumbing.length)} listed.`);
    }
  }
  const { prediction, delivered, readingTest } = raw;
  if (scenario.grading === "count-keys" && isRecord(prediction)) {
    problems.push(
      ...fieldProblems(prediction, "results.prediction", { accuracy: "number", right: "number", scored: "number", asked: "number", dispatch: "string", questions: "array" }),
      ...listProblems(prediction["questions"], "results.prediction.questions", {
        id: "string",
        asked: "string",
        slot: "string",
        delivered: "array",
        answer: "object",
        observed: "object",
        right: "boolean",
        simulator: "string",
        note: "string",
      }),
      ...ratioProblem("results.prediction.accuracy", prediction["accuracy"], prediction["right"], prediction["scored"]),
    );
    const questions = prediction["questions"];
    if (Array.isArray(questions)) {
      const template = questions.length === 0 && ["asked", "scored", "right", "accuracy"].every((field) => prediction[field] === null);
      // An untouched template has no score yet; otherwise its summary is evidence from the retained verdicts.
      if (!template && questions.every((question: unknown) => isRecord(question) && (question["right"] === null || typeof question["right"] === "boolean"))) {
        const scored = questions.filter((question: Record<string, unknown>) => typeof question["right"] === "boolean").length;
        const right = questions.filter((question: Record<string, unknown>) => question["right"] === true).length;
        for (const [field, expected] of [["asked", questions.length], ["scored", scored], ["right", right]] as const) {
          if (prediction[field] !== expected) problems.push(`results.prediction.${field} must be ${String(expected)} from the question verdicts.`);
        }
        const accuracy = scored === 0 ? null : right / scored;
        if (prediction["accuracy"] !== accuracy) problems.push(`results.prediction.accuracy must be ${String(accuracy)} from the question verdicts.`);
      }
    }
  }
  if (scenario.grading === "whole-deck" && isRecord(delivered) && isRecord(readingTest)) {
    problems.push(
      ...fieldProblems(delivered, "results.delivered", {
        grades: "string",
        items: "number",
        delivered: "number",
        changed: "number",
        missing: "number",
        share: "number",
        limitCaused: "number",
        agentCaused: "number",
        external: "number",
        unreported: "number",
      }),
      ...ratioProblem("results.delivered.share", delivered["share"], delivered["delivered"], delivered["items"]),
      ...fieldProblems(readingTest, "results.readingTest", { dispatch: "string", answers: "array", accuracy: "number", right: "number", parts: "number", crossRight: "number", crossParts: "number", ...(prospectiveStudy && Object.hasOwn(readingTest, "coverage") ? { coverage: "object" as const } : {}) }),
      ...listProblems(readingTest["answers"], "results.readingTest.answers", { id: "string", shows: "string", fires: "string", where: "string" }),
      ...ratioProblem("results.readingTest.accuracy", readingTest["accuracy"], readingTest["right"], readingTest["parts"]),
    );
    if (prospectiveStudy && Object.hasOwn(readingTest, "coverage")) {
      const coverage = readingTest["coverage"];
      const coverageProblems = wholeDeckCoverageProblems(coverage);
      problems.push(...coverageProblems);
      if (coverageProblems.length === 0 && isRecord(coverage) && isRecord(coverage["original"]) && isRecord(coverage["cross"])) {
        const original = coverage["original"];
        const cross = coverage["cross"];
        const expected = { accuracy: original["accuracy"], right: original["scored"] === 0 ? null : original["right"], parts: original["scored"] === 0 ? null : original["scored"], crossRight: cross["scored"] === 0 ? null : cross["right"], crossParts: cross["scored"] === 0 ? null : cross["scored"] };
        if (Object.entries(expected).some(([key, value]) => readingTest[key] !== value)) problems.push("results.readingTest scores must match the observed/scored original and cross coverage partitions; RT23 stays separate.");
      }
    }
    if (scenario.study !== undefined && Array.isArray(checkpoints) && Array.isArray(readingTest["answers"])) {
      problems.push(...wholeDeckStudyProblems(scenario.study, arm === ARM, raw, checkpoints.map((entry) => isRecord(entry) ? entry["checkpoint"] : undefined), readingTest["answers"], delivered["items"]));
    }
    const { items, changed, missing } = delivered;
    if (typeof items === "number" && typeof delivered["delivered"] === "number" && typeof changed === "number" && typeof missing === "number" && delivered["delivered"] + changed + missing !== items) {
      problems.push(`results.delivered must give every item one verdict: ${String(delivered["delivered"])} + ${String(changed)} + ${String(missing)} is not ${String(items)}.`);
    }
  }
  if (prospectiveStudy && Object.hasOwn(raw, "process") && Array.isArray(checkpoints)) {
    const known = checkpoints.every((entry: unknown) => isRecord(entry) && typeof entry["checkpoint"] === "string" && (entry["result"] === null || typeof entry["result"] === "string" && ["pass", "fail", "partial"].includes(entry["result"])) && (entry["transcript"] === null || typeof entry["transcript"] === "string"));
    if (!known || checkpoints.length !== 9 || !isDeepStrictEqual(raw["process"], wholeDeckProcessTotals(checkpoints as Checkpoint[]))) problems.push("results.process must retain exact original-six/extended-nine checkpoint totals.");
  }
  if (Array.isArray(checkpoints)) {
    const listed = checkpoints.map((entry) => (isRecord(entry) ? entry["checkpoint"] : undefined));
    // History belongs to a position, never to the rubric as a bag of words.
    // Accepting it preserves what a past grade meant without rewriting it.
    if (arm === ARM && (listed.length !== scenario.checkpoints.length || listed.some((checkpoint, index) => checkpoint !== scenario.checkpoints[index] && !scenario.supersededCheckpoints?.[index]?.some(({ wording }) => checkpoint === wording)))) {
      problems.push("results.checkpoints must list the scenario's checkpoints in order, using current or recorded superseded words at each position.");
    }
    for (const [index, entry] of checkpoints.entries()) {
      const result = isRecord(entry) ? entry["result"] : null;
      if (result !== null && result !== "pass" && result !== "fail" && result !== "partial") {
        problems.push(`results.checkpoints[${String(index)}].result must be "pass", "fail", "partial" or null.`);
      }
    }
  }
  return problems;
}
