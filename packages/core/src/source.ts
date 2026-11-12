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
   * The work this kept source has due, given what is kept: the moment, and
   * what the deck performs then. Left out, or returning `undefined`, nothing
   * is due. Pure: the deck calls it whenever the data changes (when it is
   * loaded, at each write and at each take-back), so what is due survives
   * whatever the data survives, a plugin restart, a push and a reinstall
   * included. Nothing else is kept. During a push, only the build that
   * holds the kept data performs its due work (see {@link DueWork.perform}).
   *
   * What it performs must change the kept data, by the expected change of
   * an action it returns, so that the work is no longer due. The deck
   * checks this as the work's runs are handed to the world, or at once
   * when it starts none, so work whose effects leave it due is logged then:
   * `<kept source>: what was due at <ISO moment> is still due after it was performed; it is performed again when the deck next starts`.
   * What a run's `write` or a follow-on effect changes comes after that
   * check, so work that ends only that way is logged the same way (see
   * {@link DueWork.perform}). A moment is performed at most once while the
   * deck runs. It remembers every attempted moment until it stops, even
   * when the clock moves and the data later restores that moment. Work
   * still owed after a failed run is performed again only when the deck
   * next starts, never on a cadence. The failed run's change is taken back
   * unless a later write to that kept source prevents the take-back. A
   * take-back is saved before the run counts as settled. With a later
   * write, the change stands and the failed moment is not retried; the
   * deck logs it as not performed, naming the source and moment, with
   * `<kept source> was written after <action>'s change; its change was not taken back.`
   * as the reason. Keep the fields used by `due` in a separate kept source
   * when a failed end must remain owed despite other writes. Work
   * found due at an attempted moment, when the log does not already say
   * why, is logged once:
   * `<kept source>: what is due at <ISO moment> was performed already; it is performed again when the deck next starts`.
   *
   * Work the deck finds already past is late: it is performed at once,
   * given the clock, and logged (see {@link DueWork.perform}). That is what
   * a restart, a push or a reinstall that spanned the moment comes to. A
   * jump of the clock, as when the Mac wakes from sleep, is the same: work
   * that falls due while the clock is moved is performed at the end of the
   * move, late by the length of the jump, even though an `after` on the way
   * resolves at its own moment. The deck asks again only after the open
   * work ends; if its change moved it on to a moment that has also passed,
   * that work is performed then, late. A recurring kept source that was
   * stopped for an hour catches up in this loop, each period logged late.
   *
   * One piece of this kept source's work is open at a time. Its periods
   * run in order, late or on time, whatever their action groups. It ends
   * once its runs settle, fail or are superseded, including runs from
   * their results and follow-ons. Nothing of a later period is performed
   * early: its changes, messages and page changes wait too. A long run
   * holds back this work's next period. An action that steps from what is
   * kept builds on the earlier period's completed change.
   *
   * A press of the group still supersedes every run of the work in that
   * group, as does another kept source's due work in that group. Each
   * superseded period is logged as not performed (see
   * {@link DueWork.perform}). Taking back their changes leaves the data
   * where the open period found it, unless the press itself changes it:
   * the work is then due at a moment the deck has performed, and is
   * performed again only when the deck next starts. A deck
   * that wants to skip missed periods works out the next moment from `now`,
   * the beat it is performed on, rather than from the moment that was due.
   *
   * When it starts, the deck finds a kept source's due work only if a
   * control reads that kept source, because it draws every control of every
   * page then. A kept source that no control reads is found only once a
   * press, a run or a fetch first uses it, so work it had due across a
   * restart is never performed, and nothing reports it. A deck's own
   * restart test shows the mistake: started with the kept data past its
   * moment, the deck fires nothing, even though a test that presses and
   * then advances passes. So the control that shows the timer reads the
   * kept source. Assert the fired actions before reading the source in
   * that test: a test read itself discovers the source and its due work.
   *
   * If `due` throws or gives an invalid moment, or anything else that is
   * not due work or `undefined`, the deck logs
   * `<kept source>: what is due could not be worked out: <why>` and treats
   * nothing as due until the data changes again; the load, write or
   * take-back that asked goes on as usual.
   *
   * Write its return type, `DueWork | undefined`, as the example does,
   * when its work is an action whose expected change writes this same kept
   * source, which is how work should end. The kept source and that action
   * then refer to each other through their types, and TypeScript cannot
   * infer either from the other: without the annotation, the compiler
   * reports that the kept source implicitly has type `any` (TS7022).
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
 * due: ({ endsAt, ended }): DueWork | undefined =>
 *   endsAt === undefined || ended === true
 *     ? undefined
 *     : { at: endsAt, perform: (now) => endFocus({ late: now.getTime() - endsAt.getTime() > 60_000 }) },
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
   * What the deck performs when it is due, as a press returns it. The deck
   * performs it on time while it runs, and at once when it finds the
   * moment already past: when it starts, after a push, or when the clock
   * jumped past it, as after the Mac slept. Such late work is performed,
   * once, and logged as its first run starts, or at once when it starts
   * none:
   * `<kept source>: what was due at <ISO moment> was performed late, at <ISO moment>`.
   *
   * The deck calls it on the object `due` returned, so due work made from
   * a class can read its own fields through `this`.
   *
   * The effects go through the same checks, in the same order, as a
   * press's, and its messages and page changes are performed at once.
   * Period ordering is given by {@link KeptSourceSpec.due}. Each run among
   * them starts once every change the work made to kept data has
   * been kept, and the kept source has been saved as it then stands, so
   * only the build of the deck that holds the kept data runs them, whether
   * the work follows the required expected-change ending or mistakenly ends
   * through a run's `write`. If a save fails, as it does for an old build after a push has
   * handed the kept data to its successor, none of the runs starts and
   * their changes are taken back; the deck logs
   * `<kept source>: what was due at <ISO moment> was not performed: <kept source> could not be kept: <why>`,
   * after `<kept source>: could not be kept: <why>` unless the log already
   * says so. Another run of its group that supersedes one of the work's
   * runs before it starts is logged in the same form, with
   * `<action> was superseded by another run of its group.` as the reason.
   * Either line is logged even when another run of the work reached the
   * world, and names the reason of the first run kept back. A run of the
   * work superseded after it reached the world has its change taken back
   * as a press's run does, and is logged in the same not-performed form
   * with that supersession reason. The work is then due at a moment the
   * deck has performed, unless another change moved it on. If `perform`
   * throws, or the deck refuses its effects as it refuses a press's, the
   * deck logs
   * `<kept source>: what was due at <ISO moment> was not performed: <why>`;
   * a change the work makes to kept data that throws, falls outside the
   * shape or targets kept data that could not be read is logged as a
   * press's is, `<action> was not performed: <kept source>: <why>` or
   * `<action> was not performed: <kept source> could not be read: <why>`.
   * It is also logged in the due-work not-performed form, with
   * `<kept source>: <why>` or `<kept source> could not be read: <why>` as
   * the reason, so the dropped period is accounted for as well as its action.
   * In each of these cases the deck does not perform that moment again
   * until it next starts. Period ordering is given by
   * {@link KeptSourceSpec.due}; no later period has changed the data while
   * this one is still open.
   *
   * Only a press that arrived before the run can make it stale, when its
   * write or take-back changes the due moment to another moment or none.
   * Due work's writes and take-backs never do, whether they belong to this
   * kept source or another. A later press, an unchanged moment and a press
   * made before a follow-on existed never make that run stale. This rule
   * identifies work only by its moment: a press that replaces it with
   * different work due at the same moment still lets the old run start.
   * Staleness is decided for each waiting or open run. A stale run is
   * logged in the not-performed form with `a press changed what was due`
   * as the reason.
   * If none of the work's runs reached the world, the deck forgets the
   * moment, so it performs the work again, messages and page changes
   * included, if the data makes it due at that moment once more. If an
   * earlier run of the work already reached the world, what it did stands:
   * the user sees that part of the work done, such as a chime played, and
   * not the rest, such as the timer marked ended, and the moment counts as
   * performed.
   *
   * End the work through the expected change of an action this returns.
   * That change is kept before the action's run starts. Successful work is
   * not performed twice for one moment. Stopping before it is done can
   * lose the one open period; later periods have not been performed or
   * changed the data. Make its effects safe to repeat: a failed run is
   * tried again at the next start when its change can be taken back, so a
   * chime that played before the failure may play twice. A later source
   * write preserves the change and prevents that retry; the failure is
   * logged as not performed with the source, moment and reason (see
   * {@link KeptSourceSpec.due}). Keep effects that must not repeat outside the
   * work or behind the action's `late` check. Work that ends only through a
   * run's `write`, or through a follow-on effect's expected change, is
   * logged as still due when its runs are handed to the world (see
   * {@link KeptSourceSpec.due}), and a push can have it performed twice:
   * when the old build lets go of the kept data while that run is in the
   * world, the run's write is not kept, and the build that now holds the
   * data finds the work still due and performs it again. The user then sees
   * the work twice, such as Do Not Disturb turned off twice or a chime
   * played twice.
   *
   * @param now - The deck clock as the deck performs it: `at` when on
   * time, the beat the clock is in when late, so the deck can leave out
   * what is wrong to do late. Work is late when it is performed on a later
   * beat than its own.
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
