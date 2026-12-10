/**
 * The wire between the scorer and the sealed child that runs a run's deck
 * (see `sealed-runner.ts` and `scoring-child.ts`): how a value crosses it, and
 * what a message on it must be.
 *
 * A value crosses as JSON with tags for what JSON cannot write, so the deck in
 * the child receives exactly what the scorer built: a `Date` as
 * `{ "$date": "<ISO 8601>" }` (`null` for an invalid date), `undefined` as
 * `{ "$undefined": true }`, a number JSON has no form for (`NaN`, the
 * infinities, `-0`) as `{ "$number": "NaN" }`, and an object one of whose keys
 * starts with `$` as `{ "$object": { … } }`, so a value that only looks like a
 * tag comes back as the object it was. Nothing else is a value: a function, a
 * symbol, a `bigint` or an instance of a class is refused, since no source's
 * data holds one.
 *
 * A reply's value crosses the same way, so a projection's `NaN` glow or a
 * shape's `undefined` reaches the scorer as the deck made it.
 *
 * Everything the child sends is untrusted: the child runs code an agent
 * wrote, which can write anything to the wire. So the scorer reads every
 * message through the parsers here, which take exactly the form they name
 * and throw on anything else, and a message that does not parse is the
 * child breaking its protocol, never data.
 */

import { pictureEvidence } from "./picture-evidence.ts";

import { PAGE } from "../fixtures/deck.ts";
import type { ProjectionJson, RuntimeFired, Shape } from "../fixtures/deck.ts";

/** The longest message either side writes, in characters: past it a reply is the child breaking its protocol. */
export const MAX_MESSAGE_CHARS = 32 * 1024 * 1024;

/** The longest error message the scorer keeps from the child, in characters. */
export const MAX_ERROR_CHARS = 4000;

/** The tags of {@link encodeValue}, each an object's one key. */
const TAGS = ["$date", "$undefined", "$number", "$object"] as const;

/** Whether a value is an object made by `{}` in any JavaScript realm or by `JSON.parse`, not an array or an instance of a class. */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value) as object | null;
  // Every realm's Object.prototype ends the chain and has its own isPrototypeOf;
  // the prototype of a class, even one that extends null, does not.
  const plain = prototype === null || (Object.getPrototypeOf(prototype) === null && Object.hasOwn(prototype, "isPrototypeOf"));
  return plain && Object.getOwnPropertySymbols(value).length === 0;
}

/**
 * A value written as JSON with the wire's tags (see the module comment).
 *
 * @param value - Data a source serves or a feed emits, or a shape.
 * @returns A value `JSON.stringify` writes without loss.
 * @throws TypeError naming the first thing that is not a value.
 */
export function encodeValue(value: unknown, where = "value"): unknown {
  if (value === undefined) {
    return { $undefined: true };
  }
  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return value;
  }
  if (typeof value === "number") {
    if (Number.isNaN(value)) {
      return { $number: "NaN" };
    }
    if (!Number.isFinite(value)) {
      return { $number: value > 0 ? "Infinity" : "-Infinity" };
    }
    return Object.is(value, -0) ? { $number: "-0" } : value;
  }
  if (value instanceof Date) {
    return {
      $date: Number.isNaN(value.getTime()) ? null : value.toISOString(),
    };
  }
  if (Array.isArray(value)) {
    return value.map((each, index) => encodeValue(each, `${where}[${String(index)}]`));
  }
  if (isPlainObject(value)) {
    const fields = Object.fromEntries(Object.entries(value).map(([key, each]) => [key, encodeValue(each, `${where}.${key}`)]));
    return Object.keys(value).some((key) => key.startsWith("$")) ? { $object: fields } : fields;
  }
  throw new TypeError(`${where} is a ${typeof value === "object" ? "class instance" : typeof value}, which the wire does not carry.`);
}

/**
 * A value read back from {@link encodeValue}'s form.
 *
 * @param value - Parsed JSON.
 * @returns The value it encodes.
 * @throws TypeError when a tag is malformed.
 */
export function decodeValue(value: unknown, where = "value"): unknown {
  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return value;
  }
  if (typeof value === "number") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((each, index) => decodeValue(each, `${where}[${String(index)}]`));
  }
  if (!isPlainObject(value)) {
    throw new TypeError(`${where} is not JSON.`);
  }
  const keys = Object.keys(value);
  const tag = keys.length === 1 ? TAGS.find((each) => each === keys[0]) : undefined;
  if (tag === undefined) {
    if (keys.some((key) => key.startsWith("$"))) {
      throw new TypeError(`${where} has a key starting with $ outside a $object tag.`);
    }
    return Object.fromEntries(keys.map((key) => [key, decodeValue(value[key], `${where}.${key}`)]));
  }
  const body = value[tag];
  switch (tag) {
    case "$undefined":
      if (body !== true) {
        throw new TypeError(`${where}.$undefined must be true.`);
      }
      return undefined;
    case "$date": {
      if (body === null) {
        return new Date(Number.NaN);
      }
      const date = typeof body === "string" ? new Date(body) : undefined;
      if (date === undefined || Number.isNaN(date.getTime()) || date.toISOString() !== body) {
        throw new TypeError(`${where}.$date must be an ISO 8601 date in UTC or null.`);
      }
      return date;
    }
    case "$number": {
      const numbers: Record<string, number> = {
        NaN: Number.NaN,
        Infinity: Number.POSITIVE_INFINITY,
        "-Infinity": Number.NEGATIVE_INFINITY,
        "-0": -0,
      };
      const number = typeof body === "string" ? numbers[body] : undefined;
      if (number === undefined) {
        throw new TypeError(`${where}.$number must be NaN, Infinity, -Infinity or -0.`);
      }
      return number;
    }
    case "$object":
      if (!isPlainObject(body)) {
        throw new TypeError(`${where}.$object must be an object.`);
      }
      return Object.fromEntries(Object.keys(body).map((key) => [key, decodeValue(body[key], `${where}.${key}`)]));
  }
}

// ---------------------------------------------------------------- requests

/**
 * What the scorer asks the child, one request per line, each with an `id`
 * the reply carries back:
 *
 * - `load`: bundle and import the run's project (`loadDeck`), once.
 * - `start`: start a test deck on the loaded deck at a local time.
 * - `serve`, `fail`, `emit`: a source's report, failure, or a feed's event,
 *   to one started deck, the source given by its place in `load`'s list.
 * - `replug`, `tap`, `hold`: the device replugged, a key pressed.
 *
 * Every reply to a request on a started deck carries the deck's
 * {@link Snapshot} after it.
 */
export type Request =
  | {
      readonly id: number;
      readonly op: "load";
      readonly project: string;
      readonly bundleFile: string;
    }
  | { readonly id: number; readonly op: "start"; readonly at: string }
  | { readonly id: number; readonly op: "inspectSource"; readonly source: number; readonly keep: number | null; readonly value: unknown }
  | {
      readonly id: number;
      readonly op: "serve" | "emit";
      readonly deck: number;
      readonly source: number;
      readonly value: unknown;
    }
  | {
      readonly id: number;
      readonly op: "fail";
      readonly deck: number;
      readonly source: number;
      readonly message: string;
    }
  | { readonly id: number; readonly op: "disconnect"; readonly deck: number; readonly source: number }
  | { readonly id: number; readonly op: "replug" | "snapshot"; readonly deck: number }
  | { readonly id: number; readonly op: "advance"; readonly deck: number; readonly ms: number }
  | { readonly id: number; readonly op: "flipTo"; readonly deck: number; readonly page: string }
  | { readonly id: number; readonly op: "dialPress" | "dialHold"; readonly deck: number; readonly number: number }
  | { readonly id: number; readonly op: "dialTurn"; readonly deck: number; readonly number: number; readonly ticks: number }
  | { readonly id: number; readonly op: "failRun"; readonly deck: number; readonly action: string; readonly message: string }
  | {
      readonly id: number;
      readonly op: "tap" | "hold";
      readonly deck: number;
      readonly row: number;
      readonly column: number;
    };

/**
 * A request as the child reads it, with its value decoded.
 *
 * The child trusts the scorer, so this checks only what keeps a malformed
 * line from being taken for another request.
 *
 * @throws Error when the line is not a request.
 */
export function parseRequest(line: string): Request {
  if (line.length > MAX_MESSAGE_CHARS) throw new Error("Request exceeds the message limit.");
  const raw: unknown = JSON.parse(line);
  if (!isPlainObject(raw)) throw new Error("A request must be an object.");
  wholeNumber(raw["id"], "request.id");
  const op = raw["op"];
  const fields: Record<string, readonly string[]> = {
    load: ["project", "bundleFile"], start: ["at"], inspectSource: ["source", "keep", "value"], serve: ["deck", "source", "value"], emit: ["deck", "source", "value"],
    fail: ["deck", "source", "message"], disconnect: ["deck", "source"], replug: ["deck"], snapshot: ["deck"], tap: ["deck", "row", "column"], hold: ["deck", "row", "column"],
    advance: ["deck", "ms"], flipTo: ["deck", "page"], dialPress: ["deck", "number"], dialHold: ["deck", "number"],
    dialTurn: ["deck", "number", "ticks"], failRun: ["deck", "action", "message"],
  };
  const expected = typeof op === "string" && Object.hasOwn(fields, op) ? fields[op] : undefined;
  if (expected === undefined || Object.keys(raw).sort().join(",") !== ["id", "op", ...expected].sort().join(",")) throw new Error("Unknown operation or request fields.");
  for (const key of expected) {
    const value = raw[key];
    if (["deck", "source", "row", "column", "ms"].includes(key)) wholeNumber(value, `request.${key}`);
    else if (key === "number") {
      if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 6) throw new Error("Dial number must be 1 through 6.");
    } else if (key === "ticks") {
      if (typeof value !== "number" || !Number.isSafeInteger(value)) throw new Error("Ticks must be a signed safe integer.");
    } else if (key === "keep") {
      if (value !== null && (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1 || value >= Number.MAX_SAFE_INTEGER)) throw new Error("Inspected feed retention must be a positive safe count or null for polling.");
    } else if (key !== "value" && (typeof value !== "string" || value.length === 0)) throw new Error(`request.${key} must be nonempty text.`);
  }
  if ((op === "tap" || op === "hold") && (Number(raw["row"]) >= PAGE.rows || Number(raw["column"]) >= PAGE.columns)) throw new Error("Key is outside the page.");
  if (op === "start") {
    const at = String(raw["at"]);
    const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(at);
    const utc = new Date(`${at}${at.length === 16 ? ":00" : ""}.000Z`);
    if (match === null || !Number.isFinite(utc.getTime()) || !utc.toISOString().startsWith(at)) throw new Error("Start requires a valid local ISO date without a zone.");
  }
  const request = raw as unknown as Request;
  return request.op === "serve" || request.op === "emit" || request.op === "inspectSource" ? { ...request, value: decodeValue(request.value) } : request;
}

// ---------------------------------------------------------------- replies

/** A source the child's deck defines, as the scorer reads it. */
export interface WireSource {
  readonly name: string;
  readonly shape: Shape;
  readonly keep?: number;
}

/**
 * What a key shows in a {@link Snapshot}: `null` for a blank key, its
 * projection written as JSON, or the error `projectTree` or
 * `projectionJson` threw on its tree, which the scorer throws when it
 * projects the key, where it would have been thrown had the deck run in
 * the scorer.
 */
export type WireShows = null | { readonly projection: ProjectionJson } | { readonly error: string };

/** One key of a {@link Snapshot}. */
export interface WireKey {
  readonly texts: readonly string[];
  readonly shows: WireShows;
}

/**
 * A started deck after a request: the page it shows, every key on the page
 * row by row ({@link PAGE}'s rows times its columns), and every action
 * fired, each written by `firedJson`.
 */
export interface Snapshot {
  readonly page: string;
  readonly keys: readonly WireKey[];
  readonly fired: readonly RuntimeFired[];
  /** Actual public test-deck diagnostics; legacy count-only snapshots may omit them. */
  readonly logged?: readonly string[];
  /** Current public surface summaries accompany ordinary replies without requesting raw drawings. */
  readonly controls?: { readonly dials: readonly WireKey[]; readonly strip: WireKey };
  /** Complete trees of keys, dial slices and the strip overlay; present only on an explicit raw-evidence read. */
  readonly pictures?: {
    readonly keys: readonly unknown[];
    readonly dials: readonly unknown[];
    readonly strip: unknown;
  };
}

/** A reply the child writes: the request's `id`, and its value or the error it met. */
export type Reply = { readonly id: number; readonly value: unknown } | { readonly id: number; readonly error: string };

/** What `load` replies. */
export interface LoadReply {
  readonly sources: readonly WireSource[];
}

/** What `start` replies. */
export interface StartReply {
  readonly deck: number;
  readonly snapshot: Snapshot;
}

/** Fail with what a reply was expected to be. */
function malformed(where: string, wanted: string): never {
  throw new Error(`${where} must be ${wanted}.`);
}

/** A whole number at or above zero, or fail. */
function wholeNumber(value: unknown, where: string): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : malformed(where, "a whole number");
}

/** A list of strings, or fail. */
function strings(value: unknown, where: string): string[] {
  return Array.isArray(value) && value.every((each) => typeof each === "string") ? [...value] : malformed(where, "a list of strings");
}

/** Whether a value holds nothing a JSON object or list cannot, all the way down, with no key that would read as a wire tag. */
function isJson(value: unknown): boolean {
  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return true;
  }
  if (typeof value === "number") {
    return Number.isFinite(value);
  }
  if (Array.isArray(value)) {
    return value.every(isJson);
  }
  return isPlainObject(value) && Object.values(value).every(isJson);
}

/**
 * A reply line the child wrote, read as untrusted: an object with a whole
 * `id` and either a `value` or a string `error`, and nothing else.
 *
 * @throws Error when the line is not one.
 */
export function parseReply(line: string): Reply {
  if (line.length > MAX_MESSAGE_CHARS) {
    throw new Error(`a reply is longer than ${String(MAX_MESSAGE_CHARS)} characters.`);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch {
    throw new Error(`a reply is not JSON: ${JSON.stringify(line.slice(0, 200))}`);
  }
  if (!isPlainObject(raw)) {
    return malformed("a reply", "an object");
  }
  const keys = Object.keys(raw).sort();
  const id = wholeNumber(raw["id"], "a reply's id");
  if (keys.join(",") === "id,value") {
    return { id, value: decodeValue(raw["value"], "a reply's value") };
  }
  if (keys.join(",") === "error,id" && typeof raw["error"] === "string") {
    return { id, error: raw["error"].slice(0, MAX_ERROR_CHARS) };
  }
  return malformed("a reply", "{ id, value } or { id, error }");
}

/**
 * A projection the child wrote, held to {@link ProjectionJson} exactly: the
 * form `projectionJson` returns, so the scorer's own `projectionJson` gives
 * it back unchanged.
 */
export function parseProjection(value: unknown, where: string): ProjectionJson {
  if (!isPlainObject(value) || Object.keys(value).sort().join(",") !== "color,glow,moves,texts") {
    return malformed(where, "{ texts, color, glow, moves }");
  }
  const { texts, color, glow, moves } = value;
  if (color !== null && typeof color !== "string") {
    return malformed(`${where}.color`, "a string or null");
  }
  if (typeof glow !== "number") {
    return malformed(`${where}.glow`, "a number");
  }
  if (moves === null) {
    return {
      texts: strings(texts, `${where}.texts`),
      color,
      glow,
      moves: null,
    };
  }
  if (!isPlainObject(moves) || Object.keys(moves).sort().join(",") !== "duration,period,start") {
    return malformed(`${where}.moves`, "{ period, start, duration } or null");
  }
  const number = (field: unknown, name: string): number | null =>
    field === null || typeof field === "number" ? field : malformed(`${where}.moves.${name}`, "a number or null");
  const start = moves["start"];
  if (start !== null && typeof start !== "string") {
    return malformed(`${where}.moves.start`, "a string or null");
  }
  return {
    texts: strings(texts, `${where}.texts`),
    color,
    glow,
    moves: {
      period: number(moves["period"], "period"),
      start,
      duration: number(moves["duration"], "duration"),
    },
  };
}

/** What a key shows, read as untrusted (see {@link WireShows}). */
function parseShows(value: unknown, where: string): WireShows {
  if (value === null) {
    return null;
  }
  if (isPlainObject(value) && Object.keys(value).join(",") === "projection") {
    return {
      projection: parseProjection(value["projection"], `${where}.projection`),
    };
  }
  if (isPlainObject(value) && Object.keys(value).join(",") === "error" && typeof value["error"] === "string") {
    return { error: value["error"].slice(0, MAX_ERROR_CHARS) };
  }
  return malformed(where, "null, { projection } or { error }");
}

/** An action the child recorded, read as untrusted: `{ action, payload? }`, the payload JSON. */
function parseFired(value: unknown, where: string): RuntimeFired {
  if (!isPlainObject(value) || typeof value["action"] !== "string") {
    return malformed(where, "{ action, payload? }");
  }
  const keys = Object.keys(value).sort().join(",");
  if (keys === "action") {
    return { action: value["action"] };
  }
  if (keys === "action,payload" && isJson(value["payload"])) {
    return { action: value["action"], payload: value["payload"] };
  }
  return malformed(where, "{ action, payload? } with a JSON payload");
}

/**
 * A snapshot the child wrote, read as untrusted: a page name, exactly one
 * key per slot of {@link PAGE}, and the actions fired.
 *
 * @throws Error naming what is wrong.
 */
export function parseSnapshot(value: unknown, where = "a snapshot"): Snapshot {
  if (!isPlainObject(value) || ["fired", "keys", "page"].some((key) => !Object.hasOwn(value, key)) || Object.keys(value).some((key) => !["fired", "keys", "page", "logged", "pictures", "controls"].includes(key))) {
    return malformed(where, "{ page, keys, fired }");
  }
  const { page, keys, fired } = value;
  if (typeof page !== "string") {
    return malformed(`${where}.page`, "a string");
  }
  if (!Array.isArray(keys) || keys.length !== PAGE.rows * PAGE.columns) {
    return malformed(`${where}.keys`, `a list of ${String(PAGE.rows * PAGE.columns)} keys`);
  }
  if (!Array.isArray(fired)) {
    return malformed(`${where}.fired`, "a list");
  }
  const parsedKeys = keys.map((key: unknown, index) => parseControl(key, `${where}.keys[${String(index)}]`));
  const controls = Object.hasOwn(value, "controls") ? parseControls(value["controls"]) : undefined;
  const pictures = value["pictures"] === undefined ? undefined : parsePictures(value["pictures"]);
  if (pictures !== undefined) {
    if (controls === undefined) throw new Error("Whole-deck pictures require actual current surface summaries.");
    for (const control of [...parsedKeys, ...controls.dials, controls.strip]) validateWholeProjection(control);
  }
  return {
    page,
    ...(value["logged"] === undefined ? {} : { logged: strings(value["logged"], `${where}.logged`) }),
    keys: parsedKeys,
    fired: fired.map((each: unknown, index) => parseFired(each, `${where}.fired[${String(index)}]`)),
    ...(controls === undefined ? {} : { controls }),
    ...(pictures === undefined ? {} : { pictures }),
  };
}

/** Whole-deck pictures require valid semantic summary values; legacy count projections retain their existing wire contract. */
function validateWholeProjection(control: WireKey): void {
  const shows = control.shows;
  if (shows === null || !("projection" in shows)) return;
  const { glow, moves } = shows.projection;
  if (!Number.isFinite(glow) || (moves !== null && [moves.period, moves.duration].some((number) => number !== null && !Number.isFinite(number)))) throw new Error("Whole-deck projection values must be finite.");
  if (moves?.start !== undefined && moves.start !== null) {
    const start = new Date(moves.start);
    if (!Number.isFinite(start.getTime()) || start.toISOString() !== moves.start) throw new Error("Whole-deck projection motion requires a valid canonical date.");
  }
}

/** Every control shares the same closed public text/projection read shape. */
function parseControl(value: unknown, where: string): WireKey {
  if (!isPlainObject(value) || Object.keys(value).sort().join(",") !== "shows,texts") return malformed(where, "{ texts, shows }");
  return { texts: strings(value["texts"], `${where}.texts`), shows: parseShows(value["shows"], `${where}.shows`) };
}

/** Six dial summaries and the strip are an ordinary current read, with the same projection contract as keys. */
function parseControls(value: unknown): NonNullable<Snapshot["controls"]> {
  if (!isPlainObject(value) || Object.keys(value).sort().join(",") !== "dials,strip" || !Array.isArray(value["dials"]) || value["dials"].length !== 6) throw new Error("Malformed current surface reads.");
  return { dials: value["dials"].map((control: unknown, index) => parseControl(control, `dial ${String(index + 1)}`)), strip: parseControl(value["strip"], "strip") };
}

/** Complete raw drawing trees remain an explicit whole-deck evidence read, separate from ordinary summaries. */
function parsePictures(value: unknown): NonNullable<Snapshot["pictures"]> {
  if (!isPlainObject(value) || Object.keys(value).sort().join(",") !== "dials,keys,strip" || !Array.isArray(value["keys"]) || value["keys"].length !== PAGE.rows * PAGE.columns || !Array.isArray(value["dials"]) || value["dials"].length !== 6) throw new Error("Malformed whole-deck pictures.");
  return { keys: value["keys"].map((tree: unknown) => pictureEvidence(tree)), dials: value["dials"].map((tree: unknown) => pictureEvidence(tree)), strip: pictureEvidence(value["strip"]) };
}

/**
 * What `load` replied, read as untrusted: the sources, each a name, a shape
 * that is an object and, for a feed, how
 * many events it keeps.
 */
export function parseLoadReply(value: unknown): LoadReply {
  if (!isPlainObject(value) || Object.keys(value).join(",") !== "sources" || !Array.isArray(value["sources"])) {
    return malformed("load's reply", "{ sources }");
  }
  return {
    sources: value["sources"].map((each: unknown, index) => {
      const where = `load's reply.sources[${String(index)}]`;
      if (!isPlainObject(each) || typeof each["name"] !== "string") {
        return malformed(where, "{ name, shape, keep? }");
      }
      const keys = Object.keys(each).sort().join(",");
      if (keys !== "name,shape" && keys !== "keep,name,shape") {
        return malformed(where, "{ name, shape, keep? }");
      }
      const shape = each["shape"];
      if (!isPlainObject(shape)) {
        return malformed(`${where}.shape`, "an object");
      }
      return {
        name: each["name"],
        shape,
        ...(each["keep"] === undefined ? {} : { keep: wholeNumber(each["keep"], `${where}.keep`) }),
      };
    }),
  };
}

/** What `start` replied, read as untrusted. */
export function parseStartReply(value: unknown): StartReply {
  if (!isPlainObject(value) || Object.keys(value).sort().join(",") !== "deck,snapshot") {
    return malformed("start's reply", "{ deck, snapshot }");
  }
  return {
    deck: wholeNumber(value["deck"], "start's reply.deck"),
    snapshot: parseSnapshot(value["snapshot"], "start's reply.snapshot"),
  };
}
