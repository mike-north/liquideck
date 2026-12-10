/**
 * Sources: definitions of how data reaches a deck. Polled sources fetch on
 * their own cadence; feeds hold a connection that pushes reports; kept
 * sources hold what only the deck knows, which its actions write and the
 * world keeps across a restart.
 *
 * A source is a definition: it holds no data. A running deck holds what
 * each source last reported, so the same module run by two test decks gives
 * each its own. The runtime reaches a definition's fetch, cadence and
 * secrets through {@link sourceInternals}, which is not part of the
 * authoring API.
 *
 * The runtime knows a source by the object, never by its name. The name is
 * a label for the person reading the log and the deck's refusals, and the
 * author writes it. It is not inferred: the packed plugin is one bundle
 * with no source maps, so neither the export's name nor the defining line
 * reaches the running deck, and a source made in a function has no export.
 * A default taken from the stack, as `state` takes one, would label the
 * same source differently in a test and on the device.
 */
import { keptViolations, normalizeKept } from "./kept-data.js";
import { schemaFor, type ObjectSchema } from "./schema.js";
import { declareSecretNames } from "./secret-names.js";
import { SECRET_NAME, checkSecretNames, compileSource, type FetchContext, type SourceDefinition } from "./source-client.js";
import type { DataOf, DataShape } from "./shape.js";
import type { Effects, ExpectedChange, Feed, KeptSource, Source, Stamped } from "./types.js";

/** What the runtime needs of a polled source: the compiled definition, which carries the fetch, cadence and secrets. */
export interface PolledInternals {
  readonly kind: "polled";
  readonly definition: SourceDefinition<unknown>;
}

/** What the runtime needs of a feed. */
export interface FeedInternals {
  readonly kind: "feed";
  readonly keep: number;
  readonly secrets: readonly string[];
  connect(context: { emit(event: unknown): void; readonly signal: AbortSignal; readonly secrets: Readonly<Record<string, string>> }): Promise<void>;
}

/** What the runtime needs of a kept source: the kept source itself, its compiled shape and the data before anything was kept. */
export interface KeptInternals {
  readonly kind: "kept";
  /** The kept source these belong to, held as one so the runtime can hand it to the world without asserting its brand. */
  readonly source: KeptSource<unknown>;
  readonly schema: ObjectSchema;
  readonly initial: unknown;
  /** An undo slot belongs to its start and completion commands, never ordinary writes or patches. */
  readonly protected: boolean;
  /** Pure obligation selection from the currently held data. */
  readonly due: ((data: unknown) => DueWork | undefined) | undefined;
}

/** What the runtime knows of a source beyond the authoring API. */
export type SourceInternals = PolledInternals | FeedInternals | KeptInternals;

/** What an expected change carries for the runtime: its source and its change. */
export interface ExpectedChangeInternals {
  readonly source: Source<unknown>;
  readonly change: (data: unknown) => unknown;
}

const sources = new WeakMap<object, SourceInternals>();
const expectedChanges = new WeakMap<object, ExpectedChangeInternals>();

/**
 * The runtime's view of a source.
 *
 * @param source - A source made by `defineSource`, `defineFeed` or `defineKeptSource`.
 * @returns Its internals.
 * @throws TypeError for an object none of them made.
 */
export function sourceInternals(source: Source<unknown>): SourceInternals {
  const found = sources.get(source);
  if (found === undefined) throw new TypeError(`${JSON.stringify(source.name)} is not a source made by defineSource, defineFeed or defineKeptSource.`);
  return found;
}

/**
 * The runtime's view of an expected change.
 *
 * @param expected - An expected change made by `source.patch`.
 * @returns Its source and change.
 * @throws TypeError for an object no `patch` made.
 */
export function expectedChangeInternals(expected: ExpectedChange): ExpectedChangeInternals {
  const found = expectedChanges.get(expected);
  if (found === undefined) throw new TypeError(`An expected change for ${JSON.stringify(expected.source)} was not made by its source's patch.`);
  return found;
}

/** The authoring face of a source: its name, its shape, the names of its secrets and `patch`. */
function sourceFace<Data>(name: string, shape: DataShape, secrets: readonly string[], protectedSlot = false): Source<Data> {
  const source: Source<Data> = {
    name,
    shape,
    secrets: Object.freeze([...secrets]),
    patch(change) {
      if (protectedSlot) throw new TypeError(`${name} is a protected undo slot; it cannot be changed by expect.`);
      const expected: ExpectedChange = Object.freeze({ source: name });
      expectedChanges.set(expected, { source: source, change: change as (data: unknown) => unknown });
      return expected;
    },
  };
  return Object.freeze(source);
}

/**
 * A polled source as its author writes it, for {@link defineSource}.
 *
 * @typeParam Shape - The shape of the data, inferred from `shape` so that
 * `fetch` is checked against it.
 * @typeParam Secret - The names of the secrets the source declares,
 * inferred from `secrets` so that `fetch` can read only those.
 *
 * @public
 */
export interface SourceSpec<Shape extends DataShape, Secret extends string = never> {
  /** The source's name, as logs, refusals and an expected change's `source` show it. Unique within a deck: `mountDeck` refuses two sources, feeds or kept sources with one name. Names are case-sensitive. */
  readonly name: string;
  /** The shape of the data each fetch resolves to; data outside it is a failed fetch. */
  readonly shape: Shape;
  /**
   * How often the deck fetches, in milliseconds; a positive number. Left
   * out, every 30 000 ms (30 s), which suits counts and states a person
   * reads at a glance.
   */
  readonly cadenceMs?: number;
  /**
   * The names of the secrets the fetch needs, such as an API key. Each is 1
   * to 64 letters and digits, starting with a letter, and declared once.
   * Left out, the source needs none.
   */
  readonly secrets?: readonly Secret[];
  /**
   * Get the data once from the outside world. It may reject or throw: a
   * failure leaves the last data in place, marked stale. The live world
   * runs it only when every declared secret is stored.
   *
   * @param context - The secrets the source declares, by name, and `read`,
   * for kept data the fetch depends on.
   * @returns The data, as the shape describes it.
   */
  fetch(context: FetchContext<Secret>): Promise<DataOf<Shape>>;
}

/**
 * What a feed's `connect` is given.
 *
 * @typeParam Shape - The shape of one event, which `emit` is checked against.
 * @typeParam Secret - The names of the secrets the feed declares.
 *
 * @public
 */
export interface ConnectContext<Shape extends DataShape, Secret extends string = never> {
  /** Deliver one event; it is stamped on the deck clock when it arrives. An event outside the shape is dropped and logged. */
  readonly emit: (event: DataOf<Shape>) => void;
  /** Aborted when the deck no longer wants the connection: it stopped, or the device was replugged. */
  readonly signal: AbortSignal;
  /** The value of every secret the feed declares, by name; none is empty, because the deck does not connect while one is missing or stored empty. */
  readonly secrets: Readonly<Record<Secret, string>>;
}

/**
 * A feed as its author writes it, for {@link defineFeed}.
 *
 * @typeParam Shape - The shape of one event, inferred from `shape` so that
 * `emit` is checked against it.
 * @typeParam Secret - The names of the secrets the connection needs.
 *
 * @public
 */
export interface FeedSpec<Shape extends DataShape, Secret extends string = never> {
  /** The source's name, as logs, refusals and an expected change's `source` show it. Unique within a deck: `mountDeck` refuses two sources, feeds or kept sources with one name. Names are case-sensitive. */
  readonly name: string;
  /** The shape of one event; an event outside it is dropped and logged, and the events kept are unchanged. */
  readonly shape: Shape;
  /**
   * How many of the latest events the deck keeps, oldest dropped first; a
   * whole number, at least 1. The deck keeps them in memory only: they
   * survive a replug, and are lost at a push, a plugin restart and a
   * reinstall, when the feed starts again from its next event. Data that
   * must survive those is a kept source (`defineKeptSource`), which
   * survives a replug, a push, a restart and a reinstall.
   */
  readonly keep: number;
  /**
   * The names of the secrets the connection needs, such as an API key. Each
   * is 1 to 64 letters and digits, starting with a letter, and declared
   * once. Left out, it needs none.
   */
  readonly secrets?: readonly Secret[];
  /**
   * Open the connection and call `emit` for each event. Resolve when the
   * connection ends and reject when it fails; either way the deck connects
   * again, after 1 s, doubling to 60 s while it fails.
   *
   * @param context - `emit` for each event, the `signal` aborted when the
   * deck no longer wants the connection, and the declared secrets by name.
   * @returns A promise that settles when the connection ends.
   */
  connect(context: ConnectContext<Shape, Secret>): Promise<void>;
}

/**
 * Define a polled source: data the deck fetches on a cadence. A source is a
 * definition and holds no data; each running deck keeps what it last
 * fetched. The deck validates and keeps the same plain-data snapshot. As
 * with {@link defineFeed} events, records keep own enumerable string fields,
 * lists keep their items, and dates keep their timestamps as plain `Date`
 * values. The copy drops custom prototypes and methods, shared object
 * identity, non-enumerable record properties, symbol keys, extra list
 * properties, and `Date` subclasses and their extra properties.
 * The producer may reuse its result objects without changing accepted
 * reports. Unreadable data or data outside the shape, including a value
 * outside a `oneOf`, is a failed fetch.
 *
 * @example
 * ```ts
 * export const tasks = defineSource({
 *   name: "tasks",
 *   shape: { overdue: "integer" },
 *   cadenceMs: 60_000,
 *   fetch: async () => ({ overdue: await countOverdue() }),
 * });
 * ```
 *
 * @param spec - The source's name, shape, fetch, cadence and secrets.
 * @returns The source, for `view.data(source)` and an action's `expect`.
 * @throws RangeError for a cadence that is not positive, a secret's name
 * that is malformed or declared twice, or a malformed shape.
 *
 * @public
 */
export function defineSource<const Shape extends DataShape, const Secret extends string = never>(spec: SourceSpec<Shape, Secret>): Source<DataOf<Shape>> {
  const definition = compileSource({
    name: spec.name,
    shape: spec.shape,
    ...(spec.cadenceMs === undefined ? {} : { cadenceMs: spec.cadenceMs }),
    ...(spec.secrets === undefined ? {} : { secrets: spec.secrets }),
    fetch: (context) => spec.fetch(context),
  });
  const source = sourceFace<DataOf<Shape>>(spec.name, spec.shape, definition.secrets);
  sources.set(source, { kind: "polled", definition });
  return source;
}

/**
 * Define a feed: one pushed to (a WebSocket, a file watch) rather
 * than polled. Its data is the last `keep` events, oldest first, each
 * stamped with when it arrived on the deck clock and numbered.
 * Events use the same plain-data snapshot rules as {@link defineSource} reports.
 * The deck's own `at` and `seq` stamps then replace event fields with those
 * names, whatever the shape declares; see {@link Stamped}.
 *
 * - Before the first connection the data is `undefined`; connected with
 *   nothing yet it is `[]`.
 * - Stale means not connected now. The events already received stay.
 *
 * @example
 * ```ts
 * export const pushes = defineFeed({
 *   name: "pushes",
 *   shape: { title: "string" },
 *   keep: 20,
 *   connect: async ({ emit, signal }) => {
 *     const socket = new WebSocket("ws://localhost:8123/pushes");
 *     signal.addEventListener("abort", () => { socket.close(); });
 *     socket.addEventListener("message", (message) => { emit({ title: String(message.data) }); });
 *     await new Promise((resolve) => { socket.addEventListener("close", resolve); });
 *   },
 * });
 * ```
 *
 * @param spec - The source's name, event shape, how many events to keep,
 * how to connect, and the secrets the connection needs.
 * @returns The feed, for `view.data(feed)`, a test's `emit` and an
 * action's `expect`.
 * @throws RangeError when `keep` is not a whole number of at least 1, or a
 * secret's name is not 1 to 64 letters and digits starting with a letter,
 * or is declared twice.
 *
 * @public
 */
export function defineFeed<const Shape extends DataShape, const Secret extends string = never>(spec: FeedSpec<Shape, Secret>): Feed<DataOf<Shape>> {
  if (!Number.isInteger(spec.keep) || spec.keep < 1) {
    throw new RangeError(`Feed ${JSON.stringify(spec.name)} must keep at least one event; got ${String(spec.keep)}.`);
  }
  checkSecretNames(`Feed ${JSON.stringify(spec.name)}`, spec.secrets ?? []);
  declareSecretNames(spec.secrets ?? []);
  const source = sourceFace<readonly Stamped<DataOf<Shape>>[]>(spec.name, spec.shape, spec.secrets ?? []) as Feed<DataOf<Shape>>;
  sources.set(source, {
    kind: "feed",
    keep: spec.keep,
    secrets: spec.secrets ?? [],
    connect: (context) => spec.connect(context),
  });
  return source;
}

/**
 * A kept source as its author writes it, for {@link defineKeptSource}.
 *
 * @typeParam Shape - The shape of the data, inferred from `shape` so that
 * `initial`, an expected change and `write` are checked against it.
 *
 * @public
 */
export interface KeptSourceSpec<Shape extends DataShape> {
  /**
   * The kept source's name: 1 to 64 letters and digits, starting with a
   * letter. Unique within a deck among every source, feed and kept source:
   * `mountDeck` refuses two with one name. Names are case-sensitive, so
   * `focus` and `Focus` are two kept sources, each with its own data. It
   * also names the file the plugin keeps the data in, so renaming it, even
   * only its case, starts from `initial`.
   */
  readonly name: string;
  /**
   * The shape of the data. A write outside it is refused. Data kept by an
   * earlier version of the deck that no longer fits is set aside, and the
   * kept source starts from `initial`; the deck logs that it did, and why.
   * The plugin sets it aside beside the kept file, as
   * `<file name>.set-aside.json` (see {@link KeptSource}), at the first write, replacing an earlier one.
   */
  readonly shape: Shape;
  /**
   * The data before anything has been kept, and what the deck starts from
   * when what was kept no longer fits `shape`: a stopped timer, no level
   * saved. Kept data is plain data matching `shape`: plain objects with
   * enumerable string data fields, dense ordinary lists of plain objects,
   * strings, finite numbers, booleans and valid ordinary Dates without
   * attached fields; optional fields may be absent or undefined. Numeric
   * zero is held as positive zero, as JSON writes it. Integer fields must
   * hold whole numbers. Plain objects may be ordinary or have a null prototype.
   * Class instances, Array and Date subclasses, accessors and symbol keys
   * are refused before any conversion, including nested records and list items.
   * Proxy wrappers are unsupported: their traps run during checking and
   * storage, so the checked values cannot be guaranteed.
   * `defineKeptSource` throws a RangeError otherwise.
   */
  readonly initial: DataOf<Shape>;
  /**
   * Pure work owed by this data, or `undefined` for none. List this source
   * in {@link DeckSpec.dueSources}, including when no control reads it.
   * Loaded records may admit work late, after ordinary input and reactions.
   * An unsettled run or waiting press in a selected action's exclusive group,
   * or loading required data, delays admission without reserving input order.
   * `perform` is evaluated afresh when admission becomes possible.
   *
   * A source and scheduled millisecond identify one attempt in this mount.
   * Admission, terminal planning failure and an empty plan consume it;
   * waiting or an unavailable required read does not. Recovery makes a fresh
   * admission check eligible. A new mount derives work only from its loaded record,
   * so unchanged owed work can run again. There is no automatic retry or
   * exactly-once external completion. A due body may acknowledge successful
   * work with its own source's `write`; only a saved acknowledgement changes
   * what a restart owes. {@link RunContext.write} describes the non-reserving
   * waits, ordinary overtaking, cross-piece refusal and retirement-grace
   * limits. Body writes and expected changes may change this source,
   * ordinary kept data or another source in `dueSources`. That other
   * source's obligation treats the change as external: its moment is
   * compared once the changing operation's runs and writes settle, not a
   * follow-on still waiting to be admitted, and a pending set that
   * expects a change of a source another operation is still changing waits.
   * Ordinary failure take-back still works.
   *
   * Once a piece's runs settle, the moment this source then describes is
   * its next one. A future moment is scheduled. A piece begins at the later
   * of its moment and the settlement of the work before it, that piece's
   * begin plus the time any of its actions was running, or when it is
   * derived if nothing came before it, as at a mount; waiting behind other
   * work before its admission does not move its begin, though its `perform`
   * still receives the real clock as `now`. A moment already due when the
   * piece began is skipped for this mount with
   * `it was already due when the work before it began`. A moment that
   * elapsed while the piece was open is admitted at once, late. A piece
   * admitted that way carries no further late moment: one that elapses
   * behind it is skipped with `it elapsed while the work before it was catching up`.
   * The piece is open only while its own runs are, not while its saves are
   * in flight or a continuation waits behind other work. So a hold, any wait
   * of this source's work behind other work, a load or the clock, that ends
   * before the held piece's next-but-one moment leaves every outcome as it
   * would be with no hold. A longer hold runs one missed moment late and
   * skips the rest with the catching-up reason, so it never replays missed
   * moments. Each hold is judged on its own: a moment that elapsed between
   * two holds belongs to neither. A skipped moment stays in the record, so a later
   * mount can attempt it once. Derive a recurrence's next moment from the
   * run's `now`, and select every item reached at `now` to perform each
   * elapsed item of a list within one mount.
   * Retiring or stopping discards
   * unstarted reached work, but future descriptions produce no missed-work
   * diagnostic; the next mount derives them from its loaded record.
   *
   * While admitting due work, if `due` throws or returns a malformed description, the deck logs
   * `<source>: what is due could not be worked out: <why>` once per data
   * version and reason, and admits no work from that description. Later
   * data can correct it. A throwing `perform` or refused effects instead
   * logs a not-performed reason and consumes the source/moment's attempt.
   * These failures do not throw to the caller of `mountDeck`.
   * Retirement compares only already-begun work and adds no new planning-failure warning.
   *
   * Annotate the return `DueWork | undefined` when its actions expect this
   * source, to break the source/action inference cycle.
   *
   * @param data - Current kept data, including expected changes.
   * @returns The current obligation, or no work.
   *
   * @example
   * ```ts
   * const reminder = defineKeptSource({
   *   name: "reminder",
   *   shape: { "at?": "date" },
   *   initial: { at: undefined },
   *   due: ({ at }) => at === undefined ? undefined : {
   *     at,
   *     perform: now => now.getTime() - at.getTime() <= 1000
   *       ? showPage("rest") : undefined,
   *   },
   * });
   * const deck = defineDeck({
   *   device: STREAM_DECK_PLUS_XL,
   *   pages: [page("home", []), page("rest", [])],
   *   dueSources: [reminder],
   * });
   * ```
   */
  due?(data: DataOf<Shape>): DueWork | undefined;
}

/**
 * One kept source's obligation at one moment. It belongs to the data,
 * independently of any run that started it. Use separate sources for
 * independent obligations; this describes one moment, not timer history.
 *
 * @public
 */
export interface DueWork {
  /**
   * The moment the work is owed: a valid Date, compared at the beat at or
   * after it ({@link BEAT_MS}, 125 ms), unless made with {@link exact}.
   * An invalid Date prevents admission from this description and logs
   * `<source>: what is due could not be worked out: its moment is an invalid Date`
   * once per data version and reason; it does not throw from `mountDeck`.
   * Later data can supply a valid moment.
   */
  readonly at: Date;
  /**
   * Purely select effects using the current deck beat, including the endpoint
   * of a clock jump. May be called repeatedly while waiting; no selected set
   * is retained until its first admission. Returns effects without executing
   * them. This plans the obligation described by {@link KeptSourceSpec.due}.
   * `this` is the `DueWork` object returned by `due`.
   * Once begun, parts run once, in order. Exclusive actions in that set
   * supersede their earlier siblings as ordinary actions do. A press may
   * supersede due work; due work waits for external exclusive executions.
   * A valid empty result consumes this mount's attempt and logs once.
   *
   * @param now - Current beat at this admission check, possibly later than `at`.
   * @returns Actions, messages, page changes, or nothing.
   */
  perform(now: Date): Effects;
}

/**
 * Define a kept source: world data the deck keeps itself, because no app
 * holds it. Actions write it, and it survives a replug, a plugin restart, a
 * push and a reinstall; see {@link KeptSource} for what survives what, and
 * where the plugin keeps it.
 *
 * @example
 * ```ts
 * export const focus = defineKeptSource({
 *   name: "focus",
 *   shape: { "endsAt?": "date" },
 *   initial: { endsAt: undefined },
 * });
 * export const { startFocus } = defineActions({
 *   startFocus: action((_: { endsAt: Date }) => undefined, {
 *     expect: ({ endsAt }) => focus.patch(() => ({ endsAt })),
 *   }),
 * });
 * ```
 *
 * @param spec - Its name, shape, initial data and optional obligation.
 * @returns The kept source, for `view.data`, an action's `expect`, and a
 * run's or fetch's `read` and a run's `write`.
 * @throws RangeError for a malformed name or shape, or an `initial`
 * outside the shape.
 *
 * @public
 */
export function defineKeptSource<const Shape extends DataShape>(spec: KeptSourceSpec<Shape>): KeptSource<DataOf<Shape>> {
  return keptSource(spec);
}

/** The empty slot and its schema share ordinary kept-source ownership and loading. */
export function undoSource<const Shape extends DataShape>(name: string, shape: Shape): KeptSource<DataOf<{ readonly "pending?": { readonly id: "string"; readonly at: "date"; readonly data: Shape } }>> {
  return keptSource({ name, shape: { "pending?": { id: "string", at: "date", data: shape } }, initial: {} }, true);
}

/** Register a kept source with exactly one authority for changes to its value. */
function keptSource<const Shape extends DataShape>(spec: KeptSourceSpec<Shape>, protectedSlot = false): KeptSource<DataOf<Shape>> {
  if (!SECRET_NAME.test(spec.name)) {
    throw new RangeError(`A kept source is named ${JSON.stringify(spec.name)}; its name is 1 to 64 letters and digits, starting with a letter, such as "focus", because it also names the file the data is kept in.`);
  }
  const schema = schemaFor(spec.shape);
  const violations = keptViolations(schema, spec.initial);
  if (violations.length > 0) {
    throw new RangeError(`Kept source ${JSON.stringify(spec.name)} has an initial value outside its shape: ${violations.join("; ")}`);
  }
  const source = sourceFace<DataOf<Shape>>(spec.name, spec.shape, [], protectedSlot) as KeptSource<DataOf<Shape>>;
  sources.set(source, { kind: "kept", source, schema, initial: normalizeKept(spec.initial), protected: protectedSlot, due: spec.due === undefined ? undefined : data => spec.due?.(data as DataOf<Shape>) });
  return source;
}
