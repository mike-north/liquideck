/**
 * The words every part of the model shares: what a press makes (`Do`), what a
 * source and its expected changes are, what a source emits and logs, and
 * what a view reads (`View`, `Reading`, `StateRef`).
 *
 * Types only, and a leaf but for the drawing tree's types: the drawing half
 * imports `View` from here for the style's `look`, so this module must not
 * import the runtime or the drawing half's code.
 */
import type { DataShape } from "./shape.js";

/**
 * One delivery of data from a source.
 *
 * @typeParam Data - The type of the data, as the source's shape describes it.
 */
export interface DataEvent<Data> {
  /** Discriminates a data event from a failure. */
  readonly type: "data";
  /** The data, conforming to the source's schema. */
  readonly data: Data;
}

/**
 * The one error shape: a refresh that produced no data.
 *
 * A failure is a value, not an exception. It reaches subscribers the same way
 * data does, so whatever is downstream can show that its last data is stale
 * rather than crash or show a zero it never received. The event is plain
 * JSON-serialisable data, so a scenario can record one; the thrown value
 * itself goes to the log, not here.
 */
export interface FailureEvent {
  /** Discriminates a failure from a data event. */
  readonly type: "failure";
  /** Why there is no data, for a log or a person: the error's own message. */
  readonly message: string;
  /**
   * The secret the fetch could not run without, when that is why: one the
   * source declares that is not stored, or is stored empty. Absent for any
   * other failure, a store that could not be read among them.
   */
  readonly missingSecret?: MissingSecret;
}

/**
 * Everything a source emits: data, or a failure. Every refresh produces
 * exactly one of these.
 *
 * @typeParam Data - The type of the data, as the source's shape describes it.
 */
export type SourceEvent<Data> = DataEvent<Data> | FailureEvent;

/**
 * One line of a source's log: which source, what it emitted, and for a
 * failure, what was thrown or which violations were found.
 *
 * The event is the same value subscribers received, so the log and the deck
 * never disagree about what happened.
 */
export interface SourceLogEntry {
  /** The name of the source. */
  readonly source: string;
  /** The event the refresh produced. */
  readonly event: SourceEvent<unknown>;
  /**
   * For a failure, the reason as the runtime saw it: the value the fetch
   * threw, or the list of schema violations in the data. Absent for data.
   */
  readonly cause?: unknown;
}

/**
 * Something to perform: an action with its payload, a message to UI state,
 * or a page to show. Making one runs nothing. Opaque: only an action, a
 * state's message or `showPage` makes one, and a press returns it for the
 * deck to perform.
 *
 * @public
 */
export interface Do {
  /** Tells a `Do` from other values. */
  readonly kind: "do";
}

/**
 * What a press does: nothing, a thing to do, or several in order.
 *
 * @public
 */
export type Effects = Do | readonly Do[] | undefined;

/**
 * The {@link Do} an action call makes. Performing it starts a run of the
 * action. `whenWorked` gives it a follow-on and returns a new `Do`; this one
 * is unchanged. The follow-on holds effects the deck performs once that run
 * has worked, and drops in every other case.
 *
 * @public
 */
export interface ActionDo extends Do {
  /**
   * The same action with a follow-on: effects performed once its run has
   * worked, right after what the run resolves to. They wait for the run,
   * where the later items of a list start at once, and they wait however
   * long the run takes. They wait for the run to work, not for what the run
   * resolves to: when that is refused, or a message in it throws, the
   * follow-on is still performed. A follow-on is dropped when the run fails, when the
   * run is superseded in an exclusive group, when the deck stops first, and
   * when the press that holds it is refused, since the run never starts, or
   * when it is not performed because kept data it changes could not be read,
   * or its change to that data throws or falls outside the shape. It
   * may hold anything a press may: messages, `showPage`, and actions, each of
   * which starts a run of its own once this one has worked.
   *
   * It is checked with the press that holds it, at any depth, for the pages
   * it shows and the action names it fires. A bad follow-on refuses the whole
   * press before any run starts, and leaves nothing behind: no run starts, no
   * exclusive run is superseded, and none of the press's action names is
   * claimed. A press that is a value on a placed key, dial or strip layer is
   * checked at mount; one that is a function, or a value in a container's
   * content, is checked when it is pressed. Once the run has worked, the
   * follow-on is admitted on its own, after what the run resolves to: its
   * actions' `expect` is worked out and its action names are claimed then,
   * so a different action the deck came to fire under one of those names
   * since the press, what the run resolved to included, refuses it. A
   * refusal there, or a message handler or `expires` that throws, is logged
   * as `the follow-on of <action>: <why>` and never drops what the run
   * resolved to. An action in the follow-on whose change to kept data cannot
   * be made is logged as a press's is,
   * `<action> was not performed: <kept source>: <why>`, naming that action,
   * and the rest of the follow-on goes on. Like a press's, its run may first
   * wait for that data to load. A follow-on's actions appear in a test's `fired` once this
   * run has worked, after this action.
   *
   * @example
   * ```ts
   * // src/keys/meeting.tsx: the mode ends once leaving has worked, and
   * // stays when the app refuses. The source knows nothing of the mode.
   * hold: leaveMeeting({ app }).whenWorked(meeting.end(id)),
   * ```
   *
   * @param effects - The follow-on: one effect, a list in order, or nothing.
   * `undefined`, as `session && effect` gives for a `session` that may be
   * `undefined`, is nothing, as in a press.
   * @returns A `Do` that performs the action and, once its run has worked,
   * the follow-on. It has no `whenWorked` of its own: a follow-on is given once.
   * @throws TypeError when an effect is a value that no action, UI state
   * message or `showPage` made.
   */
  readonly whenWorked: (effects: Effects) => Do;
}

/**
 * The data a source delivers: what {@link Reading.value} holds once the
 * source has reported (it is `undefined` before that), and what the change
 * given to {@link Source.patch} takes and returns. For a {@link Feed} it is
 * the feed's last `keep` events, oldest first, each {@link Stamped} with when
 * it arrived and its number. For a union of sources it is the union of their
 * data. Use it to type a fixture, the data a test serves a polled source, or
 * a function over a source's data, from the source the project already
 * defines, without restating its shape. A test never serves a feed's data; it
 * emits the feed's events one at a time. To name the data a shape describes,
 * use {@link DataOf}.
 *
 * @example
 * ```ts
 * const overdue = defineSource({
 *   name: "overdue",
 *   shape: { count: "integer" },
 *   fetch: () => Promise.resolve({ count: 3 }),
 * });
 *
 * // { readonly count: number }
 * type Overdue = SourceData<typeof overdue>;
 *
 * const arrivals = defineFeed({
 *   name: "arrivals",
 *   shape: { id: "string" },
 *   keep: 10,
 *   connect: () => Promise.resolve(),
 * });
 *
 * // readonly Stamped<{ readonly id: string }>[]
 * type Arrivals = SourceData<typeof arrivals>;
 * ```
 *
 * @typeParam Definition - The source or feed, as `typeof` the value `defineSource` or `defineFeed` returned.
 *
 * @public
 */
export type SourceData<Definition extends Source<unknown>> = Definition extends Source<infer Data> ? Data : never;

/**
 * What an action expects a source's data to become, made by `source.patch`
 * for `ActionOptions.expect`. The deck shows it until the world reports
 * again.
 *
 * @public
 */
export interface ExpectedChange {
  /** The name of the source whose data it changes. */
  readonly source: string;
}

/**
 * Where a deck's data comes from, made by `defineSource` (polled on a
 * cadence), `defineFeed` (pushed to the deck) or `defineKeptSource` (kept
 * by the deck itself, see {@link KeptSource}). A source is a definition
 * and holds no data: a running deck holds what each source last reported,
 * and a control reads it with `view.data(source)`. An action names the
 * change it expects to a source's data with `source.patch`.
 *
 * Reads and expected-change functions share the data the deck holds. Treat
 * that data, including nested objects, lists and dates, as read-only. An
 * expected-change function returns a new value when it changes the data.
 *
 * @typeParam Data - The data the source delivers.
 *
 * @public
 */
export interface Source<Data> {
  /** The source's name, as it appears in logs. Unique within a deck: `mountDeck` refuses two sources, feeds or kept sources with one name. Names are case-sensitive. */
  readonly name: string;
  /** The shape of its data, exactly as the source was defined with it, for tools that make data. */
  readonly shape: DataShape;
  /**
   * The names of the secrets the source declares, in the order declared;
   * empty when it needs none. Names only: a source never holds a secret's
   * value. Each name is 1 to 64 letters and digits starting with a letter,
   * and appears once, because `defineSource` and `defineFeed` throw a
   * RangeError for anything else. A world that stands in for the live one, such as the test deck,
   * reads it to refuse with a {@link MissingSecretError} when one is not
   * stored. The live world never reads it: it asks its secret store for
   * the same names.
   */
  readonly secrets: readonly string[];
  /**
   * What an action expects this source's data to become. While the action
   * runs and until the first report fetched after it finished, every view
   * reads the data with the change laid over it; if the action fails, the
   * change is dropped and the view reads what the world said.
   *
   * The input and its nested values must stay unchanged; return a new value
   * instead of mutating the reported data.
   *
   * @param change - The data as it is in, the data expected out; pure.
   * @returns The expected change, for an action's `expect`; on its own it
   * changes nothing.
   */
  patch(change: (data: Data) => Data): ExpectedChange;
  /** Carries the data's type; never set. */
  readonly __data?: Data;
}

/**
 * One event as a view reads it: as emitted, plus the deck's stamp: `at`,
 * when it arrived on the deck clock (snapped to the beat), and `seq`, its
 * number from 1 per source. The stamp replaces an event field of the same
 * name, so a feed's shape should not use `at` or `seq`.
 *
 * @public
 */
export type Stamped<Event> = Event & { readonly at: Date; readonly seq: number };

/**
 * A source that is pushed to rather than polled. Its data is the last
 * `keep` events, oldest first. Those events are held in memory only: a
 * replug keeps them, but a push, a plugin restart or a reinstall loses
 * them, and the deck starts again from the next event. Data that must
 * survive those is a {@link KeptSource}.
 *
 * @public
 */
export interface Feed<Event> extends Source<readonly Stamped<Event>[]> {
  /** Carries the event's type; never set. */
  readonly __event?: Event;
}

declare const keptBrand: unique symbol;

/**
 * World data the deck keeps itself, because no app holds it: when a timer
 * ends, which process is the deck's, a level to restore. Made by
 * `defineKeptSource`. A key reads it with `view.data` like any source. Only
 * actions change it: an action's expected change (`patch`) is written at
 * the press, and a run writes with its context's `write`. It is never
 * fetched, so it has no cadence and no secrets. It is stale only when what
 * the deck holds may not be what is kept: it could not be read, or the
 * last save failed.
 *
 * What survives what: it survives a replug, a plugin restart, a push and a
 * reinstall, unlike a {@link Feed}'s kept events, which a push, a restart
 * or a reinstall loses. The runs that were writing it do not survive a restart.
 * A source can describe what its data owes through `KeptSourceSpec.due`;
 * `DeckSpec.dueSources` loads those sources at mount, even without a reader.
 * A new mount can perform a loaded obligation late; attempt memory does not
 * transfer between mounts.
 *
 * The plugin keeps each in
 * `~/.local/state/liquideck-kept/<profile name>/<file name>.json`, where
 * `<file name>` is the name with each capital letter written as `_` and the
 * letter in lower case, so names that differ only by case keep separate
 * files on a volume that ignores case: `focus` is kept in `focus.json`,
 * `Focus` in `_focus.json` and `micLevel` in `mic_level.json`. The file
 * holds the data as JSON
 * with dates as ISO strings and an undefined optional field left out,
 * replaced whole on each save. The plugin escapes profile names to keep
 * exact names distinct on a disk that ignores case. A deck packed as
 * `@me/deck` keeps `focus` in
 * `~/.local/state/liquideck-kept/~_0040me_002fdeck/focus.json`. The folder is
 * keyed by the deck's profile name, so a renamed profile starts again from
 * `initial`. Saves under the previous profile name remain on disk. Other
 * tools may read the file. The deck reads it at mount when listed in
 * `dueSources`, otherwise when the kept source is first read after the
 * plugin starts or a push is accepted, and again only while it could not be
 * read. It never watches the file, so once the data has loaded, the deck's
 * next save overwrites an outside edit. At a push the new build reads the
 * file once the old build has let go of it, so a push shows loading
 * briefly: keys that read the kept source show no value yet, and a press
 * that changes it waits until it has loaded. The test deck and the browser
 * simulator keep it in memory.
 *
 * @example
 * ```ts
 * export const focus = defineKeptSource({
 *   name: "focus",
 *   shape: { "endsAt?": "date", "pausedLeftMs?": "integer" },
 *   initial: { endsAt: undefined, pausedLeftMs: undefined },
 * });
 * // A key: read: (view) => view.data(focus).value?.endsAt
 * ```
 *
 * @typeParam Data - The data kept.
 *
 * @public
 */
export interface KeptSource<Data> extends Source<Data> {
  /**
   * What an action changes this kept source to. The deck writes the change
   * when it performs the action, at the press, before the run starts. It
   * takes the change back if the run fails or is superseded in an exclusive
   * group before the run has written this kept source itself. Each
   * top-level field whose value changed at the press is
   * restored to its value before the press only if its current value deeply
   * equals what the press wrote. Unchanged fields and fields now holding
   * another value stay as they are. Nested objects are compared and restored
   * whole, without merging; dates compare by time and arrays by elements.
   * A later write of an equal value still allows restoration. The deck sees
   * values, not which fields a change intended to set: even an unrelated
   * patch can carry forward the same value. An earlier failed `end` can
   * therefore restore `ended: false` after a second `end` worked. If
   * ungrouped runs set the same field to different values and fail in press
   * order, a failed run’s value can remain. Kept data is never fetched again
   * to correct this. Put actions writing the same
   * field in one exclusive group when a later press should replace the
   * earlier run, including repeated `end` or different actions such as `end`
   * and `finish`. The next group press aborts the earlier run and takes its
   * press back before writing its own change. Keep unrelated actions, such
   * as `annotate` changing `extra`, outside that group.
   *
   * Kept records, including nested records and list items, must be ordinary
   * or null-prototype objects with enumerable string data fields. Lists
   * are dense and use the built-in Array prototype; Dates use the built-in
   * Date prototype without attached fields. Class instances, accessors,
   * symbol keys and list holes are refused before conversion.
   * Frozen data fields are allowed. Date fields remain Dates. Numeric zero
   * is held as positive zero, as JSON writes it. Proxy wrappers are
   * unsupported: their traps run during checking and storage, so the
   * checked values cannot be guaranteed.
   * Until the run works, fails, is superseded or writes this source,
   * readings are `expected`. Nothing is taken back when the deck stops.
   *
   * @example
   * ```ts
   * export const { pauseFocus } = defineActions({
   *   pauseFocus: action((_left: number) => undefined, {
   *     expect: (left) => focus.patch(() => ({ endsAt: undefined, pausedLeftMs: left })),
   *   }),
   * });
   * ```
   *
   * If `change` throws or returns data outside the shape or plain-data
   * rule, the press is not
   * performed: nothing is kept, no run starts, and the deck logs
   * `<action> was not performed: <kept source>: <why>`.
   *
   * @param change - The kept data in, the kept data out; pure.
   * @returns The expected change, for an action's `expect`.
   */
  patch(change: (data: Data) => Data): ExpectedChange;
  /** Carries the kept data's type and brands a kept source as made by `defineKeptSource`, so a polled source or feed is not one; never set. */
  readonly [keptBrand]: Data;
}

/**
 * A secret that a source, feed or action group declares and the secret
 * store does not hold, or holds empty: its name and how a person stores it,
 * as a reading or a {@link MissingSecretError} reports it. Never its
 * value, which the deck does not have.
 *
 * @public
 */
export interface MissingSecret {
  /** The secret's name, as a source, feed or action group declares it: `goveeApiKey`. */
  readonly name: string;
  /**
   * How a person stores it: one sentence, such as the command to pipe it
   * into. The live world takes it from the secret store's
   * {@link SecretStore.howToStore}, which promises it never contains a
   * value; a world that stands in for the live one, such as the test deck,
   * gives its own sentence, which must contain none either.
   */
  readonly howToStore: string;
}

/**
 * What a view last heard from a source: the data (undefined before the
 * first), whether it is stale, whether an expected change is laid over it,
 * and which secret is missing when that is why it is stale.
 *
 * @public
 */
export interface Reading<Data> {
  /**
   * The data, with every open expected change laid over it in the order the
   * effects were performed. For a kept source, `undefined` until what is
   * kept has loaded (and while it cannot be read), then what is kept, its
   * `initial` when nothing is; a press's change is already kept in it
   * rather than laid over it.
   */
  readonly value: Data | undefined;
  /**
   * The last refresh failed, or a feed is not connected. If the first fetch
   * fails, `value` is still `undefined` and `stale` is `true`; having no
   * value does not imply that the source is healthy. While the first fetch
   * is pending, `stale` is `false`. A kept source is stale only when it
   * could not be read, or the last save of what it holds failed.
   */
  readonly stale: boolean;
  /**
   * An expected change is laid over the data: an action performed, by a
   * press or by `perform`, said what it will change, and no report fetched
   * after the action finished has replaced it yet. For a kept source, the
   * change is already kept, and could still be taken back: its run has not
   * worked, failed, been superseded or written the kept source itself. It
   * is also `true` while a press that changes it waits to start, for the
   * kept data to load or behind an earlier press that waits; nothing is
   * kept for that press yet, and if the kept data cannot be read the press
   * is not performed.
   */
  readonly expected: boolean;
  /**
   * The secret the source could not be fetched or connected without, while
   * that is why it is stale: a secret it declares is not stored, or is
   * stored empty. When several are missing it names the first, in the
   * order the source declares them, so a person who stores it sees the
   * next one at the following refresh. It is set only while `stale` is
   * true. It is `undefined` before the source's first fetch or connection
   * has failed, while the data is current, and while the source is stale
   * for any other reason. A key shows it so a person can tell a missing
   * secret from an app that stopped answering.
   */
  readonly missingSecret: MissingSecret | undefined;
}

/**
 * A piece of UI state as a view reads it.
 *
 * @typeParam S - The value's type.
 *
 * @public
 */
export interface StateRef<S> {
  /** Carries the value's type; never set. */
  readonly __state?: S;
}

/**
 * What a control's `read`, a press, a container's `shows` and the style's
 * `look` can read. Reading is tracked: a control is drawn again when what
 * it read changes, and on each beat if it read `now`.
 *
 * @public
 */
export interface View {
  /** The deck clock, on the beat. */
  readonly now: Date;
  /** The name of the page showing. */
  readonly page: string;
  /**
   * What the deck last heard from a source. If the first fetch fails,
   * `value` is still `undefined` and `stale` is `true`. While the first
   * fetch is pending, `stale` is `false`. A kept source reads `undefined`
   * while what is kept loads, not stale, and no value, stale, when it
   * cannot be read. The control decides how to draw both the absence of
   * data and its freshness.
   */
  data<Data>(source: Source<Data>): Reading<Data>;
  /** A piece of UI state's value, for the owner this control belongs to. */
  state<S>(state: StateRef<S>): S;
}
