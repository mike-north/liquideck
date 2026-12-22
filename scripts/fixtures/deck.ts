/**
 * A user project's deck, loaded to be driven on its own test deck.
 *
 * A runner never reads a project's code to judge it: it bundles the
 * project's `src/deck.ts` with every module under `src/`, imports the bundle,
 * and starts the deck headless with the project's own `startDeck` (from
 * `@liquideck/testing`), so the framework that runs is the one the
 * project installed. The test deck serves data only when told to, records
 * every action and runs none, so nothing real is touched. This module is the
 * shape of what is loaded ({@link LoadedDeck}) and how a look and an action
 * are written as JSON; loading is `./load-deck.ts`'s, since loading runs the
 * project's code in the process that loads it.
 *
 * What a key shows is a drawing tree, too detailed to compare whole, so a
 * runner compares it through the drawing side's projection (`projectTree`),
 * the one a project's own tests assert through: its texts, its main colour,
 * its glow and whether it moves, written as plain JSON
 * ({@link ProjectionJson}). The projection's `textOpacity` is left out, because
 * neither a reader's prediction nor a scenario's expected look states it.
 *
 * The recorded scenarios (`./checks.ts`) and the evals (`../evals/`) both
 * drive a deck through this module.
 */
import { isRecord } from "./scenario.ts";
import type { SourceInspection } from "./source-inspection.ts";

/** The local time every runner starts a deck at, as the project's own tests start theirs: a Monday morning. */
export const DECK_AT = "2026-11-02T10:40";

/** The rows and columns of a page on the Stream Deck + XL. */
export const PAGE = { rows: 4, columns: 9 } as const;

/** A shape of a source's data, as `defineSource` takes it. */
export type Shape = Readonly<Record<string, unknown>>;

/**
 * A source as the runtime makes it: its name, and the shape it was
 * defined with. Private stand-ins/wire metadata may also carry `keep`;
 * actual public Source/Feed faces hide it. Whole-deck admission verifies
 * kind/retention through public recording readings instead of inferring a
 * real source is polled from an absent property.
 */
export interface RuntimeSource {
  readonly name: string;
  readonly shape: Shape;
  readonly keep?: number;
  patch(change: (data: never) => unknown): unknown;
}

/** Whether a source is polled, so its data is one record of its shape, which a probe can be written into. */
export function isPolled(source: RuntimeSource): boolean {
  return source.keep === undefined;
}

/** An action the test deck recorded. */
export interface RuntimeFired {
  readonly action: string;
  readonly payload?: unknown;
}

/** A key on the test deck. */
export interface RuntimeKey {
  readonly shows: unknown;
  readonly texts: readonly string[];
  tap(): Promise<void>;
  hold(): Promise<void>;
}

/** A rendered control; its tree retains every drawing layer. */
export interface RuntimeShown {
  readonly shows: unknown;
  readonly texts: readonly string[];
}

/** The public dial gestures used by the private whole-deck observer. */
export interface RuntimeDial extends RuntimeShown {
  press(): Promise<void>;
  hold(): Promise<void>;
  turn(ticks: number): Promise<void>;
}

/** The test deck, as far as a runner drives it (`startDeck` from `@liquideck/testing`). */
export interface RuntimeTestDeck {
  readonly page: string;
  /** Whole-deck observer capabilities are optional for existing count-only stand-ins. */
  disconnect?(feed: RuntimeSource): Promise<void>;
  advance?(ms: number): Promise<void>;
  flipTo?(page: string): Promise<void>;
  dial?(number: number): RuntimeDial;
  readonly strip?: RuntimeShown;
  failRun?(action: { readonly actionName: string }, message: string): Promise<void>;
  /** A separate read captures raw drawing evidence only on a whole-deck-capable transport; ordinary count replies retain their projection contract. */
  evidence?(): Promise<unknown>;

  key(row: number, column: number): RuntimeKey;
  readonly fired: readonly RuntimeFired[];
  /** Public runtime source/action failure and recovery diagnostics, retained as observations rather than inferred from requests. */
  readonly logged?: readonly string[];
  serve(source: RuntimeSource, data: unknown): Promise<void>;
  fail(source: RuntimeSource, message: string): Promise<void>;
  /** A feed pushes an event, which the deck receives over the feed's connection. */
  emit(feed: RuntimeSource, event: unknown): Promise<void>;
  /** The device was replugged: the deck fetches every polled source now, so it sees what was served or failed since its last fetch. */
  replug(): Promise<void>;
}

/** What the project's bundle exports. */
export interface LoadedDeck {
  /** The project's deck, `src/deck.ts`'s default export. */
  readonly deck: unknown;
  /** Every source the project's modules export, each once. */
  readonly sources: readonly RuntimeSource[];
  /** The project's `startDeck`. */
  startDeck(deck: unknown, options: { readonly at: string }): Promise<RuntimeTestDeck>;
  /** The project's `projectTree`. */
  projectTree(tree: unknown): unknown;
  /** Private mapping admission composes public startDeck/data/emit, without executing fetch/action bodies. */
  inspectSource?(source: RuntimeSource, keep: number | null, event: unknown): Promise<SourceInspection>;
}

/** Whether a value is a source the runtime made: a name, a shape and `patch`. */
export function isRuntimeSource(value: unknown): value is RuntimeSource {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const { name, shape, patch } = value as Record<string, unknown>;
  return typeof name === "string" && typeof patch === "function" && typeof shape === "object" && shape !== null && !Array.isArray(shape);
}

// ---------------------------------------------------------------- the projection, as JSON

/**
 * A key's look as the reader predicts it and the runner compares it: four
 * fields of the drawing side's projection (`projectTree`) written as plain
 * JSON. Its `textOpacity` is not among them.
 *
 * - `texts`: the text of every `text` element, in document order.
 * - `color`: the first paint that is not black, `none` or a gradient, or
 *   `null` when there is none.
 * - `glow`: the halo's opacity times its ancestors', 0 with no halo,
 *   rounded to two places so a product of opacities compares exactly.
 * - `moves`: the outermost animation's `period`, `start` (an ISO date) and
 *   `duration` as declared, each `null` when not declared; or `null` when
 *   nothing moves.
 */
export interface ProjectionJson {
  readonly texts: readonly string[];
  readonly color: string | null;
  readonly glow: number;
  readonly moves: { readonly period: number | null; readonly start: string | null; readonly duration: number | null } | null;
}

/** A number of the projection, or `null` when it is not one. */
function numberOrNull(value: unknown): number | null {
  return typeof value === "number" ? value : null;
}

/**
 * Write a projection the runtime returned as {@link ProjectionJson}.
 *
 * @throws Error when the value is not a projection.
 */
export function projectionJson(projection: unknown): ProjectionJson {
  if (!isRecord(projection) || !Array.isArray(projection["texts"]) || typeof projection["glow"] !== "number") {
    throw new Error(`projectTree returned ${JSON.stringify(projection)}, which is not a projection.`);
  }
  const { texts, color, glow, moves } = projection;
  const start = isRecord(moves) ? moves["start"] : undefined;
  return {
    texts: texts.map(String),
    color: typeof color === "string" ? color : null,
    glow: Math.round(glow * 100) / 100,
    moves: isRecord(moves)
      ? {
          period: numberOrNull(moves["period"]),
          start: start instanceof Date ? start.toISOString() : typeof start === "string" ? start : null,
          duration: numberOrNull(moves["duration"]),
        }
      : null,
  };
}

/**
 * A source's data as JSON writes it, so recorded data compares with written
 * data: dates as ISO strings, nothing undefined. A date stays readable as
 * one because the source's published schema says which fields are dates
 * (`"date"` is published as an RFC 3339 date-time string). An action's
 * payload has no such schema, so it is written by {@link firedJson}.
 */
export function asJson(value: unknown): unknown {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

/**
 * An action the deck fired, as JSON, so a recorded action compares with one
 * a scenario or a reader wrote. As {@link asJson}, but a `Date` anywhere in
 * the payload is written `{ "$date": "<ISO 8601 in UTC>" }` (MongoDB's
 * relaxed Extended JSON), or `{ "$date": null }` when it names no moment:
 * a payload has no schema saying which strings are dates, so without the
 * tag a fired `Date` would read as the string of the same moment. Already
 * JSON, as a written action is, it comes back as it is.
 */
export function firedJson(fired: RuntimeFired): RuntimeFired {
  return JSON.parse(
    JSON.stringify(fired, function (this: unknown, key: string, written: unknown) {
      // JSON.stringify hands the replacer a Date already turned into its string by toJSON, so the original is read from its holder.
      const original = (this as Record<string, unknown>)[key];
      return original instanceof Date ? { $date: Number.isNaN(original.getTime()) ? null : original.toISOString() } : written;
    }),
  ) as RuntimeFired;
}
