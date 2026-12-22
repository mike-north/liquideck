/**
 * The scenario format: a fixture, a recorded change, and what to check.
 *
 * A scenario lives in `scenarios/<name>/`. Its `scenario.json` names the
 * fixture it starts from, the paths a change may touch, and what the deck's
 * keys must show and fire once the change is applied. Its `change/`
 * directory mirrors the project and holds the after-state of each file or
 * link the change adds or rewrites. `remove` lists the files and links it deletes.
 *
 * Everything here is plain data so the same file can judge a change an agent
 * produced instead of a recorded one: the expectations describe the outcome,
 * not how the change was made, and never name the project's code. A source
 * is named by its `name`, an action by the name it is fired under.
 */

import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";

/** Where a key sits on the page the deck starts on, by row and column from 0. */
export interface Slot {
  readonly row: number;
  readonly column: number;
}

/**
 * Something that happens to the deck, in a scenario's terms:
 *
 * - `tap` or `hold`: a press of the key the entry is about;
 * - `serve`: the source named `source` reports `data`, in its own shape, as
 *   JSON writes it;
 * - `fail`: the source named `source` fails a refresh, with `message`, so
 *   the deck keeps its last data and marks it stale.
 *
 * The scenario installs no integration: a source's data reaches the deck
 * only when a `serve` names it, and no fetch ever runs.
 */
export type ScenarioEvent =
  | { readonly type: "tap" | "hold" }
  | { readonly type: "serve"; readonly source: string; readonly data: unknown }
  | { readonly type: "fail"; readonly source: string; readonly message: string };

/**
 * What a key shows, as much of its look as the scenario states, or `null`
 * for a blank key. The look is the drawing's projection: `texts` (every
 * text, in order), `color` (the main colour), `glow` (0 dim to 1 lit) and
 * `moves` (the outermost animation, or `null` when still). A field left out
 * is not compared, so a scenario states what its design says and no more.
 */
export type ExpectedShow = {
  readonly texts?: readonly string[];
  readonly color?: string | null;
  readonly glow?: number;
  readonly moves?: unknown;
} | null;

/** An action the deck fired, as the test deck records it: no `payload` when it carries nothing. */
export interface ExpectedFired {
  readonly action: string;
  readonly payload?: unknown;
}

/**
 * What one key of the finished deck must do, on a deck started fresh with
 * no data.
 */
export interface ExpectedKey {
  /** Where the key must sit. */
  readonly slot: Slot;
  /** What happens, in order, after the deck starts. */
  readonly events: readonly ScenarioEvent[];
  /**
   * What the key shows: the first when the deck starts, then one after each
   * event, so there is always one more than there are events.
   */
  readonly shows: readonly ExpectedShow[];
  /** Every action fired over all the events, in order; nothing fires when it is empty. */
  readonly fired: readonly ExpectedFired[];
}

/**
 * One scenario, as read from `scenario.json`.
 */
export interface Scenario {
  /** The scenario's name: its directory name under `scenarios/`. */
  readonly name: string;
  /** The absolute path of the scenario's directory. */
  readonly dir: string;
  /** The name of the fixture the scenario starts from: a directory under `fixtures/`. */
  readonly fixture: string;
  /** One line saying what the change does, for people and reports. */
  readonly description: string;
  /**
   * Where the change may touch the project, relative to its root.
   *
   * An entry ending in `/` allows everything under that directory; any other
   * entry allows exactly that file. Matching is on path segments, so `src/`
   * allows `src/keys/toggle.tsx` but not `src-old/keys/toggle.tsx`. Never
   * empty: a scenario that allows nothing cannot have a change, and there is
   * no allow-all.
   */
  readonly allowedPaths: readonly string[];
  /** Files and links the change deletes, relative to the project root, before the overlay is copied. */
  readonly remove: readonly string[];
  /** Every key the finished deck must have on the page it starts on; every other key there is blank. */
  readonly keys: readonly ExpectedKey[];
}

/** The file inside a scenario directory that holds the scenario. */
export const SCENARIO_FILE = "scenario.json";

/** The directory inside a scenario directory that holds the change overlay. */
export const CHANGE_DIR = "change";

/** Whether a value is a plain object, as JSON produces: no array, no class instance, no symbol keys. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  return (prototype === Object.prototype || prototype === null) && Object.getOwnPropertySymbols(value).length === 0;
}

/** Whether a value is an array whose every element is a non-empty string. */
export function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string" && entry !== "");
}

/**
 * Whether a relative path is well formed for the scenario format: relative,
 * with `/` separators and no `.` or `..` segments.
 */
export function isCleanRelativePath(path: string): boolean {
  if (path === "" || path.startsWith("/") || path.includes("\\")) {
    return false;
  }
  return path.split("/").every((segment, index, segments) => {
    const last = index === segments.length - 1;
    return segment !== "." && segment !== ".." && (segment !== "" || last);
  });
}

/** Whether a value has the shape of a slot: a non-negative integer row and column. */
function isSlot(value: unknown): value is Slot {
  return (
    isRecord(value) &&
    typeof value["row"] === "number" &&
    Number.isInteger(value["row"]) &&
    value["row"] >= 0 &&
    typeof value["column"] === "number" &&
    Number.isInteger(value["column"]) &&
    value["column"] >= 0
  );
}

/** The fields of a key's look a scenario may state. */
const SHOW_FIELDS: readonly string[] = ["texts", "color", "glow", "moves"];

/** Check one event of a key and name what is wrong with it. */
function parseEvent(value: unknown, where: string): ScenarioEvent | string {
  if (!isRecord(value)) {
    return `${where} must be an object.`;
  }
  const { type, source } = value;
  if (type === "tap" || type === "hold") {
    return { type };
  }
  if (type !== "serve" && type !== "fail") {
    return `${where} must be a tap, a hold, a serve or a fail.`;
  }
  if (typeof source !== "string" || source === "") {
    return `${where} is a ${type}, so "source" must name the source by its name.`;
  }
  if (type === "serve") {
    return "data" in value ? { type, source, data: value["data"] } : `${where} is a serve, so "data" must carry what the source reports.`;
  }
  return typeof value["message"] === "string" && value["message"] !== "" ? { type, source, message: value["message"] } : `${where} is a fail, so "message" must say why there was no data.`;
}

/** Check one expected look and name what is wrong with it. */
function parseShow(value: unknown, where: string): ExpectedShow | string {
  if (value === null) {
    return null;
  }
  if (!isRecord(value) || Object.keys(value).length === 0) {
    return `${where} must state at least one of ${SHOW_FIELDS.join(", ")}, or be null for a blank key.`;
  }
  const unknown = Object.keys(value).filter((field) => !SHOW_FIELDS.includes(field));
  if (unknown.length > 0) {
    return `${where} states ${unknown.join(", ")}, which a key's look does not have; it has ${SHOW_FIELDS.join(", ")}.`;
  }
  const { texts, color, glow } = value;
  if (texts !== undefined && !(Array.isArray(texts) && texts.every((text) => typeof text === "string"))) {
    return `${where}.texts must list the key's texts, in order.`;
  }
  if (color !== undefined && color !== null && !(typeof color === "string" && /^#[0-9a-fA-F]{3,8}$/.test(color))) {
    return `${where}.color must be a hex colour, or null for none.`;
  }
  if (glow !== undefined && !(typeof glow === "number" && glow >= 0 && glow <= 1)) {
    return `${where}.glow must be a number from 0 to 1.`;
  }
  return value;
}

/**
 * Check one entry of `keys` and name what is wrong with it.
 *
 * @returns The expected key, or a message naming the problem.
 */
function parseExpectedKey(value: unknown, index: number): ExpectedKey | string {
  const where = `keys[${String(index)}]`;
  if (!isRecord(value)) {
    return `${where} must be an object.`;
  }
  const { slot, events, shows, fired } = value;
  if (!isSlot(slot)) {
    return `${where}.slot must be { row, column } with non-negative integers.`;
  }
  if (!Array.isArray(events)) {
    return `${where}.events must list what happens after the deck starts, possibly nothing.`;
  }
  const parsedEvents: ScenarioEvent[] = [];
  for (const [i, event] of events.entries()) {
    const parsed = parseEvent(event, `${where}.events[${String(i)}]`);
    if (typeof parsed === "string") {
      return parsed;
    }
    parsedEvents.push(parsed);
  }
  if (!Array.isArray(shows) || shows.length !== events.length + 1) {
    return `${where}.shows needs one look for the start and one per event: ${String(events.length)} event(s), so ${String(events.length + 1)} look(s).`;
  }
  const parsedShows: ExpectedShow[] = [];
  for (const [i, show] of shows.entries()) {
    const parsed = parseShow(show, `${where}.shows[${String(i)}]`);
    if (typeof parsed === "string") {
      return parsed;
    }
    parsedShows.push(parsed);
  }
  const firedList: unknown = fired ?? [];
  if (!Array.isArray(firedList) || !firedList.every((entry) => isRecord(entry) && typeof entry["action"] === "string" && Object.keys(entry).every((field) => field === "action" || field === "payload"))) {
    return `${where}.fired, when given, must list the actions fired, each { action, payload? }.`;
  }
  return { slot: { row: slot.row, column: slot.column }, events: parsedEvents, shows: parsedShows, fired: firedList as ExpectedFired[] };
}

/**
 * Read and validate the scenario in a directory.
 *
 * @param dir - The scenario's directory, holding `scenario.json` and `change/`.
 * @returns The scenario.
 * @throws Error naming the file and the first problem found when the
 * scenario is malformed.
 */
export async function readScenario(dir: string): Promise<Scenario> {
  const file = join(dir, SCENARIO_FILE);
  const fail = (problem: string): never => {
    throw new Error(`${file}: ${problem}`);
  };
  const raw: unknown = JSON.parse(await readFile(file, "utf8"));
  if (!isRecord(raw)) {
    return fail("must hold a JSON object.");
  }
  if (raw["driver"] === "agent") {
    return fail('is an agent-driven scenario ("driver": "agent"); scripts/evals/ reads it, not the recorded runner.');
  }
  const { fixture, description, allowedPaths, remove, keys } = raw;
  if (typeof fixture !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(fixture)) {
    return fail('"fixture" must name a directory under fixtures/.');
  }
  if (typeof description !== "string" || description === "") {
    return fail('"description" must be one line saying what the change does.');
  }
  if (!isStringList(allowedPaths) || allowedPaths.length === 0) {
    return fail('"allowedPaths" must list at least one path; a scenario that allows nothing cannot have a change.');
  }
  for (const path of allowedPaths) {
    if (!isCleanRelativePath(path)) {
      return fail(`"allowedPaths" entry ${JSON.stringify(path)} must be a relative path with / separators and no . or .. segments.`);
    }
  }
  if (remove !== undefined && !isStringList(remove)) {
    return fail('"remove", when present, must list paths relative to the project root.');
  }
  for (const path of remove ?? []) {
    if (!isCleanRelativePath(path) || path.endsWith("/")) {
      return fail(`"remove" entry ${JSON.stringify(path)} must be a relative file path with / separators and no . or .. segments.`);
    }
  }
  if (!Array.isArray(keys) || keys.length === 0) {
    return fail('"keys" must list at least one expected key.');
  }
  const expectedKeys: ExpectedKey[] = [];
  for (const [index, entry] of keys.entries()) {
    const parsed = parseExpectedKey(entry, index);
    if (typeof parsed === "string") {
      return fail(parsed);
    }
    if (expectedKeys.some((key) => key.slot.row === parsed.slot.row && key.slot.column === parsed.slot.column)) {
      return fail(`keys[${String(index)}] repeats slot ${slotName(parsed.slot)}.`);
    }
    expectedKeys.push(parsed);
  }
  const changeDir = join(dir, CHANGE_DIR);
  if (!(await stat(changeDir).then((s) => s.isDirectory(), () => false))) {
    return fail(`the scenario has no ${CHANGE_DIR}/ directory.`);
  }
  return {
    name: dir.split("/").at(-1) ?? dir,
    dir,
    fixture,
    description,
    allowedPaths,
    remove: remove ?? [],
    keys: expectedKeys,
  };
}

/**
 * Who makes a scenario's change. A `recorded` scenario carries its change in
 * `change/` and runs on every pull request; an `agent` scenario is an eval
 * of the legibility phase, whose change an agent makes in a run launched on
 * purpose, and which `scripts/evals/` reads. A `scenario.json` says
 * `"driver": "agent"` for the second and nothing for the first.
 */
export type ScenarioDriver = "recorded" | "agent";

/**
 * Every scenario directory under `scenarios/` made by the given driver, in
 * name order.
 *
 * @param scenariosDir - The `scenarios/` directory.
 * @param driver - Which scenarios: the recorded ones unless told otherwise,
 * so the command that runs on every pull request never meets an eval.
 * @returns Absolute paths of the directories that hold such a `scenario.json`.
 */
export async function listScenarioDirs(scenariosDir: string, driver: ScenarioDriver = "recorded"): Promise<string[]> {
  const entries = await readdir(scenariosDir, { withFileTypes: true });
  const dirs: string[] = [];
  for (const entry of entries.filter((e) => e.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
    const file = join(scenariosDir, entry.name, SCENARIO_FILE);
    const raw: unknown = await readFile(file, "utf8").then((text) => JSON.parse(text) as unknown, () => undefined);
    if (raw !== undefined && (isRecord(raw) && raw["driver"] === "agent" ? "agent" : "recorded") === driver) {
      dirs.push(join(scenariosDir, entry.name));
    }
  }
  return dirs;
}

/**
 * Whether a change to a path is allowed by a scenario's `allowedPaths`.
 *
 * An entry ending in `/` matches every path under that directory, on a
 * segment boundary; any other entry matches exactly that path.
 *
 * @param path - A path relative to the project root, with `/` separators.
 * @param allowedPaths - The scenario's allowed paths.
 * @returns `true` when some entry allows the path.
 */
export function isAllowedPath(path: string, allowedPaths: readonly string[]): boolean {
  return allowedPaths.some((entry) => (entry.endsWith("/") ? path.startsWith(entry) : path === entry));
}

/**
 * A slot as reports name it: `row,column`.
 *
 * @param slot - The slot.
 * @returns The name, e.g. `0,1`.
 */
export function slotName(slot: Slot): string {
  return `${String(slot.row)},${String(slot.column)}`;
}
