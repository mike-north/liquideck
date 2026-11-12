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
   * 1. One piece of work is open per kept source. Its runs, results and
   * follow-ons end before the deck asks what is due next. Nothing of a
   * later period happens early: its changes, messages and page changes
   * wait too. Due work never supersedes a run. It waits for an open run
   * in its exclusive group, whether that run belongs to a press or another
   * source. There is one waiting description per source; a later moment
   * replaces it. The wait is logged once:
   * `<kept source>: what was due at <ISO moment> is waiting for an open run of its exclusive group`.
   *
   * 2. Work is performed on time, or late when the deck finds the moment
   * already past: after a start, a push, or a clock jump. Due work passed
   * by a clock jump is performed at the end of the move. Late work is
   * logged when its first run starts, or at once if it starts none:
   * `<kept source>: what was due at <ISO moment> was performed late, at <ISO moment>`.
   * Recurring work catches up through the one-open-piece loop. To skip
   * missed periods, derive the next moment from `perform`'s `now`, passed
   * in its action's payload, rather than from the moment that was due.
   *
   * 3. Runs start only after their expected changes and the kept source
   * itself are saved, so only the build holding that data performs the
   * work during a push. A failed save keeps the runs from the world and
   * is logged as not performed:
   * `<kept source>: what was due at <ISO moment> was not performed: <kept source> could not be kept: <why>`.
   * End the work through an action's expected change, which must move the
   * moment on or remove it. The deck checks this when it hands the work's
   * initial runs to the world, or at once if it starts none. Ending only
   * through a run's write or a follow-on is too late for that check:
   * `<kept source>: what was due at <ISO moment> is still due after it was performed; it is performed again when the deck next starts`.
   *
   * 4. Within one running deck, work is never performed twice for one
   * moment. A failed end is logged once as not performed:
   * `<kept source>: what was due at <ISO moment> was not performed: <action> failed: <why>`.
   * Its change follows the ordinary failed-action rule, and any take-back
   * is saved before the run counts as settled. It is not retried while
   * the deck runs. A failed end is tried again at the next start because
   * its change was taken back; it is then performed late and logged late.
   * A run's own kept write stays kept under the ordinary rule, so work
   * ended by that write is no longer due and is not redone. A stop before
   * completion can lose the one open period; later periods have not been
   * prepared. The mounted deck remembers its attempted moments. Restoring
   * work at one it remembers, when no other report already explains it,
   * is logged once:
   * `<kept source>: what is due at <ISO moment> was performed already; it is performed again when the deck next starts`.
   *
   * 5. Only a press that arrived before the run can make a waiting or
   * open due run stale. Once its whole change is applied, compare the due
   * moment before and after: a different moment or none makes the run
   * stale, never an intermediate write or take-back. A later press, an
   * unchanged moment and a press made before a follow-on existed never
   * make that run stale. Due writes and take-backs never do. This rule
   * identifies work by its moment: different work due at the same moment
   * still lets the old run start. A stale run is logged as not performed:
   * `<kept source>: what was due at <ISO moment> was not performed: a press changed what was due`.
   * If no run reached the world, that moment is forgotten, so a press's
   * later take-back can make it eligible again. Work already performed
   * in the world stands even if another part was dropped. A press still
   * supersedes an open run of its exclusive group, logged in the same
   * not-performed form with `<action> was superseded by another run of its group.`
   * as the reason.
   *
   * Pure: `due(data)` describes work from the kept data, or gives
   * `undefined` when nothing is due. Nothing about the work is kept beyond
   * the data; it is worked out again each time. The deck calls it when
   * data loads, changes or is taken back. If it throws or returns an
   * invalid description, the deck treats nothing as due and logs
   * `<kept source>: what is due could not be worked out: <why>`.
   * A refused action is also reported in the usual action form and the
   * due-work not-performed form, naming its source and reason.
   *
   * At start the deck reads placed keys on every page, the dials and the strip layer.
   * Container content is read only while open on the page showing; it is
   * not part of the initial pass over placed controls. A source whose due
   * work must survive a restart is read by a placed key, dial or strip,
   * rather than only by container content. A deck's restart test starts
   * with data past its moment: assert the fired actions before reading
   * that source. A test read itself discovers the source and its due work,
   * and would hide a missing placed control.
   *
   * Write its return type, `DueWork | undefined`, when its action's
   * expected change writes this same source. Their types refer to one
   * another; the annotation resolves TypeScript's inference cycle, which
   * otherwise reports an implicit `any` (TS7022).
   *
   * @example
   * ```ts
   * export const focus = defineKeptSource({
   *   name: "focus",
   *   shape: { "endsAt?": "date", "ended?": "boolean" },
   *   initial: { endsAt: undefined, ended: undefined },
   *   due: ({ endsAt, ended }): DueWork | undefined =>
   *     endsAt === undefined || ended === true
   *       ? undefined
   *       : { at: endsAt, perform: (now) => endFocus({ late: now.getTime() - endsAt.getTime() > 60_000 }) },
   * });
   * ```
   *
   * @param data - What is kept.
   * @returns The work due, or `undefined` when none is.
   */
  due?(data: DataOf<Shape>): DueWork | undefined;
}

/**
 * Work a kept source has due: what the deck performs at a moment, because
 * of what it keeps. The focus timer's end turning Do Not Disturb off is
 * due work: the end time is kept, so the work is still due after a
 * restart. Returned by {@link KeptSourceSpec.due}.
 *
 * Due work is for an end that must happen even if the plugin stops first.
 * A wait whose end may be lost with the plugin, such as a flash's steps,
 * stays a run's `after`.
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
   * What the deck performs when the work is due, as a press returns it.
   * It is performed on time while the deck runs, or once, late, when the
   * deck finds the moment already past: at a start, after a push or after
   * a clock jump. Late work is logged:
   * `<kept source>: what was due at <ISO moment> was performed late, at <ISO moment>`.
   *
   * End the work through an action's expected change. A failed run is
   * not retried while the deck runs. A failed end is tried again at the
   * next start because its change was taken back. A run's own kept write
   * remains kept, so work it ended is no longer due. A failed run may
   * already have affected the world before failing. See
   * {@link KeptSourceSpec.due} for the rules.
   *
   * @param now - The deck clock when it describes the work: `at` when on
   * time, the beat the clock is in when late. Pass it in the action's
   * payload when that action chooses the next moment or omits late effects.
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
