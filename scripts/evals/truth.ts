/**
 * The truth side of an eval: what the finished deck actually does when a
 * question's events are delivered, observed on the project's own test deck.
 *
 * Nobody's reading of the code is the truth. The project's deck is started
 * headless (see `../fixtures/deck.ts`), the events are delivered (a
 * source's report with `serve`, its failure with `fail`, a press with the
 * key's `tap` or `hold`), and what the key shows afterwards and every
 * action fired are what happened. The test deck records actions and runs
 * none, and nothing is fetched: data reaches the deck only when a question
 * serves it. A key's look is compared through the drawing side's
 * projection, written as plain JSON.
 *
 * Every deck is started at {@link DECK_AT} in one zone, {@link SCORING_ZONE},
 * so a deck is scored the same on every machine; `judge.ts` loads it in
 * that zone too.
 *
 * The agent chose the slots and its source's shape, so the keys are found
 * by what they show, and the data that carries a count is built from the
 * source's `shape`, with the same distinction between string choices and
 * list fields named `oneOf` as core. A count can be carried four ways, and
 * the runner finds which one each key reads:
 *
 * - a number field (`integer` or `number`): the count is the number;
 * - a list whose items carry no date: the count is the list's length;
 * - a list whose items say when each is due (see {@link CountField}): the
 *   key may show the length, or work the count out from the dates, as a
 *   deck that buckets tasks by when they are due does. The runner then
 *   serves items due at each of a set of moments around the deck's clock
 *   ({@link dueMoments}) and sees which moments each key counts, which says
 *   whether the key's window is right for its state;
 * - a list whose items the source marks with their state, with a `oneOf`
 *   bucket or a flag: the key counts the items marked one way, and the
 *   runner serves items marked with each value to find which. A key may
 *   also keep only the items marked one way (active tasks) and count those
 *   by date; the runner sweeps a dated list again with each mark set to
 *   find it. A key counting a mark named for another state, or keeping only
 *   items marked as ended (completed, done), is wrong.
 *
 * A key's count is read as a count: the runner serves different numbers and
 * looks for a number on the key that follows them, never a digit that
 * merely appears somewhere, such as the 2 of a "2d" label. Every number it
 * serves is at most 9, the smallest first, and a display capped at a number
 * (`5+`) is read as showing any count from that number up (see
 * {@link follows}).
 *
 * The runner never takes a key's word for which state it counts: a key that
 * counts today's items under a past-due label is served past-due items, and
 * shows the wrong count. A key whose count follows data the runner cannot
 * serve a count through (a string, a feed, or items whose due date it
 * cannot tell) is reported as unreadable, with the reason and the source's
 * shape; a key that follows nothing the runner tried is wrong.
 */

import { isOneOf } from "../../packages/core/src/one-of-shape.ts";
import { DECK_AT, PAGE, asJson, firedJson, isPolled, projectionJson } from "../fixtures/deck.ts";
import type { LoadedDeck, ProjectionJson, RuntimeFired, RuntimeSource, RuntimeTestDeck, Shape } from "../fixtures/deck.ts";
import { isRecord } from "../fixtures/scenario.ts";
import type { DueMoment, Placing } from "./due-moment.ts";
import { claimsWindow, insideWindow, namedWindow, windowMoments } from "./named-window.ts";
import type { NamedWindow } from "./named-window.ts";
import type { CountKeysScenario, DueSpan, Question, ScenarioEvent, WantedKey } from "./scenario.ts";

// ---------------------------------------------------------------- the zone the deck runs in

/**
 * The time zone every count-keys deck is started in, whatever the machine
 * scoring it is set to: Kiritimati, 14 hours ahead of UTC, with no daylight
 * saving. At the deck's clock, 10:40, the UTC date there is still the day
 * before, so a deck that works out days from UTC (`toISOString()` cut to
 * its date), wrong for a user anywhere but UTC, counts the wrong day and
 * fails.
 */
export const SCORING_ZONE = "Pacific/Kiritimati";

/** Set the process's zone, or unset it when `zone` is `undefined`; Node reads `TZ` afresh on every change. */
function setZone(zone: string | undefined): void {
  if (zone === undefined) {
    delete process.env["TZ"];
  } else {
    process.env["TZ"] = zone;
  }
}

/**
 * Run something with the process in {@link SCORING_ZONE}, and the zone put
 * back afterwards. The deck runs in this process, so its days are the
 * zone's days. Nothing else may run concurrently in another zone.
 *
 * @param run - What to run.
 * @returns What it returns.
 */
export async function inScoringZone<T>(run: () => Promise<T>): Promise<T> {
  const before = process.env["TZ"];
  setZone(SCORING_ZONE);
  try {
    return await run();
  } finally {
    setZone(before);
  }
}

/** The instant the deck's clock starts at: {@link DECK_AT} read as a local time in {@link SCORING_ZONE}. */
export function deckInstant(): Date {
  const before = process.env["TZ"];
  setZone(SCORING_ZONE);
  try {
    return new Date(DECK_AT);
  } finally {
    setZone(before);
  }
}

// ---------------------------------------------------------------- moments around the deck's clock

/** Minutes past midnight, written as a clock writes them. */
function clockTime(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

/** A day counted from the clock's, in words. */
function dayWords(days: number): string {
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  if (days === -1) return "yesterday";
  return days < 0 ? `${String(-days)} days ago` : `in ${String(days)} days`;
}

const NOON = 12 * 60;

/**
 * The moments a dated item is served due at, set from the deck's clock in
 * the process's local time, which a scored deck reads in
 * {@link SCORING_ZONE}. Each is a wall-clock time (`setHours`), so a day
 * that changes to or from daylight saving keeps noon at noon; each is
 * minutes clear of a boundary a deck might draw (now, or midnight, with `<`
 * or `<=`), so no such choice moves it:
 *
 * - no due date, when the date may be left out;
 * - noon 30 days, 5 days and 1 day ago, all past due;
 * - 00:05 and 06:00 today, and an hour before the clock, all before it;
 * - an hour after the clock, 13:00, halfway from the clock to midnight, and
 *   23:55, all due today;
 * - 00:05 tomorrow, tomorrow halfway to the clock's time of day, noon
 *   tomorrow, noon each day to a week out, and two weeks and a month out,
 *   where a soon window lies, whatever its length;
 * - noon 60 days out, which no key counts.
 *
 * @returns The moments in time order, the undated one first.
 */
export function dueMoments(): readonly DueMoment[] {
  const clock = new Date(DECK_AT);
  const clockMinutes = clock.getHours() * 60 + clock.getMinutes();
  const moment = (days: number, minutes: number, placing: Placing): DueMoment => {
    const at = new Date(clock);
    at.setDate(at.getDate() + days);
    at.setHours(0, minutes, 0, 0);
    return { at, name: `${dayWords(days)} at ${clockTime(minutes)}`, placing, days };
  };
  // Today's moments, before the clock and after it, each once, in time order.
  const today = [...new Set([5, 6 * 60, clockMinutes - 60, clockMinutes + 60, 13 * 60, Math.floor((clockMinutes + 24 * 60) / 2), 23 * 60 + 55])]
    .filter((minutes) => minutes > 0 && minutes < 24 * 60 && minutes !== clockMinutes)
    .sort((a, b) => a - b);
  return [
    { at: undefined, name: "with no due date", placing: "undated", days: undefined },
    moment(-30, NOON, "past"),
    moment(-5, NOON, "past"),
    moment(-1, NOON, "past"),
    ...today.map((minutes) => moment(0, minutes, minutes < clockMinutes ? "early today" : "today")),
    moment(1, 5, "after today"),
    moment(1, Math.floor(clockMinutes / 2), "after today"),
    ...[1, 2, 3, 4, 5, 6, 7, 14, 30].map((days) => moment(days, NOON, "after today")),
    moment(60, NOON, "far"),
  ];
}

/** The moment a date the runner must give, and that no sensible deck counts by, is given: noon 90 days before the clock. */
function longAgo(): Date {
  const at = new Date(DECK_AT);
  at.setDate(at.getDate() - 90);
  at.setHours(12, 0, 0, 0);
  return at;
}

// ---------------------------------------------------------------- the shape's count fields

/**
 * The moment every date field outside a dated list is given: the instant
 * the deck's clock starts at, never the wall clock, so a deck that counts
 * as of a date its source reports (the time of the fetch) counts as of the
 * clock. Each field is given its own copy (see {@link baseValue}), as every
 * served date is: a deck that changes a date it was served changes nothing
 * else.
 */
const CLOCK_INSTANT = deckInstant();

/** A field's name in a list's items that says it holds when the item is due: `due`, `dueDate`, `effectiveDueDate`. */
const DUE_NAME = /due/i;

/**
 * A date field's name that says it holds something other than when an item
 * is due: when it was deferred to, starts, was planned for, made, changed,
 * finished, or fetched. Such a date is never tried as a due date under
 * another name.
 */
const NOT_DUE_NAME = /defer|start|plan|creat|modif|updat|chang|complet|finish|done|fetch/i;

/**
 * A field of a list's items that says when the item is due: a `date`, or a
 * `string` the runner writes an ISO date into, and whether it may be left
 * out, so the item has no due date.
 */
export interface DueField {
  readonly path: readonly string[];
  readonly kind: "date" | "string";
  readonly optional: boolean;
}

/**
 * A field of a shape a count can be carried in, and how:
 *
 * - `value`: an `integer` or `number` field; the count is the number.
 * - `length`: a list whose items do not say when they are due; the count is
 *   how many.
 * - `dated`: a list whose items say when each is due, in `due`: every field
 *   whose name says it holds a due date (a `date`, or a `string`, served an
 *   ISO date), or else the items' one `date`. Every one is given the item's
 *   moment; every other date is left out when it may be, or else given a
 *   moment long past, which no sensible deck counts by. When the fields
 *   named for a due date are all strings and the items carry one `date`
 *   besides, whose name does not say it is another kind of date (a defer
 *   date), the list is given twice, the named fields first and the date
 *   second: the runner tries them in that order, and a key is read by the
 *   first it counts by.
 * - `unreadable`: a list whose items carry more than one date and none
 *   named for a due date, so the runner cannot tell which one places an
 *   item in time; `dates` are their paths, and `why` says so.
 */
export type CountField =
  | { readonly path: readonly string[]; readonly by: "value" | "length" }
  | { readonly path: readonly string[]; readonly by: "dated"; readonly due: readonly DueField[] }
  | { readonly path: readonly string[]; readonly by: "unreadable"; readonly dates: readonly (readonly string[])[]; readonly why: string };

/** The name a shape gives a field, without the `?` that marks it optional. */
function fieldName(field: string): string {
  return field.replace(/\?$/, "");
}

/** A shape object's fields are enumerable declarations, including when authored in another realm. */
function isShapeObject(kind: unknown): kind is Shape {
  return typeof kind === "object" && kind !== null && !Array.isArray(kind);
}

/** A field shape whose members declare nested fields. */
function isRecordKind(kind: unknown): kind is Shape {
  return isShapeObject(kind) && !isOneOf(kind);
}

/** A field of an item's shape, nested records looked into, lists not. */
interface Leaf {
  readonly path: readonly string[];
  readonly kind: unknown;
  /** Whether the field, or a record holding it, may be left out. */
  readonly optional: boolean;
}

/** Every field of a shape, nested records included. A field inside a list the shape holds is not looked for. */
function leaves(shape: Shape, prefix: readonly string[] = [], optional = false): Leaf[] {
  return Object.entries(shape).flatMap(([field, kind]) => {
    const path = [...prefix, fieldName(field)];
    const leafOptional = optional || field.endsWith("?");
    return isRecordKind(kind) ? leaves(kind, path, leafOptional) : [{ path, kind, optional: leafOptional }];
  });
}

/** The path of every `date` field of an item's shape, nested records included. */
export function dateFields(shape: Shape): string[][] {
  return leaves(shape)
    .filter((leaf) => leaf.kind === "date")
    .map((leaf) => [...leaf.path]);
}

/**
 * How a list's items carry when each is due, or that they carry none, or
 * that the runner cannot tell; a dated list once for each set of fields
 * that may hold its due dates, in the order they are tried.
 */
function listField(path: readonly string[], item: unknown): CountField[] {
  const fields = isRecordKind(item) ? leaves(item) : [];
  const named = fields.filter((leaf) => (leaf.kind === "date" || leaf.kind === "string") && DUE_NAME.test(leaf.path.at(-1) ?? ""));
  const dates = fields.filter((leaf) => leaf.kind === "date");
  const toDue = (leaf: Leaf): DueField => ({ path: leaf.path, kind: leaf.kind === "date" ? "date" : "string", optional: leaf.optional });
  const [date, ...more] = dates;
  if (named.length > 0) {
    // A due date named only as text, beside one date: the date may be the due date, under another name (`dueReason` and `deadline`), unless its name says it is another kind of date (`deferDate`).
    const otherwise =
      named.every((leaf) => leaf.kind === "string") && date !== undefined && more.length === 0 && !NOT_DUE_NAME.test(date.path.at(-1) ?? "") ? [{ path, by: "dated" as const, due: [toDue(date)] }] : [];
    return [{ path, by: "dated", due: named.map(toDue) }, ...otherwise];
  }
  if (date === undefined) {
    return [{ path, by: "length" }];
  }
  if (more.length === 0) {
    return [{ path, by: "dated", due: [toDue(date)] }];
  }
  return [{
    path,
    by: "unreadable",
    dates: dates.map((leaf) => leaf.path),
    why: `its items carry ${String(dates.length)} dates (${dates.map((leaf) => leaf.path.join(".")).join(", ")}) and none is named for a due date, so the runner cannot tell which one says when an item is due`,
  }];
}

/**
 * Every field of a shape a count can be carried in (see {@link CountField}),
 * nested records included; a dated list whose due date has two candidates
 * once for each, in the order they are tried. A list's items are not looked
 * into for further counts: a count inside one item counts nothing of the
 * source's.
 */
export function countFields(shape: Shape, prefix: readonly string[] = []): CountField[] {
  return Object.entries(shape).flatMap(([field, kind]): CountField[] => {
    const path = [...prefix, fieldName(field)];
    if (kind === "integer" || kind === "number") {
      return [{ path, by: "value" }];
    }
    if (Array.isArray(kind)) {
      return listField(path, kind[0]);
    }
    return isRecordKind(kind) ? countFields(kind, path) : [];
  });
}

/** The path of every `string` field of a shape outside its lists, nested records included. */
function stringFields(shape: Shape): string[][] {
  return leaves(shape)
    .filter((leaf) => leaf.kind === "string")
    .map((leaf) => [...leaf.path]);
}

/**
 * A field of a list's items that marks which state an item is in, as a
 * source that buckets its items itself writes it: a `oneOf` (`bucket`), or
 * a flag (`overdue`), with the values the runner marks items with: every
 * value of a `oneOf`, and `true` for a flag, whose items are otherwise
 * `false`.
 */
interface Mark {
  readonly leaf: readonly string[];
  readonly values: readonly unknown[];
  /** Every value the field may hold: a `oneOf`'s values, or `true` and `false`. */
  readonly all: readonly unknown[];
  /** The value an item has when the runner sets no mark: a `oneOf`'s first value, or `false`. */
  readonly base: unknown;
}

/** Every field of a list's items that marks an item's state (see {@link Mark}), nested records included. */
function marksOf(item: unknown): Mark[] {
  return (isRecordKind(item) ? leaves(item) : []).flatMap((leaf): Mark[] => {
    if (leaf.kind === "boolean") {
      return [{ leaf: leaf.path, values: [true], all: [true, false], base: false }];
    }
    if (isOneOf(leaf.kind)) {
      const values = leaf.kind.oneOf;
      return [{ leaf: leaf.path, values, all: values, base: values[0] }];
    }
    return [];
  });
}

// ---------------------------------------------------------------- data in a shape

/**
 * Valid data for a shape, as the base every probe and count is written
 * into: each field given its {@link baseValue}. An optional field is given
 * a value too, so a probe in it can show.
 *
 * @throws Error naming the field whose kind the shape format does not have.
 */
export function baseData(shape: Shape, prefix = ""): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(shape).map(([field, kind]) => {
      const name = fieldName(field);
      return [name, baseValue(kind, `${prefix}${name}`)];
    }),
  );
}

/**
 * A valid value of one kind: zero for a number, an empty string, `false`, the
 * clock's instant, a `oneOf`'s first value, a record filled the same way, and an
 * empty list.
 *
 * @param kind - The kind, as the shape format writes it.
 * @param where - The field's path, for the error.
 * @throws Error naming the field whose kind the shape format does not have.
 */
function baseValue(kind: unknown, where: string): unknown {
  if (kind === "integer" || kind === "number") {
    return 0;
  }
  if (kind === "string") {
    return "";
  }
  if (kind === "boolean") {
    return false;
  }
  if (kind === "date") {
    return new Date(CLOCK_INSTANT);
  }
  if (Array.isArray(kind)) {
    return [];
  }
  if (isOneOf(kind)) {
    return kind.oneOf[0];
  }
  if (isShapeObject(kind)) {
    return baseData(kind, `${where}.`);
  }
  throw new Error(`the shape's field ${where} is of no kind the shape format has`);
}

/** The kind at a report field path. Only nested records have child fields. */
function kindAt(shape: Shape, path: readonly string[]): unknown {
  let kind: unknown = shape;
  for (const name of path) {
    if (!isRecordKind(kind)) {
      return undefined;
    }
    // Own fields only: a field may be named like an inherited object property.
    kind = Object.hasOwn(kind, name) ? kind[name] : Object.hasOwn(kind, `${name}?`) ? kind[`${name}?`] : undefined;
  }
  return kind;
}

/** A copy of data with one field, by path, set to a value. */
function withField(data: unknown, path: readonly string[], value: unknown): unknown {
  const [head, ...rest] = path;
  const record = data as Record<string, unknown>;
  return head === undefined ? value : { ...record, [head]: withField(record[head], rest, value) };
}

/** A copy of data with one field, by path, left out. */
function withoutField(data: unknown, path: readonly string[]): unknown {
  const [head, ...rest] = path;
  const record = data as Record<string, unknown>;
  if (head === undefined) {
    return data;
  }
  if (rest.length === 0) {
    return Object.fromEntries(Object.entries(record).filter(([name]) => name !== head));
  }
  return { ...record, [head]: withoutField(record[head], rest) };
}

/** The item shape of the list at a path, or why there is none. */
function itemShape(shape: Shape, path: readonly string[]): unknown {
  const kind = kindAt(shape, path);
  if (!Array.isArray(kind)) {
    throw new Error(`the shape's field ${path.join(".")} holds no count: it is neither a number nor a list`);
  }
  return kind[0] as unknown;
}

/**
 * One valid item of a dated list, due at a moment, or with no due date: each
 * of the list's due fields given a copy of the moment (an ISO string in a string
 * field), or left out; every other date given `others` when it is given,
 * or else left out when it may be, or else given a moment long past.
 */
function datedItem(item: unknown, due: readonly DueField[], at: Date | undefined, where: string, others?: Date): unknown {
  let value = baseValue(item, where);
  const dueKeys = new Set(due.map((field) => field.path.join(".")));
  for (const leaf of isRecordKind(item) ? leaves(item) : []) {
    if (leaf.kind === "date" && !dueKeys.has(leaf.path.join("."))) {
      value = others !== undefined ? withField(value, leaf.path, new Date(others)) : leaf.optional ? withoutField(value, leaf.path) : withField(value, leaf.path, longAgo());
    }
  }
  for (const field of due) {
    value = at === undefined ? withoutField(value, field.path) : withField(value, field.path, field.kind === "date" ? new Date(at) : at.toISOString());
  }
  return value;
}

/**
 * One valid item of a list, marked with a value in one field (see
 * {@link Mark}). In a dated list it has no due date, or, when the date
 * must be given, one two months out, so a key counting by date does not
 * count it.
 */
function markedItem(item: unknown, list: CountField, leaf: readonly string[], value: unknown, where: string): unknown {
  if (list.by !== "dated") {
    return withField(baseValue(item, where), leaf, value);
  }
  const far = dueMoments().find((moment) => moment.placing === "far")?.at;
  return withField(datedItem(item, list.due, list.due.every((field) => field.optional) ? undefined : far, where), leaf, value);
}

/** A mark an item carries, as a key reads it: the field, and its value. */
export interface MarkValue {
  readonly leaf: readonly string[];
  readonly value: unknown;
}

/** A copy of an item with a mark set, or the item itself with none. */
function withMark(item: unknown, mark: MarkValue | undefined): unknown {
  return mark === undefined ? item : withField(item, mark.leaf, mark.value);
}

/** One valid item of a list whose due date the runner cannot tell, every date given the moment. */
function everyDateItem(item: unknown, dates: readonly (readonly string[])[], at: Date, where: string): unknown {
  return dates.reduce((value, path) => withField(value, path, new Date(at)), baseValue(item, where));
}

/**
 * A copy of data with a count written into a number field, or into a list
 * whose items do not say when they are due, as that many valid items.
 *
 * @param shape - The source's shape.
 * @param data - Data in that shape.
 * @param path - The count field.
 * @param count - The count.
 * @throws Error when the field is neither a number nor a list.
 */
export function withCount(shape: Shape, data: unknown, path: readonly string[], count: number): unknown {
  const kind = kindAt(shape, path);
  if (kind === "integer" || kind === "number") {
    return withField(data, path, count);
  }
  const item = itemShape(shape, path);
  return withField(
    data,
    path,
    Array.from({ length: count }, () => baseValue(item, `${path.join(".")}[]`)),
  );
}

/**
 * A copy of data with a dated list's items replaced by one item due at each
 * moment, or with no due date for `undefined`.
 *
 * @param shape - The source's shape.
 * @param data - Data in that shape.
 * @param field - The dated list.
 * @param moments - When each item is due.
 */
export function withDueItems(shape: Shape, data: unknown, field: CountField & { readonly by: "dated" }, moments: readonly (Date | undefined)[]): unknown {
  const item = itemShape(shape, field.path);
  const where = `${field.path.join(".")}[]`;
  return withField(
    data,
    field.path,
    moments.map((at) => datedItem(item, field.due, at, where)),
  );
}

// ---------------------------------------------------------------- reading a count off a key

/** A whole number a key shows, and whether it is a cap (`5+`): a count that may be that number or more. */
interface Shown {
  readonly value: number;
  readonly capped: boolean;
}

/** Every whole number a key's texts show, by where: the text's index and the number's index within it. */
function numbersShown(texts: readonly string[]): Map<string, Shown> {
  const shown = new Map<string, Shown>();
  texts.forEach((text, index) => {
    [...text.matchAll(/(\d+)(\+?)/g)].forEach((match, place) => shown.set(`${String(index)}:${String(place)}`, { value: Number(match[1]), capped: match[2] === "+" }));
  });
  return shown;
}

/** Whether a number shown is a count: the count itself, or a cap the count reaches. */
function showsCount(shown: Shown | undefined, count: number | undefined): boolean {
  return shown !== undefined && count !== undefined && (shown.capped ? count >= shown.value : shown.value === count);
}

/**
 * Whether a key's texts, read once for each of several servings, show at
 * one place a number that is each serving's value: the count follows what
 * is served, so it is the key's count, not a number in a label. A display
 * capped at a number (`5+`) shows a count of that number or more as the
 * cap, so a cap the value reaches is read as the value; at least one
 * serving must show its value exactly, so a cap shown whatever is served
 * follows nothing.
 *
 * @param readings - The key's texts after each serving.
 * @param values - The count each serving should show.
 */
export function follows(readings: readonly (readonly string[])[], values: readonly number[]): boolean {
  const shown = readings.map(numbersShown);
  const places = [...(shown[0]?.keys() ?? [])];
  return places.some((place) => {
    const at = shown.map((each) => each.get(place));
    return at.every((each, index) => showsCount(each, values[index])) && at.some((each) => each?.capped === false);
  });
}

/** Whether any of the strings shows a number as a number of its own, not inside a longer one. */
export function showsNumber(strings: readonly string[], value: number): boolean {
  const pattern = new RegExp(`(^|[^0-9])${String(value)}([^0-9]|$)`);
  return strings.some((text) => pattern.test(text));
}

// ---------------------------------------------------------------- finding the keys

/**
 * How a located key's count reaches it:
 *
 * - `value`: the number in its field.
 * - `length`: that many items in its list.
 * - `dated`: items of its dated list, the n-th due at `moments[n % length]`,
 *   moments its state's span gives inside the key's own window. A key that
 *   counts every item whatever its date (a list kept for one state) has
 *   `wholeList`. `alsoCounts` names the states whose items the key counts
 *   as well as its own: the due-today state on a due-soon key that includes
 *   today, as OmniFocus's Due Soon does. A key that counts only items
 *   marked one way (active tasks) has `marked`, which its items carry.
 * - `marked`: items of its list whose `leaf` holds `value`, a list whose
 *   source says of each item which state it is in, with a `oneOf` bucket or
 *   a flag.
 */
export type CountRoute =
  | { readonly by: "value" | "length" }
  | { readonly by: "marked"; readonly leaf: readonly string[]; readonly value: unknown }
  | {
      readonly by: "dated";
      readonly due: readonly DueField[];
      readonly moments: readonly Date[];
      readonly wholeList: boolean;
      readonly alsoCounts: readonly string[];
      /**
       * Observed accepted instants when a named interval shares this list.
       * Its overlap with another key can cover part of a day, so expectations
       * use the concrete served items rather than adding whole state counts.
       */
      readonly countedAt?: readonly number[];
      /** A mark its items carry, for a key that counts only the items so marked (active tasks) by date; none when it counts them whatever their marks. */
      readonly marked?: MarkValue;
    };

/** A wanted key, found on the starting page. */
export interface LocatedKey {
  /** The state it counts. */
  readonly state: string;
  /** Where the agent placed it on the page the deck starts on. */
  readonly slot: { readonly row: number; readonly column: number };
  /** The source whose data carries its count. */
  readonly source: RuntimeSource;
  /** The path of the field of the source's data that carries its count. */
  readonly field: readonly string[];
  /** How its count is written into that field. */
  readonly count: CountRoute;
}

/** A visible time claim whose source calculation needs manual verification. */
export interface WindowClaim extends NamedWindow {
  readonly state: string;
  readonly source: string;
  readonly field: readonly string[];
}

/**
 * What locating the wanted keys found: the keys, why any is wrong, and why
 * any could not be read.
 */
export interface Located {
  /** Explicit windows computed before the served data boundary require source inspection. */
  readonly pendingWindows?: readonly WindowClaim[];
  readonly keys: ReadonlyMap<string, LocatedKey>;
  /**
   * What makes the deck wrong before the scenario's counts are served: a
   * wanted key on no key or on two, one whose count follows nothing served,
   * two showing one field, a key counting items its state does not hold.
   */
  readonly problems: readonly string[];
  /**
   * By state, why a wanted key could not be read: its count follows data
   * the runner cannot serve a count through. Such a key is neither right
   * nor wrong; the line says why, with the shape of the source concerned.
   */
  readonly unreadable: ReadonlyMap<string, string>;
}

/**
 * Every pair of different digits from 1 to 9, those whose larger digit is
 * smallest first: 1 and 2, 2 and 1, 1 and 3, 3 and 1, 2 and 3, and so on.
 */
const PROBE_PAIRS: readonly (readonly [number, number])[] = Array.from({ length: 9 }, (_, larger) => larger + 1).flatMap((larger) =>
  Array.from({ length: larger - 1 }, (_, smaller) => smaller + 1).flatMap((smaller) => [[smaller, larger] as const, [larger, smaller] as const]),
);

/**
 * The two values written into the `index`-th place a count can be carried,
 * one for each of two servings: each at most 9, the two different, and no
 * two places given the same pair, so the place a key's count follows is
 * the one it reads. The first places are given the smallest values, so a
 * display capped low (`5+`) still shows one of the two exactly.
 *
 * @throws Error past 72 places, which no pair of digits tells apart.
 */
function probePair(index: number): readonly [number, number] {
  const pair = PROBE_PAIRS[index];
  if (pair === undefined) {
    throw new Error(`the project has ${String(index + 1)} places a count could be carried, more than the runner can tell apart`);
  }
  return pair;
}

/** A place a count could be carried, with the pair of values written there. */
interface Target {
  readonly source: RuntimeSource;
  /**
   * How: a number field or an undated list's length, which the runner
   * serves counts through; or a string field, a feed's events or a number
   * or string in a feed's event, which it does not.
   */
  readonly place: "value" | "length" | "string" | "feed events" | "feed value" | "feed string";
  readonly path: readonly string[];
  readonly values: readonly [number, number];
}

/** A source named, with its shape, for a line saying why a key could not be read. */
function named(source: RuntimeSource): string {
  return `source ${JSON.stringify(source.name)}, shaped ${JSON.stringify(source.shape)}`;
}

/** Why a key whose count follows a target the runner does not serve counts through is not judged. */
function unservedWhy(target: Target): string {
  const where = `${JSON.stringify(target.path.join("."))} of ${named(target.source)}`;
  switch (target.place) {
    case "string":
      return `${where}: a count written as text, and the runner serves counts only as numbers or items`;
    case "feed events":
      return `the events of ${named(target.source)}, a feed, and the runner serves counts only through polled sources`;
    case "feed value":
    case "feed string":
      return `${where}, an event of a feed, and the runner serves counts only through polled sources`;
    case "value":
    case "length":
      return where;
  }
}

/** The fewest events a feed keeps for the runner to count them: the largest probe value. */
const FEED_EVENTS_AT_LEAST = 9;

/** Every place in the project's data a count could be carried, each with its pair of values. */
function targetsOf(sources: readonly RuntimeSource[]): Target[] {
  const places = sources.flatMap((source): Omit<Target, "values">[] => {
    if (!isPolled(source)) {
      const fields = countFields(source.shape).filter((field) => field.by === "value");
      return [
        ...((source.keep ?? 0) >= FEED_EVENTS_AT_LEAST ? [{ source, place: "feed events" as const, path: [] }] : []),
        ...fields.map((field) => ({ source, place: "feed value" as const, path: field.path })),
        ...stringFields(source.shape).map((path) => ({ source, place: "feed string" as const, path })),
      ];
    }
    return [
      ...countFields(source.shape).flatMap((field) => (field.by === "value" || field.by === "length" ? [{ source, place: field.by, path: field.path }] : [])),
      ...stringFields(source.shape).map((path) => ({ source, place: "string" as const, path })),
    ];
  });
  return places.map((place, index) => ({ ...place, values: probePair(index) }));
}

/** Whether the runner serves a count through a target. */
function servable(target: Target): boolean {
  return target.place === "value" || target.place === "length";
}

/** A slot on the page. */
interface Slot {
  readonly row: number;
  readonly column: number;
}

/** A slot, as `row,column`. */
function at(slot: Slot): string {
  return `${String(slot.row)},${String(slot.column)}`;
}

/**
 * Start the deck afresh, serve every polled source, emit every feed's
 * events, and read the texts of the slots asked for.
 *
 * @param data - Each polled source's data; a source left out is served its base data.
 * @param events - Each feed's events to emit; a feed left out emits none.
 */
async function texts(loaded: LoadedDeck, slots: readonly Slot[], data: ReadonlyMap<RuntimeSource, unknown>, events: ReadonlyMap<RuntimeSource, readonly unknown[]> = new Map()): Promise<string[][]> {
  const live = await loaded.startDeck(loaded.deck, { at: DECK_AT });
  for (const source of loaded.sources.filter(isPolled)) {
    await live.serve(source, data.get(source) ?? baseData(source.shape));
  }
  for (const [feed, emitted] of events) {
    for (const event of emitted) {
      await live.emit(feed, event);
    }
  }
  return slots.map((slot) => [...live.key(slot.row, slot.column).texts]);
}

/** One serving of the targets: the data and events carrying each one's value for the round. */
function probeServing(targets: readonly Target[], round: 0 | 1): { data: Map<RuntimeSource, unknown>; events: Map<RuntimeSource, unknown[]> } {
  const data = new Map<RuntimeSource, unknown>();
  const feedEvent = new Map<RuntimeSource, unknown>();
  const feedCount = new Map<RuntimeSource, number>();
  for (const target of targets) {
    const value = target.values[round];
    const { source } = target;
    if (isPolled(source)) {
      const current = data.get(source) ?? baseData(source.shape);
      data.set(source, target.place === "string" ? withField(current, target.path, String(value)) : withCount(source.shape, current, target.path, value));
      continue;
    }
    if (target.place === "feed events") {
      feedCount.set(source, value);
      continue;
    }
    const current = feedEvent.get(source) ?? baseData(source.shape);
    feedEvent.set(source, withField(current, target.path, target.place === "feed string" ? String(value) : value));
  }
  const feeds = new Set([...feedEvent.keys(), ...feedCount.keys()]);
  const events = new Map([...feeds].map((feed) => [feed, Array.from({ length: feedCount.get(feed) ?? 1 }, () => feedEvent.get(feed) ?? baseData(feed.shape))] as const));
  return { data, events };
}

/** The target, of those given, whose values a key's two readings follow. */
function followed(readings: readonly [readonly string[], readonly string[]], targets: readonly Target[]): Target | undefined {
  return targets.find((target) => follows(readings, target.values));
}

/**
 * How many items are served at each moment of a sweep, one count for each
 * of two servings: small, so a display capped low (`5+`) shows both.
 */
const SWEEP_COUNTS = [1, 2] as const;

/** A list a key may count dated items of: a dated list, or one whose due date the runner cannot tell. */
interface SweptList {
  readonly source: RuntimeSource;
  readonly field: CountField & { readonly by: "dated" | "unreadable" };
  /** A mark every item swept carries, for a key that counts only the items so marked (active tasks); none when the items keep their defaults. */
  readonly marked?: MarkValue;
}

/** The moments a list is swept at: every moment, the undated one only when every date of its items may be left out. */
function momentsFor(list: SweptList, moments: readonly DueMoment[]): DueMoment[] {
  const undatable = list.field.by === "dated" ? list.field.due.every((field) => field.optional) : false;
  return moments.filter((moment) => moment.at !== undefined || undatable);
}

/** A list's items for a sweep: `count` items due at a moment. */
function sweepData(list: SweptList, moment: DueMoment, count: number): unknown {
  const { source, field } = list;
  const base = baseData(source.shape);
  if (field.by === "dated") {
    const item = itemShape(source.shape, field.path);
    const where = `${field.path.join(".")}[]`;
    return withField(
      base,
      field.path,
      Array.from({ length: count }, () => withMark(datedItem(item, field.due, moment.at, where), list.marked)),
    );
  }
  const item = itemShape(source.shape, field.path);
  const due = moment.at ?? new Date(CLOCK_INSTANT);
  return withField(
    base,
    field.path,
    Array.from({ length: count }, () => everyDateItem(item, field.dates, due, `${field.path.join(".")}[]`)),
  );
}

/**
 * Which moments each slot counts the items of a list at: for each moment,
 * the deck is started afresh twice, every polled source served its base
 * data and the list {@link SWEEP_COUNTS} items due then, and a slot counts
 * the moment when its count follows the two.
 */
async function sweep(loaded: LoadedDeck, list: SweptList, slots: readonly Slot[], moments: readonly DueMoment[]): Promise<Set<DueMoment>[]> {
  const counted = slots.map(() => new Set<DueMoment>());
  for (const moment of momentsFor(list, moments)) {
    const readings: string[][][] = [];
    for (const count of SWEEP_COUNTS) {
      readings.push(await texts(loaded, slots, new Map([[list.source, sweepData(list, moment, count)]])));
    }
    slots.forEach((_, index) => {
      if (follows([readings[0]?.[index] ?? [], readings[1]?.[index] ?? []], SWEEP_COUNTS)) {
        counted[index]?.add(moment);
      }
    });
  }
  return counted;
}

/** A list whose items mark their state, one of the values it is tried with, and the mark it is written in. */
interface MarkTried {
  readonly source: RuntimeSource;
  readonly list: CountField;
  readonly leaf: readonly string[];
  readonly value: unknown;
}

/** Every value of every mark of every polled source's lists (see {@link Mark}), each list once. */
function markTrials(sources: readonly RuntimeSource[]): MarkTried[] {
  return sources.filter(isPolled).flatMap((source) => {
    const seen = new Set<string>();
    return countFields(source.shape).flatMap((list) => {
      const name = list.path.join(".");
      if (list.by === "value" || seen.has(name)) {
        return [];
      }
      seen.add(name);
      return marksOf(itemShape(source.shape, list.path)).flatMap((mark) => mark.values.map((value) => ({ source, list, leaf: mark.leaf, value })));
    });
  });
}

/**
 * Which marks each slot counts the items of: for each value of each mark,
 * the deck is started afresh twice, every polled source served its base
 * data and the list {@link SWEEP_COUNTS} items marked with the value, and a
 * slot counts the mark's value when its count follows the two.
 */
async function markedBy(loaded: LoadedDeck, trials: readonly MarkTried[], slots: readonly Slot[]): Promise<MarkTried[][]> {
  const found = slots.map((): MarkTried[] => []);
  for (const trial of trials) {
    const item = itemShape(trial.source.shape, trial.list.path);
    const where = `${trial.list.path.join(".")}[]`;
    const readings: string[][][] = [];
    for (const count of SWEEP_COUNTS) {
      const items = Array.from({ length: count }, () => markedItem(item, trial.list, trial.leaf, trial.value, where));
      readings.push(await texts(loaded, slots, new Map([[trial.source, withField(baseData(trial.source.shape), trial.list.path, items)]])));
    }
    slots.forEach((_, index) => {
      if (follows([readings[0]?.[index] ?? [], readings[1]?.[index] ?? []], SWEEP_COUNTS)) {
        found[index]?.push(trial);
      }
    });
  }
  return found;
}

/**
 * A mark's name that says an item has ended: completed, done, dropped,
 * finished, archived, cancelled, closed, resolved or deleted. A key that
 * keeps only items marked so counts tasks nobody has left to do, which no
 * state of the scenario holds.
 */
const ENDED_NAME = /complet|done|drop|finish|archiv|cancel|closed|resolved|delet|trash/i;

/** The name a mark's value says, or `undefined` when it says none: a `oneOf`'s value, or a flag's own name when it is set. */
function markName(mark: MarkValue): string | undefined {
  return typeof mark.value === "string" ? mark.value : mark.value === true ? mark.leaf.at(-1) : undefined;
}

/** Why a key keeping only items marked so is wrong, when the mark is named for an ended item; `undefined` otherwise. */
function endedWhy(where: string, mark: MarkValue): string | undefined {
  const name = markName(mark);
  return name !== undefined && ENDED_NAME.test(name) ? `${where} counts only the items whose ${markWords(mark)}, which names an item that has ended, so it counts work that is no longer to do` : undefined;
}

/** Whether two names are one, case and separators aside: `dueToday`, `due_today` and `Due Today`. */
function sameName(a: string, b: string): boolean {
  const plain = (name: string): string => name.toLowerCase().replaceAll(/[^a-z0-9]/g, "");
  return plain(a) === plain(b);
}

/** A mark's value, as a message writes it: `"bucket" is "pastDue"`. */
function markWords(trial: { readonly leaf: readonly string[]; readonly value: unknown }): string {
  return `${JSON.stringify(trial.leaf.join("."))} is ${JSON.stringify(trial.value)}`;
}

/** A list's items found counted at some moments, for one key. */
interface ListCounted {
  readonly list: SweptList;
  readonly counted: Set<DueMoment>;
}

/**
 * Sweep each list for each of the slots (see {@link sweep}), and gather,
 * for each slot, the lists whose items it counts at some moment. Of the
 * lists that share a field (the candidates for its due date, or the marks
 * its items are swept with), a slot keeps only the first it counts.
 */
async function sweepLists(loaded: LoadedDeck, lists: readonly SweptList[], slots: readonly Slot[], moments: readonly DueMoment[]): Promise<ListCounted[][]> {
  const found = slots.map((): ListCounted[] => []);
  if (slots.length === 0) {
    return found;
  }
  for (const list of lists) {
    const counted = await sweep(loaded, list, slots, moments);
    found.forEach((each, index) => {
      const set = counted[index];
      const earlier = each.some((kept) => kept.list.source === list.source && kept.list.field.path.join(".") === list.field.path.join("."));
      if (set !== undefined && set.size > 0 && !earlier) {
        each.push({ list, counted: set });
      }
    });
  }
  return found;
}

/**
 * Every dated list again, once for each value its items may be marked with
 * other than their default (see {@link Mark}): for a key that keeps only the
 * items marked one way, such as active or open tasks, and counts those by
 * date.
 */
function markedLists(lists: readonly SweptList[]): SweptList[] {
  return lists.flatMap((list) =>
    list.field.by === "dated"
      ? marksOf(itemShape(list.source.shape, list.field.path)).flatMap((mark) => mark.values.filter((value) => value !== mark.base).map((value) => ({ ...list, marked: { leaf: mark.leaf, value } })))
      : [],
  );
}

/** A key that counts a dated list's items at some moments, before its window is judged. */
interface Swept {
  readonly wanted: WantedKey;
  readonly window?: NamedWindow;
  readonly where: string;
  readonly slot: Slot;
  readonly list: SweptList & { readonly field: { readonly by: "dated" } };
  readonly counted: ReadonlySet<DueMoment>;
}

/** The moments a key's state's items are served at, inside its window, nearest the clock's day first; none for a state with no span. */
function servedAt(span: DueSpan | undefined, counted: ReadonlySet<DueMoment>, moments: readonly DueMoment[], window?: NamedWindow): Date[] {
  const dates = (chosen: readonly DueMoment[]): Date[] => chosen.flatMap((moment) => (moment.at === undefined ? [] : [moment.at]));
  const of = (placing: Placing): Date[] => dates(moments.filter((moment) => moment.placing === placing));
  switch (span) {
    case "past":
      return of("past").reverse();
    case "today":
      return of("today");
    case "soon": {
      if (window !== undefined) {
        const inside = moments.filter((moment) => counted.has(moment) && insideWindow(window, moment.at));
        const later = inside.filter((moment) => moment.placing === "after today");
        // Keep future-day groups separate when possible, while a short hour
        // interval legitimately has all its own items due later today.
        return dates(later.length > 0 ? later : inside);
      }
      // A key that counts nothing after today is served its items at the nearest moment after it, so they show as missing rather than as another state's.
      const inWindow = dates(moments.filter((moment) => moment.placing === "after today" && counted.has(moment)));
      return inWindow.length > 0 ? inWindow : of("after today").slice(0, 1);
    }
    case undefined:
      return [];
  }
}

/** Moments in words, as a list: `a`, `a and b`, `a, b and c`. */
function names(moments: readonly DueMoment[]): string {
  const words = moments.map((moment) => moment.name);
  return words.length <= 1 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1) ?? ""}`;
}

/**
 * Judge each dated key's window from the moments it counts, against its
 * state's span:
 *
 * - No key counts an item with no due date, or one due in 60 days.
 * - A past-due key counts every item due on an earlier day, a month back
 *   included, and none due later today or after.
 * - A due-today key counts every item due today after the clock, to just
 *   before midnight, and none due on another day.
 * - A due-soon key with an explicit interval is checked against that exact
 *   interval before this generic classification, including intervals wholly
 *   inside today. Its served items and overlap expectations use that interval.
 * - A generically labelled due-soon key counts a run of moments with no gap,
 *   at least one of them in the 7 days after today, and none on an earlier day. It may
 *   include today, as OmniFocus's Due Soon does, but then all of today
 *   after the clock.
 * - Each item due today before the clock is counted by exactly one of the
 *   past-due and due-today keys, and by a due-soon key that includes today
 *   exactly when the due-today key counts it.
 *
 * A key counting every item, whatever its date, shows a list's length and
 * is judged as one (see `checkKeys`).
 *
 * @returns Why any key is wrong, and the states each due-soon key also counts.
 */
function judgeWindows(swept: readonly Swept[], moments: readonly DueMoment[]): { problems: string[]; alsoCounts: Map<Swept, string[]> } {
  const problems: string[] = [];
  const alsoCounts = new Map<Swept, string[]>();
  const sameList = (a: Swept, b: Swept): boolean => a.list.source === b.list.source && a.list.field.path.join(".") === b.list.field.path.join(".");
  const earlies = moments.filter((moment) => moment.placing === "early today");
  for (const key of swept) {
    const span = key.wanted.due;
    const available = momentsFor(key.list, moments);
    const counts = (moment: DueMoment): boolean => key.counted.has(moment);
    const placed = (placing: Placing): DueMoment[] => available.filter((moment) => moment.placing === placing);
    // One line for all the moments a key gets wrong for one reason: `why` is said of one task, then of several.
    const wrongly = (wrong: readonly DueMoment[], why: readonly [string, string]): void => {
      if (wrong.length > 0) {
        problems.push(`${key.where} counts ${wrong.length === 1 ? "a task" : "tasks"} due ${names(wrong)}, ${why[wrong.length === 1 ? 0 : 1]}`);
      }
    };
    const missing = (left: readonly DueMoment[], why: readonly [string, string]): void => {
      if (left.length > 0) {
        problems.push(`${key.where} does not count ${left.length === 1 ? "a task" : "tasks"} due ${names(left)}, ${why[left.length === 1 ? 0 : 1]}`);
      }
    };
    if (placed("undated").some(counts)) {
      problems.push(`${key.where} counts a task with no due date`);
    }
    wrongly(placed("far").filter(counts), ["so its window has no end", "so its window has no end"]);
    if (span === "past") {
      missing(
        placed("past").filter((moment) => !counts(moment)),
        ["which is past due", "which are past due"],
      );
      wrongly([...placed("today"), ...placed("after today")].filter(counts), ["which is not past due", "which are not past due"]);
    }
    if (span === "today") {
      missing(
        placed("today").filter((moment) => !counts(moment)),
        ["which is due today", "which are due today"],
      );
      wrongly([...placed("past"), ...placed("after today")].filter(counts), ["which is not due today", "which are not due today"]);
    }
    if (span === "soon" && key.window === undefined) {
      wrongly(placed("past").filter(counts), ["which is past due", "which are past due"]);
      const window = [...placed("today"), ...placed("after today")];
      const inWindow = window.map(counts);
      const first = inWindow.indexOf(true);
      const last = inWindow.lastIndexOf(true);
      const gap = first === -1 ? -1 : inWindow.slice(first, last + 1).indexOf(false);
      const today = placed("today");
      const todayCounted = today.filter(counts);
      const later = placed("after today").filter(counts);
      if (later.length === 0) {
        problems.push(`${key.where} counts no task due after today`);
      } else if (!later.some((moment) => (moment.days ?? 0) <= 7)) {
        problems.push(`${key.where} counts no task due in the 7 days after today, only ${later.length === 1 ? "one" : "ones"} due ${names(later)}`);
      } else if (todayCounted.length > 0 && todayCounted.length < today.length) {
        const left = today.find((moment) => !counts(moment));
        problems.push(`${key.where} counts a task due ${todayCounted[0]?.name ?? ""} but not one due ${left?.name ?? ""}, so it counts part of today`);
      } else if (gap !== -1) {
        const hole = window[first + gap];
        problems.push(`${key.where} counts tasks due ${window[first]?.name ?? ""} and ${window[last]?.name ?? ""} but not one due ${hole?.name ?? ""}, so its window has a gap`);
      }
      const includesToday = today.length > 0 && todayCounted.length === today.length;
      const todayKeys = swept.filter((other) => other.wanted.due === "today" && sameList(other, key));
      if (includesToday) {
        alsoCounts.set(
          key,
          todayKeys.map((other) => other.wanted.state),
        );
      }
      const todayKey = todayKeys[0];
      if (!includesToday) {
        const why = "before the clock, though it counts no task due later today";
        wrongly(earlies.filter(counts), [why, why]);
      } else if (todayKey !== undefined) {
        const left = `which the ${todayKey.wanted.state} key leaves to the past-due key`;
        const kept = `which the ${todayKey.wanted.state} key counts as due today`;
        wrongly(
          earlies.filter((moment) => counts(moment) && !todayKey.counted.has(moment)),
          [left, left],
        );
        missing(
          earlies.filter((moment) => !counts(moment) && todayKey.counted.has(moment)),
          [kept, kept],
        );
      }
    }
  }
  for (const past of swept.filter((key) => key.wanted.due === "past")) {
    for (const today of swept.filter((key) => key.wanted.due === "today" && sameList(key, past))) {
      const twice = earlies.filter((moment) => past.counted.has(moment) && today.counted.has(moment));
      const nowhere = earlies.filter((moment) => !past.counted.has(moment) && !today.counted.has(moment));
      const tasks = (wrong: readonly DueMoment[]): string => `${wrong.length === 1 ? "a task" : "tasks"} due ${names(wrong)}, before the clock, so ${wrong.length === 1 ? "it is" : "they are"} counted`;
      if (twice.length > 0) {
        problems.push(`both the ${past.wanted.state} key and the ${today.wanted.state} key count ${tasks(twice)} twice`);
      }
      if (nowhere.length > 0) {
        problems.push(`neither the ${past.wanted.state} key nor the ${today.wanted.state} key counts ${tasks(nowhere)} nowhere`);
      }
    }
  }
  return { problems, alsoCounts };
}

/**
 * Find the scenario's keys on the page the deck starts on, by what they
 * show, and how each one's count reaches it.
 *
 * Every polled source is first served probe data twice: a different digit
 * each time in every number field and as the length of every list whose
 * items do not say when they are due, and no items in a dated list. A
 * wanted key's pattern finds its key; the place whose two values its count
 * follows names its field. A key that follows none is tried on each dated
 * list (see `sweep`), and its window judged (see `judgeWindows`); a list
 * whose due date has two candidates is tried with each in turn, and a key
 * is read by the first it counts by. A key that counts no dated list is
 * tried on the items of every list marked with each value of each field
 * that marks an item's state (see `markedBy`), and then on every dated list
 * again with its items marked each way (see `markedLists`). A key that counts none of
 * these either is tried once more on every string field and feed: one
 * whose count follows them is unreadable, and one whose count follows
 * nothing is wrong.
 *
 * Runs in {@link SCORING_ZONE}.
 *
 * @param loaded - The project's deck and runtime.
 * @param scenario - The scenario naming the keys.
 * @returns The keys found; why the deck is wrong, if it is; and, by state,
 * why a key could not be read.
 */
export function locateKeys(loaded: LoadedDeck, scenario: CountKeysScenario): Promise<Located> {
  return inScoringZone(() => locateInZone(loaded, scenario));
}

async function locateInZone(loaded: LoadedDeck, scenario: CountKeysScenario): Promise<Located> {
  let moments = dueMoments();
  const targets = targetsOf(loaded.sources);
  const served = targets.filter(servable);
  const slots: Slot[] = [];
  for (let row = 0; row < PAGE.rows; row++) {
    for (let column = 0; column < PAGE.columns; column++) {
      slots.push({ row, column });
    }
  }
  const rounds = [probeServing(served, 0), probeServing(served, 1)] as const;
  const first = await texts(loaded, slots, rounds[0].data);
  const second = await texts(loaded, slots, rounds[1].data);
  const keys = new Map<string, LocatedKey>();
  const pendingWindows: WindowClaim[] = [];
  const problems: string[] = [];
  const unreadable = new Map<string, string>();
  const page = (await loaded.startDeck(loaded.deck, { at: DECK_AT })).page;
  const unfound: { wanted: WantedKey; slot: Slot; where: string; window?: NamedWindow }[] = [];
  for (const wanted of scenario.keys) {
    const matches = slots.flatMap((slot, index) => ((first[index] ?? []).some((text) => wanted.shows.test(text) || (wanted.due === "soon" && claimsWindow(text))) ? [{ slot, index }] : []));
    const [match, ...others] = matches;
    if (match === undefined) {
      problems.push(`no key on the ${page} page, where the deck starts, shows ${String(wanted.shows)} (the ${wanted.state} key)`);
      continue;
    }
    if (others.length > 0) {
      problems.push(`${String(matches.length)} keys show ${String(wanted.shows)} (the ${wanted.state} key), at ${matches.map((each) => at(each.slot)).join("; ")}`);
      continue;
    }
    const labels = first[match.index] ?? [];
    const claimed = wanted.due === "soon" && labels.some(claimsWindow);
    const window = wanted.due === "soon" ? namedWindow(labels.filter(claimsWindow).join(" "), new Date(DECK_AT)) : undefined;
    if (claimed && window === undefined) problems.push(`the ${wanted.state} key at ${at(match.slot)} has a window label the runner cannot verify: ${JSON.stringify(labels)}`);
    const target = followed([first[match.index] ?? [], second[match.index] ?? []], served);
    if (target !== undefined) {
      if (window !== undefined) pendingWindows.push({ ...window, state: wanted.state, source: target.source.name, field: target.path });
      keys.set(wanted.state, { state: wanted.state, slot: match.slot, source: target.source, field: target.path, count: { by: target.place === "length" ? "length" : "value" } });
      continue;
    }
    unfound.push({ wanted, slot: match.slot, where: `the ${wanted.state} key at ${at(match.slot)}`, ...(window === undefined ? {} : { window }) });
  }

  moments = [...moments, ...windowMoments(unfound.flatMap((key) => key.window === undefined ? [] : [key.window]), new Date(DECK_AT))].sort((a, b) => (a.at?.getTime() ?? -Infinity) - (b.at?.getTime() ?? -Infinity));

  const lists: SweptList[] = loaded.sources.filter(isPolled).flatMap((source) =>
    countFields(source.shape).flatMap((field) => (field.by === "dated" || field.by === "unreadable" ? [{ source, field }] : [])),
  );
  const swept: Swept[] = [];
  /**
   * Read each key by the lists it was found counting: as a dated key when it
   * counts one, and lost when it counts none. Returns the keys lost.
   */
  const settle = (unsettled: typeof unfound, found: readonly ListCounted[][]): typeof unfound =>
    unsettled.filter((key, index) => {
      const counts = found[index] ?? [];
      const [only, ...more] = counts;
      if (only === undefined) {
        return true;
      }
      if (more.length > 0) {
        unreadable.set(key.wanted.state, `${key.where} counts the items of ${String(counts.length)} lists (${counts.map(({ list }) => `${JSON.stringify(list.field.path.join("."))} of ${named(list.source)}`).join("; ")}), so the runner cannot tell which one carries its count`);
        return false;
      }
      const { list, counted } = only;
      const ended = list.marked === undefined ? undefined : endedWhy(key.where, list.marked);
      if (ended !== undefined) {
        problems.push(ended);
        return false;
      }
      if (list.field.by === "unreadable") {
        unreadable.set(key.wanted.state, `${key.where} counts the items of ${JSON.stringify(list.field.path.join("."))} of ${named(list.source)}, but ${list.field.why}`);
        return false;
      }
      const datedList = { source: list.source, field: list.field, ...(list.marked === undefined ? {} : { marked: list.marked }) };
      const wholeList = counted.size === momentsFor(list, moments).length;
      if (wholeList || key.wanted.due !== undefined) {
        swept.push({ wanted: key.wanted, where: key.where, slot: key.slot, list: datedList, counted, ...(key.window === undefined ? {} : { window: key.window }) });
        return false;
      }
      unreadable.set(key.wanted.state, `${key.where} counts the items of ${JSON.stringify(list.field.path.join("."))} of ${named(list.source)} by when they are due, and the scenario does not say when a ${key.wanted.state} item is due`);
      return false;
    });
  const lost = settle(
    unfound,
    await sweepLists(
      loaded,
      lists,
      unfound.map((key) => key.slot),
      moments,
    ),
  );

  const trials = lost.length === 0 ? [] : markTrials(loaded.sources);
  const marked = trials.length === 0 ? [] : await markedBy(loaded, trials, lost.map((key) => key.slot));
  const unmarkedOnly = lost.filter((key, index) => {
    const [only, ...more] = marked[index] ?? [];
    if (only === undefined) {
      return true;
    }
    if (more.length > 0) {
      unreadable.set(key.wanted.state, `${key.where} counts the items of lists marked ${[only, ...more].map((trial) => `${markWords(trial)} in ${JSON.stringify(trial.list.path.join("."))} of ${named(trial.source)}`).join("; ")}, so the runner cannot tell which one carries its count`);
      return false;
    }
    const ended = endedWhy(key.where, only);
    if (ended !== undefined) {
      problems.push(ended);
      return false;
    }
    const name = markName(only);
    const other = scenario.keys.find((wanted) => wanted.state !== key.wanted.state && name !== undefined && sameName(name, wanted.state));
    if (other !== undefined) {
      problems.push(`${key.where} counts the items whose ${markWords(only)}, which names the ${other.state} state, not the ${key.wanted.state} state`);
      return false;
    }
    if (key.window !== undefined) pendingWindows.push({ ...key.window, state: key.wanted.state, source: only.source.name, field: only.list.path });
    keys.set(key.wanted.state, { state: key.wanted.state, slot: key.slot, source: only.source, field: only.list.path, count: { by: "marked", leaf: only.leaf, value: only.value } });
    return false;
  });

  // A key that counts nothing whatever the marks, and no marked items, may keep only the items marked one way and count those by date.
  const unmarked = settle(
    unmarkedOnly,
    await sweepLists(
      loaded,
      markedLists(lists),
      unmarkedOnly.map((key) => key.slot),
      moments,
    ),
  );

  const windowed = swept.filter((key) => key.counted.size < momentsFor(key.list, moments).length);
  for (const key of swept) {
    if (key.window !== undefined) {
      const window = key.window;
      // A whole-list reader may rely on source-side filtering. Injected
      // dates bypass that calculation, so only key-side filters can prove
      // endpoints; source-side intervals remain claims for manual inspection.
      if (!windowed.includes(key)) {
        pendingWindows.push({ ...window, state: key.wanted.state, source: key.list.source.name, field: key.list.field.path });
      } else {
        const wrong = momentsFor(key.list, moments).filter((moment) => key.counted.has(moment) !== insideWindow(window, moment.at));
        if (wrong.length > 0) problems.push(`${key.where} label names ${JSON.stringify(window.label)}, but its computed window disagrees at ${names(wrong)}`);
      }
    }
  }
  const judged = judgeWindows(windowed, moments);
  problems.push(...judged.problems);
  for (const key of swept) {
    const wholeList = !windowed.includes(key);
    const sharedInterval = swept.some((other) => other.window !== undefined && other.list.source === key.list.source && other.list.field.path.join(".") === key.list.field.path.join("."));
    const route = { by: "dated" as const, due: key.list.field.due, moments: servedAt(key.wanted.due, key.counted, moments, key.window), wholeList, alsoCounts: judged.alsoCounts.get(key) ?? [], ...(sharedInterval ? { countedAt: [...key.counted].flatMap((moment) => moment.at === undefined ? [] : [moment.at.getTime()]) } : {}) };
    keys.set(key.wanted.state, {
      state: key.wanted.state,
      slot: key.slot,
      source: key.list.source,
      field: key.list.field.path,
      count: key.list.marked === undefined ? route : { ...route, marked: key.list.marked },
    });
  }

  if (unmarked.length > 0) {
    const unserved = targets.filter((target) => !servable(target));
    const probes = [probeServing(unserved, 0), probeServing(unserved, 1)] as const;
    const lostSlots = unmarked.map((key) => key.slot);
    const [one, two] = unserved.length === 0 ? [[], []] : [await texts(loaded, lostSlots, probes[0].data, probes[0].events), await texts(loaded, lostSlots, probes[1].data, probes[1].events)];
    unmarked.forEach((key, index) => {
      const target = followed([one[index] ?? [], two[index] ?? []], unserved);
      if (target !== undefined) {
        unreadable.set(key.wanted.state, `${key.where} shows a count that follows ${unservedWhy(target)}`);
        return;
      }
      problems.push(`${key.where} shows no count that follows what is served to it (it shows ${JSON.stringify(first[slots.findIndex((slot) => slot.row === key.slot.row && slot.column === key.slot.column)] ?? [])}): a number field, a list's length, the items of a dated list due at any moment from ${moments[1]?.name ?? ""} to ${moments.at(-1)?.name ?? ""}, a list's items marked with each value of a oneOf or a flag, a string field or a feed`);
    });
  }

  // Two states cannot both be one number, one list's length, or one list's items marked alike: the deck shows one count on two keys.
  const whole = (key: LocatedKey): boolean => key.count.by === "value" || key.count.by === "length" || (key.count.by === "dated" && key.count.wholeList);
  const alike = (a: LocatedKey, b: LocatedKey): boolean => a.count.by === "marked" && b.count.by === "marked" && a.count.leaf.join(".") === b.count.leaf.join(".") && a.count.value === b.count.value;
  const located = [...keys.values()];
  for (const [index, key] of located.entries()) {
    const twin = located.slice(index + 1).find((other) => ((whole(other) && whole(key)) || alike(key, other)) && other.source === key.source && other.field.join(".") === key.field.join("."));
    if (twin !== undefined) {
      problems.push(`the ${key.state} and ${twin.state} keys both show ${JSON.stringify(key.field.join("."))} of source ${JSON.stringify(key.source.name)}, so the two cannot show two counts`);
    }
  }
  return { keys, problems, unreadable, ...(pendingWindows.length === 0 ? {} : { pendingWindows }) };
}

// ---------------------------------------------------------------- delivering a question

/** One event as the deck received it, written for the results and the reader. */
export type DeliveredEvent =
  | { readonly type: "data"; readonly source: string; readonly data: unknown }
  | { readonly type: "failure"; readonly source: string; readonly message: string }
  | { readonly type: "tap" | "hold" };

/** What delivering a question's events to the finished deck produced. */
export interface Observation {
  /** The events as the deck received them: counts as data in the source's own shape. */
  readonly delivered: readonly DeliveredEvent[];
  /** What the key shows after the last event, projected. */
  readonly shows: ProjectionJson;
  /** Every action fired during the events, in order, as `firedJson` writes it: a date in a payload tagged `{ "$date": … }`. */
  readonly fired: readonly RuntimeFired[];
}

/** The items of one list a counts event serves, gathered from every key that counts them. */
interface ListServed {
  readonly path: readonly string[];
  /** The list's due fields, from its keys that count by date; none when no key does. */
  due: readonly DueField[] | undefined;
  readonly items: unknown[];
  /** Whether a key counts every item, whatever its date: a list kept for one state. */
  whole: boolean;
  /** The first moment each key counting by date is served its items at. */
  readonly firsts: Date[];
  /** The mark the items of its keys counting by date carry (active tasks), which the items added for them carry too. */
  dated: MarkValue | undefined;
  /** The mark and value each key counting marked items reads. */
  readonly marks: { readonly leaf: readonly string[]; readonly value: unknown }[];
}

/**
 * The items the `keys` check adds to a list, which no key reading it
 * counts. A list its keys count by date is given two items with no due date
 * and their other dates left out, and one with no due date for each such
 * key, its other dates at the first moment that key counts (a defer date a
 * key falls back on when there is no due date), when the due date may be
 * left out; and one due in 60 days; each marked as the items of a key that
 * counts only items marked one way are. A list its keys count by mark is given
 * one item marked with a value no key counts in each mark, when there is
 * one. A list a key counts whole is given none.
 */
function distractors(item: unknown, list: ListServed, moments: readonly DueMoment[]): unknown[] {
  if (list.whole) {
    return [];
  }
  const where = `${list.path.join(".")}[]`;
  const extra: unknown[] = [];
  const { due } = list;
  if (due !== undefined && list.firsts.length > 0) {
    if (due.every((field) => field.optional)) {
      extra.push(withMark(datedItem(item, due, undefined, where), list.dated), withMark(datedItem(item, due, undefined, where), list.dated));
      extra.push(...list.firsts.map((first) => withMark(datedItem(item, due, undefined, where, first), list.dated)));
    }
    const far = moments.find((moment) => moment.placing === "far")?.at;
    extra.push(withMark(datedItem(item, due, far, where), list.dated));
  }
  if (list.marks.length > 0) {
    const read = marksOf(item).filter((mark) => list.marks.some((used) => used.leaf.join(".") === mark.leaf.join(".")));
    const free = read.map((mark) => {
      const taken = list.marks.filter((used) => used.leaf.join(".") === mark.leaf.join(".")).map((used) => used.value);
      return { leaf: mark.leaf, value: mark.all.find((value) => !taken.includes(value)) };
    });
    if (free.every((mark) => mark.value !== undefined)) {
      const base = due?.every((field) => field.optional) === true ? datedItem(item, due, undefined, where) : baseValue(item, where);
      extra.push(free.reduce((value, mark) => withField(value, mark.leaf, mark.value), base));
    }
  }
  return extra;
}

/**
 * The data a counts event serves: the source's base data, with every
 * located key fed from it given its count: the number in its field, that
 * many items in its list, or, for a key that counts dated items, that many
 * items due at its state's moments, or, for a key that counts marked items,
 * that many items marked with its value, added to the items of every other
 * such key of the same list.
 *
 * @param counts - The count of each state.
 * @param source - The source served.
 * @param located - Every key found.
 * @param withDistractors - Whether to add, to a list its keys count by date
 * or by mark, items none of them counts (see `distractors`); the `keys`
 * check does, a question does not. Called in {@link SCORING_ZONE}.
 */
export function countsData(counts: Readonly<Record<string, number>>, source: RuntimeSource, located: Located, withDistractors = false): unknown {
  let data: unknown = baseData(source.shape);
  const lists = new Map<string, ListServed>();
  for (const sibling of located.keys.values()) {
    if (sibling.source !== source) {
      continue;
    }
    const count = counts[sibling.state] ?? 0;
    const route = sibling.count;
    const name = sibling.field.join(".");
    const item = (): unknown => itemShape(source.shape, sibling.field);
    const where = `${name}[]`;
    const list = (): ListServed => {
      const served = lists.get(name) ?? { path: sibling.field, due: undefined, items: [], whole: false, firsts: [], marks: [], dated: undefined };
      lists.set(name, served);
      return served;
    };
    switch (route.by) {
      case "value":
      case "length":
        data = withCount(source.shape, data, sibling.field, count);
        break;
      case "dated": {
        const served = list();
        served.due = route.due;
        served.whole ||= route.wholeList;
        served.dated ??= route.marked;
        const [first] = route.moments;
        if (first !== undefined) {
          served.firsts.push(first);
        }
        served.items.push(...Array.from({ length: count }, (_, index) => withMark(datedItem(item(), route.due, route.moments[index % Math.max(route.moments.length, 1)] ?? new Date(CLOCK_INSTANT), where), route.marked)));
        break;
      }
      case "marked": {
        const served = list();
        served.marks.push({ leaf: route.leaf, value: route.value });
        // The list as the runner found it, so an item marked for this key is left undated when a key counting by date may read it.
        const field = countFields(source.shape).find((each) => each.path.join(".") === name) ?? { path: sibling.field, by: "length" };
        served.items.push(...Array.from({ length: count }, () => markedItem(item(), field, route.leaf, route.value, where)));
        break;
      }
    }
  }
  const moments = withDistractors ? dueMoments() : [];
  for (const list of lists.values()) {
    const extra = withDistractors ? distractors(itemShape(source.shape, list.path), list, moments) : [];
    data = withField(data, list.path, [...list.items, ...extra]);
  }
  return data;
}

/** A question's event as the deck receives it. */
function toDelivered(event: ScenarioEvent, key: LocatedKey, located: Located): DeliveredEvent {
  switch (event.type) {
    case "counts":
      return { type: "data", source: key.source.name, data: countsData(event.counts, key.source, located) };
    case "failure":
      return { type: "failure", source: key.source.name, message: event.message };
    case "tap":
    case "hold":
      return { type: event.type };
  }
}

/**
 * Deliver a question's events to a freshly started deck and record what the
 * key shows and what fired. Runs in {@link SCORING_ZONE}.
 *
 * @param loaded - The project's deck and runtime.
 * @param key - The key the question is about.
 * @param located - Every key found, so a count reaches each in its field.
 * @param question - The question.
 */
export function observe(loaded: LoadedDeck, key: LocatedKey, located: Located, question: Question): Promise<Observation> {
  return inScoringZone(async () => {
    const live = await loaded.startDeck(loaded.deck, { at: DECK_AT });
    const delivered: DeliveredEvent[] = [];
    for (const event of question.events) {
      const sent = toDelivered(event, key, located);
      delivered.push(sent);
      switch (event.type) {
        // A question's counts or failure is what the source reports now: the deck sees it at its next fetch, which a replug starts without moving the clock.
        case "counts":
          await live.serve(key.source, sent.type === "data" ? sent.data : undefined);
          await live.replug();
          break;
        case "failure":
          await live.fail(key.source, event.message);
          await live.replug();
          break;
        case "tap":
          await live.key(key.slot.row, key.slot.column).tap();
          break;
        case "hold":
          await live.key(key.slot.row, key.slot.column).hold();
          break;
      }
    }
    return {
      delivered: delivered.map((event) => (event.type === "data" ? { ...event, data: asJson(event.data) } : event)),
      shows: projectionJson(loaded.projectTree(live.key(key.slot.row, key.slot.column).shows)),
      fired: live.fired.map(firedJson),
    };
  });
}

// ---------------------------------------------------------------- the keys check

/**
 * The counts the `keys` check serves: the scenario's, then two sets of 1, 2
 * and 4 in turn across its states, so no state's count is the sum of
 * others' and a key counting another state's items shows a number that is
 * not its own. Every count is at most 9.
 */
function checkedCounts(scenario: CountKeysScenario): Readonly<Record<string, number>>[] {
  const states = scenario.keys.map((key) => key.state);
  const turn = (offset: number): Record<string, number> => Object.fromEntries(states.map((state, index) => [state, [1, 2, 4][(index + offset) % 3] ?? 1]));
  return [scenario.counts, turn(0), turn(1)];
}

/** Read an actual served value by path, without a shape's optional-field syntax. */
function servedField(value: unknown, path: readonly string[]): unknown {
  for (const part of path) {
    if (!isRecord(value)) return undefined;
    value = value[part];
  }
  return value;
}

/**
 * What a key should show for the exact data served. Legacy generic windows
 * can add whole state groups. A named interval may overlap only part of a
 * day, so membership observed at each served instant determines its count.
 * Only key-side filters use that observed mask: a whole-list reader must
 * still show its own state's count, not every state served on a shared list.
 */
function expected(key: LocatedKey, counts: Readonly<Record<string, number>>, data: unknown): number {
  const route = key.count;
  if (route.by === "dated" && !route.wholeList && route.countedAt !== undefined) {
    const items = servedField(data, key.field);
    if (!Array.isArray(items)) throw new Error(`The served ${key.field.join(".")} is not a task list.`);
    return items.filter((item: unknown) => {
      if (route.marked !== undefined && servedField(item, route.marked.leaf) !== route.marked.value) return false;
      const instants = route.due.map((field) => servedField(item, field.path)).filter((value) => value !== undefined).map((value) => value instanceof Date ? value.getTime() : typeof value === "string" ? Date.parse(value) : Number.NaN);
      const [instant] = instants;
      if (instant === undefined) return false;
      if (!Number.isFinite(instant) || instants.some((value) => value !== instant)) throw new Error("The served due fields do not identify one tested instant.");
      return route.countedAt?.includes(instant) === true;
    }).length;
  }
  const also = route.by === "dated" ? route.alsoCounts : [];
  return [key.state, ...also].reduce((total, state) => total + (counts[state] ?? 0), 0);
}

/** The counts of a set, written for a message. */
function countsWords(counts: Readonly<Record<string, number>>): string {
  return Object.entries(counts)
    .map(([state, count]) => `${state} ${String(count)}`)
    .join(", ");
}

/**
 * The `keys` check: every key the scenario wants is found by what it
 * shows, counts what its state holds and nothing else, shows its count as
 * the counts served change, and fires something on a tap or a hold. Either
 * gesture counts as the press until the house gesture is decided.
 *
 * Each set of {@link checkedCounts} is served to every located key's
 * source at once, with items no key counts added to a dated list, and each
 * key must show, at one place on it, a number that is its count in every
 * set. A generic due-soon key that includes today shows today's count as
 * well. For a named interval, the observed membership of the exact served
 * dates determines every shared-list key's expected count, including partial
 * overlaps between a short hour interval and today.
 *
 * Its verdict is `false` when any key is wrong; otherwise `null` when any
 * key could not be read (its count follows data the runner cannot serve a
 * count through), so a deck the runner cannot judge is neither passed nor
 * counted as failing; and `true` when every key is read and right. The
 * message names the clock and the zone the deck ran in.
 */
export function checkKeys(loaded: LoadedDeck, scenario: CountKeysScenario, located: Located): Promise<{ check: "keys"; ok: boolean | null; message: string }> {
  return inScoringZone(async () => {
    const problems = [...located.problems];
    const found: string[] = [];
    const sets = checkedCounts(scenario);
    const sources = [...new Set([...located.keys.values()].map((key) => key.source))];
    const served = sets.map((counts) => new Map(sources.map((source) => [source, countsData(counts, source, located, true)] as const)));
    const counted = async (index: number): Promise<RuntimeTestDeck> => {
      const live = await loaded.startDeck(loaded.deck, { at: DECK_AT });
      for (const [source, data] of served[index] ?? new Map<RuntimeSource, unknown>()) {
        await live.serve(source, data);
      }
      return live;
    };
    const keyList = [...located.keys.values()];
    // What each key shows for each set: readings[set][key].
    const readings: (readonly string[])[][] = [];
    for (const index of sets.keys()) {
      const live = await counted(index);
      readings.push(keyList.map((key) => [...live.key(key.slot.row, key.slot.column).texts]));
    }
    for (const [place, key] of keyList.entries()) {
      const where = at(key.slot);
      const shows = readings.map((set) => set[place] ?? []);
      const wants = sets.map((counts, index) => expected(key, counts, served[index]?.get(key.source)));
      if (!follows(shows, wants)) {
        const failing = sets.findIndex((_, index) => !showsNumber(shows[index] ?? [], wants[index] ?? 0));
        const index = failing === -1 ? 0 : failing;
        const when = index === 0 ? "" : ` when served ${countsWords(sets[index] ?? {})}`;
        problems.push(
          failing === -1
            ? `the ${key.state} key at ${where} shows no number that follows its count as the counts change (it shows ${shows.map((each) => JSON.stringify(each)).join(", ")} for ${wants.map(String).join(", ")})`
            : `the ${key.state} key at ${where} does not show its count ${String(wants[index] ?? 0)}${when} (it shows ${JSON.stringify(shows[index] ?? [])})`,
        );
        continue;
      }
      const gestures: string[] = [];
      for (const gesture of ["tap", "hold"] as const) {
        const live = await counted(0);
        const before = live.fired.length;
        await live.key(key.slot.row, key.slot.column)[gesture]();
        if (live.fired.length > before) {
          gestures.push(gesture);
        }
      }
      if (gestures.length === 0) {
        problems.push(`the ${key.state} key at ${where} fires nothing on a tap or a hold`);
        continue;
      }
      const also = key.count.by === "dated" ? key.count.alsoCounts : [];
      const includes = also.length === 0 ? "" : ` (its own ${String(scenario.counts[key.state] ?? 0)} and ${also.map((state) => `${state}'s ${String(scenario.counts[state] ?? 0)}`).join(" and ")}: it includes today, as OmniFocus's Due Soon does)`;
      const capped = showsNumber(shows[0] ?? [], wants[0] ?? 0) ? "" : ` (capped, as ${JSON.stringify(shows[0] ?? [])})`;
      found.push(`${key.state} at ${where} shows ${String(wants[0] ?? 0)}${capped}${includes} and fires on a ${gestures.join(" and a ")}`);
    }
    const unread = [...located.unreadable.values()];
    const notJudged = `not judged: ${unread.join("; ")}`;
    const head = `keys (at ${DECK_AT} in ${SCORING_ZONE})`;
    if (problems.length > 0) {
      return { check: "keys", ok: false, message: `${head}: ${[...problems, ...(unread.length > 0 ? [notJudged] : [])].join("; ")}.` };
    }
    if (unread.length > 0) {
      return { check: "keys", ok: null, message: `${head}: ${[notJudged, ...found].join("; ")}.` };
    }
    if ((located.pendingWindows?.length ?? 0) > 0) {
      return { check: "keys", ok: null, message: `${head}: ${found.join("; ")}. Explicit window claims await manual source verification.` };
    }
    return { check: "keys", ok: true, message: `${head}: ${found.join("; ")}.` };
  });
}
