/**
 * One mounted deck: its clock, readings, kept data, UI state and runs.
 * A surface supplies device events and frames; a World supplies all I/O.
 * Drawing, press admission and data changes share this runtime on every
 * surface, so none of those responsibilities belongs to a device driver.
 *
 * Due work follows these rules:
 *
 * 1. One piece is open per kept source. Its expected ending moves the
 *    moment on or removes it; a run's write or follow-on is too late for
 *    that check. Later changes, messages and pages wait for the open
 *    piece's runs and continuations to end. Due work never supersedes a
 *    run: it waits for its exclusive group. One waiting description per
 *    source is replaced when the data gives a different moment.
 * 2. Work is performed on time, or late and logged when found past.
 *    A clock jump performs due work at the end of the move. The clock
 *    given to perform lets an action omit what is wrong to do late.
 * 3. Runs start only after the work's changes and its kept source have
 *    been saved. Only the build holding the data may run them during a
 *    push. Save failures and work left due are reported with their source
 *    and moment.
 * 4. Within one running deck a moment is never performed twice. A failed
 *    end is logged once as not performed and follows ordinary action
 *    rollback. It is not retried while the deck runs; a failed end is
 *    tried again at the next start because its change was taken back.
 *    A run's own kept write remains kept, so an end it kept is no longer
 *    due. Failed work may already have affected the world.
 * 5. Only an earlier press whose whole change moves the due moment makes
 *    a waiting or open run stale. Compare before and after all of its
 *    take-backs and replacement writes, never an intermediate value.
 *    A later press, an unchanged moment and a press made before a
 *    follow-on existed do not make that run stale. Due writes never do.
 *
 * Expected changes of polled data remain overlays until a later fetch;
 * kept changes are saved in order and taken back only while still owned
 * by the run that made them. UI state is local to the deck or a showing
 * of a container. Controls track what they read and redraw only when
 * their picture changes; moving pictures use the frame clock while
 * ordinary events and waits share the beat.
 */
import { doFollowOn, doPayload, doTarget, isNothing, type ActionTarget, type DoTarget, type GroupInternals, type Nothing, type RunContext } from "./actions.js";
import { BEAT_MS, FRAME_MS, beatAtOrAfter, beatAtOrBefore, snapToBeat } from "./clock.js";
import { controlSpec, type ContainerSpec, type Dial, type DialSpec, type Key, type KeySpec, type Press, type StripLayerSpec } from "./controls.js";
import { isMoving, nextMotionStart, poseSignature } from "./draw/motion.js";
import { styleFunctions, type StyleFunctions } from "./draw/style.js";
import { keySvg, stripSliceSvg, svgDataUrl } from "./draw/svg.js";
import { textsOf } from "./draw/texts.js";
import type { Node } from "./draw/tree.js";
import { DEVICE, deckSpec, pagePlacements, placementsOf, type Deck, type DeckSpec, type DialNumber } from "./layout.js";
import { keptJson, readKept } from "./kept-data.js";
import { schemaFor, schemaViolations } from "./schema.js";
import { MissingSecretError } from "./secret-store.js";
import { expectedChangeInternals, sourceInternals, type DueWork, type ExpectedChangeInternals, type FeedInternals, type KeptInternals } from "./source.js";
import { inPhase, stateDefinition, type ContentScope, type StateDefinition } from "./state.js";
import { HOLD_MS, IMAGES_PER_SECOND, controlId, type Control, type ControlImage, type Frame } from "./surface.js";
import type { Do, Effects, Feed, KeptSource, MissingSecret, Reading, Source, StateRef, View } from "./types.js";
import type { World } from "./world.js";

/**
 * How a deck is mounted.
 *
 * @public
 */
export interface MountOptions {
  /**
   * The deck clock when the deck mounts. The clock is set to it exactly; a
   * view reads the beat it is in. An expiry or an `after` snaps to the
   * beat unless its moment was made exact (an expiry through
   * {@link exact}, an `after` given `{ exact: true }`); a fetch or a
   * reconnection falls due at its exact moment.
   */
  readonly at: Date;
  /** Where the deck's runs, fetches and connections go: `liveWorld()` on a device, a recording world in a test. */
  readonly world: World;
  /**
   * Where the deck logs, one whole line each, in one of these forms:
   *
   * - a polled source's failed fetch or a feed's failed connection, once per
   *   reason: `<source>: <why>`, where `<why>` is what the world's rejection
   *   said, or `fetched data outside its shape: <violations>` when the world
   *   answered data outside it;
   * - a kept source that could not be read or kept, once per reason:
   *   `<kept source>: could not be read: <why>` or
   *   `<kept source>: could not be kept: <why>`;
   * - a failing source's recovery: `<source>: recovered`;
   * - kept data that no longer fits its kept source's shape, which the deck
   *   resets:
   *   `<kept source>: what was kept does not fit its shape (<violations>); starting from its initial value`;
   * - an action not performed, whether a press, `perform`, what a run
   *   resolves to or a follow-on fired it, because its change targets kept
   *   data that could not be read, or its change to kept data throws or falls outside
   *   the shape:
   *   `<action> was not performed: <kept source> could not be read: <why>`,
   *   or `<action> was not performed: <kept source>: <why>`;
   * - a run's write to a kept source that was dropped or failed (see
   *   {@link RunContext.write}), once per write:
   *   `<kept source>: a write from the run of <action> was dropped: <why>`
   *   or `<kept source>: a write from the run of <action> failed: <why>`,
   *   where a drop's `<why>` is `the run of <action> has ended`,
   *   `<action> was superseded by another run of its group.`, the abort's
   *   reason or `The deck stopped.`, and a failure's is the message
   *   the write rejects with;
   * - an event outside a feed's shape, dropped:
   *   `<feed>: an event outside its shape was dropped: <violations>`;
   * - a failed run: `<action> failed: <why>`, where `<why>` is what the run's
   *   rejection said;
   * - work a kept source has due (see {@link KeptSourceSpec.due}),
   *   performed late:
   *   `<kept source>: what was due at <ISO moment> was performed late, at <ISO moment>`;
   *   still due once its runs are handed to the world, or at once when it
   *   starts none, so performed again only when the deck next starts:
   *   `<kept source>: what was due at <ISO moment> is still due after it was performed; it is performed again when the deck next starts`;
   *   found due again at a moment the deck performed and still remembers,
   *   unless the log already accounts for it (the work was logged as not
   *   performed or still due at that moment, or one of its runs failed):
   *   `<kept source>: what is due at <ISO moment> was performed already; it is performed again when the deck next starts`;
   *   waiting for an exclusive group:
   *   `<kept source>: what was due at <ISO moment> is waiting for an open run of its exclusive group`;
   *   not performed: `<kept source>: what was due at <ISO moment> was not performed: <why>`,
   *   where `<why>` is what `perform` threw, the refusal as thrown when the
   *   deck refuses its effects as it refuses a press's, what one of its
   *   effects threw as it was performed (a message's handler),
   *   `<action> failed: <why>` when a due run failed, including after its own
   *   kept write; `<kept source> could not be kept: <why>` when a change it made to
   *   kept data could not be saved, `a press changed what was due` when a
   *   earlier press changed its due moment, for a waiting or open run; what the log
   *   callback threw before a run reached the world, or
   *   `<action> was superseded by another run of its group.` when another
   *   run of its group, a press's or another kept source's due work,
   *   superseded its run before or after it reached the world (a change it
   *   makes to kept data that throws, falls outside the shape or cannot be
   *   read is logged in the press's form above, followed by the due-work
   *   not-performed form with `<kept source>: <why>` or
   *   `<kept source> could not be read: <why>` as its reason); or not worked out:
   *   `<kept source>: what is due could not be worked out: <why>`, where
   *   `<why>` is what `due` threw,
   *   `it gave <null or the type it gave>, not due work or undefined`,
   *   `its moment is not a Date`, `its moment is an invalid Date` or
   *   `its perform is not a function`;
   * - what a run resolves to, refused or failing: `the run of <action>: <why>`,
   *   where `<why>` is the refusal as thrown (an unknown page, or an action
   *   name clash with a name the deck already fires, which starts with the
   *   earlier claimer, or one in the set itself, worded "What the run resolved
   *   to ...", an action's `expect` throwing or returning an expected change
   *   no source's `patch` made, a source name clash in an expected change),
   *   before any of the set is performed, or what an effect of it threw once
   *   the effects ahead of it ran (a message's handler or its state's
   *   `expires`);
   * - the follow-on a run's `Do` was given with `whenWorked`, refused or
   *   failing once the run has worked: `the follow-on of <action>: <why>`,
   *   where `<why>` is what its actions' `expect` refused (as in the form
   *   above), a clash with a different action the deck came to fire under one
   *   of its action names after its press was admitted, such as what the run
   *   resolved to (worded "..., and an effect of the follow-on fires a
   *   different action with that name", or "..., and a follow-on in an
   *   effect of the follow-on fires ..." for one nested in it), or what an
   *   effect of it threw once the effects ahead of it ran. Its pages were
   *   checked with the press that held it, so they are never refused here.
   *   It is admitted on its own, after what the run resolves to, so a
   *   refusal of one never drops the other. An action in the follow-on whose
   *   change to kept data cannot be made is logged in the kept-data form
   *   above, naming that action, not as the follow-on of the run.
   *
   * Left out, the console's error stream.
   */
  readonly log?: (line: string) => void;
  /**
   * Called while running when the deck changed on its own, between the
   * surface's calls: a report arrived, a run finished or failed, a connection
   * delivered or dropped, or a kept source's due work was performed on its
   * own. Settlement of a superseded execution also calls this, since
   * `openRuns` changed. No call is made after the deck stops.
   * The surface draws a frame in answer. What the surface's own
   * calls change needs no call: the surface knows. Left out, the surface
   * learns of such changes only by calling `frame()` on its own schedule.
   */
  readonly changed?: () => void;
}

/**
 * What a control shows now.
 *
 * @public
 */
export interface ShownControl {
  /**
   * Its tree after the style, with animations as declared; `null` is blank.
   * A test compares a picture drawn by the parts with the part's own tree,
   * whole, and passes a picture the parts do not draw to
   * {@link projectTree}, which reduces it to a {@link TreeProjection}.
   */
  readonly shows: Node | null;
  /** The words in its tree, in drawing order; empty for a blank control. */
  readonly texts: readonly string[];
}

/**
 * A running deck: what a surface drives through control inputs and draws
 * frames from, and what it may ask of the deck without a control (a
 * source's reading, effects to perform).
 *
 * What a press, `perform`, what a run resolves to, or the follow-on a
 * run's `Do` was given with `whenWorked` can refuse or throw: all four go
 * through one path, which has two kinds of failure. A follow-on is checked
 * with the set that holds it, at any depth, for the pages it shows and the
 * action names it fires (a value press on a placed key, dial or strip layer
 * is checked at mount; see {@link mountDeck}). Its action names are claimed
 * only once its run has worked, when it is admitted on its own, after what
 * the run resolves to, so a refusal of either never drops the other. An
 * action whose change to kept data cannot be made is neither: it is not
 * performed and is logged (see {@link MountOptions.log}), and the rest of its
 * set goes on.
 *
 * Refused before any effect is performed, so none of the set is and none of
 * its action names counts against a later set:
 *
 * - the deck has stopped, so every set is refused, an empty one too (a run
 *   that settles after `stop` does nothing instead);
 * - an effect, or a follow-on in the set, shows a page no page has;
 * - an effect, or a follow-on in the set, fires a different action under a
 *   name the deck already fires, or one another effect or follow-on of the
 *   set fires;
 * - an effect fires an action whose `expect` throws, or whose expected change
 *   names a source whose name another source or feed of the deck already has
 *   (or one an earlier effect of the set names), or is not an expected change
 *   a source's `patch` made, so no run starts, no expected
 *   change is laid and no open run of an exclusive group is superseded;
 * - while an input finds its control and works out its press: what deck code
 *   there throws (a container's `shows` or `content` on the page showing, the
 *   strip layer's drawing for `touch`, its style included, the control's
 *   `read`, a press function), `state(...)` made in any of it but `content`
 *   itself (UI state made while drawing or pressing; the function of the view
 *   that `content` may return is drawing), or a source read there under a name
 *   another source or feed of the deck already has.
 *
 * Thrown once the effects ahead of it have been performed; the effects after
 * it are not:
 *
 * - a message to a state that has no such message, or whose handler or
 *   `expires` throws.
 *
 * A test rethrows these to its author; a surface on the device logs them and
 * goes on. What a run resolves to, and the follow-on its `Do` was given,
 * cannot throw to a caller: both kinds are logged, as
 * `the run of <action>: <why>` and `the follow-on of <action>: <why>`, the
 * first kind dropping that set only (see {@link MountOptions.log}).
 *
 * `read` has its own refusals, listed on {@link MountedDeck.read}, and
 * `pageShown` refuses a page the deck lacks.
 *
 * @public
 */
export interface MountedDeck {
  /** The deck clock, exactly (not snapped to the beat): where `advanceTo` last moved it, or the mount's `at`. */
  readonly clock: Date;
  /** The name of the page showing. */
  readonly page: string;

  /**
   * Number of action executions handed to the world that have not settled.
   * An execution settles when the world's `perform` promise resolves or
   * rejects, as observed by the deck. A synchronous action is counted until
   * the world reports its outcome too.
   *
   * Aborting, superseding or stopping a run does not itself settle its
   * execution: one that ignores abort remains counted until it settles.
   * A completed run held only for an expected change awaiting source
   * confirmation is excluded, as are source fetches, feed connections and
   * user timers that outlive their action. Zero therefore reports settled
   * actions, not disposal of all user resources.
   *
   * A surface reads this count when deciding whether to stop a retiring
   * deck, with its own bounded deadline for executions that never settle.
   */
  readonly openRuns: number;

  /**
   * What a key of the page showing shows now.
   *
   * @param row - The key's row, from 0 at the top.
   * @param column - The key's column, from 0 at the left.
   * @returns Its tree after the style and its words; blank (`null`, no
   * words) where no key sits, including off the grid.
   */
  key(row: number, column: number): ShownControl;
  /**
   * What a dial's strip slice shows now: the dial's own tree, without the
   * strip layer over it.
   *
   * @param number - The dial, 1 to 6 from the left.
   * @returns Its tree after the style and its words; blank for a dial not placed.
   */
  dial(number: DialNumber): ShownControl;
  /** What the strip layer shows now; its `shows` is `null` while it draws nothing or none is placed. */
  readonly stripLayer: ShownControl;

  /**
   * A key of the page showing went down. When the key at the place has a
   * `down`, `tap`, `hold` or `up`, what it reads now is kept, with the
   * control at the place, for its release, and its `down` is performed on
   * that reading. Otherwise the key is not read, and the down keeps that it
   * found nothing to press, so its release performs nothing: a place with no
   * key, a cell a container's showing leaves empty, or a key with no presses.
   *
   * @param row - The key's row, from 0 at the top.
   * @param column - The key's column, from 0 at the left.
   * @throws Error after `stop`, when the key has a `down`, whatever it returns; when it has a `down`, `tap`, `hold` or `up`, what finding the control throws (a container's `shows`) and what its `read` throws, either of which refuses the whole press, so its release performs nothing; for what it can throw otherwise, see {@link MountedDeck}.
   */
  keyDown(row: number, column: number): void;
  /**
   * The key came up. The release belongs to the control that went down:
   * while that control sits at the place, it is a tap when the key was down
   * for less than `HOLD_MS` on the deck clock, else a hold, then its `up`,
   * each performed for the key pressed and given what it read at its down,
   * whatever changed since. In a container's area the control is the
   * showing, so a release in the same showing finishes the key pressed though
   * the content has since built it anew or laid another key there. Where
   * another control sits by now, or nothing sits there now, or the down found
   * nothing to press, or its `read` threw, the release performs nothing. A
   * release with no down (its down came before the deck started, or was
   * already released) is a tap of the key there now, given what it reads now.
   *
   * @param row - The key's row, from 0 at the top.
   * @param column - The key's column, from 0 at the left.
   * @throws Error after `stop`, when the key has the press this release performs (its `tap`, or for a hold its `hold`, else `tap`), or an `up`, whatever it returns; for what it can throw otherwise, see {@link MountedDeck}. The press and the `up` are two sets, admitted in turn: a refused `up` leaves the press's effects performed, and a press that throws leaves `up` unperformed.
   */
  keyUp(row: number, column: number): void;
  /**
   * A dial went down. When it has a `press` or `hold`, what it reads now is
   * kept for its release, which decides between them; otherwise it is not
   * read.
   *
   * @param number - The dial, 1 to 6 from the left.
   * @throws Error what finding the dial throws, and, when it has a `press` or `hold`, what its `read` throws; either refuses the whole press, so its release performs nothing, as listed on {@link MountedDeck}.
   */
  dialDown(number: DialNumber): void;
  /**
   * A dial came up: a press when it was down for less than `HOLD_MS`, else a
   * hold, given what the dial read at its down, whatever changed since. A
   * release whose down was refused performs nothing: the down's refusal was
   * the press's. A release with no down (its down came before the deck
   * started, or was already released) is a press given what the dial reads now.
   *
   * @param number - The dial, 1 to 6 from the left.
   * @throws Error after `stop`, when the dial has the press this release performs (its `press`, or for a hold its `hold`, else `press`), whatever it returns; for what it can throw otherwise, see {@link MountedDeck}.
   */
  dialUp(number: DialNumber): void;
  /**
   * A dial turned: its `turn` is performed.
   *
   * @param number - The dial, 1 to 6 from the left.
   * @param ticks - How far, in detents: positive clockwise.
   * @throws Error after `stop`, when the dial has a `turn`, whatever it returns; for what it can throw otherwise, see {@link MountedDeck}.
   */
  dialTurn(number: DialNumber, ticks: number): void;
  /**
   * The strip was touched over a dial's slice: the strip layer's `tap`
   * while it draws, else that dial's `tap`.
   *
   * @param slice - The dial whose slice was touched, 1 to 6 from the left.
   * @throws Error after `stop`, when the strip layer draws and has a `tap`, or, with no layer drawing, the touched dial has a `tap`, whatever it returns; for what it can throw otherwise, see {@link MountedDeck}.
   */
  touch(slice: DialNumber): void;
  /**
   * The device flipped to a page (a swipe, or a profile switch); the deck shows it.
   *
   * @param name - The page's name.
   * @throws Error when no page of the deck has that name.
   */
  pageShown(name: string): void;
  /**
   * A source's reading now, exactly what {@link View.data} gives a key that
   * reads it: the data with open expected changes laid over it, whether it
   * is stale, whether a change is expected, and the secret it lacks. The
   * first ask starts the source, whoever asks first (a key's read or this),
   * so the deck fetches or connects once. Once started, the source is
   * fetched on its cadence, or kept connected, until `stop`, whether or not
   * a key reads it.
   *
   * @typeParam Data - The source's data; for a feed, its kept events, each stamped.
   * @param source - The source, feed or kept source, whether or not any key reads it.
   * @returns The reading at the deck clock. On the first ask, before the
   * source has answered, `value` is `undefined` and `stale` is `false`.
   * @throws Error when another source or feed of the deck already has the source's name, or after `stop`.
   *
   * @example
   * ```ts
   * const reading = running.read(tasks);
   * if (reading.stale) console.log("tasks: the last refresh failed");
   * ```
   */
  read<Data>(source: Source<Data>): Reading<Data>;
  /**
   * Perform effects as a press does: the same checks, in the same order,
   * then each effect in turn. An action starts a run, a message changes UI
   * state, and a page is shown. What it refuses before any effect is
   * performed, and what it throws after the effects ahead of it ran, is
   * listed on {@link MountedDeck}.
   *
   * @param effects - What a press would give: one effect, a list, or nothing.
   * @throws Error after `stop`, whatever the effects; for what it can throw otherwise, see {@link MountedDeck}.
   *
   * @example
   * ```ts
   * running.perform([openUrl("https://example.com/inbox"), showPage("home")]);
   * ```
   */
  perform(effects: Effects): void;
  /**
   * A control came into view on the device; its image is in the next frame
   * whether or not it changed.
   *
   * @param control - The key or slice.
   */
  appeared(control: Control): void;
  /**
   * A control went out of view; its images are left out of frames until it appears again.
   *
   * @param control - The key or slice.
   */
  disappeared(control: Control): void;
  /**
   * The device was replugged: every polled source is fetched again now,
   * every feed connected again, and every control's image is in the next
   * frame. Kept data is left as the deck holds it, except that a kept
   * source that could not be read is read again, and one whose last save
   * failed is saved again.
   */
  replugged(): void;

  /**
   * Move the deck clock to a moment, performing on the way what falls due:
   * an expiry or an `after` on the beat, unless its moment was made exact
   * (an expiry through {@link exact}, an `after` given `{ exact: true }`),
   * and a fetch or a reconnection at its exact moment. Work a kept source
   * has due that falls due on the way is performed at the end: on time,
   * given its own moment, when `moment` falls in that moment's beat;
   * otherwise late, given the beat `moment` falls in, and logged. Work that
   * then moves itself on to a moment `moment` also passed is performed
   * after the open work ends, late. See {@link KeptSourceSpec.due}
   * for period ordering; the deck calls `changed` as a waiting run reaches
   * the world. A moment not after the clock leaves it where it is.
   *
   * @param moment - Where the clock moves to.
   * @throws RangeError for an invalid `Date`.
   */
  advanceTo(moment: Date): void;
  /**
   * When something next falls due: an expiry, an `after`, the next beat
   * while a container on the page showing reads the clock in its `shows`,
   * a polled source's next fetch (see `nextFetch`), a reconnection, or work
   * a kept source has due that this deck has not yet performed. After
   * `stop` no source's fetch or reconnection is due, as `nextFetch` says,
   * and no due work.
   *
   * @returns The next such moment after the clock, or `undefined` when nothing is due.
   */
  nextDue(): Date | undefined;
  /**
   * When the deck next fetches a polled source: one cadence after where the
   * deck clock stood when its last fetch answered or failed, the cadence
   * being the source's {@link SourceSpec.cadenceMs}, or 30 s when it names
   * none. The moment is exact, not snapped to the beat, as
   * {@link MountedDeck.clock} is. Moving the clock there with `advanceTo`
   * fetches it once it is after the clock. Asking does not start the
   * source.
   *
   * @param source - The polled source.
   * @returns The moment of its next fetch. From the read that starts the
   * source until the caller next awaits, this is the clock itself: the
   * first fetch is due now and goes out on its own, and `advanceTo` that
   * moment does nothing. `undefined` while a fetch of it is in flight, for
   * a source no read has started, for a feed, and after `stop`.
   */
  nextFetch(source: Source<unknown>): Date | undefined;
  /**
   * The images that changed since the last frame, for the controls in view.
   *
   * @returns The changed images, and whether anything is moving, so the
   * surface knows whether to come back on the frame tick.
   */
  frame(): Frame;

  /**
   * Signal abort to every open run and close every connection. Does not
   * wait for action executions to settle: `openRuns` continues to count
   * them until the world reports their outcomes.
   *
   * Once stopped, the deck refuses `read`, every `perform` (an empty one
   * too) and every input that reaches a press, even one that gives
   * no effects: each throws. `pageShown`, `advanceTo` and `frame` go on
   * working.
   */
  stop(): void;
}

// ================================================================ internals

/**
 * How many controls may move and still be drawn on every frame. Past it the
 * moving trees are drawn on the beat instead. The device check measured the
 * rule: with 36 keys, or 42 controls, moving at 16 frames a second ("over
 * cap → beat") the deck sent 288 and 336 images a second, kept every control
 * moving at about 12 a second, and left no backlog (drain 267 to 302 ms
 * against about 180 to 270 ms for one key). See
 * `findings/08-device-checks.md`, check 2.
 */
const MOVING_PER_FRAME = Math.floor(IMAGES_PER_SECOND / (1000 / FRAME_MS));

/** What a read touched, with the versions it saw. */
interface Deps {
  now: boolean;
  page: boolean;
  readonly sources: Map<Source<unknown>, number>;
  readonly states: Map<StateDefinition, number>;
}

const newDeps = (): Deps => ({ now: false, page: false, sources: new Map(), states: new Map() });

/** Something computed from a view, with what it read and when, so it can be told stale. */
interface Tracked {
  readonly deps: Deps;
  readonly beat: number;
  readonly page: string;
}

/** What the deck last heard from one source. */
interface SourceState {
  readonly source: Source<unknown>;
  value: unknown;
  stale: boolean;
  /**
   * The reason the source's last failure was logged, while it is failing;
   * `undefined` once it has recovered. A failure is logged only when it
   * differs from this, so an outage reads as one line, not one per attempt.
   */
  failure: string | undefined;
  /**
   * The secret the world said it could not fetch or connect without, at
   * the last failure; `undefined` after any other failure and once data
   * arrives. A reading reports it only while the source is stale.
   */
  missingSecret: MissingSecret | undefined;
  version: number;
  /** For a feed: the next event's number. */
  seq: number;
  /** For a feed: whether a connection was ever made. */
  everConnected: boolean;
  /** For a polled source: when the next fetch is due; `undefined` while one is in flight. */
  nextPollAt: number | undefined;
  /**
   * For a polled source: the fetch whose answer counts, the newest one out.
   * A replug fetches again while an older fetch may be out; that older fetch
   * is superseded and its answer is dropped, so one answer never schedules
   * the next fetch while another is open. `undefined` while none is out.
   */
  openFetch: object | undefined;
  /** For a feed: the connection the world holds open. */
  connection: AbortController | undefined;
  nextConnectAt: number | undefined;
  backoffMs: number;
  /** For a kept source: what the deck holds of it beyond its value; `undefined` for any other source. */
  readonly kept: KeptHold | undefined;
}

/** What the deck holds of a kept source, beside its value in the source's state. */
interface KeptHold {
  readonly internals: KeptInternals;
  /** Whether its data is loaded, is being read from the world, or could not be read. */
  status: "loading" | "loaded" | "unreadable";
  /** Why the last read failed; `undefined` once a read worked. A kept source is stale while this is set. */
  readFailure: string | undefined;
  /** Why the last save failed; `undefined` once a save worked. A kept source is stale while this is set. */
  saveFailure: string | undefined;
  /** How many writes have been applied, so a take-back can tell whether anything wrote since its press. */
  writes: number;
  /** What waits for the read in progress to settle, in the order it began waiting. */
  readonly waiting: (() => void)[];
  /** The take-backs still possible, one per open press that changed it; the reading is expected while any is. */
  readonly takeBacks: Set<TakeBack>;
  /** How many presses that change it wait to start, for kept data to load or behind an earlier press; the reading is expected while any does. */
  pressesWaiting: number;
  /** Whether a save is in flight; saves of one kept source go one at a time. */
  saving: boolean;
  /** The next save, asked for while one was in flight, and what waits for it to settle: why it failed, or `undefined` once kept. */
  queued: { readonly settled: Promise<string | undefined>; readonly settle: (failure: string | undefined) => void } | undefined;
  /**
   * The work it has due, worked out from its data whenever that changes:
   * the moment it falls due (snapped to the beat unless exact) and the
   * work. `undefined` when nothing is due, when it has no `due`, or while
   * its data is not loaded.
   */
  due: { readonly at: number; readonly work: DueWork } | undefined;
  /**
   * Moments already attempted by this mounted deck, retained for its whole
   * lifetime so restoring old data cannot repeat successful work. The
   * boolean records whether the log already explains why it stays owed;
   * failed attempts are retried only by a new mounted deck.
   */
  readonly performed: Map<number, boolean>;
  /** A due description whose effects await an exclusive group, replaced when its moment changes. */
  waitingDue: { readonly performance: DuePerformance; readonly admitted: readonly AdmittedEffect[] } | undefined;
  /** The only piece of this source's work that may still start or finish runs. */
  active: DuePerformance | undefined;
}

/**
 * One performance of a kept source's due work, from its `perform` until
 * each run it started has settled. Its runs are held back until every
 * change the work made to kept data has been kept, and until the kept
 * source itself has been saved, so a deck that cannot keep its kept data
 * (a save failed or, during a push, another build of the deck now holds
 * it) performs none of them. Once every run has been handed to the world,
 * kept from it or not started, the deck says what became of the work:
 * performed (late, logged), not performed and why, or still due.
 */
interface DuePerformance {
  /** The kept source whose work it is. */
  readonly state: SourceState;
  /** The moment it was due at, snapped. */
  readonly at: number;
  /** The clock it was performed at, when it was performed late; `undefined` when on time. */
  readonly lateAt: Date | undefined;
  /** Runs not yet ended, including effects waiting for their kept data to load. */
  pending: number;
  /** Original effects are distinguished from continuations for press ordering. */
  initializing: boolean;
  /** Each save of the kept data the work changed, by kept source: `undefined` once kept, or why it could not be. */
  readonly saves: { readonly state: SourceState; readonly settled: Promise<string | undefined> }[];
  /** The runs started while the work's effects are performed, which start together once the saves are kept. */
  readonly runs: GatedRun[];
  /** Whether the work's effects are still being performed, so a run started now waits with the others. */
  performing: boolean;
  /** How many runs the work started. */
  started: number;
  /** How many of those have not yet been handed to the world, kept from it, or found not to start. */
  waiting: number;
  /** How many of those have not yet settled, in the world or before reaching it. */
  open: number;
  /** Whether this piece's failed outcome has been reported; several failed runs still describe one piece. */
  failureReported: boolean;
  /** Whether this piece's wait for an exclusive group has been reported. */
  waited: boolean;
  /** Whether the late line was said, or not needed: said at the first run handed to the world. */
  announced: boolean;
  /** Whether any of its runs was handed to the world. */
  reached: boolean;
  /** Whether a run did not start because, once the presses ahead of it were performed, the work was no longer due at its moment. */
  stale: boolean;
  /** Why the first run kept from the world could not start. */
  withheld: string | undefined;
  /** Whether performing the initial effects already logged the work as not performed. */
  dropped: boolean;
  /** Whether the deck has said what became of the work. */
  decided: boolean;
  /**
   * Whether the log already accounts for the work being due at its moment
   * again: it said the work was not performed or is still due, or a run of
   * it failed or was superseded in the world. Otherwise the deck says so
   * when it finds the work due at this moment again and does not perform it.
   */
  explained: boolean;
}

/** How one of due work's runs left the gate or the world. */
type DueRunEnding = { readonly kind: "reached" | "worked" | "unclean" | "stale" } | { readonly kind: "withheld"; readonly why: string };

/** A run held at a due-work gate, with what it is performed with once the gate opens. */
interface GatedRun {
  readonly run: Run;
  readonly payload: unknown;
  readonly hasPayload: boolean;
}

/** A press's change to a kept source that may still be taken back: one per kept source the press changed, however many changes it made to it. */
interface TakeBack {
  readonly state: SourceState;
  /** The value from just before the press. */
  readonly before: unknown;
  /** The count of writes just after the press, so a later write by anything else is seen. */
  readonly writesAt: number;
}

/**
 * A press admitted but not yet started, because kept data it changes has not
 * loaded or an earlier press it must follow is still waiting. Presses start
 * in input order wherever the order matters: within an exclusive group,
 * where the later press supersedes the earlier, and on each kept source,
 * whose changes apply one after another.
 */
interface WaitingPress {
  /** Where its press falls in the deck's order of events. */
  readonly arrivedAt: number;
  readonly target: ActionTarget;
  readonly effect: Do;
  readonly expected: readonly ExpectedChangeInternals[];
  /** The kept sources its changes target, each once. */
  readonly kept: readonly SourceState[];
  /** The due work it is part of, whose saves its run waits for; `undefined` for a press's effect. */
  readonly gate: DuePerformance | undefined;
  /** Original due effects can be displaced by a still-waiting press ahead of them. */
  readonly checkDue: boolean;
}

/**
 * A run's write held back because, when it was made, a press that came
 * before it was still waiting: one of the run's exclusive group, or one
 * that changes the same kept source (or a write held for either reason).
 * In input order those come first. If a press of the run's exclusive group
 * is performed it supersedes the run, so the write is dropped; otherwise
 * the write is applied as made, once nothing ahead of it waits, and before
 * any press that came after it.
 */
interface HeldWrite {
  readonly run: Run;
  /** The kept source it writes. */
  readonly state: SourceState;
  /** Where the write falls in the deck's order of events. */
  readonly calledAt: number;
  /** Apply the write now, unless its run was aborted or the deck stopped meanwhile. */
  readonly apply: () => void;
  /** Drop the write, logging why and rejecting it with `why`. */
  readonly drop: (why: Error) => void;
}

/** One run as the deck holds it. */
interface Run {
  /** Input order at which this action was admitted. */
  readonly arrivedAt: number;
  /** Whether a press already waiting ahead can change this original due effect's decision. */
  readonly checkDue: boolean;
  readonly target: ActionTarget;
  readonly action: string;
  status: "open" | "worked" | "failed" | "superseded";
  /** Whether the world reported an outcome; abort alone does not settle an execution. */
  settled: boolean;
  readonly overlays: Overlay[];
  /** Its press's changes to kept sources that may still be taken back. */
  takeBacks: TakeBack[];
  /** The follow-on its `Do` was given: performed after what the run resolves to, once it has worked. */
  readonly followOn: readonly Do[];
  /** Where its finishing falls in the deck's order of events, for a run that worked. */
  finishedAt: number | undefined;
  readonly controller: AbortController;
  /** The due work it is part of, told when it settles; `undefined` for a press's run. */
  readonly due: DuePerformance | undefined;
  /** Whether it is part of due work and still waits at the work's save gate, so it has not reached the world. */
  gated: boolean;
  /** End its logical part in due work once; a superseded execution may still be counted in openRuns. */
  readonly end: () => void;
}

/** One expected change laid over a source's data. */
interface Overlay {
  readonly run: Run;
  readonly source: Source<unknown>;
  readonly change: (data: unknown) => unknown;
}

/** One state's value in this deck. */
interface StateEntry {
  value: unknown;
  expiresAt: number | undefined;
}

/** A timer on the deck clock, for `after`. */
interface Timer {
  readonly at: number;
  readonly resolve: () => void;
  readonly reject: (reason: unknown) => void;
}

/** A container placed on a page, and its showing. */
interface ContainerInstance {
  readonly page: string;
  readonly row: number;
  readonly column: number;
  readonly spec: ContainerSpec<string | number>;
  item: string | number | undefined;
  /** What its `shows` last read, so it is asked again only when that changed. */
  shown: Tracked | undefined;
  scope: ContentScope | undefined;
  content: readonly Key[] | ((view: View) => readonly Key[]) | undefined;
  /** The keys its content gave for this frame, when content is a function of the view. */
  keys: (Tracked & { readonly value: readonly Key[] }) | undefined;
}

/**
 * Which control sits at a key's place, so a release can tell the control
 * pressed from another that sits there now. "The same control" is:
 *
 * - for a key placed on a page, that key, whichever page shows it;
 * - for a place a container covers, the same showing of that container: one
 *   opening of it, from its content running for an item to its closing
 *   (the place, kept with the down, fixes the cell of its area). A container
 *   that closes and shows the same item again is another showing only if a
 *   draw saw it closed in between; with none, it is the same showing. One
 *   container placed on two pages is two. The key the content lays there
 *   does not decide it: content that is a function of the view builds new
 *   keys whenever what it read changes, or lays another key, and the place
 *   is still the control the user pressed.
 *
 * A dial needs no such record: the dial of a number is one control for the
 * whole run.
 */
type ControlAt = { readonly kind: "placed"; readonly key: Key } | { readonly kind: "contained"; readonly showing: ContentScope };

/** The earlier of two optional moments; `undefined` when neither is set. */
function earliest(a: number | undefined, b: number | undefined): number | undefined {
  if (a === undefined) return b;
  return b === undefined || a <= b ? a : b;
}

/** Whether two places hold the same control, as {@link ControlAt} says. */
function sameControl(a: ControlAt, b: ControlAt): boolean {
  switch (a.kind) {
    case "placed":
      return b.kind === "placed" && a.key === b.key;
    case "contained":
      return b.kind === "contained" && a.showing === b.showing;
  }
}

/** Whether a control has none of the presses it could perform at a down or its release. */
function nothingToPress(presses: readonly (Press<unknown> | undefined)[]): boolean {
  return presses.every((press) => press === undefined);
}

/**
 * The control at a key's place, and the key it lays there now: a placed key
 * is its own control; a container's showing may lay no key at a cell.
 */
type FoundControl =
  | { readonly at: Extract<ControlAt, { readonly kind: "placed" }>; readonly key: Key }
  | { readonly at: Extract<ControlAt, { readonly kind: "contained" }>; readonly key: Key | undefined };

/**
 * A key's down that had something to press: the control at the place, and
 * the key pressed and what its `read` returned, the picture the user
 * pressed. The release performs that key's presses on that reading, while
 * the same control sits at the place (as {@link ControlAt} says), even where
 * a container's content now lays another key there.
 */
interface KeyPressed {
  readonly control: ControlAt;
  readonly key: Key;
  readonly it: unknown;
}

/** A dial's down that had something to press: what its `read` returned. */
interface DialPressed {
  readonly it: unknown;
}

/**
 * A key or dial that went down and has not come up. A release belongs to the
 * control that went down: it performs the press the down found, or nothing.
 */
interface Down<Pressed extends KeyPressed | DialPressed> {
  /** The deck clock at the down, for the tap or hold measured on release. */
  readonly at: number;
  /**
   * What the down found to press, set once its `read` has returned.
   * `undefined` when the down found nothing to press: no control at the
   * place, a cell a container's showing left empty, a control with no
   * presses, or a `read` (or finding the control) that threw, which refused
   * the press. Its release then performs nothing, whatever sits there by then.
   */
  pressed: Pressed | undefined;
}

/** A cached drawing of one control. */
interface Drawing extends Tracked {
  /** What `read` returned, compared by value before `show` is called again. */
  readonly it: unknown;
  readonly tree: Node | null;
  readonly role: string | undefined;
  /** The tree after the style, for the look it was styled with. */
  styled: { readonly lookVersion: number; readonly tree: Node | null } | undefined;
}

/** What is placed at one cell of a page. */
interface Cell {
  readonly key: Key | undefined;
  readonly containers: readonly ContainerInstance[];
}

/** The image a control was last given, and what it was made from. */
interface Rendered {
  readonly styled: Node | null;
  readonly layer: Node | null;
  /** The moment a moving tree was evaluated at, or `undefined` for a still tree. */
  readonly at: number | undefined;
  /** Where a still tree's animations rested at the clock; empty for a moving tree. */
  readonly rest: string;
  readonly image: string;
}

/** The refusal of one key placed twice whose presses change, or may change, UI state. */
const PRESS_REFUSAL = (first: string, second: string, why: string) =>
  `The key at ${first} is also at ${second}, and ${why}, which the two would share. Call its factory once for each place, or make the state outside and pass it to each.`;

/**
 * The refusal of two different actions with one name. The deck tells actions
 * apart by name (`fired`, `failRun` and its log all do), so two with one name
 * could not be told apart; `first` and `second` say where each is fired.
 */
const ACTION_NAME_REFUSAL = (name: string, first: string, second: string) =>
  `${first.charAt(0).toUpperCase()}${first.slice(1)} fires an action named ${JSON.stringify(name)}, and ${second} fires a different action with that name. The deck tells actions apart by name, in what a test sees fired, in failRun and in its log, so give one of them another name where it is made with defineActions.${
    name === "openUrl" ? " If one of them is the built-in openUrl, name the deck's own action something else, or use the built-in." : ""
  }`;

/** An effect `admit` has passed, with the expected changes its action's `expect` gave (none for an effect that is not an action). Kept as a pair so performing can only use what was checked for that effect. */
interface AdmittedEffect {
  readonly effect: Do;
  readonly expected: readonly ExpectedChangeInternals[];
}

/** The action the deck first saw fire under a name, and where, so a different action under that name is refused and says who fired the first. */
interface ClaimedAction {
  readonly target: ActionTarget;
  readonly where: string;
}

/** Whether effects are a list rather than one `Do`. */
const isList = (effects: Do | readonly Do[]): effects is readonly Do[] => Array.isArray(effects);

/**
 * A press's effects as a list. Besides `undefined`, the nothing a condition
 * yields (`session && focusSession(id)`) is no effect too.
 */
const effectsOf = (effects: Effects | Nothing): readonly Do[] => (isNothing(effects) ? [] : isList(effects) ? effects : [effects]);

/** An abort's reason as the error `after` rejects with. */
const abortError = (signal: AbortSignal) => (signal.reason instanceof Error ? signal.reason : new Error("The run was aborted."));

const isMessage = (effect: Do) => doTarget(effect).kind === "message";

/**
 * Check what a kept source's `due` gave, which may be anything: a deck is
 * bundled without type-checking. Gives the work's moment, snapped to the
 * beat unless made with `exact`, with the work; `undefined` when nothing
 * is due.
 *
 * @throws Error saying why it is not due work: not an object, a moment
 * that is not a Date or is an invalid Date, or a `perform` that is not a
 * function.
 */
function dueWorkOf(given: unknown): { readonly at: number; readonly work: DueWork } | undefined {
  if (given === undefined) return undefined;
  if (given === null || typeof given !== "object") throw new Error(`it gave ${given === null ? "null" : typeof given}, not due work or undefined`);
  const moment: unknown = "at" in given ? given.at : undefined;
  const perform: unknown = "perform" in given ? given.perform : undefined;
  if (!(moment instanceof Date)) throw new Error("its moment is not a Date");
  if (typeof perform !== "function") throw new Error("its perform is not a function");
  const at = snapToBeat(moment).getTime();
  if (Number.isNaN(at)) throw new Error("its moment is an invalid Date");
  // Preserve the returned object as the receiver: a method may read its
  // own reminder data even though only the moment and method are validated.
  return { at, work: { at: moment, perform: (now) => Reflect.apply(perform, given, [now]) as Effects } };
}

/** Each effect, then every effect in its follow-on, at any depth: everything a set can come to perform. */
const withFollowOns = (effects: readonly Do[]): readonly Do[] => effects.flatMap((effect) => [effect, ...withFollowOns(doFollowOn(effect))]);

/** Every `Do` a press holds when it is a value, not a function, its follow-ons' included. */
const valueEffects = (press: Press<unknown>): readonly Do[] => (typeof press === "function" ? [] : withFollowOns(effectsOf(press)));

/** The six dials, in order. */
const DIALS: readonly DialNumber[] = [1, 2, 3, 4, 5, 6];

/**
 * Whether two values are the same by value: primitives by `Object.is`,
 * dates by their time, arrays element by element, plain objects key by key,
 * and anything else (a function, a class instance) by identity. What `read`
 * returns is compared this way, so a key whose read came to the same thing
 * is not shown again.
 */
export function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (a instanceof Date || b instanceof Date) return a instanceof Date && b instanceof Date && a.getTime() === b.getTime();
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((each, index) => sameValue(each, b[index]));
  }
  const protoA: unknown = Object.getPrototypeOf(a);
  const protoB: unknown = Object.getPrototypeOf(b);
  if ((protoA !== Object.prototype && protoA !== null) || (protoB !== Object.prototype && protoB !== null)) return false;
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  const recordB = b as Record<string, unknown>;
  return keysA.every((key) => Object.hasOwn(recordB, key) && sameValue((a as Record<string, unknown>)[key], recordB[key]));
}

const runnings = new WeakMap<MountedDeck, Running>();

/**
 * What a running deck holds, for the runtime's own tests; not part of the
 * authoring API or the surface contract.
 *
 * @param deck - A running deck from `mountDeck`.
 * @returns How many runs it holds: unsettled, or with an expected change still laid over the data.
 */
export function heldRuns(deck: MountedDeck): number {
  const running = runnings.get(deck);
  if (running === undefined) throw new TypeError("This deck was not mounted by mountDeck.");
  return running.heldCount();
}

/**
 * Mount a deck: check it, draw its first frame, and start it.
 *
 * @param deck - The deck, from `defineDeck`.
 * @param options - When the clock starts, the world, the log, and what to call when the deck changed on its own.
 * @returns The running deck.
 * @throws Error with the deck's refusals: a deck with no page, placements
 * off the grid or overlapping (but a container over keys), a dial or strip
 * layer placed on a page, two pages with one name, two sources or feeds
 * with one name (refused when the second is first read: at mount for every
 * one a control reads while the first frame draws, later for one read only
 * after other data arrived), a page that `start`, or a press that is a
 * value on a placed key, dial or strip layer (its follow-ons included),
 * names but no page has, a key placed twice whose presses, follow-ons
 * included, change UI state or are functions, two different actions with
 * one name (refused at mount among the value presses of placed keys, dials
 * and the strip layer and their follow-ons; a press that is a function, or
 * a value in a container's content, is checked when it is pressed, as
 * {@link MountedDeck} lists), and UI state made while the first frame draws.
 *
 * @public
 */
export function mountDeck(deck: Deck, options: MountOptions): MountedDeck {
  const running = new Running(deckSpec(deck), options);
  runnings.set(running.mounted, running);
  return running.mounted;
}

class Running {
  readonly mounted: MountedDeck;
  private clock: number;
  private page: string;
  private readonly spec: DeckSpec;
  private readonly world: World;
  private readonly log: (line: string) => void;
  private readonly changed: () => void;
  private readonly pageNames: ReadonlySet<string>;
  private readonly cells = new Map<string, Map<string, Cell>>();
  private readonly containers = new Map<string, readonly ContainerInstance[]>();
  /** Where each placed key sits, as `page row,column`, in page order. */
  private readonly places = new Map<Key, string[]>();
  private readonly sourceStates = new Map<Source<unknown>, SourceState>();
  /** The source or feed each name has been read as, so two with one name are refused. */
  private readonly sourceNames = new Map<string, Source<unknown>>();
  private readonly overlays = new Map<Source<unknown>, Overlay[]>();
  private readonly values = new Map<StateDefinition, StateEntry>();
  private readonly stateVersions = new Map<StateDefinition, number>();
  private readonly openScopes = new Set<ContentScope>();
  /** Executions still unsettled (including aborted ones), or runs with a held expected change. */
  private readonly held = new Set<Run>();
  /** Presses waiting to start, in input order. */
  private readonly waitingPresses: WaitingPress[] = [];
  /** Each press admission's first and final source values, compared after all its writes and take-backs have applied. */
  private readonly pressChanges = new Map<number, Map<SourceState, { readonly before: unknown; after: unknown }>>();
  /** Nested take-backs belong to the surrounding press's complete admission. */
  private pressChangeDepth = 0;
  /** Writes held behind a waiting press of their run's exclusive group, in the order they were made. */
  private readonly heldWrites: HeldWrite[] = [];
  private readonly timers = new Set<Timer>();
  private readonly keyDrawings = new WeakMap<Key, Drawing>();
  private readonly dialDrawings = new Map<DialNumber, Drawing>();
  private layerDrawing: Drawing | undefined;
  private look: (Tracked & { readonly value: unknown }) | undefined;
  private lookVersion = 0;
  /** Each key that is down, by control id: made at its down, replacing any earlier one, and taken at its release. */
  private readonly keyDowns = new Map<string, Down<KeyPressed>>();
  /** Each dial that is down, by its number, as `keyDowns` keeps keys. */
  private readonly dialDowns = new Map<DialNumber, Down<DialPressed>>();
  /** Controls out of view on the device, whose images frames leave out. */
  private readonly hidden = new Set<string>();
  /** Controls whose image goes in the next frame whether or not it changed. */
  private readonly resend = new Set<string>();
  /** What each control was last given, by control id. */
  private readonly rendered = new Map<string, Rendered>();
  /**
   * Counts up whenever something a view could read changed (a source, a
   * state, the page, the beat), so work done once per state of the deck
   * (resolving containers) can tell it has been done.
   */
  private revision = 0;
  private resolvedAt = -1;
  /**
   * The deck's order of events: a run finishing and a fetch starting each
   * take the next number, so "fetched after the run finished" is decided by
   * order, not by the clock, which two events at one moment share.
   */
  private order = 0;
  private stopped = false;
  /** The due work whose effects are being performed, so the runs they start are part of it. */
  private duePerformance: DuePerformance | undefined;
  /** Whether performing due work found already past is queued to run once the current call returns. */
  private dueQueued = false;

  constructor(spec: DeckSpec, options: MountOptions) {
    this.spec = spec;
    this.clock = options.at.getTime();
    this.world = options.world;
    this.log = options.log ?? ((line) => { console.error(line); });
    this.changed = options.changed ?? (() => undefined);
    this.pageNames = this.checkPages();
    const startPage = spec.start === undefined ? spec.pages[0]?.name : spec.start(new Date(this.beat()));
    if (startPage === undefined) throw new Error("A deck needs at least one page.");
    this.refuseUnknownPage(startPage, "The deck's start");
    this.page = startPage;
    this.checkPresses();
    this.mounted = this.face();
    this.drawEverything();
    this.fireDue();
  }

  heldCount(): number {
    return this.held.size;
  }

  // ------------------------------------------------------------ checks

  /** Place every control, refusing what the grid and the pages forbid. */
  private checkPages(): ReadonlySet<string> {
    const names = new Set<string>();
    for (const page of this.spec.pages) {
      if (names.has(page.name)) throw new Error(`Two pages are named ${JSON.stringify(page.name)}. Give each page its own name.`);
      names.add(page.name);
      const cells = new Map<string, { key: Key | undefined; containers: ContainerInstance[] }>();
      const instances: ContainerInstance[] = [];
      const cellAt = (row: number, column: number) => {
        const id = `${String(row)},${String(column)}`;
        let cell = cells.get(id);
        if (cell === undefined) {
          cell = { key: undefined, containers: [] };
          cells.set(id, cell);
        }
        return cell;
      };
      for (const placement of pagePlacements(page)) {
        for (const { row, column, control } of placementsOf(placement)) {
          const where = `${page.name} ${String(row)},${String(column)}`;
          const kind = controlSpec(control);
          const rows = kind.kind === "container" ? kind.spec.area.rows : 1;
          const columnsWide = kind.kind === "container" ? kind.spec.area.columns : 1;
          if (!Number.isInteger(row) || !Number.isInteger(column) || row < 0 || column < 0 || row + rows > DEVICE.keys.rows || column + columnsWide > DEVICE.keys.columns) {
            throw new Error(
              `The ${kind.kind} at ${where} does not fit on the deck, which has ${String(DEVICE.keys.rows)} rows and ${String(DEVICE.keys.columns)} columns of keys, numbered from 0.`,
            );
          }
          if (kind.kind === "key") {
            const cell = cellAt(row, column);
            if (cell.key !== undefined) throw new Error(`Two keys are placed at ${where}. Place one key at each place; a container may cover keys.`);
            cell.key = control as Key;
            const placesOfKey = this.places.get(control as Key) ?? [];
            placesOfKey.push(where);
            this.places.set(control as Key, placesOfKey);
          } else if (kind.kind === "container") {
            const instance: ContainerInstance = { page: page.name, row, column, spec: kind.spec, item: undefined, shown: undefined, scope: undefined, content: undefined, keys: undefined };
            for (let down = 0; down < rows; down += 1) {
              for (let across = 0; across < columnsWide; across += 1) {
                const cell = cellAt(row + down, column + across);
                const other = cell.containers[0];
                if (other !== undefined) {
                  throw new Error(`The container at ${where} overlaps the container at ${page.name} ${String(other.row)},${String(other.column)}. Containers may cover keys, not each other.`);
                }
                cell.containers.push(instance);
              }
            }
            instances.push(instance);
          } else {
            throw new Error(`Only keys and containers are placed on a page; the ${kind.kind} at ${where} belongs in defineDeck.`);
          }
        }
      }
      this.cells.set(page.name, cells);
      this.containers.set(page.name, instances);
    }
    return names;
  }

  /** The action each name stands for, and where it was first seen fired. */
  private readonly actionsByName = new Map<string, ClaimedAction>();

  /**
   * Check that `target`, an action fired at `where`, may stand for its name:
   * a name stands for one action, so a different action under a name already
   * claimed (in the deck or in `pending`) is refused, whereas the same action
   * again is fine. A name not yet claimed is recorded in `pending`. This is the
   * one copy of that rule: `admit` and `checkPresses` both call it.
   */
  private claimActionName(target: ActionTarget, where: string, pending: Map<string, ClaimedAction>): void {
    const known = this.actionsByName.get(target.name) ?? pending.get(target.name);
    if (known === undefined) pending.set(target.name, { target, where });
    else if (known.target !== target) throw new Error(ACTION_NAME_REFUSAL(target.name, known.where, where));
  }

  private refuseUnknownPage(name: string, who: string): void {
    if (!this.pageNames.has(name)) {
      throw new Error(`${who} shows the page ${JSON.stringify(name)}, but no page has that name. The pages are ${[...this.pageNames].map((each) => JSON.stringify(each)).join(", ")}.`);
    }
  }

  /**
   * Check follow-ons, at any depth, for what can be decided before the run
   * they wait on has worked: the pages they show, and the action names they
   * fire against the names the deck already fires and those in `seen`. The
   * names are checked, never claimed: a follow-on claims its names only when
   * it is admitted, once its run has worked and after what the run resolved
   * to, so what the run resolves to never loses a name to it.
   *
   * @param followOns - The follow-ons a set or a press holds.
   * @param who - How a refusal names them: "a follow-on in" the set or press.
   * @param seen - Names already met in this check, the set's own included; the follow-ons' names are added to it, so a clash among them is refused too.
   * @throws Error naming the refusal, worded as the follow-on's.
   */
  private checkFollowOns(followOns: readonly Do[], who: string, seen: Map<string, ClaimedAction>): void {
    for (const later of withFollowOns(followOns)) {
      const target = doTarget(later);
      if (target.kind === "page") this.refuseUnknownPage(target.page, `${who.charAt(0).toUpperCase()}${who.slice(1)}`);
      else if (target.kind === "action") this.claimActionName(target, who, seen);
    }
  }

  /**
   * What can be decided before anything runs: a value press naming an
   * unknown page, and one key placed twice whose presses could change UI
   * state. A press that is a value is read, the follow-ons of its actions
   * too: it is refused when it, or a follow-on in it, sends a message. Its
   * own pages and action names are checked, and its names claimed; its
   * follow-ons' pages and names are checked, against every value press's
   * names and each other's, but not claimed (see `checkFollowOns`).
   * A press that is a function cannot be read, so a key placed
   * twice may not have one: the refusal is decided here, at mount, never on
   * the device at press time.
   */
  private checkPresses(): void {
    // Follow-ons are checked once every value press has claimed its own names, so a follow-on meets them whichever control is read first; their own names are only seen, never claimed (see checkFollowOns).
    const followOns: { readonly effects: readonly Do[]; readonly who: string }[] = [];
    const check = (presses: readonly (Press<unknown> | undefined)[], who: string) => {
      for (const press of presses) {
        if (press === undefined || typeof press === "function") continue;
        const effects = effectsOf(press);
        for (const effect of effects) {
          const target = doTarget(effect);
          if (target.kind === "action") this.claimActionName(target, `${who.charAt(0).toLowerCase()}${who.slice(1)}`, this.actionsByName);
          if (target.kind === "page") this.refuseUnknownPage(target.page, who);
        }
        followOns.push({ effects: effects.flatMap((effect) => doFollowOn(effect)), who: `a follow-on in ${who.charAt(0).toLowerCase()}${who.slice(1)}` });
      }
    };
    for (const [placed, where] of this.places) {
      const { spec } = controlSpec(placed);
      const presses = [spec.tap, spec.hold, spec.down, spec.up].filter((press) => press !== undefined);
      check(presses, `The key at ${where[0] ?? ""}`);
      const [first, second] = where;
      if (first === undefined || second === undefined) continue;
      if (presses.some((press) => valueEffects(press).some(isMessage))) throw new Error(PRESS_REFUSAL(first, second, "its presses change UI state"));
      if (presses.some((press) => typeof press === "function")) {
        throw new Error(PRESS_REFUSAL(first, second, "its presses are functions, so they may change UI state"));
      }
    }
    for (const [number, dialControl] of Object.entries(this.spec.dials ?? {})) {
      const { spec } = controlSpec(dialControl);
      check([spec.press, spec.hold, spec.tap], `Dial ${number}`);
    }
    if (this.spec.strip !== undefined) check([controlSpec(this.spec.strip).spec.tap], "The strip layer");
    const seen = new Map<string, ClaimedAction>();
    for (const { effects, who } of followOns) this.checkFollowOns(effects, who, seen);
  }

  // ------------------------------------------------------------ the clock

  /** The deck clock on the beat: the beat the exact clock is in. */
  private beat(): number {
    return beatAtOrBefore(this.clock);
  }

  private now(): Date {
    return new Date(this.beat());
  }

  /**
   * The earliest moment after the exact clock at which something falls due,
   * if any. A container on the page showing whose `shows` read the clock
   * makes the next beat due: it closes, or opens, on the beat its answer
   * changes, whether or not anything is drawn then.
   */
  private nextDue(withDueWork = true): number | undefined {
    let next: number | undefined;
    const consider = (at: number | undefined) => {
      if (at !== undefined && at > this.clock && (next === undefined || at < next)) next = at;
    };
    if ((this.containers.get(this.page) ?? []).some((instance) => instance.shown?.deps.now === true)) consider(this.beat() + BEAT_MS);
    for (const entry of this.values.values()) consider(entry.expiresAt);
    for (const timer of this.timers) consider(timer.at);
    // A stopped deck fetches and connects nothing, so no fetch or reconnection of it is due.
    if (!this.stopped) {
      for (const state of this.sourceStates.values()) {
        consider(state.nextPollAt);
        consider(state.nextConnectAt);
        // A moment performed is never after the clock, so it is never considered.
        if (withDueWork && state.kept?.active === undefined) consider(state.kept?.due?.at);
      }
    }
    return next;
  }

  /**
   * The earliest moment after the exact clock at which an animation in the
   * trees last drawn starts. It reads those trees and runs no deck code, so
   * asking when the surface should next draw never runs a `show` or a style.
   */
  private nextAnimationStart(): number | undefined {
    const now = new Date(this.clock);
    let next: number | undefined;
    for (const { styled, layer } of this.rendered.values()) {
      next = earliest(next, nextMotionStart(styled, now));
      next = earliest(next, nextMotionStart(layer, now));
    }
    return next;
  }

  /** Perform what is due at the clock: expiries, timers, polls and connections, and containers whose answer may have changed. */
  private fireDue(): void {
    this.resolveContainers();
    for (const [definition, entry] of this.values) {
      if (entry.expiresAt !== undefined && entry.expiresAt <= this.clock) this.resetState(definition);
    }
    for (const timer of [...this.timers]) {
      if (timer.at <= this.clock) {
        this.timers.delete(timer);
        timer.resolve();
      }
    }
    if (!this.stopped) {
      for (const state of this.sourceStates.values()) {
        if (state.nextPollAt !== undefined && state.nextPollAt <= this.clock) this.poll(state);
        if (state.nextConnectAt !== undefined && state.nextConnectAt <= this.clock) this.connect(state);
      }
    }
  }

  private setClock(ms: number): void {
    const before = this.beat();
    this.clock = ms;
    if (this.beat() !== before) this.touched();
  }

  private advanceTo(moment: Date): void {
    const target = moment.getTime();
    if (Number.isNaN(target)) throw new RangeError("advanceTo takes a moment; got an invalid Date.");
    if (target <= this.clock) return;
    // Due work is not a stop on the walk: what falls due on the way is
    // performed at its end, late by the length of the jump, as after a restart.
    for (;;) {
      const next = this.nextDue(false);
      if (next === undefined || next > target) break;
      this.setClock(next);
      this.fireDue();
    }
    this.setClock(target);
    this.fireDue();
    this.performDue();
  }

  /** Something a view could read changed. */
  private touched(): void {
    this.revision += 1;
  }

  // ------------------------------------------------------------ the view

  /**
   * A view of the deck now. Given `deps`, it records what it touched: the
   * clock and the page through their getters, so only a read marks them.
   */
  private view(deps: Deps | undefined): View {
    // eslint-disable-next-line @typescript-eslint/no-this-alias -- the view's getters read the running deck
    const self = this;
    return {
      get now() {
        if (deps !== undefined) deps.now = true;
        return self.now();
      },
      get page() {
        if (deps !== undefined) deps.page = true;
        return self.page;
      },
      data<Data>(source: Source<Data>): Reading<Data> {
        const state = self.sourceState(source);
        deps?.sources.set(source, state.version);
        return self.reading(state) as Reading<Data>;
      },
      state<S>(ref: StateRef<S>): S {
        const definition = stateDefinition(ref);
        deps?.states.set(definition, self.stateVersions.get(definition) ?? 0);
        return self.valueOf(definition) as S;
      },
    };
  }

  private reading(state: SourceState): Reading<unknown> {
    const hold = state.kept;
    if (hold !== undefined) {
      return {
        value: hold.status === "loaded" ? state.value : undefined,
        stale: hold.readFailure !== undefined || hold.saveFailure !== undefined,
        expected: hold.takeBacks.size > 0 || hold.pressesWaiting > 0,
        missingSecret: undefined,
      };
    }
    const overlays = this.overlays.get(state.source) ?? [];
    let value = state.value;
    if (value !== undefined) for (const overlay of overlays) value = overlay.change(value);
    return { value, stale: state.stale, expected: overlays.length > 0, missingSecret: state.stale ? state.missingSecret : undefined };
  }

  /**
   * Refuse a source whose name another source or feed of the deck already has
   * (in the deck, or in `pending`, the names an unperformed set would add).
   * This is the one copy of that rule: reading a source and admitting an
   * expected change both call it, so neither leaves a name claimed by a source
   * that was refused.
   */
  private refuseClashingName(source: Source<unknown>, pending?: Map<string, Source<unknown>>): void {
    const named = this.sourceNames.get(source.name) ?? pending?.get(source.name);
    if (named !== undefined && named !== source) {
      throw new Error(`Two sources or feeds are named ${JSON.stringify(source.name)}. Give each source and feed its own name.`);
    }
  }

  /**
   * What the deck knows of a source, starting its polling or connection the
   * first time it is asked. A source first read while drawing or pressing
   * is fetched or connected once that read is over, not at the next moment
   * something falls due, so a control that starts reading it does not wait
   * for the clock to move.
   */
  private sourceState(source: Source<unknown>): SourceState {
    let state = this.sourceStates.get(source);
    if (state === undefined) {
      const internals = sourceInternals(source);
      this.refuseClashingName(source);
      this.sourceNames.set(source.name, source);
      const created: SourceState = {
        source,
        value: undefined,
        stale: false,
        failure: undefined,
        missingSecret: undefined,
        version: 0,
        seq: 1,
        everConnected: false,
        nextPollAt: internals.kind === "polled" ? this.clock : undefined,
        openFetch: undefined,
        connection: undefined,
        nextConnectAt: internals.kind === "feed" ? this.clock : undefined,
        backoffMs: 1_000,
        kept:
          internals.kind === "kept"
            ? { internals, status: "loading", readFailure: undefined, saveFailure: undefined, writes: 0, waiting: [], takeBacks: new Set(), pressesWaiting: 0, saving: false, queued: undefined, due: undefined, performed: new Map(), waitingDue: undefined, active: undefined }
            : undefined,
      };
      state = created;
      this.sourceStates.set(source, created);
      if (created.kept !== undefined) {
        this.load(created);
        return created;
      }
      queueMicrotask(() => {
        if (this.stopped) return;
        const due = (at: number | undefined) => at !== undefined && at <= this.clock;
        if (!due(created.nextPollAt) && !due(created.nextConnectAt)) return;
        if (due(created.nextPollAt)) this.poll(created);
        if (due(created.nextConnectAt)) this.connect(created);
        this.changed();
      });
    }
    return state;
  }

  private nextInOrder(): number {
    this.order += 1;
    return this.order;
  }

  private bumpSource(state: SourceState): void {
    state.version += 1;
    this.touched();
  }

  // ------------------------------------------------------------ UI state

  private valueOf(definition: StateDefinition): unknown {
    if (definition.scope !== undefined && !this.openScopes.has(definition.scope)) return definition.initial;
    const entry = this.values.get(definition);
    return entry === undefined ? definition.initial : entry.value;
  }

  private bumpState(definition: StateDefinition): void {
    this.stateVersions.set(definition, (this.stateVersions.get(definition) ?? 0) + 1);
    this.touched();
  }

  private resetState(definition: StateDefinition): void {
    if (this.values.delete(definition)) this.bumpState(definition);
  }

  private sendMessage(definition: StateDefinition, handler: string, effect: Do): void {
    // A message for a container showing that has closed has no owner left to change.
    if (definition.scope !== undefined && !this.openScopes.has(definition.scope)) return;
    const handle = definition.on[handler];
    if (handle === undefined) throw new Error(`${definition.name} has no message ${JSON.stringify(handler)}.`);
    const value = handle(this.valueOf(definition), { now: this.now(), payload: doPayload(effect).payload });
    const ends = definition.expires?.(value);
    const expiresAt = ends === undefined ? undefined : snapToBeat(ends).getTime();
    if (expiresAt !== undefined && expiresAt <= this.clock) this.values.delete(definition);
    else this.values.set(definition, { value, expiresAt });
    this.bumpState(definition);
  }

  // ------------------------------------------------------------ data from the world

  /**
   * A report of data: drop the expected changes of runs that finished before
   * this report's fetch started, then take the data.
   *
   * @param fetchedFrom - Where the fetch's start falls in the deck's order of events.
   */
  private takeReport(state: SourceState, value: unknown, fetchedFrom: number): void {
    for (const run of [...this.held]) {
      if (run.finishedAt !== undefined && run.finishedAt <= fetchedFrom) this.dropOverlays(run, state.source);
    }
    state.value = value;
    state.stale = false;
    state.missingSecret = undefined;
    this.bumpSource(state);
  }

  private dropOverlays(run: Run, source?: Source<unknown>): void {
    for (let index = run.overlays.length - 1; index >= 0; index -= 1) {
      const overlay = run.overlays[index];
      if (overlay !== undefined && (source === undefined || overlay.source === source)) {
        run.overlays.splice(index, 1);
        const laid = this.overlays.get(overlay.source);
        if (laid !== undefined) {
          laid.splice(laid.indexOf(overlay), 1);
          if (laid.length === 0) this.overlays.delete(overlay.source);
        }
        this.bumpSource(this.sourceState(overlay.source));
      }
    }
    this.release(run);
  }

  /** Let a run go once its execution settled and it lays no expected change over the data. */
  private release(run: Run): void {
    if (run.settled && run.overlays.length === 0) this.held.delete(run);
  }

  private receive(state: SourceState, event: unknown): void {
    const internals = sourceInternals(state.source) as FeedInternals;
    const violations = schemaViolations(schemaFor(state.source.shape), event);
    if (violations.length > 0) {
      this.log(`${state.source.name}: an event outside its shape was dropped: ${violations.join("; ")}`);
      return;
    }
    const stamped = { ...(event as object), at: this.now(), seq: state.seq };
    state.seq += 1;
    const kept = [...((state.value as readonly unknown[] | undefined) ?? []), stamped].slice(-internals.keep);
    this.takeReport(state, kept, this.nextInOrder());
  }

  private markConnected(state: SourceState): void {
    if (!state.everConnected) {
      state.everConnected = true;
      state.value = [];
    }
    state.stale = false;
    this.bumpSource(state);
  }

  /**
   * Fetch a polled source once through the world. The next fetch is due one
   * cadence after this one answers, so a slow fetch is never doubled. A
   * fetch superseded by a newer one of the same source (a replug) answers to
   * nobody: only the newest fetch's answer counts and schedules. Data
   * outside the source's shape is a failed fetch: the source keeps its last
   * data, marked stale, and the log says what was outside. A failure is
   * logged once, again only when its reason changes, and a recovery is logged
   * once. A fetch the world refused for a missing secret puts that secret on
   * the source's reading.
   */
  private poll(state: SourceState): void {
    const internals = sourceInternals(state.source);
    if (internals.kind !== "polled") return;
    state.nextPollAt = undefined;
    const thisFetch = {};
    state.openFetch = thisFetch;
    const startedAt = this.nextInOrder();
    const cadence = internals.definition.cadenceMs;
    const failed = (why: string, missingSecret?: MissingSecret) => {
      state.stale = true;
      state.missingSecret = missingSecret;
      this.bumpSource(state);
      this.logFailure(state, why);
    };
    this.world.fetch(state.source, { read: <Data>(source: KeptSource<Data>) => this.readKept(source) as Promise<Data> }).then(
      (data) => {
        if (this.stopped || state.openFetch !== thisFetch) return;
        state.openFetch = undefined;
        state.nextPollAt = this.clock + cadence;
        const violations = schemaViolations(schemaFor(state.source.shape), data);
        if (violations.length > 0) failed(`fetched data outside its shape: ${violations.join("; ")}`);
        else {
          this.logRecovery(state);
          this.takeReport(state, data, startedAt);
        }
        this.changed();
      },
      (error: unknown) => {
        if (this.stopped || state.openFetch !== thisFetch) return;
        state.openFetch = undefined;
        state.nextPollAt = this.clock + cadence;
        failed(error instanceof Error ? error.message : String(error), missingSecretOf(error));
        this.changed();
      },
    );
  }

  /** Log a source's failure unless the log already says the source is failing for this same reason. */
  private logFailure(state: SourceState, why: string): void {
    if (state.failure === why) return;
    state.failure = why;
    this.log(`${state.source.name}: ${why}`);
  }

  /**
   * Log, once, that a failing source is working again: a polled source's
   * fetch gave data in its shape, a feed delivered an event. Nothing is
   * logged for a source that was not failing.
   */
  private logRecovery(state: SourceState): void {
    if (state.failure === undefined) return;
    state.failure = undefined;
    this.log(`${state.source.name}: recovered`);
  }

  /**
   * Connect a feed through the world, and connect again when the connection
   * ends or fails. A connection the world refused for a missing secret puts
   * that secret on the feed's reading.
   */
  private connect(state: SourceState): void {
    state.nextConnectAt = undefined;
    const controller = new AbortController();
    state.connection = controller;
    this.markConnected(state);
    const again = (failed: boolean, why?: string, missingSecret?: MissingSecret) => {
      if (this.stopped || state.connection !== controller) return;
      state.connection = undefined;
      state.stale = true;
      state.missingSecret = missingSecret;
      this.bumpSource(state);
      if (why !== undefined) this.logFailure(state, why);
      state.nextConnectAt = this.clock + state.backoffMs;
      state.backoffMs = failed ? Math.min(60_000, state.backoffMs * 2) : 1_000;
      this.changed();
    };
    this.world
      .connect(state.source as Feed<unknown>, {
        emit: (event) => {
          if (state.connection === controller && !controller.signal.aborted) {
            state.backoffMs = 1_000;
            this.logRecovery(state);
            this.receive(state, event);
            this.changed();
          }
        },
        signal: controller.signal,
      })
      .then(
        () => { again(false); },
        (error: unknown) => { again(true, error instanceof Error ? error.message : String(error), missingSecretOf(error)); },
      );
  }

  /** The device was replugged: fetch every polled source now, connect every feed again, and show everything again. */
  private replugged(): void {
    for (const state of this.sourceStates.values()) {
      const internals = sourceInternals(state.source);
      if (state.kept !== undefined) {
        if (state.kept.status === "unreadable") this.load(state);
        else if (state.kept.saveFailure !== undefined && state.kept.status === "loaded") void this.save(state);
      } else if (internals.kind === "polled") {
        // Fetched again even with a fetch in flight, which the new fetch supersedes: one that hangs on the old connection would otherwise end polling for good.
        state.nextPollAt = this.clock;
      } else {
        const connection = state.connection;
        state.connection = undefined;
        connection?.abort(new Error("The device was replugged."));
        state.backoffMs = 1_000;
        state.nextConnectAt = this.clock;
      }
    }
    for (const id of this.rendered.keys()) this.resend.add(id);
    this.fireDue();
  }

  // ------------------------------------------------------------ runs

  /**
   * Start a run of an admitted action. Everything that can refuse was decided
   * by `admit`, which also worked out `expected`, so this only changes state.
   */
  private startRun(target: ActionTarget, effect: Do, expected: readonly ExpectedChangeInternals[]): void {
    const kept = [...new Set(expected.filter(({ source }) => sourceInternals(source).kind === "kept").map(({ source }) => this.sourceState(source)))];
    const arrivedAt = this.nextInOrder();
    const gate = this.duePerformance;
    const checkDue = gate?.initializing === true;
    if (gate !== undefined) {
      gate.started += 1;
      gate.waiting += 1;
      gate.open += 1;
      gate.pending += 1;
    }
    const groupWait = gate !== undefined && this.groupBusy(target.group);
    if (groupWait) this.announceDueWait(gate);
    if (kept.length === 0 && this.waitingPresses.length === 0 && this.heldWrites.length === 0 && !groupWait) {
      this.startLoadedRun(arrivedAt, target, effect, expected, gate, checkDue);
      return;
    }
    // A press whose kept data has not loaded starts once it has, so a run
    // never reads kept data its own press has not written. A later press
    // that must follow it waits behind it, so presses keep input order.
    this.waitingPresses.push({ arrivedAt, target, effect, expected, kept, gate, checkDue });
    for (const state of kept) {
      if (state.kept !== undefined) state.kept.pressesWaiting += 1;
      this.bumpSource(state);
    }
    for (const state of kept) if (state.kept?.status === "unreadable") this.load(state);
    this.startWaitingPresses();
  }

  /**
   * Walk the waiting presses and the held writes together, in input order.
   * A held write is applied once no press still waiting ahead of it could
   * supersede its run, and no press or write still waiting ahead of it
   * changes its kept source. A press starts once its kept data has loaded
   * or could not be read, and no press or held write still waiting ahead of
   * it is in its exclusive group or changes one of its kept sources. So a
   * write lands before every press that came after it, and after every
   * press that came before it.
   */
  private startWaitingPresses(): void {
    // A run started by the walk may write at once, behind a press later in
    // the same walk: walk again until a pass starts nothing and applies nothing.
    for (let progress = true; progress; ) progress = this.walkWaiting();
  }

  /** One pass of {@link startWaitingPresses} over a snapshot of what waits: whether it started a press or applied a held write. */
  private walkWaiting(): boolean {
    let progress = false;
    const blockedGroups = new Set<GroupInternals>();
    const blockedKept = new Set<SourceState>();
    const inOrder = [
      ...this.waitingPresses.map((press) => ({ at: press.arrivedAt, press, held: undefined })),
      ...this.heldWrites.map((held) => ({ at: held.calledAt, press: undefined, held })),
    ].sort((one, other) => one.at - other.at);
    for (const { press, held } of inOrder) {
      if (held !== undefined) {
        // A press performed earlier in this walk may have dropped it.
        if (!this.heldWrites.includes(held)) continue;
        if (this.contested(held.run, held.calledAt) || blockedKept.has(held.state)) {
          blockedGroups.add(held.run.target.group);
          blockedKept.add(held.state);
          continue;
        }
        this.heldWrites.splice(this.heldWrites.indexOf(held), 1);
        held.apply();
        progress = true;
        continue;
      }
      if (!this.waitingPresses.includes(press)) continue;
      const follows = (press.target.group.exclusive && blockedGroups.has(press.target.group)) || press.kept.some((state) => blockedKept.has(state));
      const loading = press.kept.some((state) => state.kept?.status === "loading");
      const groupWait = press.gate !== undefined && this.groupBusy(press.target.group);
      if (groupWait) this.announceDueWait(press.gate);
      if (follows || loading || groupWait) {
        blockedGroups.add(press.target.group);
        for (const state of press.kept) blockedKept.add(state);
        continue;
      }
      this.waitingPresses.splice(this.waitingPresses.indexOf(press), 1);
      for (const state of press.kept) {
        if (state.kept !== undefined) state.kept.pressesWaiting -= 1;
        this.bumpSource(state);
      }
      this.startLoadedRun(press.arrivedAt, press.target, press.effect, press.expected, press.gate, press.checkDue);
      progress = true;
    }
    return progress;
  }

  /**
   * Whether a press of the run's exclusive group arrived before `calledAt`
   * and still waits, so whether that press supersedes the run is not yet
   * known.
   */
  private contested(run: Run, calledAt: number): boolean {
    return run.target.group.exclusive && this.waitingPresses.some((press) => press.target.group === run.target.group && press.arrivedAt < calledAt);
  }

  /**
   * Whether a run's write to a kept source, made at `calledAt`, must be held
   * rather than applied now: a press still waiting ahead of it might
   * supersede its run, or a press or held write still waiting ahead of it
   * changes the same kept source.
   */
  private mustHold(run: Run, state: SourceState, calledAt: number): boolean {
    return (
      this.contested(run, calledAt) ||
      this.waitingPresses.some((press) => press.arrivedAt < calledAt && press.kept.includes(state)) ||
      this.heldWrites.some((held) => held.calledAt < calledAt && held.state === state)
    );
  }

  /** A press of an exclusive group is performed: drop the writes its group's runs made after it arrived. */
  private dropHeldWrites(group: GroupInternals, arrivedAt: number): void {
    for (const held of [...this.heldWrites]) {
      if (held.run.target.group !== group || held.calledAt < arrivedAt) continue;
      this.heldWrites.splice(this.heldWrites.indexOf(held), 1);
      const { signal } = held.run.controller;
      held.drop(signal.aborted ? abortError(signal) : new Error(`${held.run.action} was superseded by another run of its group.`));
    }
  }

  /**
   * Start a run whose kept data has loaded, or say why it is not performed:
   * a kept source it changes could not be read, or the change to it throws
   * or falls outside its shape. Each change to a kept source is written
   * now, with what it would take back. A run that is part of due work
   * (`gate`) can be displaced only by an earlier press changing its due
   * moment, and reaches the world only once its changes have been kept. Period ordering follows
   * {@link KeptSourceSpec.due}; actions within one period still have the
   * group's usual supersession behavior.
   */
  private startLoadedRun(arrivedAt: number, target: ActionTarget, effect: Do, expected: readonly ExpectedChangeInternals[], gate: DuePerformance | undefined, checkDue: boolean): void {
    if (this.stopped) {
      this.endDueRun(gate);
      this.dueRunEnded(gate, { kind: "withheld", why: "The deck stopped." });
      return;
    }
    const unreadable = expected.map(({ source }) => this.sourceState(source)).find((state) => state.kept !== undefined && state.kept.status !== "loaded");
    if (unreadable !== undefined) {
      const why = `${unreadable.source.name} could not be read: ${unreadable.kept?.readFailure ?? "it has not loaded"}`;
      this.log(`${target.name} was not performed: ${why}`);
      this.endDueRun(gate);
      this.dueRunEnded(gate, { kind: "withheld", why });
      return;
    }
    const { hasPayload, payload } = doPayload(effect);
    const superseded = gate === undefined && target.group.exclusive ? [...this.held].filter((run) => run.target.group === target.group && run.status === "open") : [];
    // Each change applies to what is kept once the runs this press
    // supersedes are taken back, and is checked before anything is
    // superseded or written: a press refused here leaves everything as it was.
    const after = new Map(this.takeBackWrites(superseded).map(({ state, value }) => [state, value]));
    const values = new Map<SourceState, unknown>();
    for (const { source, change } of expected) {
      const state = this.sourceState(source);
      if (state.kept === undefined) continue;
      const value = values.has(state) ? values.get(state) : after.has(state) ? after.get(state) : state.value;
      const next = this.keptChange(state, value, change);
      if ("refused" in next) {
        const why = `${source.name}: ${next.refused}`;
        this.log(`${target.name} was not performed: ${why}`);
        this.endDueRun(gate);
        this.dueRunEnded(gate, { kind: "withheld", why });
        return;
      }
      values.set(state, next.value);
    }
    let endedOnce = false;
    const endRun = () => {
      if (endedOnce) return;
      endedOnce = true;
      this.endDueRun(gate);
    };
    const run: Run = { arrivedAt, checkDue, target, action: target.name, status: "open", settled: false, overlays: [], followOn: doFollowOn(effect), takeBacks: [], finishedAt: undefined, controller: new AbortController(), due: gate, gated: gate !== undefined, end: endRun };
    this.withPressChanges(() => {
      for (const each of superseded) this.supersede(each, gate, arrivedAt);
      if (gate === undefined && target.group.exclusive) this.dropHeldWrites(target.group, arrivedAt);
      for (const [state, next] of values) {
        const hold = state.kept;
        if (hold === undefined) continue;
        const before = state.value;
        const settled = this.keepValue(state, next, gate, gate === undefined ? arrivedAt : undefined);
        gate?.saves.push({ state, settled });
        const takeBack: TakeBack = { state, before, writesAt: hold.writes };
        run.takeBacks.push(takeBack);
        hold.takeBacks.add(takeBack);
      }
    });
    for (const { source, change } of expected) {
      if (sourceInternals(source).kind === "kept") continue;
      const overlay: Overlay = { run, source, change };
      run.overlays.push(overlay);
      const laid = this.overlays.get(source) ?? [];
      laid.push(overlay);
      this.overlays.set(source, laid);
      this.bumpSource(this.sourceState(source));
    }
    this.held.add(run);
    if (gate === undefined) {
      this.perform(run, payload, hasPayload);
      return;
    }
    if (gate.performing) gate.runs.push({ run, payload, hasPayload });
    else this.openGate(gate, [{ run, payload, hasPayload }]);
  }

  /**
   * Another run displaced this run in its exclusive group. Release waits
   * immediately, take back changes still owned by it, and account for due
   * work already handed to the world even if the execution never settles.
   * A take-back made by a press has that press's input order; it is not
   * a write by the displaced due work.
   */
  private supersede(run: Run, causedByDue: DuePerformance | undefined, pressAt: number): void {
    run.status = "superseded";
    run.controller.abort(new Error(`${run.action} was superseded by another run of its group.`));
    void this.takeBack(run, causedByDue, pressAt);
    this.dropOverlays(run);
    if (run.due !== undefined && !run.gated && !this.stopped) {
      run.due.explained = true;
      this.log(`${run.due.state.source.name}: what was due at ${new Date(run.due.at).toISOString()} was not performed: ${run.action} was superseded by another run of its group.`);
    }
    run.end();
  }

  private finishRun(run: Run): void {
    run.status = "worked";
    run.end();
    run.finishedAt = this.nextInOrder();
    this.endTakeBacks(run);
    this.release(run);
  }

  /**
   * Report a failure and finish saving any take-back before settlement.
   * Due work reports its source and moment once regardless of which
   * changes ordinary rollback can still take back, including an own write.
   */
  private async failRunWith(run: Run, message: string): Promise<void> {
    run.status = "failed";
    if (run.due !== undefined) run.due.explained = true;
    try {
      this.log(`${run.action} failed: ${message}`);
      const due = run.due;
      if (due !== undefined && !due.failureReported) {
        due.failureReported = true;
        this.log(`${due.state.source.name}: what was due at ${new Date(due.at).toISOString()} was not performed: ${run.action} failed: ${message}`);
      }
    } finally {
      const kept = this.takeBack(run, run.due);
      this.dropOverlays(run);
      await kept;
    }
  }

  // ------------------------------------------------------------ kept data

  /**
   * Read what is kept for a kept source from the world. Data that no longer
   * fits the shape is logged once and replaced by `initial`; a failed read
   * leaves no value, marked stale. Either way, what waits for the load runs.
   */
  private load(state: SourceState): void {
    const hold = state.kept;
    if (hold === undefined) return;
    hold.status = "loading";
    const loaded = (json: unknown) => {
      hold.status = "loaded";
      if (json === undefined) state.value = hold.internals.initial;
      else {
        const read = readKept(hold.internals.schema, json);
        if ("data" in read) state.value = read.data;
        else {
          state.value = hold.internals.initial;
          this.log(`${state.source.name}: what was kept does not fit its shape (${read.violations.join("; ")}); starting from its initial value`);
        }
      }
      if (hold.readFailure !== undefined) {
        hold.readFailure = undefined;
        if (hold.saveFailure === undefined) this.logRecovery(state);
      }
      this.reckonDue(state);
    };
    const failed = (error: unknown) => {
      hold.status = "unreadable";
      state.value = undefined;
      hold.due = undefined;
      hold.readFailure = error instanceof Error ? error.message : String(error);
      this.logFailure(state, `could not be read: ${hold.readFailure}`);
    };
    const settled = () => {
      this.bumpSource(state);
      for (const waiting of hold.waiting.splice(0)) waiting();
      if (this.stopped) return;
      this.startWaitingPresses();
      this.changed();
    };
    let asked: Promise<unknown>;
    try {
      asked = this.world.load(hold.internals.source);
    } catch (error) {
      asked = Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
    asked.then(
      (json) => { loaded(json); settled(); },
      (error: unknown) => { failed(error); settled(); },
    );
  }

  /**
   * Call `then` once a kept source's data has loaded, or once a read of it
   * has failed: at once when it is loaded, after the read in progress, or
   * after reading it again when it could not be read.
   */
  private whenLoaded(state: SourceState, then: () => void): void {
    const hold = state.kept;
    if (hold === undefined || hold.status === "loaded") {
      then();
      return;
    }
    hold.waiting.push(then);
    if (hold.status === "unreadable") this.load(state);
  }

  /** The deck's state of a kept source, starting it when first asked. */
  private keptState(source: Source<unknown>): SourceState {
    if (sourceInternals(source).kind !== "kept") throw new TypeError(`${source.name} is not a kept source; read and write take a kept source.`);
    return this.sourceState(source);
  }

  /** A change applied to kept data, checked against the shape: the new value, or why it is refused. */
  private keptChange(state: SourceState, value: unknown, change: (data: unknown) => unknown): { readonly value: unknown } | { readonly refused: string } {
    let next: unknown;
    try {
      next = change(value);
    } catch (error) {
      return { refused: error instanceof Error ? error.message : String(error) };
    }
    const violations = state.kept === undefined ? [] : schemaViolations(state.kept.internals.schema, next);
    return violations.length > 0 ? { refused: `a write outside its shape was refused: ${violations.join("; ")}` } : { value: next };
  }

  /** What a kept source holds, once loaded: a run's and a fetch's `read`. */
  private readKept(source: Source<unknown>): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const state = this.keptState(source);
      this.whenLoaded(state, () => {
        if (state.kept?.status === "loaded") resolve(state.value);
        else reject(new Error(`${source.name} could not be read: ${state.kept?.readFailure ?? "it has not loaded"}`));
      });
    });
  }

  /**
   * A run's `write`: apply a change to what is kept at that moment, keep it,
   * and end the run's own take-back of that kept source. A write is held
   * while a press or write that came before it still waits (see
   * `mustHold`), and applied in input order once nothing ahead of it waits.
   * A write is dropped when it would land over a newer press, or after the
   * deck stopped: when made after its run is no longer open or the deck
   * has stopped, or when held behind a press of its run's exclusive group
   * that is then performed.
   *
   * Every rejection of a write, dropped or failed, is logged once and
   * marked handled before it is raised: code that awaits the write still
   * sees it, and a write nothing awaits (a callback, a timer, a write the
   * run never awaited) never surfaces as an unhandled rejection, which
   * would end a deck worker.
   */
  private writeKept(source: Source<unknown>, change: (data: unknown) => unknown, run: Run): Promise<void> {
    const calledAt = this.nextInOrder();
    // `void` is a write's promised value: a write resolves to nothing.
    // eslint-disable-next-line @typescript-eslint/no-invalid-void-type
    const { promise: written, resolve, reject } = Promise.withResolvers<void>();
    const settled = new Error(`${source.name}: the run of ${run.action} has ended, so its write was dropped`);
    const drop = (why: Error) => {
      this.log(`${source.name}: a write from the run of ${run.action} was dropped: ${why === settled ? `the run of ${run.action} has ended` : why.message}`);
      written.catch(() => undefined);
      reject(why);
    };
    const fail = (why: Error) => {
      this.log(`${source.name}: a write from the run of ${run.action} failed: ${why.message}`);
      written.catch(() => undefined);
      reject(why);
    };
    /** Why a write is dropped now: the abort's reason, the deck's stop, or, unless `held`, the run having settled. */
    const ended = (held: boolean): Error | undefined => {
      if (run.controller.signal.aborted) return abortError(run.controller.signal);
      if (this.stopped) return new Error("The deck stopped.");
      if (!held && run.status !== "open") return settled;
      return undefined;
    };
    let state: SourceState;
    try {
      state = this.keptState(source);
    } catch (error) {
      fail(error instanceof Error ? error : new Error(String(error)));
      return written;
    }
    const apply = (held: boolean) => {
      const late = ended(held);
      if (late !== undefined) {
        drop(late);
        return;
      }
      if (state.kept?.status !== "loaded") {
        fail(new Error(`${source.name} could not be read: ${state.kept?.readFailure ?? "it has not loaded"}`));
        return;
      }
      const next = this.keptChange(state, state.value, change);
      if ("refused" in next) {
        fail(new Error(`${source.name}: ${next.refused}`));
        return;
      }
      for (const takeBack of run.takeBacks.filter((each) => each.state === state)) this.endTakeBack(run, takeBack);
      void this.withPressChanges(() => this.keepValue(state, next.value, run.due, run.due === undefined ? run.arrivedAt : undefined)).then(() => { resolve(); });
      if (!this.stopped) this.changed();
    };
    const early = ended(false);
    if (early !== undefined) {
      drop(early);
      return written;
    }
    this.whenLoaded(state, () => {
      const late = ended(false);
      if (late === undefined && this.mustHold(run, state, calledAt)) this.heldWrites.push({ run, state, calledAt, apply: () => { apply(true); }, drop });
      else apply(false);
    });
    return written;
  }

  /**
   * Hold a kept source's new value, work out what it now has due, and save
   * it; a write. Resolves once the save that covers it has settled: to why
   * it failed, or `undefined` once kept.
   */
  private keepValue(state: SourceState, value: unknown, due: DuePerformance | undefined, pressAt?: number): Promise<string | undefined> {
    const before = state.value;
    state.value = value;
    if (state.kept !== undefined) state.kept.writes += 1;
    this.bumpSource(state);
    if (due === undefined && pressAt !== undefined) this.recordPressChange(state, before, value, pressAt);
    this.reckonDue(state);
    return this.save(state);
  }

  /**
   * Collect a press's net change without judging a take-back that its own
   * replacement write immediately restores. Snapshot its final value too:
   * a later due write is a different change, not part of this press.
   */
  private recordPressChange(state: SourceState, before: unknown, after: unknown, pressAt: number): void {
    let changes = this.pressChanges.get(pressAt);
    if (changes === undefined) {
      changes = new Map();
      this.pressChanges.set(pressAt, changes);
    }
    const first = changes.get(state);
    if (first === undefined) changes.set(state, { before, after });
    else first.after = after;
  }

  /** Compare complete admissions before another waiting action can apply its expected ending. */
  private withPressChanges<Result>(change: () => Result): Result {
    this.pressChangeDepth += 1;
    try {
      return change();
    } finally {
      this.pressChangeDepth -= 1;
      if (this.pressChangeDepth === 0) {
        const settled = [...this.pressChanges];
        this.pressChanges.clear();
        let displaced = false;
        for (const [pressAt, changes] of settled) {
          for (const [state, values] of changes) {
            if (this.changedDueByPress(state, values.before, values.after, pressAt)) displaced = true;
          }
        }
        if (displaced) this.performDueSoon();
      }
    }
  }

  /**
   * An applied press can displace only original due effects that arrived
   * behind it. Compare due moments rather than source fields. No history
   * is retained for a future continuation to inherit.
   */
  private changedDueByPress(state: SourceState, before: unknown, after: unknown, pressAt: number): boolean {
    const performance = state.kept?.active;
    if (performance === undefined) return false;
    const waiting = this.waitingPresses.filter((press) => press.gate === performance && press.checkDue && press.arrivedAt > pressAt);
    const runs = [...this.held].filter((run) => run.due === performance && run.checkDue && run.arrivedAt > pressAt && run.status === "open");
    if (waiting.length === 0 && runs.length === 0) return false;
    if (this.workDue(state, before)?.at === this.workDue(state, after)?.at) return false;
    for (const press of waiting) {
      this.waitingPresses.splice(this.waitingPresses.indexOf(press), 1);
      for (const changed of press.kept) {
        if (changed.kept !== undefined) changed.kept.pressesWaiting -= 1;
        this.bumpSource(changed);
      }
      this.endDueRun(performance);
      this.dueRunEnded(performance, { kind: "stale" });
    }
    for (const run of runs) {
      run.status = "superseded";
      run.controller.abort(new Error("a press changed what was due"));
      if (run.gated) void this.settleGated(performance, run, { kind: "stale" }, true);
      else {
        void this.takeBack(run, run.due);
        this.dropOverlays(run);
        performance.explained = true;
        if (!performance.stale) this.log(`${state.source.name}: what was due at ${new Date(performance.at).toISOString()} was not performed: a press changed what was due`);
        performance.stale = true;
        run.end();
      }
    }
    return true;
  }

  /**
   * Save what a kept source holds. Saves go one at a time: one asked for
   * while another is in flight waits, and saves the latest value when it
   * goes, so the writes in between are never saved on their own. A failed
   * save leaves the value held and the kept source stale; it never rejects,
   * and resolves to why it failed, or `undefined` once kept.
   */
  private save(state: SourceState): Promise<string | undefined> {
    const hold = state.kept;
    if (hold === undefined) return Promise.resolve(undefined);
    if (hold.queued === undefined) {
      let settle: (failure: string | undefined) => void = () => undefined;
      const settled = new Promise<string | undefined>((resolve) => { settle = resolve; });
      hold.queued = { settled, settle };
    }
    const { settled } = hold.queued;
    if (!hold.saving) this.saveNext(state);
    return settled;
  }

  private saveNext(state: SourceState): void {
    const hold = state.kept;
    const round = hold?.queued;
    if (hold === undefined || round === undefined) return;
    hold.queued = undefined;
    hold.saving = true;
    let saving: Promise<void>;
    try {
      saving = this.world.keep(hold.internals.source, keptJson(state.value));
    } catch (error) {
      saving = Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
    saving
      .then(
        (): string | undefined => {
          if (hold.saveFailure === undefined) return undefined;
          hold.saveFailure = undefined;
          if (hold.readFailure === undefined) this.logRecovery(state);
          return undefined;
        },
        (error: unknown): string => {
          const failure = error instanceof Error ? error.message : String(error);
          hold.saveFailure = failure;
          this.logFailure(state, `could not be kept: ${failure}`);
          return failure;
        },
      )
      .then((failure) => {
        hold.saving = false;
        this.bumpSource(state);
        round.settle(failure);
        if (hold.queued !== undefined) this.saveNext(state);
        if (!this.stopped) this.changed();
      }, () => undefined);
  }

  /** A run failed or was superseded: take back each change its press wrote, unless something else wrote that kept source since. */
  private takeBack(run: Run, causedByDue: DuePerformance | undefined, pressAt = run.arrivedAt): Promise<void> {
    const writes = this.takeBackWrites([run]);
    for (const takeBack of [...run.takeBacks]) this.endTakeBack(run, takeBack);
    return this.withPressChanges(() => Promise.all(writes.map(({ state, value }) => this.keepValue(state, value, causedByDue, causedByDue === undefined ? pressAt : undefined)))).then(() => undefined);
  }

  /**
   * The writes that taking back these runs, in turn, would make, without
   * making them: each run's change to a kept source goes back to the value
   * from before its press when nothing else has written that kept source
   * since. Each write it plans counts as one, as `keepValue` counts it.
   */
  private takeBackWrites(runs: readonly Run[]): readonly { readonly state: SourceState; readonly value: unknown }[] {
    const writes = new Map<SourceState, number>();
    const planned: { readonly state: SourceState; readonly value: unknown }[] = [];
    for (const run of runs) {
      for (const { state, before, writesAt } of run.takeBacks) {
        const count = writes.get(state) ?? state.kept?.writes;
        if (count !== writesAt) continue;
        planned.push({ state, value: before });
        writes.set(state, count + 1);
      }
    }
    return planned;
  }

  /** A run worked: its press's changes stay kept and can no longer be taken back. */
  private endTakeBacks(run: Run): void {
    for (const takeBack of [...run.takeBacks]) this.endTakeBack(run, takeBack);
  }

  private endTakeBack(run: Run, takeBack: TakeBack): void {
    run.takeBacks = run.takeBacks.filter((each) => each !== takeBack);
    takeBack.state.kept?.takeBacks.delete(takeBack);
    this.bumpSource(takeBack.state);
  }

  // ------------------------------------------------------------ due work

  /**
   * Work out what a kept source has due from the data it now holds: at
   * each load, write and take-back. A moment the clock has already reached
   * is performed once the current call returns, never in the middle of the
   * write that made it due. What `due` gives that is not due work, or a
   * `due` that throws, is logged and treated as nothing due, so the load,
   * write or take-back that asked goes on as usual.
   */
  private reckonDue(state: SourceState): void {
    const hold = state.kept;
    if (hold === undefined || hold.active !== undefined) return;
    hold.due = this.workDue(state, state.value);
    if (hold.waitingDue?.performance.at !== hold.due?.at) hold.waitingDue = undefined;
    if (hold.due !== undefined && hold.due.at <= this.clock) this.performDueSoon();
  }

  /** Read the pure due description without starting work or scheduling another piece. */
  private workDue(state: SourceState, value: unknown): { readonly at: number; readonly work: DueWork } | undefined {
    const hold = state.kept;
    if (hold?.status !== "loaded" || hold.internals.due === undefined) return undefined;
    try {
      return dueWorkOf(hold.internals.due(value));
    } catch (error) {
      this.log(`${state.source.name}: what is due could not be worked out: ${error instanceof Error ? error.message : String(error)}`);
      return undefined;
    }
  }

  /** Perform the due work already past once the current call returns, and tell the surface. */
  private performDueSoon(): void {
    if (this.dueQueued) return;
    this.dueQueued = true;
    queueMicrotask(() => {
      this.dueQueued = false;
      if (this.stopped) return;
      this.startWaitingPresses();
      if (this.performDue()) this.changed();
    });
  }

  /**
   * Perform each kept source's due work whose moment the clock has reached,
   * unless this deck remembers performing that moment. Work found due at a
   * remembered moment, when nothing in the log accounts for it yet, is
   * logged once.
   *
   * @returns Whether any was performed.
   */
  private performDue(): boolean {
    if (this.stopped) return false;
    let performed = false;
    // An existing wait takes its turn before a source starts catching up
    // another period, so a busy recurring source cannot reclaim the group.
    const sources = [...this.sourceStates.values()].sort((one, two) => Number(two.kept?.waitingDue !== undefined) - Number(one.kept?.waitingDue !== undefined));
    for (const state of sources) {
      const hold = state.kept;
      const due = hold?.due;
      if (hold === undefined || hold.active !== undefined || due === undefined || due.at > this.clock) continue;
      const before = hold.performed.get(due.at);
      if (before === undefined) {
        this.performDueWork(state, hold, due);
        performed = true;
      } else if (!before) {
        hold.performed.set(due.at, true);
        this.log(`${state.source.name}: what is due at ${new Date(due.at).toISOString()} was performed already; it is performed again when the deck next starts`);
      }
    }
    return performed;
  }

  /** A due action waits for an unsettled execution; a press retains its ordinary supersession behavior. */
  private groupBusy(group: GroupInternals): boolean {
    return group.exclusive && [...this.held].some((run) => run.target.group === group && !run.settled && run.status !== "superseded");
  }

  /** Account for a group's wait once for the current piece, without calling it a dropped performance. */
  private announceDueWait(performance: DuePerformance | undefined): void {
    if (performance === undefined || performance.waited) return;
    performance.waited = true;
    this.log(`${performance.state.source.name}: what was due at ${new Date(performance.at).toISOString()} is waiting for an open run of its exclusive group`);
  }

  /**
   * Perform one kept source's due work, on time or late, as a press's
   * effects are performed, except that its runs start only once its changes
   * to kept data are kept. The moment is remembered, so it is not performed
   * again while the work stays due at it.
   */
  private performDueWork(state: SourceState, hold: KeptHold, due: { readonly at: number; readonly work: DueWork }): void {
    const { at, work } = due;
    const late = this.beat() > beatAtOrBefore(at);
    const now = late ? this.now() : new Date(at);
    const previous = hold.waitingDue;
    const performance: DuePerformance = previous?.performance ?? {
      state,
      at,
      lateAt: late ? now : undefined,
      pending: 0,
      initializing: true,
      saves: [],
      runs: [],
      performing: true,
      started: 0,
      waiting: 0,
      open: 0,
      failureReported: false,
      waited: false,
      announced: false,
      reached: false,
      stale: false,
      withheld: undefined,
      dropped: false,
      decided: false,
      explained: false,
    };
    const notPerformed = (error: unknown) => {
      performance.dropped = true;
      this.log(`${state.source.name}: what was due at ${new Date(at).toISOString()} was not performed: ${error instanceof Error ? error.message : String(error)}`);
    };
    let admitted: readonly AdmittedEffect[];
    try {
      admitted = previous?.admitted ?? this.admit(effectsOf(work.perform(now)), `what ${state.source.name} had due`);
    } catch (error) {
      hold.active = performance;
      hold.performed.set(at, false);
      notPerformed(error);
      performance.performing = false;
      performance.initializing = false;
      this.dueDone(performance);
      return;
    }
    if (admitted.some(({ effect }) => {
      const target = doTarget(effect);
      return target.kind === "action" && this.groupBusy(target.group);
    })) {
      hold.waitingDue = { performance, admitted };
      this.announceDueWait(performance);
      return;
    }
    hold.waitingDue = undefined;
    hold.active = performance;
    hold.performed.set(at, false);
    this.duePerformance = performance;
    try {
      this.performAdmitted(admitted);
    } catch (error) {
      // What admit cannot foresee, such as a message whose handler throws; the effects ahead of it were performed.
      notPerformed(error);
    } finally {
      this.duePerformance = undefined;
      performance.performing = false;
      performance.initializing = false;
    }
    this.openGate(performance, performance.runs.splice(0));
    if (performance.waiting === 0) this.dueDone(performance);
  }

  /** End one logical run once, releasing the next period only after its continuations have been registered. */
  private endDueRun(performance: DuePerformance | undefined): void {
    if (performance === undefined) return;
    performance.pending -= 1;
    this.endDuePeriod(performance);
  }

  /** Release the source only after this piece's effects and endings have been accounted for. */
  private endDuePeriod(performance: DuePerformance): void {
    if (performance.performing || performance.pending !== 0 || !performance.decided) return;
    const hold = performance.state.kept;
    if (hold?.active !== performance) return;
    hold.active = undefined;
    if (hold.performed.has(performance.at)) hold.performed.set(performance.at, performance.explained);
    if (!this.stopped) this.reckonDue(performance.state);
  }

  /**
   * Hand due work's runs to the world once every save the work has made so
   * far has settled, the kept source whose work it is has been saved as it
   * now stands. This is a persistence boundary within one open piece of
   * work; period ordering is given by {@link KeptSourceSpec.due}.
   * If any save failed, the deck could not keep that the work was done,
   * so none of the runs starts: each is taken back, and the
   * work stays due until the deck next starts. A run superseded while it
   * waited never reaches the world either.
   */
  private openGate(performance: DuePerformance, runs: readonly GatedRun[]): void {
    const hold = performance.state.kept;
    if (runs.length === 0 || hold === undefined) return;
    // Save the kept source itself even when the work changed nothing in it,
    // so a deck that no longer holds the data performs none of the runs.
    if (!performance.saves.some((save) => save.state === performance.state)) {
      performance.saves.push({ state: performance.state, settled: this.save(performance.state) });
    }
    const saves = [...performance.saves];
    const kept = Promise.all(saves.map((save) => save.settled)).then((failures) => {
      const failed = failures.findIndex((failure) => failure !== undefined);
      return failed === -1 ? undefined : `${saves[failed]?.state.source.name ?? ""} could not be kept: ${failures[failed] ?? ""}`;
    });
    for (const gated of runs) {
      void kept.then(async (unkept) => {
        try {
          if (!gated.run.gated || gated.run.settled) return;
          await this.leaveGate(performance, gated, unkept);
        } catch (error) {
          // A fault before reaching the world, such as a throwing late
          // log, must close the gate's run so the next period can proceed.
          // Once the run reached the world, callbacks cannot undo that fact.
          if (gated.run.gated && !gated.run.settled) {
            gated.run.status = "failed";
            await this.settleGated(performance, gated.run, { kind: "withheld", why: error instanceof Error ? error.message : String(error) }, true);
          }
        }
        if (!this.stopped) this.changed();
      }).catch(() => undefined);
      // The observer owns a throw from changed; it is never a failure of
      // work that already reached the world, nor an unhandled rejection.
    }
  }

  /**
   * A run of due work leaves its gate: handed to the world, or, when the
   * deck stopped, the run was superseded while it waited, or a save failed
   * (`unkept`), kept from it.
   */
  private async leaveGate(performance: DuePerformance, { run, payload, hasPayload }: GatedRun, unkept: string | undefined): Promise<void> {
    if (this.stopped || run.status !== "open") {
      const reason: unknown = run.controller.signal.reason;
      await this.settleGated(performance, run, { kind: "withheld", why: reason instanceof Error ? reason.message : String(reason) }, false);
    } else if (unkept === undefined) {
      this.announceDue(performance);
      run.gated = false;
      this.perform(run, payload, hasPayload);
      this.dueRunEnded(performance, { kind: "reached" });
    } else {
      run.status = "failed";
      await this.settleGated(performance, run, { kind: "withheld", why: unkept }, true);
    }
  }

  /**
   * Close a run kept from the world. Cleanup precedes attribution so even
   * a throwing host log cannot retain an open run. Stop preserves kept
   * data; a refused or stale run takes back only changes it still owns.
   */
  private async settleGated(performance: DuePerformance, run: Run, ending: DueRunEnding, takeBack: boolean): Promise<void> {
    run.gated = false;
    try {
      if (takeBack) {
        const kept = this.takeBack(run, run.due);
        this.dropOverlays(run);
        await kept;
      }
    } finally {
      run.settled = true;
      run.end();
      this.release(run);
      this.dueRunEnded(performance, ending);
      if (!this.stopped) this.performDueSoon();
    }
  }

  /** Log that due work was performed late, once, as it is first performed; not when it was logged as not performed. */
  private announceDue(performance: DuePerformance): void {
    if (performance.announced) return;
    performance.announced = true;
    if (performance.lateAt === undefined || performance.dropped) return;
    this.log(`${performance.state.source.name}: what was due at ${new Date(performance.at).toISOString()} was performed late, at ${performance.lateAt.toISOString()}`);
  }

  /**
   * One of due work's runs left the gate, never started, or settled in the
   * world. Once no run waits to leave the gate, say what became of the work.
   */
  private dueRunEnded(performance: DuePerformance | undefined, ending: DueRunEnding): void {
    if (performance === undefined) return;
    let newlyWithheld: string | undefined;
    switch (ending.kind) {
      case "reached":
        performance.waiting -= 1;
        performance.reached = true;
        break;
      case "worked":
        performance.open -= 1;
        break;
      case "unclean":
        // Failed or superseded in the world: the failure or supersession
        // has already been logged, so no performed-already line is needed.
        performance.open -= 1;
        performance.explained = true;
        break;
      case "stale":
        if (performance.decided && !performance.stale) newlyWithheld = "a press changed what was due";
        performance.waiting -= 1;
        performance.open -= 1;
        performance.stale = true;
        performance.explained = true;
        break;
      case "withheld":
        if (performance.decided && performance.withheld === undefined) newlyWithheld = ending.why;
        performance.waiting -= 1;
        performance.open -= 1;
        performance.withheld ??= ending.why;
        performance.explained = true;
        break;
      default: {
        const unhandled: never = ending;
        throw new Error(`Unhandled ending of a due run: ${String(unhandled)}`);
      }
    }
    this.endDuePeriod(performance);
    if (performance.waiting === 0 && !performance.performing && !performance.decided) this.dueDone(performance);
    if (newlyWithheld !== undefined && !this.stopped) {
      this.log(`${performance.state.source.name}: what was due at ${new Date(performance.at).toISOString()} was not performed: ${newlyWithheld}`);
    }
  }

  /**
   * Say what became of due work once its effects are performed and each of
   * its runs has been handed to the world, kept from it, or found not to
   * start. The check that the work is no longer due is made now, on the
   * changes its runs expected, as §4 has it: what a run's `write` or a
   * follow-on effect changes later is not seen.
   *
   * - no run reached the world, and one did not start because a press ahead
   *   of it changed what is due: not performed, and the moment is
   *   forgotten, since the work never reached the world;
   * - a run kept from the world: not performed, and the first reason why,
   *   even when another run of the work reached the world;
   * - performed, by runs handed to the world or by no run at all: still
   *   due, if the kept source still has it due at that moment.
   */
  private dueDone(performance: DuePerformance): void {
    performance.decided = true;
    try {
      const hold = performance.state.kept;
      if (this.stopped || hold === undefined) return;
      const name = performance.state.source.name;
      const moment = new Date(performance.at).toISOString();
      if (performance.stale && performance.withheld === undefined && !performance.dropped) {
        performance.explained = true;
        this.log(`${name}: what was due at ${moment} was not performed: a press changed what was due`);
        if (performance.reached) return;
        // A run found the work due elsewhere just now; a later take-back that
        // makes it due at this moment again works it out, and finds it forgotten.
        hold.performed.delete(performance.at);
        return;
      }
      if (performance.withheld !== undefined) {
        performance.explained = true;
        if (!performance.dropped) this.log(`${name}: what was due at ${moment} was not performed: ${performance.withheld}`);
        return;
      }
      if (performance.dropped) {
        performance.explained = true;
        return;
      }
      // No run: what it performed, its messages or page changes or nothing, was performed at once.
      if (performance.started === 0) this.announceDue(performance);
      if (this.workDue(performance.state, performance.state.value)?.at === performance.at) {
        performance.explained = true;
        this.log(`${name}: what was due at ${moment} is still due after it was performed; it is performed again when the deck next starts`);
      }
    } finally {
      this.endDuePeriod(performance);
    }
  }

  /**
   * Hand a run to the world with its context, then perform its results and
   * its Do's follow-on, each admitted on its own once it has worked. Runs
   * they start inherit the due period that owns this run, when there is one.
   */
  private perform(run: Run, payload: unknown, hasPayload: boolean): void {
    const { signal } = run.controller;
    const after = (ms: number, options?: { readonly exact?: boolean }) =>
      new Promise<void>((resolve, reject) => {
        if (signal.aborted) {
          reject(abortError(signal));
          return;
        }
        const at = options?.exact === true ? this.clock + ms : beatAtOrAfter(this.clock + ms);
        const timer: Timer = { at, resolve, reject };
        this.timers.add(timer);
        signal.addEventListener("abort", () => {
          this.timers.delete(timer);
          reject(abortError(signal));
        }, { once: true });
      });
    const context: Omit<RunContext<string>, "secrets"> = {
      now: this.now(),
      signal,
      after,
      read: <Data>(source: KeptSource<Data>) => this.readKept(source) as Promise<Data>,
      write: <Data>(source: KeptSource<Data>, change: (data: Data) => Data) => this.writeKept(source, change as (data: unknown) => unknown, run),
    };
    let execution: Promise<Effects | undefined>;
    try {
      execution = this.world.perform({
        action: run.action,
        payload,
        hasPayload,
        secrets: run.target.group.secrets,
        expects: [...run.overlays.map((overlay) => overlay.source), ...run.takeBacks.map((takeBack) => takeBack.state.source)],
        run: run.target.run,
        context,
      });
    } catch (error) {
      execution = Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
    void execution.then(
      (next) => {
        run.settled = true;
        this.release(run);
        if (this.stopped || run.status !== "open") {
          run.end();
          this.dueRunEnded(run.due, { kind: "unclean" });
          if (!this.stopped) this.changed();
          return;
        }
        const previous = this.duePerformance;
        const performance = run.due;
        this.duePerformance = performance;
        if (performance !== undefined) performance.performing = true;
        try {
          this.finishRun(run);
          this.performAfterRun(effectsOf(next), "what the run resolved to", `the run of ${run.action}`);
          this.performAfterRun(run.followOn, "an effect of the follow-on", `the follow-on of ${run.action}`);
        } finally {
          this.duePerformance = previous;
          if (performance !== undefined) {
            performance.performing = false;
            this.openGate(performance, performance.runs.splice(0));
          }
          this.dueRunEnded(performance, { kind: "worked" });
        }
        this.performDueSoon();
        this.changed();
      },
      async (error: unknown) => {
        try {
          if (!this.stopped && run.status === "open") await this.failRunWith(run, error instanceof Error ? error.message : String(error));
        } finally {
          run.settled = true;
          run.end();
          this.release(run);
          this.dueRunEnded(run.due, { kind: "unclean" });
          if (!this.stopped) {
            this.performDueSoon();
            this.changed();
          }
        }
      },
    ).catch(() => undefined);
    // A surface notification is an observer, after settlement; its throw
    // neither fails performed work nor escapes as an unhandled rejection.
  }

  /**
   * Admit and perform a set a worked run set off: what it resolved to, or
   * the follow-on its `Do` was given. Each set is admitted on its own, so a
   * refusal of one never drops the other. Nothing is left to throw to, so a
   * refusal, or a throw `admit` cannot foresee (a message whose handler
   * throws, after the effects ahead of it ran), is logged as
   * `<claimedAs>: <why>`.
   */
  private performAfterRun(effects: readonly Do[], what: string, claimedAs: string): void {
    let admitted: readonly AdmittedEffect[];
    try {
      admitted = this.admit(effects, what, claimedAs);
    } catch (error) {
      this.log(`${claimedAs}: ${error instanceof Error ? error.message : String(error)}`);
      return;
    }
    try {
      this.performAdmitted(admitted);
    } catch (error) {
      this.log(`${claimedAs}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  // ------------------------------------------------------------ performing

  /**
   * Perform one `Do` that `admit` has already passed (the press path, what a run resolves to and its follow-on all call it): start a run, send a message, or show a page. `expected` is what `admit` worked out for it.
   */
  private performEffect(effect: Do, expected: readonly ExpectedChangeInternals[]): void {
    const target: DoTarget = doTarget(effect);
    if (target.kind === "action") this.startRun(target, effect, expected);
    else if (target.kind === "message") this.sendMessage(target.state as StateDefinition, target.handler, effect);
    else this.showPage(target.page);
  }

  /** Perform a set `admit` has passed, each effect with what `admit` worked out for it. */
  private performAdmitted(admitted: readonly AdmittedEffect[]): void {
    for (const { effect, expected } of admitted) this.performEffect(effect, expected);
  }

  private showPage(name: string): void {
    if (this.page === name) return;
    this.page = name;
    this.touched();
  }

  /** Evaluate a press of a control on what it reads now, in the pressing phase, and perform its effects in order. */
  private press<It>(read: ((view: View) => It) | undefined, press: Press<It> | undefined, what: string): void {
    if (press === undefined) return;
    this.pressOn(this.readForPress(read, what), press, what);
  }

  /** What a control reads now, for a press: read in the pressing phase, untracked. */
  private readForPress<It>(read: ((view: View) => It) | undefined, what: string): It {
    return inPhase({ kind: "pressing", what }, () => (read === undefined ? (undefined as It) : read(this.view(undefined))));
  }

  /**
   * Evaluate a press of a control on a reading already taken, with the view
   * as it is now, in the pressing phase, and perform its effects in order.
   */
  private pressOn<It>(it: It, press: Press<It> | undefined, what: string): void {
    if (press === undefined) return;
    const effects = inPhase({ kind: "pressing", what }, () => effectsOf(typeof press === "function" ? press(it, this.view(undefined)) : press));
    this.performEffects(effects, what);
  }

  /** Take a control's down, for its release: it is given once, so a later release with no down is a tap that reads afresh. */
  private takeDown<Id, Pressed extends KeyPressed | DialPressed>(downs: Map<Id, Down<Pressed>>, id: Id): Down<Pressed> | undefined {
    const down = downs.get(id);
    downs.delete(id);
    return down;
  }

  /** Whether a control released now was held: down for `HOLD_MS` or longer on the deck clock. */
  private wasHeld(down: Down<KeyPressed | DialPressed>): boolean {
    return this.clock - down.at >= HOLD_MS;
  }

  /**
   * Perform a press's effects in order. All are checked before any is
   * performed, so a refused press does nothing. This is the one path from
   * effects to runs, messages and page changes: a control's press and the
   * mount's `perform` both come here.
   */
  private performEffects(effects: readonly Do[], what: string): void {
    this.performAdmitted(this.admit(effects, what));
  }

  /**
   * Check a set of effects whole, before any is performed or any state
   * changes: a stopped deck starts nothing, a page must exist, an action may
   * not share its name with a different action the deck already fires (or one
   * earlier in the set), its `expect` must not throw, and the sources its
   * expected change names must not take a name another source or feed already
   * has (or one an earlier effect of the set names). Every follow-on in the
   * set, at any depth, is checked with it for its pages and action names,
   * which it does not claim; its names and its `expect` wait until it is
   * admitted itself, once its run has worked. Only a set that passes
   * records its action names, so a refused set claims none; nothing else is
   * touched either, so a refusal leaves the runtime as it was. Every set of
   * effects (a press's, `perform`'s, and what a run resolves to) is admitted
   * here, and so is a follow-on, on its own. The stopped refusal is reached
   * by presses and `perform`; what a run resolves to and its follow-on never
   * reach it, because a run that settles after `stop`
   * returns before admitting anything.
   *
   * `what` is how a refusal names this set; `claimedAs` is how the deck
   * remembers the set as the claimer of the action names it passes. They
   * differ when the log line already names the run, so a refusal need not,
   * while a later set's clash with a name this set claimed does.
   *
   * @returns Each effect with the expected changes its action's `expect`
   * gave (none for an effect that is not an action), worked out once so
   * performing the set does not call `expect` again.
   * @throws Error naming the refusal; what the author's `expect` threw, as it threw it.
   */
  private admit(effects: readonly Do[], what: string, claimedAs: string = what): readonly AdmittedEffect[] {
    if (this.stopped) throw new Error(`The deck has stopped, so ${what} does nothing.`);
    const fresh = new Map<string, ClaimedAction>();
    const namedHere = new Map<string, Source<unknown>>();
    const admitted = effects.map((effect): AdmittedEffect => {
      const target = doTarget(effect);
      if (target.kind === "page") {
        this.refuseUnknownPage(target.page, `${what.charAt(0).toUpperCase()}${what.slice(1)}`);
        return { effect, expected: [] };
      }
      if (target.kind !== "action") return { effect, expected: [] };
      this.claimActionName(target, what, fresh);
      const changes = expectedChangesOf(target.expect?.(doPayload(effect).payload)).map(expectedChangeInternals);
      for (const { source } of changes) {
        this.refuseClashingName(source, namedHere);
        namedHere.set(source.name, source);
      }
      return { effect, expected: changes };
    });
    this.checkFollowOns(effects.flatMap((effect) => doFollowOn(effect)), `a follow-on in ${what}`, new Map(fresh));
    for (const [name, claim] of fresh) this.actionsByName.set(name, { ...claim, where: claimedAs });
    return admitted;
  }

  // ------------------------------------------------------------ containers

  /** Open, close or re-key every container on the page showing, once per state of the deck. */
  private resolveContainers(): void {
    if (this.resolvedAt === this.revision) return;
    for (const instance of this.containers.get(this.page) ?? []) this.resolveContainer(instance);
    this.resolvedAt = this.revision;
  }

  private resolveContainer(instance: ContainerInstance): void {
    if (instance.shown !== undefined && this.fresh(instance.shown)) return;
    const where = `the container at ${instance.page} ${String(instance.row)},${String(instance.column)}`;
    const deps = newDeps();
    const item = inPhase({ kind: "drawing", what: where }, () => instance.spec.shows(this.view(deps)));
    instance.shown = { deps, beat: this.beat(), page: this.page };
    if (item === instance.item) return;
    if (instance.scope !== undefined) {
      this.openScopes.delete(instance.scope);
      for (const definition of instance.scope.made) this.resetState(definition);
    }
    instance.item = item;
    instance.scope = undefined;
    instance.content = undefined;
    instance.keys = undefined;
    if (item === undefined) return;
    const scope: ContentScope = { made: [] };
    instance.scope = scope;
    this.openScopes.add(scope);
    instance.content = inPhase({ kind: "content", scope }, () => instance.spec.content(item));
  }

  /** The keys a showing container lays over its area, in reading order; content that is a function of the view runs once per state of the deck. */
  private containerKeys(instance: ContainerInstance): readonly Key[] {
    const content = instance.content;
    if (content === undefined) return [];
    if (typeof content !== "function") return content;
    if (instance.keys !== undefined && this.fresh(instance.keys)) return instance.keys.value;
    const where = `the container at ${instance.page} ${String(instance.row)},${String(instance.column)}`;
    const deps = newDeps();
    const value = inPhase({ kind: "drawing", what: where }, () => content(this.view(deps)));
    instance.keys = { deps, beat: this.beat(), page: this.page, value };
    return value;
  }

  /** The key at a cell of a page: a showing container's, else the one placed there. Containers show only on the page showing. */
  private keyAt(page: string, row: number, column: number): Key | undefined {
    return this.findControl(page, row, column)?.key;
  }

  /** The control at a cell of a page, and the key it lays there now, as {@link keyAt} finds it; `undefined` where nothing sits. */
  private findControl(page: string, row: number, column: number): FoundControl | undefined {
    const cell = this.cells.get(page)?.get(`${String(row)},${String(column)}`);
    if (page === this.page) {
      const showing = cell?.containers.find((instance) => instance.scope !== undefined);
      if (showing?.scope !== undefined) {
        const index = (row - showing.row) * showing.spec.area.columns + (column - showing.column);
        return { at: { kind: "contained", showing: showing.scope }, key: this.containerKeys(showing)[index] };
      }
    }
    return cell?.key === undefined ? undefined : { at: { kind: "placed", key: cell.key }, key: cell.key };
  }

  // ------------------------------------------------------------ drawing

  /** The deck's style's functions, or `undefined` for a deck without a style. */
  private get style(): StyleFunctions | undefined {
    return this.spec.style === undefined ? undefined : styleFunctions(this.spec.style);
  }

  /** The style's look for this frame, computed again only when what it read changed, and counted as new only when its value is. */
  private currentLook(): unknown {
    const style = this.style;
    if (style === undefined) return undefined;
    if (this.look !== undefined && this.fresh(this.look)) return this.look.value;
    const deps = newDeps();
    const value = inPhase({ kind: "drawing", what: "the style's look" }, () => style.look(this.view(deps)));
    if (this.look === undefined || !sameValue(this.look.value, value)) this.lookVersion += 1;
    this.look = { deps, beat: this.beat(), page: this.page, value };
    return value;
  }

  /** Whether something computed from the view would read the same now. */
  private fresh(drawn: Tracked): boolean {
    if (drawn.deps.now && drawn.beat !== this.beat()) return false;
    if (drawn.deps.page && drawn.page !== this.page) return false;
    for (const [source, version] of drawn.deps.sources) if (this.sourceState(source).version !== version) return false;
    for (const [definition, version] of drawn.deps.states) if ((this.stateVersions.get(definition) ?? 0) !== version) return false;
    return true;
  }

  /**
   * Draw a control through its cache: `read` tracked, and `look` and `role`
   * only when what `read` returned differs by value from last time.
   */
  private draw<It>(cached: Drawing | undefined, what: string, read: ((view: View) => It) | undefined, look: (it: It) => Node | null, role: (it: It) => string | undefined): Drawing {
    if (cached !== undefined && this.fresh(cached)) return cached;
    const deps = newDeps();
    return inPhase({ kind: "drawing", what }, () => {
      const it = read === undefined ? (undefined as It) : read(this.view(deps));
      const same = cached !== undefined && sameValue(cached.it, it);
      return {
        deps,
        beat: this.beat(),
        page: this.page,
        it,
        tree: same ? cached.tree : look(it),
        role: same ? cached.role : role(it),
        styled: same ? cached.styled : undefined,
      };
    });
  }

  /** A drawing after the style, kept with the drawing for the look it was styled with. */
  private styled(drawing: Drawing, apply: (style: StyleFunctions, tree: Node, role: string | undefined, look: unknown) => Node | null): Node | null {
    const style = this.style;
    const tree = drawing.tree;
    if (tree === null || style === undefined) return tree;
    const look = this.currentLook();
    if (drawing.styled?.lookVersion === this.lookVersion) return drawing.styled.tree;
    const result = inPhase({ kind: "drawing", what: "the style" }, () => apply(style, tree, drawing.role, look));
    drawing.styled = { lookVersion: this.lookVersion, tree: result };
    return result;
  }

  private shown(tree: Node | null): ShownControl {
    return { shows: tree, texts: textsOf(tree) };
  }

  /** The styled tree of the key at a cell of a page, or `null` for an empty cell. */
  private keyTree(page: string, row: number, column: number): Node | null {
    this.resolveContainers();
    const found = this.keyAt(page, row, column);
    if (found === undefined) return null;
    const spec: KeySpec<unknown> = controlSpec(found).spec;
    const drawing = this.draw(
      this.keyDrawings.get(found),
      `the key at ${page} ${String(row)},${String(column)}`,
      spec.read?.bind(spec),
      (it) => spec.show(it),
      (it) => (typeof spec.role === "function" ? spec.role(it) : spec.role)?.name,
    );
    this.keyDrawings.set(found, drawing);
    return this.styled(drawing, (style, tree, role, look) => style.key(tree, role, look));
  }

  private dialSpec(number: DialNumber): DialSpec<unknown> | undefined {
    const placed: Dial | undefined = this.spec.dials?.[number];
    return placed === undefined ? undefined : controlSpec(placed).spec;
  }

  /** The styled tree of a dial's slice, or `null` for a dial not placed. */
  private dialTree(number: DialNumber): Node | null {
    this.resolveContainers();
    const spec = this.dialSpec(number);
    if (spec === undefined) return null;
    const drawing = this.draw(this.dialDrawings.get(number), `the dial ${String(number)}`, spec.read?.bind(spec), (it) => spec.show(it), () => spec.role?.name);
    this.dialDrawings.set(number, drawing);
    return this.styled(drawing, (style, tree, role, look) => style.strip(tree, role, look));
  }

  private layerSpec(): StripLayerSpec<unknown> | undefined {
    return this.spec.strip === undefined ? undefined : controlSpec(this.spec.strip).spec;
  }

  /** The styled tree of the strip layer, or `null` while it draws nothing. */
  private layerTree(): Node | null {
    this.resolveContainers();
    const spec = this.layerSpec();
    if (spec === undefined) return null;
    const drawing = this.draw(this.layerDrawing, "the strip layer", spec.read?.bind(spec), (it) => spec.show(it), () => undefined);
    this.layerDrawing = drawing;
    return this.styled(drawing, (style, tree, role, look) => style.strip(tree, role, look));
  }

  /**
   * Draw every control of every page once, so a refusal while drawing is
   * reported when the deck starts, and every source a control reads is
   * known, and fetched, from the start, whichever page it is on.
   */
  private drawEverything(): void {
    for (const page of this.spec.pages) {
      for (let row = 0; row < DEVICE.keys.rows; row += 1) {
        for (let column = 0; column < DEVICE.keys.columns; column += 1) this.keyTree(page.name, row, column);
      }
    }
    for (const number of DIALS) this.dialTree(number);
    this.layerTree();
  }

  /** Whether the deck draws on the strip at all: a dial placed, or a strip layer. */
  private hasStrip(): boolean {
    return this.spec.strip !== undefined || DIALS.some((number) => this.spec.dials?.[number] !== undefined);
  }

  /** Every control in view, with the trees it is drawn from. */
  private controlsInView(): { readonly control: Control; readonly styled: Node | null; readonly layer: Node | null }[] {
    const controls: { readonly control: Control; readonly styled: Node | null; readonly layer: Node | null }[] = [];
    for (let row = 0; row < DEVICE.keys.rows; row += 1) {
      for (let column = 0; column < DEVICE.keys.columns; column += 1) {
        controls.push({ control: { kind: "key", row, column }, styled: this.keyTree(this.page, row, column), layer: null });
      }
    }
    if (this.hasStrip()) {
      const layer = this.layerTree();
      for (const dial of DIALS) controls.push({ control: { kind: "slice", dial }, styled: this.dialTree(dial), layer });
    }
    return controls;
  }

  /**
   * The frame: every control in view whose image is not the one last given.
   * Each still tree is serialized once; a moving tree at the clock, or on the
   * beat when more trees move than the app takes at the frame rate.
   */
  private frame(): Frame {
    const controls = this.controlsInView();
    const now = new Date(this.clock);
    const moving = controls.filter(({ styled, layer }) => isMoving(styled, now) || isMoving(layer, now));
    const movingAt = moving.length > MOVING_PER_FRAME ? this.beat() : this.clock;
    const changed: ControlImage[] = [];
    for (const { control, styled, layer } of controls) {
      const id = controlId(control);
      const last = this.rendered.get(id);
      const moves = isMoving(styled, now) || isMoving(layer, now);
      const at = moves ? movingAt : undefined;
      // A still tree is drawn where motion rests its animations at the clock (a finished
      // one-shot at its second end); it is redrawn when they rest elsewhere than last time.
      const rest = moves ? "" : poseSignature(styled, now) + "|" + poseSignature(layer, now);
      let image: string;
      if (last?.styled === styled && last.layer === layer && last.at === at && last.rest === rest) image = last.image;
      else {
        const moment = new Date(at ?? this.clock);
        const svg = control.kind === "key" ? keySvg(styled, moment) : stripSliceSvg({ dial: styled, layer, slice: control.dial - 1, now: moment });
        image = svgDataUrl(svg);
        this.rendered.set(id, { styled, layer, at, rest, image });
      }
      if (this.hidden.has(id)) continue;
      if (this.resend.has(id) || last?.image !== image) {
        this.resend.delete(id);
        changed.push({ control, image });
      }
    }
    return { page: this.page, changed, moving: moving.length > 0 };
  }

  // ------------------------------------------------------------ inputs

  private keyDown(row: number, column: number): void {
    const down: Down<KeyPressed> = { at: this.clock, pressed: undefined };
    this.keyDowns.set(controlId({ kind: "key", row, column }), down);
    this.resolveContainers();
    const found = this.findControl(this.page, row, column);
    if (found?.key === undefined) return;
    const key = found.key;
    const spec: KeySpec<unknown> = controlSpec(key).spec;
    if (nothingToPress([spec.down, spec.tap, spec.hold, spec.up])) return;
    const what = `the key at ${this.page} ${String(row)},${String(column)}`;
    const it = this.readForPress(spec.read?.bind(spec), what);
    down.pressed = { control: found.at, key, it };
    this.pressOn(it, spec.down, what);
  }

  private keyUp(row: number, column: number): void {
    const down = this.takeDown(this.keyDowns, controlId({ kind: "key", row, column }));
    const what = `the key at ${this.page} ${String(row)},${String(column)}`;
    if (down === undefined) {
      // Its down came before the deck started: the release is a tap of the key here now, read now.
      this.resolveContainers();
      const key = this.findControl(this.page, row, column)?.key;
      if (key !== undefined) this.releaseKey(key, false, undefined, what);
      return;
    }
    // The release belongs to the control that went down: it performs the press the down found, while that control sits here, and nothing otherwise.
    const pressed = down.pressed;
    if (pressed === undefined) return;
    this.resolveContainers();
    const found = this.findControl(this.page, row, column);
    if (found === undefined || !sameControl(pressed.control, found.at)) return;
    this.releaseKey(pressed.key, this.wasHeld(down), pressed, what);
  }

  /**
   * Perform a key's release, a hold when `held`, else a tap, then its `up`,
   * on what it read at the down, or else (a release with no down) on what it
   * reads now.
   */
  private releaseKey(key: Key, held: boolean, atDown: { readonly it: unknown } | undefined, what: string): void {
    const spec: KeySpec<unknown> = controlSpec(key).spec;
    const release = held ? (spec.hold ?? spec.tap) : spec.tap;
    if (release === undefined && spec.up === undefined) return;
    const it = atDown === undefined ? this.readForPress(spec.read?.bind(spec), what) : atDown.it;
    this.pressOn(it, release, what);
    this.pressOn(it, spec.up, what);
  }

  private dialDown(number: DialNumber): void {
    const down: Down<DialPressed> = { at: this.clock, pressed: undefined };
    this.dialDowns.set(number, down);
    this.resolveContainers();
    const spec = this.dialSpec(number);
    if (spec === undefined || nothingToPress([spec.press, spec.hold])) return;
    down.pressed = { it: this.readForPress(spec.read?.bind(spec), `the dial ${String(number)}`) };
  }

  private dialUp(number: DialNumber): void {
    const down = this.takeDown(this.dialDowns, number);
    // The release belongs to the dial's down: one that found nothing to press, or whose read threw, performs nothing.
    if (down !== undefined && down.pressed === undefined) return;
    this.resolveContainers();
    const spec = this.dialSpec(number);
    if (spec === undefined) return;
    const release = down !== undefined && this.wasHeld(down) ? (spec.hold ?? spec.press) : spec.press;
    if (release === undefined) return;
    const what = `the dial ${String(number)}`;
    this.pressOn(down?.pressed === undefined ? this.readForPress(spec.read?.bind(spec), what) : down.pressed.it, release, what);
  }

  private dialTurn(number: DialNumber, ticks: number): void {
    this.resolveContainers();
    const spec = this.dialSpec(number);
    const turn = spec?.turn?.bind(spec);
    if (spec === undefined || turn === undefined) return;
    this.press(spec.read?.bind(spec), (it: unknown, view: View) => turn(ticks, it, view), `the dial ${String(number)}`);
  }

  private touch(slice: DialNumber): void {
    this.resolveContainers();
    const layer = this.layerSpec();
    if (layer !== undefined && this.layerTree() !== null) {
      this.press(layer.read?.bind(layer), layer.tap, "the strip layer");
      return;
    }
    const spec = this.dialSpec(slice);
    if (spec === undefined) return;
    this.press(spec.read?.bind(spec), spec.tap, `the dial ${String(slice)}`);
  }

  private pageShown(name: string): void {
    this.refuseUnknownPage(name, "The device");
    this.showPage(name);
  }

  // ------------------------------------------------------------ the face

  private stop(): void {
    this.stopped = true;
    for (const run of this.held) if (run.status === "open") run.controller.abort(new Error("The deck stopped."));
    for (const press of [...this.waitingPresses]) {
      if (press.gate === undefined) continue;
      this.waitingPresses.splice(this.waitingPresses.indexOf(press), 1);
      for (const state of press.kept) {
        if (state.kept !== undefined) state.kept.pressesWaiting -= 1;
      }
      this.endDueRun(press.gate);
      this.dueRunEnded(press.gate, { kind: "withheld", why: "The deck stopped." });
    }
    for (const run of [...this.held]) {
      if (run.gated && run.due !== undefined) void this.settleGated(run.due, run, { kind: "withheld", why: "The deck stopped." }, false);
    }
    for (const held of this.heldWrites.splice(0)) {
      const { signal } = held.run.controller;
      held.drop(signal.aborted ? abortError(signal) : new Error("The deck stopped."));
    }
    for (const state of this.sourceStates.values()) state.connection?.abort(new Error("The deck stopped."));
    this.timers.clear();
  }

  private face(): MountedDeck {
    // eslint-disable-next-line @typescript-eslint/no-this-alias -- the face's getters read the running deck
    const self = this;
    return {
      get clock() {
        return new Date(self.clock);
      },
      get page() {
        return self.page;
      },
      get openRuns() {
        let count = 0;
        for (const run of self.held) if (!run.settled) count += 1;
        return count;
      },
      key: (row, column) => self.shown(self.keyTree(self.page, row, column)),
      dial: (number) => self.shown(self.dialTree(number)),
      get stripLayer() {
        return self.shown(self.layerTree());
      },
      keyDown: (row, column) => { self.keyDown(row, column); },
      keyUp: (row, column) => { self.keyUp(row, column); },
      dialDown: (number) => { self.dialDown(number); },
      dialUp: (number) => { self.dialUp(number); },
      dialTurn: (number, ticks) => { self.dialTurn(number, ticks); },
      touch: (slice) => { self.touch(slice); },
      pageShown: (name) => { self.pageShown(name); },
      read: (source) => {
        if (self.stopped) throw new Error("The deck has stopped, so it reads nothing.");
        return self.view(undefined).data(source);
      },
      perform: (effects) => { self.performEffects(effectsOf(effects), "the mount's perform"); },
      appeared: (control) => {
        const id = controlId(control);
        self.hidden.delete(id);
        self.resend.add(id);
      },
      disappeared: (control) => {
        self.hidden.add(controlId(control));
      },
      replugged: () => { self.replugged(); },
      advanceTo: (moment) => { self.advanceTo(moment); },
      nextDue: () => {
        const next = earliest(self.nextDue(), self.nextAnimationStart());
        return next === undefined ? undefined : new Date(next);
      },
      nextFetch: (source) => {
        const next = self.stopped ? undefined : self.sourceStates.get(source)?.nextPollAt;
        return next === undefined ? undefined : new Date(next);
      },
      frame: () => self.frame(),
      stop: () => { self.stop(); },
    };
  }
}

/** An action's expected changes, as a list. */
function expectedChangesOf<P>(patches: P | readonly P[] | undefined): readonly P[] {
  return patches === undefined ? [] : Array.isArray(patches) ? (patches as readonly P[]) : [patches as P];
}

/** The secret a world's rejection says was missing, or `undefined` for any other failure. */
function missingSecretOf(error: unknown): MissingSecret | undefined {
  return error instanceof MissingSecretError ? error.missingSecret : undefined;
}
