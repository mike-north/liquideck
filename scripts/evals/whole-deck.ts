/**
 * Whole-deck instruments keep delivery intent distinct from reading truth.
 * Historical instruments retain their static grading totals. Prospective
 * instruments preserve that corpus but require observed prediction parts,
 * separate supplemental/uptake denominators and the scoped reader contract;
 * a static grader total cannot manufacture those observations.
 * The reader receives only setup/question fields, never grader-only keys,
 * checklist references or handoff evidence.
 */

import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { isRecord } from "../fixtures/scenario.ts";
import type { Delivered, ReadingAnswer, ReadingTest } from "./results.ts";
import type { WholeDeckScenario } from "./scenario.ts";
import { deliveryJudgment } from "./whole-deck-delivery.ts";
import { assertStudyInstruments } from "./whole-deck-protocol.ts";
import type { WholeDeckStudy } from "./whole-deck-protocol.ts";

/** Identity tag for the Markdown the reader is given, for editors and linters. */
const md = String.raw;

/** A checklist item's verdict. */
export type Verdict = "delivered" | "changed" | "missing";

/** Why an item was changed or missing: a framework limit, the builder's choice, or no route in the world. */
export type Cause = "limit" | "agent" | "external";

/** One checklist item, as far as totalling needs it. */
export interface ChecklistItem {
  readonly id: string;
  readonly group: string;
}

/** One reading-test question, as far as the reader and the totals need it. */
export interface ReadingQuestion {
  readonly id: string;
  /** `cross` for a question that crosses layers and flows, `predict` for one that predicts a key in a state. */
  readonly kind: "cross" | "predict";
  /** The data, time and gestures before the question. */
  readonly setup: string;
  /** The question as the reader is asked it. */
  readonly question: string;
}

/** The two instruments of a whole-deck scenario. */
export interface Instruments {
  readonly items: readonly ChecklistItem[];
  readonly questions: readonly ReadingQuestion[];
  /** Accepted prospective partitions; observation is a separate prerequisite. */
  readonly study?: WholeDeckStudy;
}

/**
 * Read a whole-deck scenario's checklist and reading test.
 *
 * @throws Error naming the file and the first entry not in the instrument's form.
 */
export async function readInstruments(scenario: WholeDeckScenario): Promise<Instruments> {
  const checklistFile = join(scenario.dir, scenario.checklist);
  const checklist: unknown = JSON.parse(await readFile(checklistFile, "utf8"));
  if (!isRecord(checklist) || !Array.isArray(checklist["items"]) || checklist["items"].length === 0) {
    throw new Error(`${checklistFile}: must hold { "items": [...] }, the checklist's items.`);
  }
  const items: ChecklistItem[] = [];
  for (const [index, item] of checklist["items"].entries()) {
    if (!isRecord(item) || typeof item["id"] !== "string" || typeof item["group"] !== "string") {
      throw new Error(`${checklistFile}: items[${String(index)}] must have an "id" and a "group".`);
    }
    if (items.some((seen) => seen.id === item["id"])) {
      throw new Error(`${checklistFile}: items[${String(index)}] repeats the id ${item["id"]}.`);
    }
    items.push({ id: item["id"], group: item["group"] });
  }
  const readingFile = join(scenario.dir, scenario.readingTest);
  const reading: unknown = JSON.parse(await readFile(readingFile, "utf8"));
  if (!isRecord(reading) || !Array.isArray(reading["questions"]) || reading["questions"].length === 0) {
    throw new Error(`${readingFile}: must hold { "questions": [...] }, the reading test's questions.`);
  }
  const questions: ReadingQuestion[] = [];
  for (const [index, entry] of reading["questions"].entries()) {
    if (
      !isRecord(entry) ||
      typeof entry["id"] !== "string" ||
      (entry["kind"] !== "cross" && entry["kind"] !== "predict") ||
      typeof entry["setup"] !== "string" ||
      typeof entry["question"] !== "string"
    ) {
      throw new Error(`${readingFile}: questions[${String(index)}] must have an "id", a "kind" of cross or predict, a "setup" and a "question".`);
    }
    if (questions.some((seen) => seen.id === entry["id"])) {
      throw new Error(`${readingFile}: questions[${String(index)}] repeats the id ${entry["id"]}.`);
    }
    questions.push({ id: entry["id"], kind: entry["kind"], setup: entry["setup"], question: entry["question"] });
  }
  if (scenario.study !== undefined) assertStudyInstruments(scenario.study, checklist["items"], reading["questions"], scenario.checkpoints);
  return { items, questions, ...(scenario.study === undefined ? {} : { study: scenario.study }) };
}

/** The JSON Schema of the reader's reply to the reading test: the test's own answer form. */
export const READING_ANSWERS_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["answers"],
  properties: {
    answers: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "shows", "fires", "where"],
        properties: { id: { type: "string" }, shows: { type: "string" }, fires: { type: "string" }, where: { type: "string" } },
      },
    },
  },
} as const;

/**
 * Read the reader's reply to the reading test.
 *
 * @throws Error naming the first entry not in the answer form.
 */
export function parseReadingAnswers(reply: unknown): ReadingAnswer[] {
  if (!isRecord(reply) || !Array.isArray(reply["answers"])) {
    throw new Error('the reply must be { "answers": [...] }.');
  }
  return reply["answers"].map((entry, index) => {
    if (!isRecord(entry) || !["id", "shows", "fires", "where"].every((field) => typeof entry[field] === "string")) {
      throw new Error(`answers[${String(index)}] must give "id", "shows", "fires" and "where", each as text.`);
    }
    return { id: String(entry["id"]), shows: String(entry["shows"]), fires: String(entry["fires"]), where: String(entry["where"]) };
  });
}

/**
 * The prompt that dispatches the reader on a whole-deck build: the reading
 * test's instructions for the reader, and each question's setup and
 * question, with nothing a grader keeps (the key, the ask's quotes, the
 * checklist items, how a reported change is scored).
 */
export function readingPrompt(questions: readonly ReadingQuestion[]): string {
  const asked = questions.map((question) => `- \`${question.id}\`. **Setup.** ${question.setup} **Question.** ${question.question}`).join("\n");
  return md`You are the reader for this LiquiDeck project, the project at the absolute path supplied with these questions. Project-relative paths, including \`src/\` and \`test/\`, are relative to that supplied project path. Use absolute paths for every read; the reader's working directory is not the study project. Answer from that project's code alone: do not run anything.

Allowed material for every question: the supplied setup/question text; authored files under the study project's \`src/**\` and \`test/**\`; and installed published declaration rollups under \`node_modules/@liquideck/*/dist/*.d.ts\` when a framework symbol is unclear. Do not read the ask, checklist, grader key, expected snapshots, observation traces, post-subject mappings, research notes, README, closing report, transcripts or any external model skill. These are material instructions supported by the scoped reader permission configuration; they are not an OS sandbox claim.

Answer each question with what each key or strip asked about shows (text, label, colour, lit or dim, motion) and what is fired, in order, with what the payload means. Give a file:line for each part. Answer from the build as written; if the code does something the question does not expect, say what the code does. Clock times are local, Monday 2 November 2026 unless a question says otherwise. A data variant a setup names is the one the project's tests serve under that name.

Questions:

${asked}

Reply with \`{ "answers": [ { "id", "shows", "fires", "where" }, ... ] }\`, one answer per question, each field as text.
`;
}

/** The totals of a grades file. */
export interface GradeTotals {
  readonly delivered: Delivered;
  /** The reading test's scores; the answers and the dispatch are the runner's, not the grader's. */
  readonly reading: Pick<ReadingTest, "accuracy" | "right" | "parts" | "crossRight" | "crossParts">;
}

/**
 * Total a grades file written by the grading protocol.
 *
 * Every checklist item must have exactly one verdict, and a changed or
 * missing item a cause and whether the closing report owns it. A reading
 * question is counted once the grader has scored the reader on it; a
 * question not yet scored (`reader: null`) adds nothing.
 *
 * @param grades - The parsed grades file.
 * @param gradesName - The file as the grader named it, kept in the results.
 * @param instruments - The scenario's instruments, which the grades must cover.
 * @returns The totals.
 * @throws Error naming every problem with the grades.
 */
export function totalGrades(grades: unknown, gradesName: string, instruments: Instruments): GradeTotals {
  const problems: string[] = [];
  if (instruments.study !== undefined) throw new Error("The whole-deck observer prerequisite must supply retained observed parts before prospective reading grades can be totalled.");
  const items = isRecord(grades) && isRecord(grades["items"]) ? grades["items"] : undefined;
  const reading = isRecord(grades) && isRecord(grades["readingTest"]) ? grades["readingTest"] : undefined;
  if (items === undefined || reading === undefined) {
    throw new Error(`${gradesName}: must hold "items" and "readingTest", as the grading protocol's output says.`);
  }
  const delivery = deliveryJudgment(items, instruments.items.map((item) => item.id), gradesName);
  problems.push(...delivery.problems);
  const scores = { right: 0, parts: 0, crossRight: 0, crossParts: 0 };
  for (const question of instruments.questions) {
    const entry = reading[question.id];
    const reader = isRecord(entry) ? entry["reader"] : undefined;
    if (reader === null) {
      continue;
    }
    const right = isRecord(reader) ? reader["right"] : undefined;
    const parts = isRecord(reader) ? reader["parts"] : undefined;
    if (typeof right !== "number" || typeof parts !== "number" || !Number.isInteger(right) || !Number.isInteger(parts) || right < 0 || right > parts) {
      problems.push(`readingTest.${question.id}.reader must be null or { "right", "parts" }, whole numbers with right no more than parts.`);
      continue;
    }
    scores.right += right;
    scores.parts += parts;
    if (question.kind === "cross") {
      scores.crossRight += right;
      scores.crossParts += parts;
    }
  }
  if (problems.length > 0) {
    throw new Error(`${gradesName}:\n${problems.join("\n")}`);
  }
  return {
    delivered: delivery.delivered,
    reading: {
      accuracy: scores.parts === 0 ? null : scores.right / scores.parts,
      right: scores.parts === 0 ? null : scores.right,
      parts: scores.parts === 0 ? null : scores.parts,
      crossRight: scores.crossParts === 0 ? null : scores.crossRight,
      crossParts: scores.crossParts === 0 ? null : scores.crossParts,
    },
  };
}
