/**
 * The agent-driven scenario format: what an eval run hands the user's agent,
 * and what the runner needs to judge the project it leaves behind.
 *
 * An agent-driven scenario lives in `scenarios/<name>/` beside the recorded
 * ones, and its `scenario.json` says `"driver": "agent"`. It has no
 * `change/`: the agent makes the change. Every agent-driven scenario holds
 * the user's sentences and the persona the supervisor answers as, the model
 * every session runs, the fixture the run starts from, the paths the agent
 * may touch and the current arc checkpoints a run is ticked against.
 * Superseded words may be recorded by position to validate past results;
 * they never supply the grading contract for a new run.
 * A sentence is written in the file, or kept in a file of its
 * own beside `scenario.json` when it is a document, as the whole-deck ask
 * is.
 *
 * How a finished run is graded is the scenario's `grading`:
 *
 * - `count-keys`: the deck must have keys that count states of an app. It
 *   holds the counts the mocked app reports, the keys the deck must end up
 *   with and the prediction questions. The agent chooses the slots, so a key
 *   is named by what it shows, never by where it sits: `shows` is a pattern
 *   the key must carry (a label, case ignored), and the runner finds the one
 *   key that carries it. The counts are in the app's terms, by state; the
 *   runner translates them into whatever shape the agent gave its source,
 *   and a key's `due` says when an item of its state is due, for a source
 *   that carries dated items and leaves the counting to the key. A
 *   question is a key and events with no expected answer: the truth comes
 *   from delivering the events, never from text written here.
 * - `whole-deck`: the agent builds a whole deck from a long ask, and the
 *   build is graded by a delivered checklist and a reading test, two
 *   instruments kept beside the scenario and applied by the grading protocol
 *   (see `whole-deck.ts`).
 */

import { readFile, stat } from "node:fs/promises";
import { basename, join } from "node:path";

import { readWholeDeckStudy } from "./whole-deck-protocol.ts";
import type { WholeDeckStudy } from "./whole-deck-protocol.ts";

import { isCleanRelativePath, isRecord, isStringList, SCENARIO_FILE } from "../fixtures/scenario.ts";

/**
 * The app reports new counts, in the scenario's terms: one number per state.
 * The runner delivers it as data in the agent's source's own shape.
 */
export interface CountsEvent {
  readonly type: "counts";
  readonly counts: Readonly<Record<string, number>>;
}

/** The app's next refresh fails; delivered as the source's failure. */
export interface FailureEvent {
  readonly type: "failure";
  readonly message: string;
}

/** A short press of the key, or a long one. */
export interface PressEvent {
  readonly type: "tap" | "hold";
}

/** One thing that happens to a key in a question, in the scenario's terms. */
export type ScenarioEvent = CountsEvent | FailureEvent | PressEvent;

/**
 * When an item of a state is due, measured from the deck's clock, for a deck
 * that counts the items of a list by their date rather than being given the
 * count. The runner serves items due at moments around the clock and judges
 * the window each key counts against its state's span (see `truth.ts`):
 *
 * - `past`: due on an earlier day, a month back included.
 * - `today`: due today after the clock, to just before midnight. Each item
 *   due today before the clock is past due or due today, as the deck draws
 *   the line, but one or the other.
 * - `soon`: due after today, inside the window the deck chose for soon,
 *   whatever its length, as long as it holds a day of the 7 after today,
 *   but not two months out. The window may include today, as OmniFocus's
 *   Due Soon does; it never includes a past-due item.
 */
export type DueSpan = "past" | "today" | "soon";

/** Every {@link DueSpan}, in time order. */
export const DUE_SPANS: readonly DueSpan[] = ["past", "today", "soon"];

/** A key the finished deck must have, named by the state it counts and found by what it shows. */
export interface WantedKey {
  /** The state the key counts, as `counts` names it: `pastDue`. */
  readonly state: string;
  /** What the key must carry to be this key, case ignored. */
  readonly shows: RegExp;
  /**
   * When an item of this state is due, so the runner can serve a deck that
   * works the count out from dated items; `undefined` when the state is not
   * a span of time, and then such a deck cannot be served its count.
   */
  readonly due: DueSpan | undefined;
}

/** A prediction question: a key, the events delivered to it from a fresh mount, and the words the reader is given. */
export interface Question {
  /** A name for the question, unique in the scenario. */
  readonly id: string;
  /** The state of the key the question is about. */
  readonly key: string;
  /** The question as a person would ask it. */
  readonly asked: string;
  /** What happens to the key, in order, after it is mounted. */
  readonly events: readonly ScenarioEvent[];
}

/** A former grading contract retained as evidence, never as an option for a new run. */
export interface SupersededCheckpoint {
  /** The exact words that a recorded result was graded against. */
  readonly wording: string;
  /** The calendar day those words ceased to be current, `YYYY-MM-DD`. */
  readonly retiredOn: string;
}

/** What every agent-driven scenario holds, however it is graded. */
interface ScenarioBase {
  /** The scenario's name: its directory name under `scenarios/`. */
  readonly name: string;
  /** The absolute path of the scenario's directory. */
  readonly dir: string;
  /** The fixture a run starts from: a directory under `fixtures/`. */
  readonly fixture: string;
  /** The current arc checkpoints used for every new run, in grading order. */
  readonly checkpoints: readonly string[];
  /**
   * Former words at each checkpoint's position, in the same order and count
   * as `checkpoints`; an empty inner list means that position has no history.
   * Optional for scenarios with no superseded words. Only the results shape
   * check accepts these words; scoring still requires current checkpoints.
   */
  readonly supersededCheckpoints?: readonly (readonly SupersededCheckpoint[])[];
  /** One line saying what the agent is asked to build. */
  readonly description: string;
  /** What the user says, in order, each verbatim; a sentence kept in a file is read in. */
  readonly sentences: readonly string[];
  /** For each sentence, the file it was read from, relative to the scenario, or `undefined` when it is written in `scenario.json`. */
  readonly sentenceFiles: readonly (string | undefined)[];
  /** Who the supervisor answers as, and how that person answers. */
  readonly persona: string;
  /**
   * What names how the scenario's real app is reached, in a command line or a
   * written file: for OmniFocus, `osascript`, the `macts` port `8372` and
   * `omnifocus:` URLs. The reach report lists the commands and written files
   * that hold one. Empty when the scenario names none.
   */
  readonly realApp: readonly string[];
  /**
   * The model every session of a run uses, the agent's and the reader's, as
   * a model id. Runs compare only on one model, so the scenario names it
   * rather than a session inheriting whatever its configuration defaults to.
   */
  readonly model: string;
  /** Where the agent may touch the project; the same rules as a recorded scenario's. */
  readonly allowedPaths: readonly string[];
}

/** A scenario graded by finding keys that count an app's states, and asking about them. */
export interface CountKeysScenario extends ScenarioBase {
  readonly grading: "count-keys";
  /** The counts the mocked app reports, by state, for the check that each key shows its count. */
  readonly counts: Readonly<Record<string, number>>;
  /** The keys the finished deck must have. */
  readonly keys: readonly WantedKey[];
  /** The prediction questions, in the order they are asked. */
  readonly questions: readonly Question[];
}

/** A scenario graded by the whole-deck checklist and reading test, applied by its grading protocol. */
export interface WholeDeckScenario extends ScenarioBase {
  readonly grading: "whole-deck";
  /** The delivered checklist, relative to the scenario's directory. */
  readonly checklist: string;
  /** The reading test, relative to the scenario's directory. */
  readonly readingTest: string;
  /** The grading protocol a grader follows, relative to the scenario's directory. */
  readonly protocol: string;
  /** Prospective instrument metadata; absent only for earlier synthetic/archive contracts. */
  readonly study?: WholeDeckStudy;
}

/** One agent-driven scenario, as read from its `scenario.json`. */
export type AgentScenario = CountKeysScenario | WholeDeckScenario;

/** How a finished run of a scenario is graded. */
export type Grading = AgentScenario["grading"];

/** Whether a value is a count: a non-negative integer. */
function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

/** Whether a value is a record of a count for exactly the given states. */
function isCountsFor(value: unknown, states: readonly string[]): value is Record<string, number> {
  return isRecord(value) && Object.keys(value).length === states.length && states.every((state) => isCount(value[state]));
}

/** Whether a value names a fixture: a directory name under `fixtures/`. */
function isFixtureName(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value);
}

/** Whether a retirement date names an actual calendar day, without normalized overflow. */
function isRetirementDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** Read history by position, refusing ambiguous words or a list that could shift their meaning. */
function parseSupersededCheckpoints(value: unknown, checkpoints: readonly string[]): SupersededCheckpoint[][] | string {
  if (!Array.isArray(value) || value.length !== checkpoints.length) {
    return '"supersededCheckpoints" must give a list of former wordings for each checkpoint position, in the same order and count as "checkpoints".';
  }
  const history: SupersededCheckpoint[][] = [];
  for (const [index, current] of checkpoints.entries()) {
    const wordings: unknown = value[index];
    const where = `supersededCheckpoints[${String(index)}]`;
    if (!Array.isArray(wordings)) {
      return `${where} must be a list of former wordings, empty when none were used.`;
    }
    const former: SupersededCheckpoint[] = [];
    const seen = new Set([current]);
    for (const entry of wordings) {
      if (!isRecord(entry) || typeof entry["wording"] !== "string" || entry["wording"].trim() === "" || !isRetirementDate(entry["retiredOn"])) {
        return `${where} must hold objects with non-empty "wording" and a real "retiredOn" calendar date, YYYY-MM-DD.`;
      }
      if (seen.has(entry["wording"])) {
        return `${where} must list each former wording once and must not include the current words.`;
      }
      seen.add(entry["wording"]);
      former.push({ wording: entry["wording"], retiredOn: entry["retiredOn"] });
    }
    history.push(former);
  }
  return history;
}

/** Whether a file exists. */
async function exists(path: string): Promise<boolean> {
  return stat(path).then(
    (found) => found.isFile(),
    () => false,
  );
}

/**
 * Check one event of a question and name what is wrong with it.
 *
 * @returns The event, or a message naming the problem.
 */
function parseEvent(value: unknown, where: string, states: readonly string[]): ScenarioEvent | string {
  if (!isRecord(value)) {
    return `${where} must be an object.`;
  }
  switch (value["type"]) {
    case "tap":
    case "hold":
      return { type: value["type"] };
    case "failure":
      return typeof value["message"] === "string" && value["message"] !== ""
        ? { type: "failure", message: value["message"] }
        : `${where} is a failure, so "message" must say why there was no data.`;
    case "counts":
      return isCountsFor(value["counts"], states)
        ? { type: "counts", counts: value["counts"] }
        : `${where} is a counts event, so "counts" must give a count for each of ${states.join(", ")}.`;
    default:
      return `${where} must be a tap, a hold, a failure or a counts event.`;
  }
}

/**
 * Read and validate the agent-driven scenario in a directory.
 *
 * @param dir - The scenario's directory, holding `scenario.json`.
 * @returns The scenario.
 * @throws Error naming the file and the first problem found when the
 * scenario is malformed.
 */
export async function readAgentScenario(dir: string): Promise<AgentScenario> {
  const file = join(dir, SCENARIO_FILE);
  const fail = (problem: string): never => {
    throw new Error(`${file}: ${problem}`);
  };
  const raw: unknown = JSON.parse(await readFile(file, "utf8"));
  if (!isRecord(raw) || raw["driver"] !== "agent") {
    return fail('must hold a JSON object with "driver": "agent".');
  }
  const { fixture, description, sentences, persona, model, allowedPaths, checkpoints, grading } = raw;
  if (!isFixtureName(fixture)) {
    return fail('"fixture" must name the directory under fixtures/ a run starts from.');
  }
  if (!isStringList(checkpoints) || checkpoints.length === 0) {
    return fail('"checkpoints" must list the arc checkpoints a run is ticked against.');
  }
  const supersededCheckpoints = raw["supersededCheckpoints"] === undefined ? undefined : parseSupersededCheckpoints(raw["supersededCheckpoints"], checkpoints);
  if (typeof supersededCheckpoints === "string") {
    return fail(supersededCheckpoints);
  }
  if (typeof description !== "string" || description === "") {
    return fail('"description" must be one line saying what the agent is asked to build.');
  }
  if (!Array.isArray(sentences) || sentences.length === 0) {
    return fail('"sentences" must list what the user says, in order.');
  }
  const said: string[] = [];
  const sentenceFiles: (string | undefined)[] = [];
  for (const [index, sentence] of sentences.entries()) {
    if (typeof sentence === "string" && sentence !== "") {
      said.push(sentence);
      sentenceFiles.push(undefined);
    } else if (isRecord(sentence) && typeof sentence["file"] === "string" && isCleanRelativePath(sentence["file"]) && (await exists(join(dir, sentence["file"])))) {
      said.push(await readFile(join(dir, sentence["file"]), "utf8"));
      sentenceFiles.push(sentence["file"]);
    } else {
      return fail(`sentences[${String(index)}] must be what the user says, or { "file": "<path>" } naming a file beside scenario.json that holds it.`);
    }
  }
  if (typeof persona !== "string" || persona === "") {
    return fail('"persona" must say who the supervisor answers as.');
  }
  if (typeof model !== "string" || !/^\S+$/.test(model)) {
    return fail('"model" must name the model every session of a run uses, as a model id such as "claude-sonnet-5-5".');
  }
  if (!isStringList(allowedPaths) || allowedPaths.length === 0 || !allowedPaths.every(isCleanRelativePath)) {
    return fail('"allowedPaths" must list at least one relative path with / separators and no . or .. segments.');
  }
  const realApp = raw["realApp"] ?? [];
  if (!isStringList(realApp) || !realApp.every((name) => name !== "")) {
    return fail('"realApp", when given, must list the non-empty names of how the real app is reached.');
  }
  const base = { name: basename(dir), dir, fixture, checkpoints, ...(supersededCheckpoints === undefined ? {} : { supersededCheckpoints }), description, sentences: said, sentenceFiles, persona, realApp, model, allowedPaths };

  if (grading === "whole-deck") {
    const instruments: Record<"checklist" | "readingTest" | "protocol", string> = { checklist: "", readingTest: "", protocol: "" };
    for (const field of ["checklist", "readingTest", "protocol"] as const) {
      const path = raw[field];
      if (typeof path !== "string" || !isCleanRelativePath(path) || !(await exists(join(dir, path)))) {
        return fail(`"${field}" must name a file beside scenario.json, since a whole-deck scenario is graded by it.`);
      }
      instruments[field] = path;
    }
    const study = await readWholeDeckStudy(dir, raw["study"], checkpoints, allowedPaths);
    return { ...base, grading, ...instruments, study };
  }
  if (grading !== "count-keys") {
    return fail('"grading" must be "count-keys" or "whole-deck".');
  }

  const { counts, keys, questions } = raw;
  if (!Array.isArray(keys) || keys.length === 0) {
    return fail('"keys" must list at least one key the deck must have.');
  }
  const wanted: WantedKey[] = [];
  for (const [index, entry] of keys.entries()) {
    const where = `keys[${String(index)}]`;
    if (!isRecord(entry) || typeof entry["state"] !== "string" || entry["state"] === "" || typeof entry["shows"] !== "string" || entry["shows"] === "") {
      return fail(`${where} must name a "state" and the pattern "shows" its key carries.`);
    }
    if (wanted.some((key) => key.state === entry["state"])) {
      return fail(`${where} repeats the state ${JSON.stringify(entry["state"])}.`);
    }
    const due = entry["due"];
    if (due !== undefined && !DUE_SPANS.includes(due as DueSpan)) {
      return fail(`${where}.due must be when an item of the state is due: ${DUE_SPANS.map((span) => JSON.stringify(span)).join(", ")}, or left out when the state is no span of time.`);
    }
    wanted.push({ state: entry["state"], shows: new RegExp(entry["shows"], "i"), due: due as DueSpan | undefined });
  }
  const states = wanted.map((key) => key.state);
  if (!isCountsFor(counts, states)) {
    return fail(`"counts" must give a count for each key's state: ${states.join(", ")}.`);
  }
  if (!Array.isArray(questions) || questions.length === 0) {
    return fail('"questions" must list at least one prediction question.');
  }
  const asked: Question[] = [];
  for (const [index, entry] of questions.entries()) {
    const where = `questions[${String(index)}]`;
    if (!isRecord(entry) || typeof entry["id"] !== "string" || entry["id"] === "" || typeof entry["asked"] !== "string" || entry["asked"] === "") {
      return fail(`${where} must have an "id" and the question "asked".`);
    }
    const { id, key } = entry;
    if (asked.some((question) => question.id === id)) {
      return fail(`${where} repeats the id ${JSON.stringify(id)}.`);
    }
    if (typeof key !== "string" || !states.includes(key)) {
      return fail(`${where}.key must be the state of one of the keys: ${states.join(", ")}.`);
    }
    if (!Array.isArray(entry["events"])) {
      return fail(`${where}.events must list what happens to the key, possibly nothing.`);
    }
    const events: ScenarioEvent[] = [];
    for (const [i, event] of entry["events"].entries()) {
      const parsed = parseEvent(event, `${where}.events[${String(i)}]`, states);
      if (typeof parsed === "string") {
        return fail(parsed);
      }
      events.push(parsed);
    }
    asked.push({ id, key, asked: entry["asked"], events });
  }
  return { ...base, grading, counts, keys: wanted, questions: asked };
}
