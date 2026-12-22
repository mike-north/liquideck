/**
 * `@liquideck/testing`: the test deck.
 *
 * Start the whole deck headless at a fixed local time with the data each
 * source serves, press controls by where they sit, and read what they show
 * and what fired. A control shows a tree after the deck's style, with its
 * animations as declared (not evaluated), and the text in it, in order. A
 * test compares a picture drawn by the parts with the part's own tree,
 * whole, and passes a picture the parts do not draw to `projectTree` from
 * `@liquideck/core`, which reduces it to its projection.
 *
 * The test deck drives the same running deck a device does, through the
 * same contract (`mountDeck` from `@liquideck/core`): a tap is the key
 * going down and coming up, a hold the same with the hold threshold passing
 * on the deck clock between, and the device's page flips and replugs are
 * inputs too. What differs is the world the deck is mounted with: here a
 * recording one. Every action is recorded and none runs. A recorded run
 * stays open, with its expected change laid over the data, until the test
 * fails it (`failRun`) or works it (`workRun`), or the source it expects a
 * change of reports again (`serve`, or `emit` for a feed), which settles it
 * as worked. A run that works has its follow-on performed.
 *
 * The test deck holds each kept source in memory, starting it at its
 * `initial`, or at what the test serves it from the start. A press's change
 * to a kept source is kept at the press, as on the device, and taken back
 * when the test fails the run: changed top-level fields still deeply equal
 * to what the press wrote are restored, leaving other fields alone. Nested
 * objects are restored whole; a later equal-value write still allows
 * restoration. Kept data follows core's plain-data rule, including dense
 * ordinary lists, built-in Dates and inert string data fields. Starting
 * data is checked before conversion too: an invalid value starts from the
 * source's initial data and logs why, rather than being flattened to fit.
 * A run's own write ends its take-back. Keeping it is the deck's job,
 * not the world's, so the test deck still runs no action of the deck's. Two things
 * differ from a polled source. `serve` on a kept source the deck has read
 * is a write through the deck's own `write`, made by a stand-in action
 * the test deck performs and never records in `fired`, so ordering, a
 * take-back's end and saves go as for a run's mid-run write. And `fail` on
 * a kept source takes effect at the deck's next save or read of it, as a
 * full disk or an unreadable file would, not at once.
 *
 * The recording world answers the deck as a real one would, with what the
 * test said. A polled source's fetch answers the data the test last served
 * (or fails, after `fail`), so the deck sees a change at its next fetch: one
 * still open is answered at once, and otherwise the deck fetches again one
 * cadence later, the moment `advanceToNextFetch` moves the deck clock to, or
 * when the device is replugged (`replug`). A
 * fetch of a source nothing served stays open until the test serves it, so
 * the source reads as `undefined`, not stale. A feed's connection delivers
 * the events the test emits, and the deck connects again after `disconnect`
 * as it would to a real feed. A secret the test says is missing
 * (`missingSecrets`) fails what declares it, as the live world would, so a
 * key can be tested for how it shows a missing secret.
 *
 * What the deck logs (a failed fetch, connection or run, a recovery, an
 * event outside a feed's shape) is kept in `logged`, so a test reads it the
 * way a person reads the plugin's log.
 *
 * Every verb that returns a promise reports a refusal by rejecting, never
 * by throwing.
 *
 * The package also checks that a project keeps to its places: `checkPlaces`
 * reads a project's `src/` and reports each module out of its place and
 * each import, re-export or call that crosses a rule between places, and
 * the `liquideck-testing places` command is that check for the project it
 * runs in.
 *
 * @packageDocumentation
 */
import {
  HOLD_MS,
  MissingSecretError,
  action,
  assertDueSourceRegistration,
  defineActions,
  mountDeck,
  noSecrets,
  type Action,
  type Connection,
  type Deck,
  type DialNumber,
  type Effects,
  type Feed,
  type KeptSource,
  type MountedDeck,
  type Reading,
  type RunRequest,
  type ShownControl,
  type Source,
  type World,
} from "@liquideck/core";

export { PLACES, checkPlaces, formatPlaceViolation, type PlacePath, type PlaceRule, type PlaceViolation } from "./places.js";

/**
 * A polled source paired with the data its fetches answer from the start,
 * or a kept source paired with what is kept when the deck starts.
 *
 * @typeParam Data - The source's data.
 *
 * @public
 */
export interface Serving<Data> {
  /** The polled source or kept source the test serves. */
  readonly source: Source<Data>;
  /**
   * What the source's fetches answer from the start, data outside its
   * shape answering as a failed fetch; for a kept source, what is kept at
   * the start, data outside its shape starting it from `initial`, logged.
   * Kept starting data is checked against the plain-data rule before any
   * storage conversion, so invalid class instances are not flattened.
   */
  readonly data: Data;
}

/**
 * Pair a polled source with the data its fetches answer from the start, or
 * a kept source with what is kept when the deck starts, as after a restart
 * mid-timer. A kept source left out starts at its `initial`.
 * A due source must belong to the deck's `dueSources`; `startDeck` validates
 * every serving before preparing its recording world, without loading an
 * otherwise unused ordinary source.
 * Served kept data must follow the same plain-data rule as `initial`;
 * invalid data starts that source at `initial` and logs the refusal when
 * the deck first reads it.
 *
 * @example
 * ```ts
 * const deck = await startDeck(myDeck, { at: "2026-11-02T10:40", data: [serving(focus, { endsAt: new Date("2026-11-02T11:05") })] });
 * ```
 *
 * @param source - The polled source or kept source the test serves. A feed
 * has no data to serve: the test emits its events.
 * @param data - What the source's fetches answer, or what is kept, from the start.
 * @returns The pair, for `startDeck`'s `data`.
 *
 * @public
 */
export function serving<Data>(source: Source<Data>, data: NoInfer<Data>): Serving<Data> {
  return { source, data };
}

/**
 * An action a press, `perform`, due work or a follow-on fired; the test deck records it and runs nothing.
 *
 * @public
 */
export interface Fired {
  /** The action's name, its key in its group. */
  readonly action: string;
  /**
   * The payload the effect gave the action, untyped because `fired` lists
   * every action of the deck; compare it with `toEqual`. Absent for an
   * action given none.
   */
  readonly payload?: unknown;
}

/**
 * A key of the page showing, by where it sits. What it shows is read when
 * asked, so one held across presses reads what is there now.
 *
 * @public
 */
export interface TestKey extends ShownControl {
  /**
   * Press and release before `HOLD_MS`: the key's `down`, then, while the same
   * control stays at its place on the same page, its `tap`, `up` and `end`.
   * If the key leaves view, its `end` runs at that point instead.
   */
  tap(): Promise<void>;
  /**
   * Press, keep it down for `HOLD_MS` on the deck clock, and release: the
   * key's `down`, then, while the same control stays at its place on the
   * same page, its `hold`, `up` and `end`. If it leaves view, its `end`
   * runs at that point instead.
   */
  hold(): Promise<void>;
}

/**
 * A dial and its strip slice: what it shows is the dial's own tree, without
 * the strip layer over it.
 *
 * @public
 */
export interface TestDial extends ShownControl {
  /** Turn it by `ticks` detents: positive clockwise. */
  turn(ticks: number): Promise<void>;
  /** Press and release before `HOLD_MS`: the dial's `press` then `end` if the page stays current. */
  press(): Promise<void>;
  /** Keep it down for `HOLD_MS` on the deck clock, then release: the dial's `hold` then `end` if the page stays current. */
  hold(): Promise<void>;
  /** A touch on this dial's slice of the strip: the strip layer's `tap` while it shows, else the dial's `tap`. */
  tap(): Promise<void>;
}

/**
 * The touch strip: what the strip layer shows over the dials' slices, and a
 * tap anywhere on it. Its `shows` is the layer's tree, `null` while the
 * layer shows nothing or none is placed.
 *
 * @public
 */
export interface TestStrip extends ShownControl {
  /** A touch on the strip: the layer's `tap` while it shows, else the first dial's `tap`. */
  tap(): Promise<void>;
}

/**
 * The whole deck, started headless.
 *
 * @public
 */
export interface TestDeck {
  /** The name of the page showing. */
  readonly page: string;
  /**
   * The key at a row and column of the page showing.
   *
   * @param row - The key's row, from 0 at the top.
   * @param column - The key's column, from 0 at the left.
   * @returns The key; blank where no key sits, including off the grid.
   */
  key(row: number, column: number): TestKey;
  /**
   * A dial by number.
   *
   * @param number - The dial, 1 to 6 from the left.
   * @returns The dial; blank for a dial not placed.
   */
  dial(number: DialNumber): TestDial;
  /** The touch strip: what the strip layer shows over the dials' slices, and a tap anywhere on it. */
  readonly strip: TestStrip;
  /**
   * Move the deck clock; what falls due on the way happens: an expiry or
   * an `after` on the beat, unless its moment was made exact (an expiry
   * through {@link @liquideck/core#exact}, an `after` given
   * `{ exact: true }`), and a fetch or a reconnection at its exact moment.
   *
   * Reactions enter only at the end of this clock walk.
   *
   * @param ms - How far to move the deck clock, in milliseconds; 0 or less
   * leaves it where it is.
   * @returns A promise that resolves once what fell due on the way has settled.
   */
  advance(ms: number): Promise<void>;
  /**
   * Move the deck clock to the moment the deck next fetches a polled
   * source, one cadence after its last fetch answered or failed, whatever
   * cadence the source names. What falls due on the way happens, as with
   * `advance`, and the fetch answers what the test last served, or fails
   * as `fail` said, so the deck shows it. Unlike `replug`,
   * no other source is fetched out of turn, and a control shows something
   * new only when what it reads changed.
   *
   * @param source - The polled source.
   * @returns A promise that resolves once the fetch's answer reached the
   * deck. Rejects with a TypeError for a feed the deck has connected, which
   * has no fetch to move to. Rejects with an Error when the source has no
   * fetch scheduled: its fetch is still open because nothing served it
   * (`serve` answers that one at once), or nothing in the deck has read it
   * yet. A feed nothing has read yet rejects with this Error too, not the
   * TypeError, since the test deck learns a source is a feed only when the
   * deck connects it.
   *
   * @example
   * ```ts
   * await deck.serve(tasks, { overdue: 3 });
   * await deck.advanceToNextFetch(tasks);
   * expect(deck.key(0, 0).texts).toEqual(["3"]);
   * ```
   */
  advanceToNextFetch(source: Source<unknown>): Promise<void>;
  /**
   * The device flipped to a page, as a swipe or a profile switch does; the
   * deck shows it.
   *
   * @param page - The page's name.
   * @returns A promise that resolves once the deck shows the page. Rejects
   * for a page the deck lacks.
   */
  flipTo(page: string): Promise<void>;
  /** The device was replugged: every control shows again, every polled source is fetched again and every feed connected again. Kept data is left as the deck holds it. */
  replug(): Promise<void>;
  /**
   * Every action fired so far, in the order each started: by a reaction, by a press, by
   * `perform`, or by a follow-on once the run it waited on worked, so a
   * follow-on's action comes after the action it followed. None of them ran.
   */
  readonly fired: readonly Fired[];
  /**
   * Every line the deck itself logged so far, in order, each one whole and
   * in one of the forms {@link @liquideck/core#MountOptions.log} gives,
   * such as `counts: recovered` or `complete failed: the app refused`. On
   * the device the plugin's log holds more, which never appears here: an action's console
   * output, since the test deck runs no action, and the surface's own lines
   * (a refused press, a failed image command or page request), since the
   * test deck has no surface and rejects a refusal instead. Each read is a
   * new copy, as `fired` is.
   */
  readonly logged: readonly string[];
  /**
   * A polled source reports new data: every open run that expects a change
   * to it settles as worked, and the source's fetches answer the data from
   * now on. A fetch still open is answered at once; otherwise the deck sees
   * the data at its next fetch, one cadence later (`advanceToNextFetch`) or
   * after a `replug`.
   *
   * For a kept source the deck has read, it stands in for a run's mid-run
   * write, and goes through the deck's own `write`: the data is kept at
   * once, then every open run that expects a change to it settles as
   * worked. It ends a `fail` first, so reading and saving work again, and
   * the failure stays ended even when the data is then refused. Before
   * the deck has read the kept source, the test deck cannot yet tell it is
   * one: the data is what the deck reads first, as `serving` sets it at the
   * start, so data outside the shape is not refused here; the deck starts
   * the kept source from its `initial` and logs why.
   *
   * @example
   * ```ts
   * await deck.serve(sun, { on: true, tickedAt: new Date("2026-11-02T10:45") });
   * ```
   *
   * @param source - The polled source or kept source.
   * @param data - What its fetches answer now, or what is kept now.
   * @returns A promise that resolves once what was answered reached the
   * deck. Rejects with a TypeError for a feed the deck has connected,
   * whose events are emitted. A feed nothing has read yet is not refused,
   * because the test deck learns a source is a feed only when the deck
   * connects it: the promise resolves and the data served is never shown.
   * For a kept source the deck has read, rejects as the deck's `write`
   * does, with an Error naming what is outside the shape, keeping what it
   * held and settling no run; a `fail` it ended stays ended.
   */
  serve<Data>(source: Source<Data>, data: NoInfer<Data>): Promise<void>;
  /**
   * A polled source's fetches fail from now on, until the test serves it
   * again: the deck marks it stale and keeps its data. A fetch still open
   * fails at once; otherwise the deck sees it at its next fetch, as `serve`
   * says.
   *
   * For a kept source, saving and reading it fail from now on, until the
   * test serves it again, as a full disk or a file that cannot be read
   * would: the deck sees it at its next save (a press's change, a
   * take-back, or a replug after a failed save), and holds the value,
   * marked stale. Failed before the deck has read it, it reads no value,
   * marked stale. It is not a write, so a press's change can still be taken
   * back.
   *
   * @param source - The polled source or kept source.
   * @param message - Why the fetch failed, as the deck logs it.
   * @returns A promise that resolves once a failure answered reached the
   * deck. Rejects with a TypeError for a feed the deck has connected,
   * whose connection drops with `disconnect`. A feed nothing has read yet
   * is not refused, because the test deck learns a source is a feed only
   * when the deck connects it: the promise resolves and the feed is not
   * marked stale; use `disconnect` for a feed.
   */
  fail(source: Source<unknown>, message: string): Promise<void>;
  /**
   * A feed pushes an event: every open run that expects a change to it
   * settles as worked, and the event is delivered over the feed's
   * connection, or when the deck next connects while it has none.
   *
   * @typeParam Event - The feed's event, without the stamp the deck adds.
   * @param feed - The feed.
   * @param event - The event.
   * @returns A promise that resolves once the event reached the deck.
   * Rejects with a TypeError for a polled source or a kept source, which is served.
   */
  emit<Event>(feed: Feed<Event>, event: NoInfer<Event>): Promise<void>;
  /**
   * A feed's connection drops: the deck marks the feed stale, and connects
   * again a second later on the deck clock (`advance`), when the feed is
   * fresh again and receives what was emitted in between.
   *
   * @param feed - The feed.
   * @returns A promise that resolves once the drop reached the deck.
   * Rejects with a TypeError for a polled source or a kept source.
   */
  disconnect(feed: Feed<unknown>): Promise<void>;
  /**
   * A source's reading now, exactly what a key that reads it gets from
   * `view.data`: its data with open expected changes laid over it, whether
   * it is stale, whether a change is expected, and the missing secret; see
   * {@link @liquideck/core#View.data}. A polled source the test has not served
   * reads `value: undefined` and `stale: false`, or `stale: true` with its
   * `missingSecret` when a secret it declares is in `missingSecrets`; a feed
   * with no events emitted reads `value: []` once connected; a kept source
   * reads what is kept, its `initial` when nothing was served. The
   * source need not be read by any key of the deck, so a test of a source
   * and its actions needs no key. The first read starts the source, as a
   * key's would, and the deck then sees what the test served.
   *
   * @typeParam Data - The source's data; for a feed, its kept events, each stamped.
   * @param source - The polled source, feed or kept source.
   * @returns The reading, after waiting for what the call started to settle.
   * Rejects with an `Error` when another source or feed of the deck has the
   * source's name.
   *
   * @example
   * ```ts
   * const deck = await startDeck(myDeck, { at: AT, data: [serving(tasks, { overdue: 2 })] });
   * expect((await deck.read(tasks)).value).toEqual({ overdue: 2 });
   * ```
   */
  read<Data>(source: Source<Data>): Promise<Reading<Data>>;
  /**
   * Perform effects as a press does, with no control to press: the same
   * checks, then each effect in turn. An action is recorded in `fired` and
   * stays open with its expected change laid over the data, like a pressed
   * key's, until `failRun`, `workRun` or the source reports; a message changes UI
   * state; a page is shown.
   *
   * @param effects - What a press would give: one effect, a list, or nothing.
   * @returns A promise that resolves once what the effects set off has
   * settled. Rejects for the same reasons the mounted deck's `perform` throws,
   * listed on {@link @liquideck/core#MountedDeck}. A rejection before any
   * effect is performed leaves none of them performed; one after some effects
   * ran leaves the actions among them in `fired`.
   *
   * @example
   * ```ts
   * await deck.perform(complete("task-1"));
   * expect(deck.fired).toEqual([{ action: "complete", payload: "task-1" }]);
   * ```
   */
  perform(effects: Effects): Promise<void>;
  /**
   * The oldest open run of this action fails. Its expected change to a polled
   * source or feed drops. For a kept source the run has not itself written,
   * changed top-level fields still deeply equal to what its press wrote are
   * restored to their values before the press, leaving other fields alone.
   * Nested objects are restored whole, and a later equal-value write still
   * allows restoration. Kept records are plain objects, with Date fields
   * compared by time and arrays by their elements, as on the device.
   * The follow-on its `Do` was
   * given (`whenWorked`) is dropped unperformed,
   * and the deck logs `<action> failed: <message>`. A run the deck aborted
   * (superseded in an exclusive group) is not open, so it is passed over.
   *
   * @param action - The action, as `defineActions` made it: any action of
   * the deck, whatever its payload.
   * @param message - Why the run failed, as the deck logs it.
   * @returns A promise that resolves once the failure reached the deck.
   * Rejects with an `Error` when no run of the action is open.
   */
  failRun(action: Pick<Action<unknown>, "actionName">, message: string): Promise<void>;
  /**
   * The oldest open run of this action works, as it would when the world
   * did what it asked. The run resolves to nothing, since the test deck runs
   * no action, so only its follow-on (`whenWorked`) is performed; its
   * expected change to a polled source or feed stays laid over the data until
   * the source next reports; a change to a kept source, kept at the press,
   * stays kept and is no longer taken back.
   * A run the deck aborted (superseded in an exclusive group) is not open, so
   * it is passed over. A run that expects a change also works when that
   * source reports (`serve`, `emit`); one that expects none, such as
   * `openUrl`, works only here.
   *
   * @example
   * ```ts
   * await deck.key(0, 0).hold(); // leaveMeeting({ app }).whenWorked(meeting.end(id))
   * await deck.workRun(leaveMeeting);
   * expect(deck.key(0, 0).texts).toEqual(["Meeting ended"]);
   * ```
   *
   * @param action - The action, as `defineActions` made it: any action of
   * the deck, whatever its payload.
   * @returns A promise that resolves once what the run's working set off has
   * settled. Rejects with an `Error` when no run of the action is open. A
   * follow-on the deck refuses, or whose message handler throws, does not
   * reject: it is logged in `logged` as `the follow-on of <action>: <why>`.
   */
  workRun(action: Pick<Action<unknown>, "actionName">): Promise<void>;
}

/**
 * How the test deck starts.
 *
 * @public
 */
export interface StartDeckOptions {
  /** Where the deck clock starts: a local time, ISO without a zone, such as `2026-11-02T10:40`. */
  readonly at: string;
  /**
   * The data each polled source serves from the start, and what each kept
   * source keeps at the start, made with {@link serving}. Left out, no
   * polled source has data: each reads `undefined`, not stale, until the
   * test serves it; and each kept source starts at its `initial`.
   */
  readonly data?: readonly Serving<unknown>[];
  /**
   * The names of the secrets the user has not stored. The deck meets each
   * as it would on the device: a source or feed that declares one fails to
   * fetch or connect, whatever it was served, so the data served for it
   * never reaches a key: its reading has no `value` and is stale, with the
   * secret on its `missingSecret`; a run of an action whose group
   * declares one is fired and fails at once. Left out, every secret counts
   * as stored. A name that nothing in the deck declares is ignored without
   * a word, so a misspelt name changes nothing; check that the key shows
   * the missing secret. A reading's `missingSecret.howToStore` is the test
   * deck's fixed sentence, not a store's, so a test asserts on
   * `missingSecret.name`. When a source declares several that are missing,
   * its reading names the first it declares, as the live world's does.
   *
   * @example
   * ```ts
   * const deck = await startDeck(myDeck, { at: "2026-11-02T10:40", data: [serving(govee, GOVEE_NORMAL)], missingSecrets: ["goveeApiKey"] });
   * expect(deck.key(3, 7).texts).toEqual(["◉", "store goveeApiKey"]);
   * ```
   */
  readonly missingSecrets?: readonly string[];
}

/** How the test deck says to store a secret it was started without, on a reading's `missingSecret` and in the log. */
const HOW_TO_STORE_IN_A_TEST = "The test deck was started with it in missingSecrets.";

/** A local date-time as ISO writes it, without a zone. */
const LOCAL_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?$/;

/**
 * Parse the start time: local, ISO, with no zone.
 *
 * @param at - The time as a test writes it.
 * @returns The moment.
 */
function localTime(at: string): Date {
  const moment = new Date(at);
  if (!LOCAL_TIME.test(at) || Number.isNaN(moment.getTime())) {
    throw new RangeError(`startDeck's "at" is a local time, ISO without a zone, such as "2026-11-02T10:40"; got ${JSON.stringify(at)}.`);
  }
  return moment;
}

/** A run the recording world holds, open until the test settles it or the deck supersedes it. */
interface RecordedRun {
  readonly request: RunRequest;
  settled: boolean;
  readonly work: () => void;
  readonly fail: (message: string) => void;
}

/** A fetch the deck started that the recording world has not answered yet. */
interface OpenFetch {
  readonly resolve: (data: unknown) => void;
  readonly reject: (error: Error) => void;
}

/** What the recording world answers a polled source's fetches with. */
interface Answers {
  /** Whether the test served data, so that a fetch answers `data` rather than staying open; for a kept source, whether anything is kept. */
  served: boolean;
  /** The data last served; for a kept source, what is kept. */
  data: unknown;
  /** Why fetches fail, from `fail` until the next `serve`, and for a kept source why reading and saving it fail; `undefined` while they answer. */
  failing: string | undefined;
  /** Fetches the deck started that wait for the test to serve or fail the source. */
  readonly open: OpenFetch[];
}

/** What the recording world knows of one feed's connection. */
interface Pushes {
  /** The connection the deck holds open, and how to end it from the feed's side; `undefined` while the deck has none. */
  live: { readonly connection: Connection; readonly end: () => void } | undefined;
  /** Events emitted while the deck held no connection, delivered when it next connects. */
  readonly queued: unknown[];
}

/** Let what the world answered reach the deck: every settled promise's continuation runs. */
const flush = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 0); });

/** Bound a deck that continually creates ready work instead of reaching a stable frame. */
const SETTLE_ROUNDS = 1000;

/**
 * The recording world: runs are held for the test to settle, fetches are
 * answered with what the test served, and feeds deliver what it emitted.
 * Which sources are polled and which are feeds it learns from the deck,
 * which fetches the one and connects the other.
 */
class RecordingWorld implements World {
  /** This world never gives a real secret to a deck. */
  readonly secrets = noSecrets;
  readonly runs: RecordedRun[] = [];

  /** The names of the secrets the test says are not stored. */
  private readonly missingSecrets: ReadonlySet<string>;

  /** @param missingSecrets - The names of the secrets the test says are not stored. */
  constructor(missingSecrets: ReadonlySet<string>) {
    this.missingSecrets = missingSecrets;
  }
  /** Ready world responses observed while drawing, and the source most recently responsible. */
  ready = 0;
  lastReady = "";
  private answered(source: Source<unknown>): void {
    this.ready += 1;
    this.lastReady = source.name;
  }
  private readonly answers = new Map<Source<unknown>, Answers>();
  private readonly pushes = new Map<Source<unknown>, Pushes>();
  private readonly kinds = new Map<Source<unknown>, "polled" | "feed" | "kept">();

  perform(request: RunRequest): Promise<undefined> {
    if (request.run === STAND_IN_RUN) {
      // The test deck's own stand-in for a mid-run write: the one run it
      // performs, at once, never recorded in `fired`.
      return Promise.resolve(request.run(request.payload, { ...request.context, secrets: {} })).then(() => undefined);
    }
    const missing = this.missingOf(request.action, request.secrets);
    if (missing !== undefined) {
      this.runs.push({ request, settled: true, work: () => undefined, fail: () => undefined });
      return Promise.reject(missing);
    }
    return new Promise((resolve, reject) => {
      const run: RecordedRun = {
        request,
        settled: false,
        work: () => {
          run.settled = true;
          resolve(undefined);
        },
        fail: (message) => {
          run.settled = true;
          reject(new Error(message));
        },
      };
      this.runs.push(run);
    });
  }

  fetch(source: Source<unknown>): Promise<unknown> {
    this.kinds.set(source, "polled");
    const missing = this.missingOf(source.name, source.secrets);
    if (missing !== undefined) { this.answered(source); return Promise.reject(missing); }
    const answers = this.answersFor(source);
    if (answers.failing !== undefined) { this.answered(source); return Promise.reject(new Error(answers.failing)); }
    if (answers.served) { this.answered(source); return Promise.resolve(answers.data); }
    return new Promise((resolve, reject) => { answers.open.push({ resolve, reject }); });
  }

  connect(source: Feed<unknown>, connection: Connection): Promise<void> {
    this.kinds.set(source, "feed");
    this.answered(source);
    const missing = this.missingOf(source.name, source.secrets);
    if (missing !== undefined) return Promise.reject(missing);
    const pushes = this.pushesFor(source);
    return new Promise((resolve) => {
      const live = { connection, end: () => { resolve(); } };
      pushes.live = live;
      connection.signal.addEventListener(
        "abort",
        () => {
          if (pushes.live === live) pushes.live = undefined;
          resolve();
        },
        { once: true },
      );
      for (const event of pushes.queued.splice(0)) connection.emit(event);
    });
  }

  load(source: KeptSource<unknown>): Promise<unknown> {
    this.kinds.set(source, "kept");
    this.answered(source);
    const answers = this.answersFor(source);
    if (answers.failing !== undefined) return Promise.reject(new Error(answers.failing));
    // The core decoder validates served values before converting Dates
    // and omitted optionals to storage form; conversion here would hide
    // invalid class instances, accessors or sparse lists from that check.
    return Promise.resolve(answers.served ? answers.data : undefined);
  }

  keep(source: KeptSource<unknown>, data: unknown): Promise<void> {
    const answers = this.answersFor(source);
    if (answers.failing !== undefined) return Promise.reject(new Error(answers.failing));
    answers.served = true;
    answers.data = data;
    return Promise.resolve();
  }

  /** Whether the deck has read this source as a kept source. */
  isKept(source: Source<unknown>): source is KeptSource<unknown> {
    return this.kinds.get(source) === "kept";
  }

  /** The refusal the live world would give what declares these secrets, naming the first the test says is missing; `undefined` when none is. */
  private missingOf(who: string, secrets: readonly string[]): MissingSecretError | undefined {
    const name = secrets.find((secret) => this.missingSecrets.has(secret));
    return name === undefined ? undefined : new MissingSecretError(who, { name, howToStore: HOW_TO_STORE_IN_A_TEST });
  }

  /** Whether the deck asked for a fetch of this source that the test has not answered. */
  hasOpenFetch(source: Source<unknown>): boolean {
    return (this.answers.get(source)?.open.length ?? 0) > 0;
  }

  /** Whether the deck has connected this source, which makes it a feed. */
  isFeed(source: Source<unknown>): boolean {
    return this.kinds.get(source) === "feed";
  }

  /** Refuse to serve or fail a feed. */
  refuseFeed(source: Source<unknown>, instead: string): void {
    if (this.isFeed(source)) throw new TypeError(`${source.name} is a feed, so it has no data to serve or fail; ${instead} instead.`);
  }

  /** Refuse to emit to or disconnect a polled source or a kept source. */
  refusePolled(source: Source<unknown>, verb: string): void {
    const kind = this.kinds.get(source);
    if (kind === "polled") throw new TypeError(`${source.name} is a polled source; ${verb} is for a feed. Serve or fail a polled source.`);
    if (kind === "kept") throw new TypeError(`${source.name} is a kept source; ${verb} is for a feed. Serve or fail a kept source.`);
  }

  serve(source: Source<unknown>, data: unknown): void {
    this.refuseFeed(source, "emit its events");
    const answers = this.answersFor(source);
    answers.served = true;
    answers.data = data;
    answers.failing = undefined;
    for (const fetch of answers.open.splice(0)) fetch.resolve(data);
  }

  /** A kept source's reading and saving work again, from what was kept before the failure. */
  heal(source: KeptSource<unknown>): void {
    this.answersFor(source).failing = undefined;
  }

  fail(source: Source<unknown>, message: string): void {
    this.refuseFeed(source, "disconnect it");
    const answers = this.answersFor(source);
    answers.failing = message;
    for (const fetch of answers.open.splice(0)) fetch.reject(new Error(message));
  }

  emit(feed: Feed<unknown>, event: unknown): void {
    this.refusePolled(feed, "emit");
    const pushes = this.pushesFor(feed);
    if (pushes.live === undefined) pushes.queued.push(event);
    else pushes.live.connection.emit(event);
  }

  disconnect(feed: Feed<unknown>): void {
    this.refusePolled(feed, "disconnect");
    const pushes = this.pushesFor(feed);
    const live = pushes.live;
    pushes.live = undefined;
    live?.end();
  }

  private answersFor(source: Source<unknown>): Answers {
    let answers = this.answers.get(source);
    if (answers === undefined) {
      answers = { served: false, data: undefined, failing: undefined, open: [] };
      this.answers.set(source, answers);
    }
    return answers;
  }

  private pushesFor(source: Source<unknown>): Pushes {
    let pushes = this.pushes.get(source);
    if (pushes === undefined) {
      pushes = { live: undefined, queued: [] };
      this.pushes.set(source, pushes);
    }
    return pushes;
  }
}

/** What the test deck hands its stand-in run: the kept source, the data to keep, and where the write's outcome goes. */
interface StandIn {
  readonly source: KeptSource<unknown>;
  readonly data: unknown;
  readonly done: (error?: Error) => void;
}

/**
 * The run of the test deck's stand-in for a mid-run write. `serve` on a kept
 * source performs it, and the recording world runs it at once, so the data
 * is kept through the deck's own `write`, as a run of the deck's would.
 */
const STAND_IN_RUN = async ({ source, data, done }: StandIn, { write }: { readonly write: (source: KeptSource<unknown>, change: (data: unknown) => unknown) => Promise<void> }): Promise<undefined> => {
  try {
    await write(source, () => data);
    done();
  } catch (error) {
    done(error instanceof Error ? error : new Error(String(error)));
  }
  return undefined;
};

/**
 * The action the stand-in run belongs to. Its name has spaces, so no
 * deck's action, named by an identifier in `defineActions`, can clash with it.
 */
const STAND_IN_NAME = "the test deck's serve";
const STAND_IN = defineActions({ [STAND_IN_NAME]: action(STAND_IN_RUN) })[STAND_IN_NAME];

function shown(deck: MountedDeck, read: (deck: MountedDeck) => ShownControl): ShownControl {
  return {
    get shows() {
      return read(deck).shows;
    },
    get texts() {
      return read(deck).texts;
    },
  };
}

/**
 * Mount the deck headless at a local time, with the data each polled
 * source serves.
 *
 * @example
 * ```ts
 * const deck = await startDeck(myDeck, { at: "2026-11-02T10:40", data: [serving(tasks, { overdue: 2 })] });
 * await deck.key(0, 0).tap();
 * expect(deck.key(0, 0).texts).toEqual(["2"]);
 * ```
 *
 * @param deck - The deck, from `defineDeck`.
 * @param options - When it starts, what each polled source serves, and which secrets are missing.
 * @returns The running test deck, once what was served reached it. Each
 * reaction takes that initial data as its starting point, without entering.
 * Rejects with a `RangeError` when `at` is not a local ISO time without a
 * zone, with a `TypeError` when a feed is given data to serve, and with
 * the deck's refusals: overlaps, unknown pages, UI state made while
 * drawing, a stateful key placed twice, and two different actions with
 * one name, and a served due source absent from `dueSources`.
 * Rejects if ready work does not settle within 1000 drawing rounds, naming
 * the last source that produced work. Due selections can record late actions
 * during startup; recorded bodies never run.
 *
 * @public
 */
export async function startDeck(deck: Deck, options: StartDeckOptions): Promise<TestDeck> {
  // Validate the whole supplied set before preparing even its first answer.
  for (const { source } of options.data ?? []) assertDueSourceRegistration(deck, source);
  const world = new RecordingWorld(new Set(options.missingSecrets));
  for (const { source, data } of options.data ?? []) world.serve(source, data);
  const logged: string[] = [];
  // A refused `serve` rejects to the test, so the deck's line for the
  // stand-in's failed write is the test deck's own, not the deck's.
  const standInFailed = `: a write from the run of ${STAND_IN_NAME} failed: `;
  const running = mountDeck(deck, {
    at: localTime(options.at),
    world,
    log: (line) => {
      if (!line.includes(standInFailed)) logged.push(line);
    },
  });
  try {
    await settle(running, world);
    const feed = (options.data ?? []).find(({ source }) => world.isFeed(source));
    if (feed !== undefined) throw new TypeError(`${feed.source.name} is a feed, so it has no data to serve; emit its events instead.`);
  } catch (error) {
    running.stop();
    throw error;
  }
  return testDeck(deck, running, world, logged);
}

/**
 * Draw a frame, as a device surface does after every input, and let what
 * the world answers reach the deck; again while drawing made the deck ask
 * for a source it had not read before, such as one a control reads only
 * once another source's data arrived.
 */
async function settle(running: MountedDeck, world: RecordingWorld): Promise<void> {
  await flush();
  for (let round = 0; round < SETTLE_ROUNDS; round += 1) {
    const ready = world.ready;
    running.frame();
    await flush();
    if (world.ready === ready) return;
  }
  throw new Error(`Could not settle after ${String(SETTLE_ROUNDS)} drawing rounds; ${world.lastReady} was still producing work.`);
}

/** The test face of a running deck on a recording world, with the lines it logged. */
function testDeck(definition: Deck, running: MountedDeck, world: RecordingWorld, logged: readonly string[]): TestDeck {
  /** A run the test may still settle: not settled, and not aborted by the deck (superseded, or the deck stopped). */
  const open = () => world.runs.filter((run) => !run.settled && !run.request.context.signal.aborted);

  /** Settle as worked every open run that expects a change to a source, and let that reach the deck before what the source reports does. */
  const settleExpecting = async (source: Source<unknown>) => {
    const expecting = open().filter((run) => run.request.expects.includes(source));
    for (const run of expecting) run.work();
    if (expecting.length > 0) await flush();
  };

  /** Tell the deck something and let what it set off settle; a refusal rejects rather than throws. */
  const act = async (input: () => void): Promise<void> => {
    input();
    await settle(running, world);
  };

  const stripFace = shown(running, (each) => each.stripLayer);

  const holdFor = () => {
    running.advanceTo(new Date(running.clock.getTime() + HOLD_MS));
  };

  return {
    get page() {
      return running.page;
    },
    key: (row, column) => {
      const face = shown(running, (each) => each.key(row, column));
      return Object.assign(Object.create(face) as ShownControl, {
        tap: () =>
          act(() => {
            running.keyDown(row, column);
            running.keyUp(row, column);
          }),
        hold: () =>
          act(() => {
            running.keyDown(row, column);
            holdFor();
            running.keyUp(row, column);
          }),
      });
    },
    dial: (number) => {
      const face = shown(running, (each) => each.dial(number));
      return Object.assign(Object.create(face) as ShownControl, {
        turn: (ticks: number) => act(() => { running.dialTurn(number, ticks); }),
        press: () =>
          act(() => {
            running.dialDown(number);
            running.dialUp(number);
          }),
        hold: () =>
          act(() => {
            running.dialDown(number);
            holdFor();
            running.dialUp(number);
          }),
        tap: () => act(() => { running.touch(number); }),
      });
    },
    strip: Object.assign(Object.create(stripFace) as ShownControl, {
      tap: () => act(() => { running.touch(1); }),
    }),
    advance: (ms) => act(() => { running.advanceTo(new Date(running.clock.getTime() + ms)); }),
    advanceToNextFetch: async (source) => {
      if (world.isFeed(source)) throw new TypeError(`${source.name} is a feed, so it is connected rather than fetched; emit its events, or disconnect it.`);
      const next = running.nextFetch(source);
      if (next === undefined) {
        throw new Error(
          world.hasOpenFetch(source)
            ? `${source.name} has no fetch scheduled: its fetch is still open, since nothing served it. Serve it, and the open fetch answers at once.`
            : `${source.name} has no fetch scheduled: nothing in the deck has read it yet. A polled source is fetched once a key or read reads it; a feed is connected instead, and has no fetch to move to.`,
        );
      }
      await act(() => { running.advanceTo(next); });
    },
    flipTo: (page) => act(() => { running.pageShown(page); }),
    replug: () => act(() => { running.replugged(); }),
    get fired() {
      return world.runs.map(({ request }): Fired => (request.hasPayload ? { action: request.action, payload: request.payload } : { action: request.action }));
    },
    get logged() {
      return [...logged];
    },
    serve: async (source, data) => {
      // Encounter validation precedes healing and run settlement so a refused
      // serving cannot alter the data or finish the work it was meant to serve.
      assertDueSourceRegistration(definition, source);
      world.refuseFeed(source, "emit its events");
      if (!world.isKept(source)) {
        await settleExpecting(source);
        await act(() => { world.serve(source, data); });
        return;
      }
      // Serving a kept source heals a failure first, so the write's read and
      // save work; the write then keeps the data, or refuses it with nothing
      // settled, and only a kept write settles the runs that expect it.
      world.heal(source);
      await new Promise<void>((resolve, reject) => {
        running.perform(STAND_IN({ source, data, done: (error) => { if (error === undefined) resolve(); else reject(error); } }));
      });
      await settleExpecting(source);
      await settle(running, world);
    },
    fail: (source, message) => act(() => { world.fail(source, message); }),
    read: async (source) => {
      running.read(source);
      await settle(running, world);
      return running.read(source);
    },
    perform: (effects) => act(() => { running.perform(effects); }),
    emit: async (feed, event) => {
      world.refusePolled(feed, "emit");
      await settleExpecting(feed);
      await act(() => { world.emit(feed, event); });
    },
    disconnect: (feed) => act(() => { world.disconnect(feed); }),
    failRun: async (action, message) => {
      const run = open().find((each) => each.request.action === action.actionName);
      if (run === undefined) throw new Error(`No run of ${action.actionName} is open to fail.`);
      run.fail(message);
      await settle(running, world);
    },
    workRun: async (action) => {
      const run = open().find((each) => each.request.action === action.actionName);
      if (run === undefined) throw new Error(`No run of ${action.actionName} is open to work.`);
      run.work();
      // The deck performs what a worked run set off once the run's outcome reaches it, a step later, so let it arrive before settling what it asks for.
      await flush();
      await settle(running, world);
    },
  };
}
