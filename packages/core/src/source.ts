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
import { schemaFor, schemaViolations, type ObjectSchema } from "./schema.js";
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
  /** What it has due, given its data, from its spec's `due`; `undefined` when the spec has none, so nothing is ever due. */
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
function sourceFace<Data>(name: string, shape: DataShape, secrets: readonly string[]): Source<Data> {
  const source: Source<Data> = {
    name,
    shape,
    secrets: Object.freeze([...secrets]),
    patch(change) {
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
 * fetched. Data outside the shape is a failed fetch, including a value
 * outside a `oneOf`.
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
   * saved. It must fit `shape`, whole numbers in `integer` fields
   * included; `defineKeptSource` throws a RangeError otherwise.
   */
  readonly initial: DataOf<Shape>;
  /**
   * 1. Work is performed on time while the deck runs. `due(data)` names
   * a moment; reaching it calls `perform(now)` and performs its effects.
   * A clock jump past it performs the work at the end of the move. A
   * changed moment replaces the pending one before it arrives.
   *
   * 2. If an action, including a follow-on, would start in an exclusive
   * group with an open execution outside this work, the work is skipped:
   * `<kept source>: what was due at <ISO moment> was not performed: its exclusive group was busy`.
   * A moment missed because its group was busy is logged and never performed later.
   * This is a known limit of this version, to be addressed by a later design.
   * Only a later due moment can start another piece of this source's work.
   *
   * 3. Due work never supersedes or holds a run, press or write. A press
   * can supersede open due work in its exclusive group, with one report:
   * `<kept source>: what was due at <ISO moment> was not performed: <action> was superseded by another run of its group.`
   * That moment is not retried.
   *
   * 4. A failed end is logged once:
   * `<kept source>: what was due at <ISO moment> was not performed: <action> failed: <why>`.
   * Its change follows ordinary failed-action rollback, and the moment is
   * not retried. A run's own kept write remains kept under that rule. A
   * failed action may already have affected the world.
   *
   * 5. Work is never performed twice for one moment in a running deck,
   * including after data is restored. Move the moment forward or remove
   * it through an action's expected change when the work ends.
   *
   * 6. A moment already past when the deck starts is not performed or
   * discovered as work. Work owed across a restart is not performed in
   * this version. Reading a source does not recover its past moments.
   *
   * Pure: describe work from kept data, or return `undefined` for none.
   * The deck calls `due` when loaded data changes or is taken back. A
   * throw or invalid description makes nothing due and logs
   * `<kept source>: what is due could not be worked out: <why>`.
   * Work that throws or is refused is reported with the not-performed
   * form, including an action whose kept data could not be read.
   *
   * Annotate the return `DueWork | undefined` when the work's action
   * expects a change to this source: it resolves their inference cycle
   * (TS7022).
   *
   * @param data - What is kept.
   * @returns The next on-time opportunity, or `undefined` for none.
   */
  due?(data: DataOf<Shape>): DueWork | undefined;
}

/**
 * An on-time opportunity derived from kept data, returned by
 * {@link KeptSourceSpec.due}.
 *
 * 1. Reaching the pending moment while the deck runs performs the work.
 * A clock jump performs it at the end of the move. A changed moment
 * replaces the pending one before it arrives.
 *
 * 2. A busy exclusive group, including a follow-on's group, skips it:
 * `<kept source>: what was due at <ISO moment> was not performed: its exclusive group was busy`.
 * A moment missed because its group was busy is logged and never performed later.
 * This is a known limit of this version, to be addressed by a later design.
 * Only a later moment can schedule more work from this source.
 *
 * 3. Due work never holds or supersedes a run, press or write. A press
 * can supersede it, without retry:
 * `<kept source>: what was due at <ISO moment> was not performed: <action> was superseded by another run of its group.`
 *
 * 4. A failed end follows ordinary action rollback and is not retried:
 * `<kept source>: what was due at <ISO moment> was not performed: <action> failed: <why>`.
 * That line is logged once. A failed action may already have affected the world.
 *
 * 5. One moment is never performed twice while the deck runs.
 *
 * 6. A moment already past at startup is not performed or discovered as
 * work. Work owed across a restart is not performed in this version.
 *
 * @example
 * ```ts
 * export const hourlyCheck = defineKeptSource({
 *   name: "hourlyCheck",
 *   shape: { at: "date" },
 *   initial: { at: new Date("2026-11-02T18:00:00.000Z") },
 *   due: ({ at }): DueWork => ({ at, perform: (now) => recordCheck(now) }),
 * });
 *
 * const { recordCheck } = defineActions({
 *   recordCheck: action<Date>(() => undefined, {
 *     expect: (now) => hourlyCheck.patch(() => ({ at: new Date(now.getTime() + 60 * 60_000) })),
 *   }),
 * });
 * ```
 *
 * @public
 */
export interface DueWork {
  /**
   * When it is due, snapped to the beat at or after it unless made with
   * {@link exact}. An invalid `Date` makes nothing due, and the deck logs
   * `<kept source>: what is due could not be worked out: its moment is an invalid Date`.
   */
  readonly at: Date;
  /**
   * What the deck performs when its clock reaches the pending moment, as
   * a press returns it. A clock jump performs it at the move's endpoint.
   * Return an action whose expected change removes or advances the moment.
   * Busy groups, supersession and failure lose this opportunity, with a
   * not-performed report; it is not retried. See {@link KeptSourceSpec.due}.
   *
   * @param now - The deck clock, read on the beat, when work is described.
   * Pass it in an action payload if that action chooses the next moment.
   * @returns What to perform: one effect, a list, or nothing.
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
 * @param spec - Its name, shape and initial data, and the work it has due.
 * @returns The kept source, for `view.data`, an action's `expect`, and a
 * run's or fetch's `read` and a run's `write`.
 * @throws RangeError for a malformed name or shape, or an `initial`
 * outside the shape.
 *
 * @public
 */
export function defineKeptSource<const Shape extends DataShape>(spec: KeptSourceSpec<Shape>): KeptSource<DataOf<Shape>> {
  if (!SECRET_NAME.test(spec.name)) {
    throw new RangeError(`A kept source is named ${JSON.stringify(spec.name)}; its name is 1 to 64 letters and digits, starting with a letter, such as "focus", because it also names the file the data is kept in.`);
  }
  const schema = schemaFor(spec.shape);
  const violations = schemaViolations(schema, spec.initial);
  if (violations.length > 0) {
    throw new RangeError(`Kept source ${JSON.stringify(spec.name)} has an initial value outside its shape: ${violations.join("; ")}`);
  }
  const source = sourceFace<DataOf<Shape>>(spec.name, spec.shape, []) as KeptSource<DataOf<Shape>>;
  sources.set(source, { kind: "kept", source, schema, initial: spec.initial, due: spec.due === undefined ? undefined : (data: unknown) => spec.due?.(data as DataOf<Shape>) });
  return source;
}
