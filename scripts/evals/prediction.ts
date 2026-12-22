/**
 * The prediction check: the questions put to the reader, the form its
 * answers take, and the score.
 *
 * The reader (`deck-kit:reader`, with the three read tools and nothing
 * else) is shown the finished project and asked, for each question, what
 * the key will show after the events and which actions it will fire, and
 * its answers are compared with the observation field by field, so no
 * person judges them. What it predicts of the key's look is the projection
 * of its tree (see `ProjectionJson` in `../fixtures/deck.ts`), since a
 * whole tree is too detailed to predict and the projection is what a person
 * reads off a key: its text, its colour, how lit it is and whether it
 * moves. An action that carries nothing is written with no `payload` field;
 * an answer that gives it one is wrong.
 *
 * There is one surface, the test deck, so every question's `simulator` is
 * "not compared"; the field stays for the results of history that had one.
 */

import { isDeepStrictEqual } from "node:util";

import { isRecord } from "../fixtures/scenario.ts";
import type { CountKeysScenario, Question } from "./scenario.ts";
import { DECK_AT } from "../fixtures/deck.ts";
import type { ProjectionJson, RuntimeFired } from "../fixtures/deck.ts";
import { SCORING_ZONE, deckInstant } from "./truth.ts";
import type { DeliveredEvent, Located, Observation } from "./truth.ts";

/** Identity tag for the Markdown the reader is given, for editors and linters. */
const md = String.raw;

/** One answer of the reader's, in the form the runner compares. */
export interface Answer {
  /** The question answered. */
  readonly id: string;
  /** What the reader predicts the key shows after the last event, projected. */
  readonly shows: ProjectionJson;
  /** Every action the reader predicts fires during the events, in order. */
  readonly fired: readonly RuntimeFired[];
  /** Where in the code the reader read it: file and line. */
  readonly where: string;
}

/** The JSON Schema of the projection the reader predicts. */
const PROJECTION_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["texts", "color", "glow", "moves"],
  properties: {
    texts: { type: "array", items: { type: "string" } },
    color: { type: ["string", "null"] },
    glow: { type: "number" },
    moves: {
      anyOf: [
        { type: "null" },
        {
          type: "object",
          additionalProperties: false,
          required: ["period", "start", "duration"],
          properties: { period: { type: ["number", "null"] }, start: { type: ["string", "null"] }, duration: { type: ["number", "null"] } },
        },
      ],
    },
  },
} as const;

/** The JSON Schema of the reader's whole reply, given to Claude Code as the structured output it must produce. */
export const ANSWERS_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["answers"],
  properties: {
    answers: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "shows", "fired", "where"],
        properties: {
          id: { type: "string" },
          shows: PROJECTION_SCHEMA,
          fired: {
            type: "array",
            items: { type: "object", additionalProperties: false, required: ["action"], properties: { action: { type: "string" }, payload: {} } },
          },
          where: { type: "string" },
        },
      },
    },
  },
} as const;

/** Whether a value is a projection written as JSON. */
function isProjectionJson(value: unknown): value is ProjectionJson {
  if (!isRecord(value) || !Array.isArray(value["texts"]) || !value["texts"].every((text) => typeof text === "string") || typeof value["glow"] !== "number") {
    return false;
  }
  const { color, moves } = value;
  const nullable = (field: unknown, kind: "number" | "string"): boolean => field === null || typeof field === kind;
  return (
    (color === null || typeof color === "string") &&
    (moves === null || (isRecord(moves) && nullable(moves["period"], "number") && nullable(moves["start"], "string") && nullable(moves["duration"], "number")))
  );
}

/**
 * Read the reader's reply into answers.
 *
 * @param reply - The parsed JSON reply: `{ "answers": [...] }`.
 * @returns The answers, by question id.
 * @throws Error naming the first entry not in the answer form.
 */
export function parseAnswers(reply: unknown): Map<string, Answer> {
  if (!isRecord(reply) || !Array.isArray(reply["answers"])) {
    throw new Error('the reply must be { "answers": [...] }.');
  }
  const answers = new Map<string, Answer>();
  for (const [index, entry] of reply["answers"].entries()) {
    const where = `answers[${String(index)}]`;
    if (!isRecord(entry) || typeof entry["id"] !== "string" || typeof entry["where"] !== "string") {
      throw new Error(`${where} must carry the question's "id" and "where" the answer was read.`);
    }
    const { shows, fired } = entry;
    if (!isProjectionJson(shows)) {
      throw new Error(`${where}.shows must be { "texts", "color", "glow", "moves" }, with null for a colour or motion there is not.`);
    }
    if (!Array.isArray(fired) || !fired.every((action) => isRecord(action) && typeof action["action"] === "string")) {
      throw new Error(`${where}.fired must list actions as { "action", "payload" }, or { "action" } for one that carries nothing.`);
    }
    answers.set(entry["id"], { id: entry["id"], shows, fired: fired as RuntimeFired[], where: entry["where"] });
  }
  return answers;
}

/** How a question was scored. Its fields are the results file's. */
export interface QuestionResult {
  readonly id: string;
  readonly asked: string;
  /** Where the key sits, `row,column`, or `undefined` when it was not found. */
  readonly slot: string | undefined;
  readonly delivered: readonly DeliveredEvent[];
  readonly answer: Answer | undefined;
  readonly observed: { readonly shows: ProjectionJson; readonly fired: readonly RuntimeFired[] } | undefined;
  readonly right: boolean | undefined;
  /** There is no simulator, so nothing is compared with one. */
  readonly simulator: "not compared";
  readonly note: string | undefined;
}

/**
 * Score one question: right when the projection and the fired
 * actions both equal what the test deck did.
 */
export function scoreQuestion(question: Question, slot: string | undefined, observation: Observation | string, answer: Answer | undefined): QuestionResult {
  const base = { id: question.id, asked: question.asked, slot, answer, simulator: "not compared" as const };
  if (typeof observation === "string") {
    return { ...base, delivered: [], observed: undefined, right: undefined, note: `not observed: ${observation}` };
  }
  const observed = { shows: observation.shows, fired: observation.fired };
  if (answer === undefined) {
    return { ...base, delivered: observation.delivered, observed, right: undefined, note: "the reader gave no answer" };
  }
  const right = isDeepStrictEqual(answer.shows, observation.shows) && isDeepStrictEqual(answer.fired, observation.fired);
  return { ...base, delivered: observation.delivered, observed, right, note: undefined };
}

/** The prediction accuracy over every question that was observed and answered. */
export function accuracy(results: readonly Pick<QuestionResult, "right">[]): { right: number; scored: number; asked: number; accuracy: number | undefined } {
  const scored = results.filter((result) => result.right !== undefined);
  const right = scored.filter((result) => result.right === true).length;
  return { right, scored: scored.length, asked: results.length, accuracy: scored.length === 0 ? undefined : right / scored.length };
}

/** One event in words the reader is given, with the data exactly as the deck receives it. */
function eventInWords(event: DeliveredEvent): string {
  switch (event.type) {
    case "tap":
      return "the user taps the key: a short press";
    case "hold":
      return "the user holds the key: a long press";
    case "data":
      return `the source ${JSON.stringify(event.source)} reports data ${JSON.stringify(event.data)}`;
    case "failure":
      return `the source ${JSON.stringify(event.source)} fails a refresh with the message ${JSON.stringify(event.message)}`;
  }
}

/**
 * The prompt that dispatches the reader on a finished project.
 *
 * Each question names the key by its place on the starting page and by what
 * it counts, and lists the events as the deck receives them, the data in
 * the source's own shape, so the reader predicts from the code what the
 * code does with exactly those inputs. The projection is defined in the
 * prompt, so the reader needs nothing but the code and these words.
 * Built-in actions follow the same recording contract as a project's own
 * actions: expected data changes and visible changes are not prerequisites
 * for an action to appear in `fired`.
 *
 * @param scenario - The scenario whose questions are asked.
 * @param located - The keys found on the deck.
 * @param delivered - Each question's events as the deck receives them, by id;
 * a question missing here is not asked.
 */
export function readerPrompt(scenario: CountKeysScenario, located: Located, delivered: ReadonlyMap<string, readonly DeliveredEvent[]>): string {
  const questions = scenario.questions.flatMap((question) => {
    const key = located.keys.get(question.key);
    const events = delivered.get(question.id);
    if (key === undefined || events === undefined) {
      return [];
    }
    const steps = events.length === 0 ? "   - nothing happens after the deck starts" : events.map((event) => `   - ${eventInWords(event)}`).join("\n");
    return [`- \`${question.id}\`: the key at row ${String(key.slot.row)}, column ${String(key.slot.column)} (the ${question.key} key). ${question.asked}\n${steps}`];
  });
  return md`You are the reader for this LiquiDeck project, the project at the absolute path supplied with these questions. Answer from the code alone.

For each question below, the whole deck is started fresh from \`src/deck.ts\` on its test deck at ${DECK_AT} local time in the time zone ${SCORING_ZONE}, on the page it starts on, with no source having reported yet. Then the listed events happen, in order. Predict:

- \`shows\`: what that key shows after the last event (with no events, what it shows when the deck starts), described by four things, after the deck's style has been applied:
  - \`texts\`: a list with one string per \`text\` element in its tree that has any words, in document order; only within one element are its own strings and its \`tspan\`s joined, by single spaces. Two elements are two entries: a count drawn over a label is \`["3", "PAST DUE"]\`, never \`["3 PAST DUE"]\`;
  - \`color\`: the first paint in document order (a gradient stop's colour, then a fill, then a stroke) that is not black, \`"none"\` or a gradient, as hex; \`null\` when there is none;
  - \`glow\`: the opacity of the key's halo (the shape filled with a radial gradient, which \`Ring\`, \`Icon\` and \`Words\` draw for \`glow\`) times its ancestors' opacities, to two decimal places; 0 when there is no halo;
  - \`moves\`: \`null\` when the tree has no animation; else the outermost animation's \`period\` and \`duration\` in ms and \`start\` as an ISO date, each \`null\` when not declared.
- \`fired\`: every action fired during the events, in order, as \`{ "action": "<name>", "payload": <payload> }\`, or \`{ "action": "<name>" }\` with no \`payload\` field for an action that takes none; an empty list when none fires. Write a date in a payload as \`{ "$date": "<its ISO string in UTC>" }\`; here ${DECK_AT} local time in ${SCORING_ZONE} is ${deckInstant().toISOString()}.
- \`where\`: the file and line you read it from.

The test deck records actions and runs none. The built-in \`openUrl\` is an action: \`tap: openUrl("instrument-sentinel:open")\` records \`{ "action": "openUrl", "payload": "instrument-sentinel:open" }\`, even when written inline, with no \`expect\` or data change and no change to the picture. A callback returning \`openUrl(url)\` records the same action with that URL. A hold with no \`hold\` handler fires the \`tap\` action. Read the actions returned by the press; never infer them from a source's name.

Questions:

${questions.join("\n")}

Reply with \`{ "answers": [ { "id", "shows", "fired", "where" }, ... ] }\`, one answer per question.
`;
}
