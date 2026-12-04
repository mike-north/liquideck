/**
 * The runtime: one running deck, as a surface drives it.
 *
 * `mountDeck` checks a deck (placements, pages, the refusals that can be
 * decided before anything runs), draws its first frame, and returns a
 * running deck. A surface (the plugin on the device, the simulator, the
 * test deck) drives it through one contract, so the deck behaves the same
 * everywhere:
 *
 * - **Inbound**, the surface tells the deck what the device did, as it
 *   happens and synchronously: a key or dial went down or came up, a dial
 *   turned, the strip was touched, the device flipped to a page, a control
 *   appeared or disappeared, the device was replugged. The surface also
 *   moves the deck clock with `advanceTo`. What the world reports reaches
 *   the deck only through the `World` it was mounted with.
 * - **Outbound**, the surface asks for a `frame()`: the image of every
 *   control whose picture changed since the last frame, and whether
 *   anything is moving. The deck holds the frame budget: a still control is
 *   drawn again only when its tree changes or its animations settle
 *   elsewhere (a finished one-shot is drawn at its second end); a moving one
 *   on the frame tick, or on the beat when more trees move than the app's
 *   image queue takes at the frame rate. The cost of that: a control whose
 *   motion settles is drawn one extra time, and every still control has its
 *   tree walked twice per frame (once to ask whether it moves, once for where
 *   its animations rest).
 *
 * What the running deck holds, and nothing else does:
 *
 * - **The clock.** One `now` for the whole deck, read on the beat (the beat
 *   the clock is in). Expiries, `after`s, fetches and reconnections happen
 *   on the way when the clock is advanced; `nextDue` says when the next is,
 *   and `nextFetch` when a polled source is next fetched.
 * - **Data.** What each source last reported, whether it is stale (and
 *   which secret is missing, when that is why), and the expected changes
 *   laid over it. An expected change lasts from the press
 *   until the first report *fetched after* its run finished, and is dropped
 *   at once if the run fails or is superseded in an exclusive group.
 * - **Kept data.** What each kept source holds, loaded from the world when
 *   it is first read and saved back one save at a time. A press's expected
 *   change to a kept source is written at the press rather than laid over
 *   the data, and taken back if its run fails or is superseded before
 *   writing the kept source itself. Changed top-level fields still equal
 *   to what the press wrote are restored, with nested values compared
 *   whole; other fields remain. Kept records, including nested records,
 *   must be plain: a class initial value, patch or write is refused.
 *   A press whose change targets kept data not yet loaded starts its run
 *   once that data has loaded, or is not performed if it cannot be read.
 *   An undo slot reserves its write before loading and only exposes the new
 *   value after its exact save succeeds. Its start needs that same confirmation.
 * - **Due work.** Explicitly registered kept sources describe one owed
 *   moment. Pure planning is refreshed at admission; unavailable prerequisites
 *   reserve no input order. Selected actions share ordinary dispatch,
 *   expected changes and exclusive supersession. Body writes wait separately
 *   from input and are rejected when overtaken or cancelled. Attempt memory
 *   belongs only to this mount.
 * - **UI state.** One value per state definition (each definition belongs
 *   to the deck or to one showing of a container), with its lifetime:
 *   until changed, until it expires, or until its container closes.
 * - **Presses.** A down owns its original control and reading. Page,
 *   showing and physical slot changes can end the press before release.
 * - **Runs**, while they matter: a run is held until its execution settles,
 *   even if aborted, or while an expected change still lies over the data.
 *   A surface can count unsettled executions without inspecting their work.
 *
 * The deck reaches the world only through the `World` it was mounted with
 * (./world.ts): runs, fetches and connections go there, so what a deck does
 * to reality is the world's business, not a mode of the runtime.
 *
 * Reading is tracked. Each control's `read` (and the style's `look`, and a
 * container's `shows`) records what it touched: the clock, the page, each
 * source's data, each state. A control is drawn again only when one of
 * those changed, and then only if what `read` returned differs by value
 * from what it returned before.
 */
import { keptReceiptOf, decodeKeptReceipt, type KeptReceipt, type RetirementReport, historyOf, decodeHistory, type SourceReport, type ReactionHistory, type ReactionHistoryUnavailableCause, type ReactionReading, type KeptRevision, type KeptRevisionReport } from "./reaction-history.js";
import { doFollowOn, doPayload, doTarget, isNothing, type ActionTarget, type DoTarget, type GroupInternals, type Nothing, type RunContext } from "./actions.js";
import { BEAT_MS, FRAME_MS, beatAtOrAfter, beatAtOrBefore, snapToBeat } from "./clock.js";
import { controlSpec, type ContainerSpec, type Dial, type DialSpec, type Key, type KeySpec, type Press, type PressEnd, type StripLayerSpec } from "./controls.js";
import { isMoving, nextMotionStart, poseSignature } from "./draw/motion.js";
import { styleFunctions, type StyleFunctions } from "./draw/style.js";
import { keySvg, stripSliceSvg, svgDataUrl } from "./draw/svg.js";
import { textsOf } from "./draw/texts.js";
import type { Node } from "./draw/tree.js";
import { assertListedDue } from "./due-registration.js";
import { DEVICE, deckSpec, pagePlacements, placementsOf, type Deck, type DeckSpec, type DialNumber } from "./layout.js";
import { reactionDefinition, type ReactionSpec } from "./reaction.js";
import { keptDiagnostics, keptJson, normalizeKept, readKeptDiagnostics } from "./kept-data.js";
import { isPlainRecord } from "./plain-record.js";
import { reportDigest } from "./report-digest.js";
import { schemaDiagnostics, schemaFor, snapshotDiagnostics, thrownDiagnostic } from "./schema.js";
import { diagnostic as composeDiagnostic, joinDiagnostics, renderDiagnostic, type Diagnostic } from "./diagnostic.js";
import { MissingSecretError } from "./secret-store.js";
import { logSecretReads } from "./log-secret-reads.js";
import { diagnosticError, diagnosticOf } from "./diagnostic-error.js";
import { expectedChangeInternals, sourceInternals, type DueWork, type ExpectedChangeInternals, type FeedInternals, type KeptInternals } from "./source.js";
import { inPhase, stateDefinition, type ContentScope, type StateDefinition } from "./state.js";
import { HOLD_MS, IMAGES_PER_SECOND, controlId, type Control, type ControlImage, type Frame } from "./surface.js";
import type { Do, Effects, Feed, KeptSource, MissingSecret, Reading, Source, StateRef, View } from "./types.js";
import { pendingUndo } from "./undo.js";
import type { World } from "./world.js";
import { logSink } from "./log-sink.js";

/**
 * How a deck is mounted.
 *
 * @public
 */
export interface MountOptions {
  /**
   * The host's wall clock in milliseconds since the epoch, not the deck's moment.
   * Shared by mounts that exchange reaction history. It dates reports arriving
   * between frames without advancing the deck clock or replacing the time a
   * view reads. Defaults to the
   * exact deck clock for a standalone mount. A host passes the same provider
   * to both builds.
   */
  readonly now?: () => number;
  /**
   * The deck clock when the deck mounts. The clock is set to it exactly; a
   * view reads the beat it is in. An expiry or an `after` snaps to the
   * beat unless its moment was made exact (an expiry through
   * {@link exact}, an `after` given `{ exact: true }`); a fetch or a
   * reconnection falls due at its exact moment.
   */
  readonly at: Date;
  /** Where the deck's runs, fetches and connections go: a live world on a device, a recording world in a test. */
  readonly world: World;
  /**
   * Whether reactions and due work may enter from mount. Defaults to true. Set false
   * while preparing a replacement, then call {@link MountedDeck.commit}.
   *
   * An uncommitted deck fetches sources, connects feeds, moves its clock
   * and draws. Input and `perform` are admitted normally. Results and
   * `whenWorked` follow-ons of those requested runs are performed as they
   * settle, including before commitment. Each nonempty admitted result logs
   * `the run of <action>: performing requested effects while the deck is uncommitted`;
   * a `whenWorked` set logs the same message under
   * `the follow-on of <action>`. Neither is replayed at commitment.
   * Entries observed before commitment are discarded, not deferred. A plain
   * `commit()` takes fresh starting points. During replacement, pass the
   * predecessor's {@link ReactionHistory} to {@link MountedDeck.commit} for continuity.
   */
  readonly committed?: boolean;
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
   * - each kept source this deck holds, when the host confirms that an
   *   unconfirmed predecessor has released its files
   *   ({@link MountedDeck.invalidateKeptReceipt}):
   *   `<kept source>: a previous build may have overwritten this source's saved data; held data was not resaved; check the saved value and redo the change if needed`;
   * - an action not performed, whether a press, `perform`, what a run
   *   resolves to or a follow-on fired it, because its change targets kept
   *   data that could not be read, or its change to kept data throws or falls outside
   *   the shape:
   *   `<action> was not performed: <kept source> could not be read: <why>`,
   *   or `<action> was not performed: <kept source>: <why>`;
   *   this also covers actions requested by reactions; the remaining effects
   *   still run, and the line identifies the action and source;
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
   * - a reaction's refused effects, throwing read or throwing effect:
   *   `the reaction <name>: <why>`; a throwing read after mount logs once
   *   per consecutive reason and leaves its item unchanged;
   * - a reaction entering again in the same event:
   *   `the reaction <name>: entered again within one event; not performed`;
   * - a withheld replacement reading, once per reaction and source on a push:
   *   `the reaction <name>: waiting on push: <source> has not caught up`;
   * - an older matching report used for a comparison, once per reaction/source:
   *   `the reaction <name>: on push: <source> used an earlier matching report`;
   * - a feed satisfying the time floor with a different latest event:
   *   `the reaction <name>: on push: <source> met the report time but may still lag in events`;
   * - an inherited item changing while the read uses local UI or the page:
   *   `the reaction <name>: on push: UI state or page may have restarted`;
   * - an unknown unavailable-history cause:
   *   `Unavailable reaction history cause was not recognised; treating it as failed.`;
   * - an unrecognised history token:
   *   `Reaction history was not recognised; successor reactions are starting fresh.`;
   * - a reaction taking a fresh baseline during replacement:
   *   `the reaction <name>: starting fresh on push: <why>`, where `<why>` is one of:
   *   `its reading changed`,
   *   `no matching predecessor reaction`,
   *   `the predecessor failed`,
   *   `the predecessor did not reply within its grace`,
   *   `its reading could not be established`,
   *   `no completed predecessor reading`,
   *   `its kept revision could not be established`,
   *   `a carried kept source is no longer read`,
   *   `its kept data went back to an older saved revision`, or
   *   `its kept data was reset for a changed shape`;
   *   an omitted dependency uses the no-longer-read reason only after the
   *   evaluation's reads have supplied data or failed. An outstanding read can
   *   still lead to that dependency. Failed reads can establish omission but
   *   cannot supply a baseline. A baseline enters nothing and waits for
   *   usable data and any unfinished recovery of proven older data;
   * - a failed run: `<action> failed: <why>`, where `<why>` is what the run's
   *   rejection said;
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
   * - requested effects admitted before commitment:
   *   `the run of <action>: performing requested effects while the deck is uncommitted`,
   *   or the same message under `the follow-on of <action>`.
   *
   * - due work waiting, once per source, scheduled moment and reason:
   *   `<source>: what was due at <at> is waiting: <why>`,
   *   or `<source>: what was due at <at>: <part> is waiting: <why>`;
   *   reasons identify a busy exclusive group, a waiting press of that group,
   *   loading kept data, or an unsettled external change of a named source;
   * - late dispatch, which does not claim successful completion, including a
   *   next moment admitted at settlement because it elapsed while the piece
   *   before it was open:
   *   `<source>: what was due at <at>: <action> began late, at <now>`;
   * - terminal refusal or cancellation, naming a part when applicable:
   *   `<source>: what was due at <at> was not performed: <why>`,
   *   or `<source>: what was due at <at>: <part> was not performed: <why>`;
   *   reasons include invalid effects, a throwing perform,
   *   a moved or removed moment after an external change settles, detach,
   *   stop, external supersession, already-attempted suppression, a next
   *   moment skipped at settlement because
   *   `it was already due when the work before it began`, and one skipped because
   *   `it elapsed while the work before it was catching up`;
   * - an unavailable required read, using the not-performed form without
   *   consuming the attempt, once per piece/part and reason:
   *   `<source>: what was due at <at> was not performed: <name> could not be read: <why>`,
   *   or the part form above. Read recovery permits another admission check;
   * - a known waiting continuation dropped at retirement:
   *   `<source>: what was due at <at>: <part> was not performed: this build detached before the continuation began`;
   *   final stop instead uses
   *   `<source>: what was due at <at>: <part> was not performed: the remaining work was cancelled after <predecessor>'s stop`.
   *   This stop line also names each known declared follow-on of a due body
   *   still open at stop, once, without executing the body to discover results.
   *   A never-begun piece receives the detached/stopped-before-begin reason
   *   only if its moment was reached by retirement, or by stop when this
   *   mount did not retire. Advancing through grace cannot make a formerly
   *   future description missed work for the retired mount;
   * - exclusive supersession within one selected set:
   *   `<source>: what was due at <at>: <action> was superseded by <later action> in the same set`;
   * - deliberate empty selection:
   *   `<source>: what was due at <at> selected no effects; not repeated in this mount`;
   * - a settled piece whose record still owes that moment:
   *   `<source>: what was due at <at> is still due after its actions settled; not repeated in this mount`;
   * - invalid or throwing obligation descriptions while admission is enabled,
   *   once per data version and reason (retirement comparisons add no planning warning):
   *   `<source>: what is due could not be worked out: <why>`;
   * - due failure, alongside the ordinary failed-run line, with each expected
   *   kept source's observed field restoration:
   *   `<source>: what was due at <at>: <action> failed: <why>; take-back of <name>: <disposition>`;
   *   dispositions are `all changed fields restored in memory`,
   *   `some changed fields restored in memory`, `no changed fields restored in memory`,
   *   or `no expected change` for the obligation's source;
   * - a failed covering save for due take-back:
   *   `<source>: what was due at <at>: take-back of <name> was not kept: <why>`;
   *   restoration in memory is not a persistence-success report;
   * - final stop with an open due execution, without automatic take-back:
   *   `<source>: what was due at <at>: <action> was interrupted after dispatch because the deck stopped; completion is unknown`;
   * - a throwing due logger, reported best-effort to the default error sink:
   *   `<source>: due work reporting failed: <why>`.
   * - a refused due-body write, once per request, before application (late
   *   requests after final stop reject silently, preserving the final report):
   *   `<source>: what was due at <at>: <action>: its write of <name> was refused: <why>`.
   *   Reasons include `a newer ordinary write overtook it`, `this build detached`,
   *   `it would wait after this build detached`, `the deck stopped`,
   *   `its run has ended`, the abort/cancellation reason, a read/shape failure,
   *   or a cross-piece conflict on a listed due source:
   *   `what <other source> had due at <other at> is changing <name>`.
   *   Overtaking also cancels the piece:
   *   `<source>: what was due at <at> was not performed: the remaining work was cancelled after <action>'s overtaken write`,
   *   and a cross-piece conflict:
   *   `<source>: what was due at <at> was not performed: the remaining work was cancelled after <action>'s cross-piece conflict`.
   *   The would-wait reason includes unavailable data, ordinary precedence,
   *   and calls made during event handling or an already-running due check:
   *   none may wait for another admission turn during retirement;
   * - a due-body write waiting, once per request and reason:
   *   `<source>: what was due at <at>: <action>: its write of <name> is waiting: <why>`.
   *   Reasons are `the kept data of <name> is loading`,
   *   `a press of its exclusive group is waiting`,
   *   `an ordinary press changing <name> is waiting`,
   *   `an ordinary write of <name> is waiting`, or
   *   `an external change of <name> has not settled`.
   *
   * Due moments use scheduled ISO UTC milliseconds; part names are action
   * names, `a message` or `showing <page>`. Lines contain no kept values.
   * Write waits are reported independently of admission and sibling requests.
   *
   * If the logger throws, the deck makes one best-effort report to the
   * console's error stream and continues. A failure of that stream is also
   * contained. Left out, the console's error stream receives log lines.
   */
  readonly log?: (line: string) => void;
  /**
   * Called while running when the deck changed on its own, between the
   * surface's calls: a report arrived, a run finished or failed, a connection
   * delivered or dropped. Settlement of a superseded execution also calls this, since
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
 * source's reading, effects to perform). Reactions use the same effect
 * admission as a press, logging refusals instead of throwing to a caller.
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
   * Start reactions on a deck mounted with {@link MountOptions.committed | committed: false}.
   * Without history, current data establishes starting points and enters nothing.
   * With retired history, reactions with matching names and reads continue from
   * their previous items. Comparison waits for newer observations and source data
   * that catches up; incompatible or unavailable history starts fresh and logs why.
   * Required kept data that cannot be loaded continues to withhold entries.
   *
   * Both mounts must share {@link MountOptions.now}. The host must delay
   * this deck's kept-data reads until the predecessor's accepted work and
   * covering saves settle, bounded by the host's retirement deadline. The
   * host supplies {@link MountedDeck.receiveKeptReceipt} before those reads.
   * Requested work follows
   * {@link MountOptions.committed} independently of reaction commitment.
   *
   * History does not restore UI state or the page. A push can still miss or
   * repeat entries; the comparisons, diagnostics and limits are described in
   * {@link https://github.com/mike-north/liquideck/blob/main/docs/research/reacting-to-data.md#push-history-and-its-cost | the push design}.
   * Already committed, retired or stopped decks ignore this call.
   *
   * @param history - The predecessor's unchanged retired token. Omit at a first
   * mount or reinstall; use {@link MountedDeck.commitWithoutHistory} for a missing reply.
   */
  commit(history?: ReactionHistory): void;
  /**
   * Begin reacting when the predecessor could not supply history. Each reaction
   * establishes a fresh baseline under the named cause, once its reads succeed.
   * Uses the storage precondition of {@link MountedDeck.commit}. Already
   * committed, retired or stopped mounts ignore this call.
   * An unknown cause is logged and treated as `failed`.
   *
   * A timeout does not end the old deck's authority. The host must retire or
   * stop that deck before making this call, and ignore any later history reply.
   * First mounts and reinstalls use {@link MountedDeck.commit} without history.
   *
   * @param cause - Failed predecessor or unanswered retirement request.
   */
  commitWithoutHistory(cause: ReactionHistoryUnavailableCause): void;
  /**
   * End automatic reaction entries and due admissions permanently. Reached
   * due work that has not begun is cancelled; waiting due continuations are
   * dropped with the detach reason. Obligations still future at retirement
   * emit no missed-work line, even if grace advances beyond their moment;
   * the successor derives them from its loaded record.
   * Already requested ordinary runs, their returned effects and `whenWorked`
   * follow-ons, and admitted presses keep settling until stop. Explicit input is still accepted,
   * so the surface must stop routing input here and call {@link MountedDeck.stop}
   * once {@link MountedDeck.retirement} reports no pending work or the
   * retirement deadline stated there passes. Zero `openRuns` alone excludes
   * queued saves and is insufficient for file hand-over.
   * The usual refusal and failure logs still apply.
   *
   * The returned token continues reaction history through {@link MountedDeck.commit};
   * it freezes comparison history immediately. The host then drains accepted
   * work and covering saves through {@link MountedDeck.retirement} within the
   * retirement deadline, measured from this request. Stop fences new writes before storage
   * release supplies a separate {@link KeptReceipt} for the next deck's kept reads.
   * Retirement is permanent. Repeated calls, including after stop, return the
   * same token, and commitment cannot resume this deck.
   *
   * @returns Opaque history to forward unchanged to the next deck's `commit`.
   */
  retire(): ReactionHistory;
  /**
   * Where this deck's retirement drain stands: a fresh {@link RetirementReport}
   * at each read, saying whether accepted work and covering saves remain, with
   * what the deck has saved so far. Each read is ordered after the host's last
   * forwarded input. Pending includes accepted queues, unsettled executions and
   * covering saves, including saves still coalesced in core. Save failure settles
   * the drain without promising persistence or retrying.
   *
   * **The retirement deadline.** The host allows one second (1000 ms) from its
   * first call to {@link MountedDeck.retire}, including history waiting and the
   * save drain. It stops forwarding input, then stops this deck when the drain
   * settles or that deadline passes, before releasing its files. Core does not
   * enforce this deadline. Reading before `retire()` samples current work and
   * saves; it does not retire the deck, freeze history or start a deadline.
   */
  readonly retirement: RetirementReport;
  /**
   * Deliver predecessor storage evidence before permitting kept reads,
   * independently of reaction commitment. `"unknown"` explicitly supplies no
   * predecessor saved evidence: pass it when ownership is unconfirmed or no
   * trustworthy release receipt is available. Delivery replaces the
   * predecessor receipt; it never invalidates a successful own save or silently
   * discards a later receipt.
   * Untouched sources forward inherited evidence even when unread or unreadable.
   * An earlier {@link MountedDeck.invalidateKeptReceipt} also invalidates any
   * subsequently delivered predecessor evidence, while retaining its source names.
   * A receipt that cannot be decoded is treated as `"unknown"`. Calls after
   * {@link MountedDeck.stop} are ignored. Deliver it before the first kept read;
   * how a later delivery affects readings already taken is not part of this
   * contract, so the host cannot rely on it to correct those readings.
   *
   * @param receipt - The predecessor's release receipt, or explicit unknown provenance.
   *
   * @example
   * After retiring and stopping the predecessor, the host's bounded wait for
   * storage release ended without confirmation. Before permitting kept reads:
   * ```ts
   * successor.receiveKeptReceipt("unknown");
   * ```
   */
  receiveKeptReceipt(receipt: KeptReceipt | "unknown"): void;
  /**
   * The host calls this once a predecessor whose file ownership was unconfirmed
   * is confirmed released or terminated. That predecessor may have overwritten
   * this deck's saves before confirmation. A warning names each locally known
   * kept source so its saved value can be checked and the change redone if
   * needed. Sources without a successful save by this deck after this call
   * report no saved revision in {@link RetirementReport.receipt}.
   *
   * The host may call this before any predecessor receipt arrives; saved evidence
   * in later deliveries is invalidated too. Held values stay unchanged and no
   * repair save is dispatched. A successful own save after this boundary can
   * establish new evidence. Calls after {@link MountedDeck.stop} are ignored.
   */
  invalidateKeptReceipt(): void;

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
   * `down`, `tap`, `hold`, `up` or `end`, what it reads now is kept with the
   * original placement, and `down` is performed on that reading. A place
   * with no pressable control accepts no down.
   *
   * @param row - The key's row, from 0 at the top.
   * @param column - The key's column, from 0 at the left.
   * @throws Error after `stop` when the key has a `down`, and when finding or reading the control fails. For other refusals see {@link MountedDeck}.
   */
  keyDown(row: number, column: number): void;
  /**
   * The key came up. A matching press runs `tap` before `HOLD_MS` on the
   * deck clock or `hold` otherwise, then `up` and `end`. Each uses the
   * reading captured at down. A page change, physical slot loss or change
   * of showing ends the press early. Within a showing, replacing or removing
   * its key ends a press with `end`. An up without a matching down does nothing.
   *
   * @param row - The key's row, from 0 at the top.
   * @param column - The key's column, from 0 at the left.
   * @throws Error if a release effect is refused, including after `stop`. Each handler's effects are admitted in order. A failed gesture skips `up` and still attempts `end`.
   */
  keyUp(row: number, column: number): void;
  /**
   * A dial went down. When it has a `press`, `hold` or `end`, what it
   * reads now is kept for those handlers. Otherwise it is not read.
   *
   * @param number - The dial, 1 to 6 from the left.
   * @throws Error when finding or reading the dial fails. This refuses the press and its release performs nothing.
   */
  dialDown(number: DialNumber): void;
  /**
   * A dial came up. A matching down gets `press` before `HOLD_MS` or `hold`
   * otherwise, then `end`, using what the dial read at down. Page changes
   * and physical slot loss end dial presses early. An up without a matching
   * down does nothing.
   *
   * @param number - The dial, 1 to 6 from the left.
   * @throws Error if a release effect is refused, including after `stop`. A failed gesture still attempts `end`.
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
   * End the accepted press at a control whose physical slot was withdrawn.
   * The surface calls this for the slot that supplied the down, independently
   * of which page is reported next. A live press is consumed without a
   * release gesture and its original `end`, if present, receives `cancelled`.
   * A missing or already ended press has no effects.
   *
   * @param control - The key or dial position of the withdrawn slot.
   */
  cancelPress(control: Control): void;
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
   * and a fetch or a reconnection at its exact moment. A moment not after
   * the clock leaves it where it is. Reactions read at the walk's endpoint,
   * after all of its steps, so a state crossed in full is never entered.
   * Due work also plans at the endpoint, after ordinary input and reactions,
   * rather than at intermediate clock steps. Equal or past loaded moments
   * become ready at event end without requiring another clock move.
   *
   * @param moment - Where the clock moves to.
   * @throws RangeError for an invalid `Date`.
   */
  advanceTo(moment: Date): void;
  /**
   * When something next falls due: an expiry, an `after`, the next beat
   * while a container on the page showing reads the clock in its `shows`
   * or in content that may hide a held key,
   * the next beat for a reaction that read the clock, a polled source's
   * next fetch (see `nextFetch`), a reconnection, or when an animation
   * holding an end next travels or changes ends, or a registered kept
   * obligation at a future moment. Asking this or `frame` never calls a
   * due description's `perform`. Reaction beats wake a
   * surface without becoming steps of a clock walk. Every due moment stays
   * strictly after the clock. A periodic animation's remaining wait first
   * rounds up to a positive whole millisecond before it is added to the
   * clock. When it has a dwell, that wake-up then rounds up to the frame
   * grid. Finally, every due moment, including fractional `after` timers
   * and poll cadences, rounds up to a whole millisecond a `Date` can
   * represent. An exact one-shot start keeps its declared millisecond.
   * After `stop` no source's fetch or reconnection is due, as `nextFetch` says.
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
   *
   * Reached unstarted due work is cancelled. A waiting due continuation and
   * each known declared follow-on of an open due body are dropped once with
   * their predecessor's stop reason. Later body settlement adds no due lines.
   * A moment still future at retirement emits no missed-work line after grace;
   * without retirement, future means after this stop's clock. A later mount
   * can derive those obligations from its loaded records.
   * Issued saves may finish after stop. Queued saves are refused and logged as
   * `<source>: could not be kept: the deck stopped before its queued save`;
   * an older issued save cannot report recovery for that refusal.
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

/** A reaction's entry history and tracked reading, private to one mount. */
interface ReactionEntry {
  readonly name: string;
  /** Stable within a build's read dependency closure; local functions retain object identity. */
  readonly reading: string;
  /** Missing compiler evidence forces a diagnostic baseline on a push. */
  readonly readingFailure: string | undefined;
  readonly spec: ReactionSpec<string | number>;
  /** The last successfully read item, even when its entry was refused. */
  item: string | number | undefined;
  /** What its last read depended on, including a read that threw. */
  tracked: Tracked | undefined;
  /** A throwing read logs once for each consecutive reason and keeps the last item. */
  failure: string | undefined;
  /** Latest observation; intermediate preparation entries are never replayed. */
  observed: CandidateReading | undefined;
  /** Last successful point survives a later branch that is still learning data. */
  completed: CandidateReading | undefined;
  /** A whole-reaction fallback waits for required data to complete. */
  freshReason: string | undefined;
  /** Last successful observation; a throwing read must not replace it. */
  last: ReactionReading | undefined;
  /** Ignore stale candidate observations until this inherited reading time is passed. */
  inherited: ReactionReading | undefined;
  /** Outstanding source floors survive independently of inherited reading-time ordering. */
  frontier: Map<string, SourceReport> | undefined;
  /** One wait diagnostic per source and reaction for this push. */
  waiting: Set<string>;
  /** Sources whose accepted replacement evidence has already been diagnosed. */
  reported: Set<string>;
}

/** Successful report contents remain available to every observation that read them. */
interface ReportValue {
  /** Validated source data before expected overlays. */
  readonly value: unknown;
  /** Feed stamps describe local delivery and are excluded from cross-connection identity. */
  readonly feed: boolean;
  /** Latest-event or polled-value digest, filled only at a replacement seam. */
  digest: string | undefined;
  /** Retained event digests are needed only when a feed must satisfy a floor. */
  events: readonly string[] | undefined;
}

/** Candidate-only provenance; a clock tick must not make cached source data newer. */
interface CandidateReading extends ReactionReading {
  /** Lazy fingerprints belong to this observation's captured reports. */
  readonly sources: readonly (ReactionReading["sources"][number] & { readonly events: readonly string[] | undefined })[];
  /** Local UI and page values can restart even when the carried item survives. */
  readonly local: boolean;
  /** Every consulted read supplied usable data; failures cannot provide a comparison point. */
  readonly complete: boolean;
  /** Reads have supplied data or failed, enough to identify dependencies omitted by this branch. */
  readonly settled: boolean;
}

/** Retry authority belongs to input and successful reports, never clock synchronization. */
interface ReactionRetry {
  /** A public ordinary input, excluding clock synchronization and lifecycle commitment. */
  readonly input: boolean;
  /** Reports consulted by this reaction may recover its other reads, never their own failed attempt. */
  readonly reports: ReadonlySet<Source<unknown>>;
}

/** What the deck last heard from one source. */
interface SourceState {
  readonly source: Source<unknown>;
  value: unknown;
  /** A successful first report establishes starting points, unlike an expected change. */
  reported: boolean;
  /** Host-clock time of the latest successful report, independent of drawing or stale flags. */
  reportedAt: number | undefined;
  /** Immutable report evidence retained by observations; fingerprints are computed only at a push seam. */
  report: ReportValue | undefined;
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
  /** Applied revision, confirmed file revision, and the initial load token. */
  current: KeptRevision | undefined;
  saved: KeptRevision | undefined;
  /** Saved and loaded JSON identities bind receipts to the actual file, not memory or time. */
  savedDigest: string | undefined;
  loadedDigest: string | undefined;
  loadedRevision: KeptRevision | undefined;
  /** New writes use this build's branch of the transferred lineage. */
  lineage: readonly string[];
  /** Applied kept-value writes order this lineage, independently of status changes or permission to take fields back. */
  writes: number;
  /** Pre-commit write tokens are rebound once predecessor evidence arrives. */
  readonly applied: KeptRevision[];
  /** A shape reset is successor data, never the predecessor's saved revision. */
  reset: boolean;
  /** The successful load's synchronous delivery and accepted replay have not finished yet. */
  recovering: boolean;
  /** Whether its data is loaded, is being read from the world, or could not be read. */
  status: "loading" | "loaded" | "unreadable";
  /** Why the last read failed; `undefined` once a read worked. A kept source is stale while this is set. */
  readFailure: string | undefined;
  /** Why the last save failed; `undefined` once a save worked. A kept source is stale while this is set. */
  saveFailure: string | undefined;
  /** What waits for the read in progress to settle, in the order it began waiting. */
  readonly waiting: (() => void)[];
  /** The take-backs still possible, one per open press that changed it; the reading is expected while any is. */
  readonly takeBacks: Set<TakeBack>;
  /** How many presses that change it wait to start, for kept data to load or behind an earlier press; the reading is expected while any does. */
  pressesWaiting: number;
  /** Whether a save is in flight; saves of one kept source go one at a time. */
  saving: boolean;
  /** The next save, asked for while one was in flight, and what waits for it to settle. */
  queued: KeptSave | undefined;
  /** The protected slot is reserved from command admission through save settlement. */
  undoEditing: boolean;
}

/** A covering save's observed result; fulfillment alone is not persistence evidence. */
interface SaveOutcome {
  readonly kept: boolean;
  readonly why?: string;
}

/** One issued or coalesced physical save, with attribution to every change it covers. */
interface KeptSave {
  readonly settled: Promise<SaveOutcome>;
  readonly observers: ((outcome: SaveOutcome) => void)[];
  /** Final stop may report its known queued refusal; later physical outcomes only resolve waiters. */
  settle(outcome: SaveOutcome, report: boolean): void;
}

/** A press's change to a kept source that may still be taken back: one per kept source the press changed, however many changes it made to it. */
interface TakeBack {
  readonly state: SourceState;
  /** The value from just before the press. */
  readonly before: unknown;
  /** The press's result, so each changed field can be compared against what is held now. */
  readonly written: unknown;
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
  /** Kept admission remains in the accepted operation when its load is delayed. */
  readonly operation: Operation;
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

/**
 * An unapplied due write observes ordinary precedence but never contributes
 * to it. Its event number only detects overtaking; ready requests use their
 * piece's scheduled moment, registration order and then call order.
 */
interface DueWrite {
  readonly run: Run;
  readonly piece: DuePiece;
  readonly state: SourceState;
  readonly calledAt: number;
  /** A request reports each blocker once, independently of its piece and sibling writes. */
  readonly waits: Set<string>;
  /** Apply once, removing cancellation subscriptions before starting the covering save. */
  apply(): void;
  /** Reject without applying, releasing the shared-load subscription immediately. */
  refuse(why: string): void;
}

/** One run as the deck holds it. */
interface Run {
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
  /** The accepted set and its descendants share conservative external-change lifetime. */
  readonly operation: Operation;
}

/** A complete accepted operation, excluded from ordinary input ordering. */
interface Operation {
  readonly sources: Set<Source<unknown>>;
  /** Accepted runs, writes and the synchronous admission turn still outstanding. */
  pending: number;
  readonly due: DuePiece | undefined;
}

/** Mount-local identity and validation memory for one explicitly registered source. */
interface DueEntry {
  readonly source: KeptSource<unknown>;
  readonly attempted: Set<number>;
  /** Diagnostic suppression follows data versions, not clock ticks or frame queries. */
  version: number;
  failure: string | undefined;
  description: { readonly at: number; readonly work: DueWork } | undefined;
  piece: DuePiece | undefined;
  /** First loaded-record check includes synchronous replay and its reactions, never body completion. */
  checked: boolean;
  /** External operations are compared only after their accepted work settles. */
  dirtyExternal: boolean;
  /** The moment before overlapping external work; absence means comparison is not yet established. */
  externalMoment: { readonly at: number | undefined } | undefined;
  /**
   * The holds on this source's due work that a later moment can still fall
   * in. A hold is the time a piece or continuation waited for admission
   * after it was ready, because other work, a load or the clock kept it
   * waiting.
   */
  holds: DueHold[];
}

/**
 * One hold on a source's due work, from the clock at which the held piece or
 * continuation was ready to the clock at which it was admitted. A moment
 * after `from` and at or before `until` elapsed during it. Each hold lets one
 * such moment run late, so a long hold never replays a run of missed moments
 * and a later hold is not charged for an earlier one. A piece run late for
 * one hold that is then held itself makes a new hold, with its own one late
 * moment.
 */
interface DueHold {
  readonly from: number;
  readonly until: number;
  /** A moment that elapsed during this hold has already run late, or been chosen to. */
  replayed: boolean;
}

/** Selected work has no queue position until admission; continuations retain only their own effects. */
interface DuePiece {
  readonly entry: DueEntry;
  readonly at: number;
  begun: boolean;
  /**
   * The instant the piece begins: the later of its moment and the instant
   * the work before it reached when its runs settled, or the clock when it
   * was derived if no work came before it. Data, input and the clock decide
   * it, so a wait behind another operation before the first admission never
   * moves it. A next moment its settlement derives at or before this was the
   * plan's to select; one after it elapsed while the piece was open. The plan
   * itself still runs at its admission, with the real clock as `now`.
   */
  readonly begunAt: number;
  /**
   * The clock at which it could first be admitted: the later of its moment
   * and the clock when the work before it settled its runs. Admission after
   * this means it was held.
   */
  readonly readyAt: number;
  /**
   * Where the piece's own work had reached when its runs last settled, with
   * no body of it open: the clock at that settlement less `waited`. Once no
   * continuation is left to admit, reachedness of the next moment its
   * settlement derives is judged at this instant. A save still in flight
   * holds the piece's scope, and another operation still touching the source
   * holds its comparison and any continuation's admission. Each can delay
   * the judgement but none moves the instant it is made against, so neither
   * storage nor unrelated latency decides whether a moment elapsed while the
   * piece was open. Cleared whenever it dispatches more work.
   */
  settledAt: number | undefined;
  /**
   * How long, since it began, the piece has had no body open while it
   * waited for admission: before its first admission, or while a
   * continuation waited. Such a wait is behind other work, not the piece's
   * own, so it is not counted as open time.
   */
  waited: number;
  /**
   * Admitted late for a moment that elapsed while its predecessor was open.
   * Such a piece cannot carry another moment reached on its own timeline;
   * a separate hold may still admit one moment that elapsed during it.
   */
  readonly catchingUp: boolean;
  cancelled: string | undefined;
  /** A cancellation may retain captured values for its later log lines. */
  cancelledDiagnostic: Diagnostic | undefined;
  readonly waits: Set<string>;
  readonly parts: DuePart[];
  operation: Operation | undefined;
}

/** A returned set precedes its declared follow-on, with fresh readiness for each set. */
interface DuePart {
  readonly effects: readonly Do[];
  readonly action: string;
  readonly waits: Set<string>;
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

/** A cell's occupant. A showing owns the cell even while it lays no key there. */
interface KeyAt {
  readonly key: Key | undefined;
  readonly showing: ContentScope | undefined;
}

/** The earlier of two optional moments; `undefined` when neither is set. */
function earliest(a: number | undefined, b: number | undefined): number | undefined {
  if (a === undefined) return b;
  return b === undefined || a <= b ? a : b;
}

/** A press accepted at down, including the reading and cleanup owed to that control. */
interface Down {
  /** The deck clock at the down, for the tap or hold measured on release. */
  readonly at: number;
  /** The reading that the user pressed, retained even when the layout changes. */
  readonly it: unknown;
  /** The original placement label, even after navigation. */
  readonly what: string;
  readonly end: PressEnd<unknown> | undefined;
}

/** A key's press belongs to its original key and showing at the original cell. */
interface KeyDown extends Down {
  readonly key: Key;
  readonly showing: ContentScope | undefined;
  readonly row: number;
  readonly column: number;
}

/** A dial's press snapshot. Its fixed placement stays outside container layout. */
interface DialDown extends Down {
  readonly spec: DialSpec<unknown>;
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
 * is not shown again. Kept-field take-back uses the same comparison to
 * distinguish the press's value from a later different value.
 */
export function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (a instanceof Date || b instanceof Date) return a instanceof Date && b instanceof Date && a.getTime() === b.getTime();
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((each, index) => sameValue(each, b[index]));
  }
  if (!isPlainRecord(a) || !isPlainRecord(b)) return false;
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  return keysA.every((key) => Object.hasOwn(b, key) && sameValue(a[key], b[key]));
}

/** An absent optional field has no value; an inherited property is never kept data. */
function ownField(record: Readonly<Record<string, unknown>>, field: string): unknown {
  return Object.hasOwn(record, field) ? record[field] : undefined;
}

/**
 * Restore a press's still-matching changed fields without touching other
 * current fields. Nested values are indivisible. Undefined means no field
 * can be taken back, so the caller need not make another kept write.
 */
function restoreFields(before: Readonly<Record<string, unknown>>, written: Readonly<Record<string, unknown>>, current: Readonly<Record<string, unknown>>): Record<string, unknown> | undefined {
  const restored = { ...current };
  // Null-prototype records must not acquire inherited fields during a
  // take-back. The spread supplies fresh, writable own data properties.
  const prototype: unknown = Object.getPrototypeOf(current);
  if (prototype === null) Object.setPrototypeOf(restored, null);
  let changed = false;
  for (const field of new Set([...Object.keys(before), ...Object.keys(written)])) {
    const oldValue = ownField(before, field);
    const writtenValue = ownField(written, field);
    if (sameValue(oldValue, writtenValue) || !sameValue(ownField(current, field), writtenValue)) continue;
    // Preserve optional-field absence and make every name an own data
    // property, including __proto__, rather than invoking a prototype setter.
    if (Object.hasOwn(before, field)) Object.defineProperty(restored, field, { value: oldValue, enumerable: true, configurable: true, writable: true });
    else Reflect.deleteProperty(restored, field);
    changed = true;
  }
  return changed ? restored : undefined;
}

/** Validate an obligation without consuming its attempt or losing its method receiver. */
function dueWorkOf(given: unknown): { readonly at: number; readonly work: DueWork } | undefined {
  if (given === undefined) return undefined;
  if (given === null || typeof given !== "object") throw new Error(`it gave ${given === null ? "null" : typeof given}, not due work or undefined`);
  const moment: unknown = "at" in given ? given.at : undefined;
  const perform: unknown = "perform" in given ? given.perform : undefined;
  if (!(moment instanceof Date)) throw new Error("its moment is not a Date");
  if (typeof perform !== "function") throw new Error("its perform is not a function");
  const at = snapToBeat(moment).getTime();
  if (!Number.isFinite(at)) throw new Error("its moment is an invalid Date");
  return { at, work: { at: moment, perform: now => Reflect.apply(perform, given, [now]) as Effects } };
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
 * Count a source's mount-local due holds for runtime tests, outside the
 * authoring API.
 *
 * @param deck - A running deck from `mountDeck`.
 * @param source - The source whose holds are counted.
 * @returns The number of hold records retained for that source.
 */
export function heldDueHolds(deck: MountedDeck, source: KeptSource<unknown>): number {
  const running = runnings.get(deck);
  if (running === undefined) throw new TypeError("This deck was not mounted by mountDeck.");
  return running.heldDueHoldCount(source);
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
 * {@link MountedDeck} lists), a reaction listed twice, a reaction whose
 * initial read throws, invalid due-source registration, and UI state made while the first frame draws.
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
  private readonly log: (line: string | Diagnostic) => void;
  /** Refreshes the values protecting this mount's output. */
  private readonly refreshLogSecrets: () => void;
  /** Stops listening for new declarations when the mount ends. */
  private readonly closeLogSecrets: () => void;
  /** Reports callback failures through the same protected output boundary. */
  private readonly reportLogFailure: (error: unknown) => void;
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
  /** Writes held behind a waiting press of their run's exclusive group, in the order they were made. */
  private readonly heldWrites: HeldWrite[] = [];
  private readonly timers = new Set<Timer>();
  private readonly keyDrawings = new WeakMap<Key, Drawing>();
  private readonly dialDrawings = new Map<DialNumber, Drawing>();
  private layerDrawing: Drawing | undefined;
  private look: (Tracked & { readonly value: unknown }) | undefined;
  private lookVersion = 0;
  /** Each key that is down, by control id: made at its down, replacing any earlier one, and taken at its release. */
  private readonly keyDowns = new Map<string, KeyDown>();
  /** Each dial that is down, by its number, as `keyDowns` keeps keys. */
  private readonly dialDowns = new Map<DialNumber, DialDown>();
  /** Presses invalidated by a visibility change; cleanup follows the effects that caused the change. */
  private readonly pressEnds: Down[] = [];
  /** Controls out of view on the device, whose images frames leave out. */
  private readonly hidden = new Set<string>();
  /** Controls whose image goes in the next frame whether or not it changed. */
  private readonly resend = new Set<string>();
  /** What each control was last given, by control id. */
  private readonly rendered = new Map<string, Rendered>();
  /**
   * Counts up whenever something a view could read changed (a source, a
   * state, the page, the beat), so work done once per state of the deck
   * (resolving containers and settling reactions) can tell it has been done.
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
  /** An uncommitted candidate observes data without entering reactions. */
  private committed: boolean;
  /** One surface clock dates observations, even when a world reports between deck ticks. */
  private readonly hostNow: () => number;
  /** A retiring deck keeps requested work alive but never starts a new reaction. */
  private retired = false;
  /** The retirement clock bounds owed moments even while grace advances the deck clock. */
  private retiredAt: number | undefined;
  /** A mount is one owning build, in both browser and worker runtimes. */
  private readonly owner = globalThis.crypto.randomUUID();
  /** Explicit work may settle later, but the retire reply retains its frontier. */
  private retiredHistory: ReactionHistory | undefined;
  /** Loads may finish before or after predecessor evidence arrives at commit. */
  private predecessorKept: ReadonlyMap<string, KeptRevisionReport> | undefined;
  /** File hand-over evidence arrives independently of the frozen reaction frontier. */
  private predecessorStorage: ReadonlyMap<string, KeptRevisionReport> | undefined;
  /** Late writer confirmation invalidates predecessor evidence even if its receipt arrives afterwards. */
  private storageInvalidated = false;
  /** Rebind local tokens without retimestamping completed observations. */
  private readonly revisionBindings = new Map<KeptRevision, KeptRevision | undefined>();
  /** Reaction memory belongs to the whole deck, independent of visible pages. */
  private readonly reactions: ReactionEntry[];
  /** Sources first learned during the current event, for its baseline rule. */
  private readonly firstReports = new Set<Source<unknown>>();
  /** Successful source events grant shared retries until the current reaction event settles. */
  private readonly retryReports = new Set<Source<unknown>>();
  /** Nested work belongs to the outer input; a key's tap and up are one event. */
  private eventDepth = 0;
  /** Effects may change another reaction, so settling is iterative, never recursive. */
  private reacting = false;
  /** Registration order breaks ties between independent scheduled moments. */
  private readonly dueEntries = new Map<Source<unknown>, DueEntry>();
  /** Conservative whole-operation waits never enter the ordinary press/write walk. */
  private readonly operations = new Set<Operation>();
  private operation: Operation | undefined;
  /** Due checks may synchronously trigger reaction reads, but never recursively plan. */
  private checkingDue = false;
  /**
   * A begun piece was cancelled during the current due check, while or after
   * that check judged its entry. The check judges it again before it
   * returns, so the judgement is made at the cancel's clock.
   */
  private dueCancelledInCheck = false;
  /** Parked due writes are deliberately absent from the ordinary input walk. */
  private readonly dueWrites: DueWrite[] = [];
  /** Applying a write may notify reactions synchronously, without re-entering this walk. */
  private checkingDueWrites = false;

  constructor(spec: DeckSpec, options: MountOptions) {
    this.hostNow = options.now ?? (() => this.clock);
    this.spec = spec;
    this.committed = options.committed !== false;
    const listed = spec.reactions ?? [];
    if (new Set(listed).size !== listed.length) throw new Error("A reaction is listed twice. List each reaction once.");
    this.reactions = listed.map((value) => ({ ...reactionDefinition(value), item: undefined, tracked: undefined, failure: undefined, observed: undefined, completed: undefined, freshReason: undefined, last: undefined, inherited: undefined, frontier: undefined, waiting: new Set(), reported: new Set() }));
    this.clock = options.at.getTime();
    this.world = options.world;
    this.changed = options.changed ?? (() => undefined);
    this.pageNames = this.checkPages();
    const startPage = spec.start === undefined ? spec.pages[0]?.name : spec.start(new Date(this.beat()));
    if (startPage === undefined) throw new Error("A deck needs at least one page.");
    this.refuseUnknownPage(startPage, "The deck's start");
    this.page = startPage;
    this.checkDueSources();
    this.checkPresses();
    const sink = logSink(options);
    const secretReads = logSecretReads(options.world.secrets, sink);
    this.refreshLogSecrets = () => { secretReads.refresh(); };
    this.closeLogSecrets = () => { secretReads.close(); };
    this.log = line => { secretReads.refresh(); sink.write(line); };
    this.reportLogFailure = error => { secretReads.refresh(); sink.report(error); };
    this.mounted = this.face();
    try {
      for (const source of this.dueEntries.keys()) this.sourceState(source);
      this.drawEverything();
      this.readReactions(true, true);
      this.fireDue();
      // A feed can report empty data synchronously as it connects. Finish
      // that starting point before a later input can enter a state.
      this.readReactions(false, true);
      // Mount has no enclosing input event. Give a caller's immediate stop
      // priority over equal/past work learned during the initial turn.
      queueMicrotask(() => { this.settleStep(() => { this.checkDueWork(); }); });
    } catch (error) {
      // A refused mount has no returned handle to dispose its connections.
      this.stop();
      throw error;
    }
  }

  heldCount(): number {
    return this.held.size;
  }

  /** The holds retained for one source, exposed only to runtime tests. */
  heldDueHoldCount(source: KeptSource<unknown>): number {
    return this.dueEntries.get(source)?.holds.length ?? 0;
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
    const check = (presses: readonly (Press<unknown> | PressEnd<unknown> | undefined)[], who: string) => {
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
      const presses = [spec.tap, spec.hold, spec.down, spec.up, spec.end].filter((press) => press !== undefined);
      check(presses, `The key at ${where[0] ?? ""}`);
      const [first, second] = where;
      if (first === undefined || second === undefined) continue;
      if (presses.some((press) => typeof press !== "function" && valueEffects(press).some(isMessage))) throw new Error(PRESS_REFUSAL(first, second, "its presses change UI state"));
      if (presses.some((press) => typeof press === "function")) {
        throw new Error(PRESS_REFUSAL(first, second, "its presses are functions, so they may change UI state"));
      }
    }
    for (const [number, dialControl] of Object.entries(this.spec.dials ?? {})) {
      const { spec } = controlSpec(dialControl);
      check([spec.press, spec.hold, spec.tap, spec.end], `Dial ${number}`);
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
   * if any. A clock-dependent showing or content that may hide a held key
   * makes the next beat due, even when no picture would otherwise change.
   */
  private nextDue(reactionWake = true): number | undefined {
    let next: number | undefined;
    const consider = (at: number | undefined) => {
      if (at !== undefined && at > this.clock && (next === undefined || at < next)) next = at;
    };
    // A reaction's beat wakes the surface, but is never a step of a clock walk.
    if (reactionWake && !this.stopped && !this.retired && this.reactions.some((entry) => entry.tracked?.deps.now === true)) consider(this.beat() + BEAT_MS);
    const watchesContent = this.keyDowns.size > 0 && [...this.keyDowns.values()].some(down => down.end !== undefined);
    if ((this.containers.get(this.page) ?? []).some((instance) => instance.shown?.deps.now === true ||
        (watchesContent && instance.keys?.deps.now === true))) consider(this.beat() + BEAT_MS);
    for (const entry of this.values.values()) consider(entry.expiresAt);
    for (const timer of this.timers) consider(timer.at);
    if (reactionWake && this.committed && !this.retired && !this.stopped) {
      for (const entry of this.dueEntries.values()) if (entry.piece?.begun !== true) consider(entry.description?.at);
    }
    // A stopped deck fetches and connects nothing, so no fetch or reconnection of it is due.
    if (!this.stopped) {
      for (const state of this.sourceStates.values()) {
        consider(state.nextPollAt);
        consider(state.nextConnectAt);
      }
    }
    return next;
  }

  /**
   * The earliest moment after the exact clock at which an animation in the
   * trees last drawn starts, leaves a rest or jumps between held ends. It reads those trees and runs no deck code, so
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
    this.settlePresses();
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
    for (;;) {
      const next = this.nextDue(false);
      if (next === undefined || next > target) break;
      this.setClock(next);
      this.fireDue();
    }
    this.setClock(target);
    this.fireDue();
  }

  /** Something a view could read changed. */
  private touched(): void {
    this.revision += 1;
  }

  // ------------------------------------------------------------ reactions

  /** Finish one input atomically; commitment carries its already-performed entries into settling. */
  private event(work: () => void, entered?: ReadonlySet<ReactionEntry>, input = true): void {
    this.eventDepth += 1;
    try { work(); }
    finally {
      this.eventDepth -= 1;
      if (this.eventDepth === 0) {
        this.readReactions(false, false, entered, input);
        this.checkDueWork();
      }
    }
  }

  /** Report a failed callback without allowing the error sink to interrupt progress. */
  private reportSettlementError(error: unknown): void {
    this.reportLogFailure(error);
  }

  /** Run independent settlement work even when a callback fails. */
  private settleStep(work: () => void): void {
    try { work(); } catch (error) { this.reportSettlementError(error); }
  }

  /** Async settlement carries retry authority only when a successful report was received. */
  private notify(): void {
    if (this.stopped) return;
    if (this.eventDepth === 0) {
      this.readReactions();
      this.checkDueWork();
    }
    this.changed();
  }

  /** Remember learning separately from changes, including recovery after initial failure. */
  private reported(source: SourceState): void {
    this.retryReports.add(source.source);
    source.reportedAt = this.hostNow();
    if (sourceInternals(source.source).kind !== "kept") {
      source.report = { value: source.value, feed: sourceInternals(source.source).kind === "feed", digest: undefined, events: undefined };
    }
    if (source.reported) return;
    source.reported = true;
    this.firstReports.add(source.source);
  }

  /** Strip the runtime's receipt metadata while retaining authored event fields. */
  private eventValue(event: unknown): unknown {
    return event !== null && typeof event === "object"
      ? Object.fromEntries(Object.entries(event).filter(([key]) => key !== "at" && key !== "seq")) : event;
  }

  /** Memoise an admitted source report's identity after poll/receive schema validation. */
  private fingerprint(report: ReportValue): string {
    if (report.digest === undefined) {
      const value = report.feed && Array.isArray(report.value) ? this.eventValue(report.value.at(-1)) : report.value;
      report.digest = reportDigest(value);
    }
    return report.digest;
  }

  /** Schema-checked retained events can prove catch-up without transferring their values. */
  private eventFingerprints(report: ReportValue): readonly string[] {
    if (report.events === undefined) {
      const events: readonly unknown[] = Array.isArray(report.value) ? report.value : [];
      report.events = events.map((event, index) =>
        index === events.length - 1 ? this.fingerprint(report) : reportDigest(this.eventValue(event)));
    }
    return report.events;
  }

  /** Bind a loaded value only to settled saved evidence from the same source. */
  private bindKept(state: SourceState): void {
    const hold = state.kept;
    if (hold?.loadedRevision === undefined || (this.predecessorStorage === undefined && this.predecessorKept === undefined) || hold.reset) return;
    const report = (this.predecessorStorage ?? this.predecessorKept)?.get(state.source.name);
    // A release receipt identifies the actual saved JSON, including an older
    // revision after failure. Hosts without receipts retain the conservative
    // retire-time binding, which cannot prove that an older file was loaded.
    const saved = this.storageInvalidated ? undefined : this.predecessorStorage !== undefined
      ? hold.loadedDigest !== undefined && report?.saving === false && report.digest === hold.loadedDigest ? report.saved : undefined
      : report?.saving === false && report.held !== undefined && report.saved !== undefined
        && this.revisionOrder(report.saved, report.held) === 0 ? report.saved : undefined;
    this.revisionBindings.set(hold.loadedRevision, saved);
    hold.lineage = [...(report?.held?.lineage ?? saved?.lineage ?? []), this.owner];
    for (const token of hold.applied) this.revisionBindings.set(token, { lineage: hold.lineage, revision: token.revision });
    // Explicit work is admitted during preparation. A save it already
    // confirmed remains that operation, rather than reverting to the load.
    hold.applied.length = 0;
  }

  /** Resolve a local token after evidence has been associated with its load. */
  private keptRevision(token: KeptRevision | undefined): KeptRevision | undefined {
    if (token === undefined) return undefined;
    return this.revisionBindings.has(token) ? this.revisionBindings.get(token) : token;
  }

  /** A point carries its reading revisions, never newer retire-time values. */
  private point(point: ReactionReading): ReactionReading {
    return { name: point.name, reading: point.reading, item: point.item, at: point.at, sources: point.sources,
      kept: point.kept.map(value => ({ name: value.name, revision: this.keptRevision(value.revision) })) };
  }

  /** Branch dependencies can change without changing the authored derivation. */
  private matchingReading(entry: ReactionEntry, prior: ReactionReading): boolean {
    return entry.reading === prior.reading;
  }

  /** Continue only matching history after the predecessor's observation frontier.
   * @param history - Unchanged retired token, omitted for a first mount.
   * @returns Nothing.
   */
  private commit(history?: ReactionHistory): void {
    this.commitHistory(history);
  }

  /** A host reports a missing predecessor separately from a retired token.
   * @param cause - Failed predecessor or unanswered retire request.
   * @returns Nothing.
   */
  private commitWithoutHistory(cause: unknown): void {
    if (this.stopped || this.retired || this.committed) return;
    if (cause !== "failed" && cause !== "timeout") {
      this.log("Unavailable reaction history cause was not recognised; treating it as failed.");
      this.commitHistory(undefined, "failed");
      return;
    }
    this.commitHistory(undefined, cause);
  }

  /** Validate and install one history boundary before enabling reaction entries.
   * @param history - Unchanged retired token, if available.
   * @param unavailable - Host-reported absence, validated by the boundary method.
   * @returns Nothing.
   */
  private commitHistory(history?: ReactionHistory, unavailable?: ReactionHistoryUnavailableCause): void {
    if (this.stopped || this.retired || this.committed) return;
    const snapshot = history === undefined ? undefined : decodeHistory(history);
    if (history !== undefined && snapshot === undefined) {
      this.log("Reaction history was not recognised; successor reactions are starting fresh.");
      unavailable = "failed";
    }
    this.committed = true;
    if (history === undefined && unavailable === undefined) {
      this.readReactions(true);
      return;
    }
    if (unavailable !== undefined) {
      const why = unavailable === "failed" ? "the predecessor failed" : "the predecessor did not reply within its grace";
      for (const entry of this.reactions) this.freshReaction(entry, why);
      this.readReactions(true);
      return;
    }
    if (snapshot === undefined) return;
    const inherited = new Map(snapshot.kept.map(report => [report.name, report]));
    // A carried dependency's missing receipt is an explicit lack of evidence,
    // so further pushes cannot lose its name and invent a fresh provenance root.
    for (const point of snapshot.readings) {
      for (const dependency of point.kept) {
        if (!inherited.has(dependency.name)) {
          inherited.set(dependency.name, { name: dependency.name, held: undefined, saved: undefined, saving: false });
        }
      }
    }
    this.predecessorKept = inherited;
    for (const state of this.sourceStates.values()) this.bindKept(state);
    const entered = new Set<ReactionEntry>();
    this.event(() => {
      for (const entry of this.reactions) {
        const observed = entry.completed ?? entry.observed;
        const matches = snapshot.readings.filter(prior => prior.name === entry.name && observed !== undefined && this.matchingReading(entry, prior));
        const prior = matches.length === 1 && this.reactions.filter(other => other.name === entry.name).length === 1 ? matches[0] : undefined;
        if (entry.readingFailure !== undefined) {
          this.freshReaction(entry, entry.readingFailure);
        } else if (prior === undefined || prior.sources.some(source => source.at === undefined)) {
          const definitions = snapshot.reactions.filter(value => value.name === entry.name);
          const why = definitions.length === 0 ? "no matching predecessor reaction"
            : definitions.some(value => value.reading === entry.reading) ? "no completed predecessor reading" : "its reading changed";
          this.freshReaction(entry, why);
        } else {
          entry.item = prior.item;
          entry.last = prior;
          entry.inherited = prior;
          entry.frontier = new Map(snapshot.reports.map(report => [report.name, report]));
          if (observed !== undefined && this.acceptObservation(entry, observed)) {
            if (observed.item !== undefined && observed.item !== entry.item) entered.add(entry);
            this.enterReaction(entry, observed.item);
          }
        }
      }
    }, entered, false);
  }

  /** Freeze both eligible points and the independent held/saved source report. */
  private retire(): ReactionHistory {
    if (this.retiredHistory !== undefined) return this.retiredHistory;
    this.retiredAt = this.clock;
    this.retired = true;
    this.cancelDueAdmissions("detach");
    this.retiredHistory = historyOf({
      reactions: this.reactions.map(({ name, reading }) => ({ name, reading })),
      readings: this.reactions.flatMap(({ last }) => last === undefined ? [] : [{ ...this.point(last),
        sources: last.sources.map(source => ({ name: source.name, at: source.at, digest: source.digest })) }]),
      reports: this.sourceReports(),
      kept: this.keptReports(),
    });
    return this.retiredHistory;
  }

  /** Forward unresolved source floors even after the inherited reading has been compared. */
  private sourceReports(): readonly SourceReport[] {
    const reports = new Map<string, SourceReport>();
    for (const entry of this.reactions) {
      for (const report of entry.frontier?.values() ?? []) {
        const previous = reports.get(report.name);
        if (previous === undefined || report.at >= previous.at) reports.set(report.name, report);
      }
    }
    for (const state of this.sourceStates.values()) {
      if (state.reportedAt === undefined || state.report === undefined) continue;
      const previous = reports.get(state.source.name);
      if (previous === undefined || state.reportedAt >= previous.at) {
        reports.set(state.source.name, { name: state.source.name, at: state.reportedAt, digest: this.fingerprint(state.report) });
      }
    }
    return [...reports.values()];
  }

  /**
   * Preserve received provenance until this build has its own loaded value.
   * Inherited sources need no local object or I/O to remain in the reply.
   */
  private keptReports(): readonly KeptRevisionReport[] {
    const reports = new Map(this.predecessorKept);
    for (const state of this.sourceStates.values()) {
      const hold = state.kept;
      if (hold === undefined || (hold.loadedRevision === undefined && reports.has(state.source.name))) {
        continue;
      }
      // A successful own load is evidence even when it could not be bound to
      // the predecessor. It reports a real local root for the next hand-over.
      reports.set(state.source.name, { name: state.source.name, held: this.keptRevision(hold.current) ?? hold.current,
        saved: this.keptRevision(hold.saved) ?? hold.saved, saving: hold.saving });
    }
    return [...reports.values()];
  }

  /** Preserve untouched receipts; only a confirmed own save replaces inherited file evidence. */
  private storageReports(): readonly KeptRevisionReport[] {
    const reports = new Map(this.predecessorStorage);
    for (const inherited of this.predecessorKept?.values() ?? []) {
      if (!reports.has(inherited.name)) {
        reports.set(inherited.name, { name: inherited.name, held: undefined, saved: undefined, saving: false });
      }
    }
    for (const state of this.sourceStates.values()) {
      const hold = state.kept;
      if (hold === undefined) continue;
      // Protected loads occur only after hand-over. Their own evidence
      // replaces an inherited receipt even before the first confirmed write.
      const loadedUndo = hold.internals.protected && hold.loadedRevision !== undefined;
      if (!loadedUndo && hold.writes === 0 && reports.has(state.source.name)) continue;
      const unknown = !loadedUndo && (this.predecessorStorage !== undefined || this.storageInvalidated) && hold.writes === 0;
      reports.set(state.source.name, { name: state.source.name,
        held: this.keptRevision(hold.current),
        saved: unknown ? undefined : this.keptRevision(hold.saved),
        saving: hold.saving || hold.queued !== undefined,
        digest: unknown ? undefined : hold.savedDigest });
    }
    return [...reports.values()];
  }

  /** Delivery replaces predecessor evidence without revoking any successful own save. */
  private receiveKeptReceipt(receipt: KeptReceipt | "unknown"): void {
    if (this.stopped) return;
    const reports = receipt === "unknown" ? [] : decodeKeptReceipt(receipt) ?? [];
    this.predecessorStorage = new Map(reports.map(report => [report.name, this.storageInvalidated
      ? { name: report.name, held: report.held, saved: undefined, saving: false }
      : report]));
    for (const state of this.sourceStates.values()) this.bindKept(state);
  }

  /** Confirmation discards ordinary save evidence from the overlap without changing held data. */
  private invalidateKeptReceipt(): void {
    if (this.stopped) return;
    this.storageInvalidated = true;
    if (this.predecessorStorage !== undefined) {
      this.predecessorStorage = new Map([...this.predecessorStorage].map(([name, report]) => [name,
        { name, held: report.held, saved: undefined, saving: false }]));
    }
    for (const state of this.sourceStates.values()) {
      const hold = state.kept;
      if (hold === undefined || hold.internals.protected) continue;
      hold.saved = undefined;
      hold.savedDigest = undefined;
      this.bindKept(state);
      this.log(`${state.source.name}: a previous build may have overwritten this source's saved data; held data was not resaved; check the saved value and redo the change if needed`);
    }
  }

  /** Counters order one branch; actual successor writes order descendants. */
  private revisionOrder(current: KeptRevision, prior: KeptRevision): number | undefined {
    const prefix = (a: readonly string[], b: readonly string[]) => a.length <= b.length && a.every((owner, i) => owner === b[i]);
    if (current.lineage.length === prior.lineage.length && prefix(current.lineage, prior.lineage)) return current.revision - prior.revision;
    if (prefix(prior.lineage, current.lineage)) return 1;
    if (prefix(current.lineage, prior.lineage)) return -1;
    return undefined;
  }

  /** Baselines never enter and wait for a completed observation when data is pending. */
  private freshReaction(entry: ReactionEntry, why: string): void {
    entry.freshReason = why;
    const observed = entry.observed;
    if (observed === undefined || !this.complete(observed)) return;
    entry.inherited = undefined;
    entry.frontier = undefined;
    // Unknown inherited binding must not erase the successful load that now
    // establishes this build's own baseline and provenance root.
    for (const dependency of observed.kept) {
      if (dependency.revision !== undefined && this.revisionBindings.has(dependency.revision)
        && this.revisionBindings.get(dependency.revision) === undefined) this.revisionBindings.delete(dependency.revision);
    }
    entry.item = observed.item;
    entry.last = this.point(observed);
    entry.freshReason = undefined;
    this.log(`the reaction ${entry.name}: starting fresh on push: ${why}`);
  }

  /** A comparison or baseline requires data from every read in this observation. */
  private complete(observed: CandidateReading): boolean {
    return observed.complete;
  }

  /** Source failures settle an observation, but an outstanding first read does not. */
  private readSettled(source: Source<unknown>): boolean {
    const state = this.sourceStates.get(source);
    if (state === undefined) return false;
    if (state.kept !== undefined) return state.kept.status !== "loading";
    return state.reported || (state.failure !== undefined && state.openFetch === undefined);
  }

  /** Cached data remains readable during a refresh, but a failed read cannot end recovery. */
  private readSucceeded(source: Source<unknown>): boolean {
    const state = this.sourceStates.get(source);
    if (state?.value === undefined) return false;
    if (state.kept !== undefined) return state.kept.status === "loaded" && state.kept.readFailure === undefined;
    return state.failure === undefined;
  }

  /** One input or a consulted source's successful report may recover another failed read. */
  private mayRetry(source: Source<unknown>, retry: ReactionRetry): boolean {
    return this.world.canRetryLoad?.() !== false && (retry.input || [...retry.reports].some(reported => reported !== source));
  }

  /**
   * Kept provenance gates the whole comparison before clock/UI time shortcuts.
   * Non-due rollback boundaries end after the successful load's synchronous delivery.
   * Only actively read dependencies can keep an unfinished/failed load pending.
   * Omitted dependencies and missing revision evidence require a diagnostic baseline.
   * A still-required unreadable dependency retains history, regardless of retry permission.
   * Only usable data after all recovery boundaries can establish that baseline.
   */
  private acceptObservation(entry: ReactionEntry, observed: CandidateReading): boolean {
    const prior = entry.inherited;
    if (entry.freshReason !== undefined) {
      this.freshReaction(entry, entry.freshReason);
      return false;
    }
    if (!this.sourcesCaughtUp(entry, observed)) return false;
    if (prior === undefined) return true;
    let reason: string | undefined;
    let pending = false;
    const unknownRevision = "its kept revision could not be established";
    // A known reset explains a data change more precisely than branch omission.
    const shapeReset = "its kept data was reset for a changed shape";
    const droppedRead = "a carried kept source is no longer read";
    const branch = entry.observed ?? observed;
    for (const previous of prior.kept) {
      const source = this.sourceNames.get(previous.name);
      const state = source === undefined ? undefined : this.sourceStates.get(source);
      const loaded = this.keptRevision(state?.kept?.loadedRevision);
      const loadedOrder = loaded === undefined || previous.revision === undefined ? undefined : this.revisionOrder(loaded, previous.revision);
      // A load with unknown or older provenance includes its synchronous
      // delivery. Replay can restore the branch before that turn finishes.
      if ((loadedOrder === undefined || loadedOrder < 0) && state?.kept?.recovering === true) pending = true;
      const dependency = branch.kept.find(value => value.name === previous.name);
      if (dependency === undefined) {
        if (!branch.settled) pending = true;
        else if (reason !== unknownRevision && reason !== shapeReset) reason = droppedRead;
        continue;
      }
      if (state?.kept === undefined) { reason = unknownRevision; continue; }
      // A source still used by the read can recover through its ordinary load
      // lifecycle. Its removal from the branch instead resolves it above.
      if (state.kept.status !== "loaded") {
        pending = true;
        continue;
      }
      if (state.kept.reset) {
        if (reason !== unknownRevision) {
          reason = shapeReset;
        }
        continue;
      }
      const revision = this.keptRevision(dependency.revision);
      const order = revision === undefined || previous.revision === undefined ? undefined : this.revisionOrder(revision, previous.revision);
      // Immediate queued replay may restore the item, but cannot erase proof
      // that its loaded starting value crossed a rollback boundary.
      if (order === undefined || loadedOrder === undefined) reason = unknownRevision;
      else if ((order < 0 || loadedOrder < 0) && reason === undefined) reason = "its kept data went back to an older saved revision";
    }
    // Settled failures may identify omissions, but cannot retire the carried
    // point. Even withdrawn retry authority supplies no usable baseline data.
    if (pending) return false;
    if (reason !== undefined) {
      if (!this.complete(branch)) return false;
      this.freshReaction(entry, reason);
      return false;
    }
    // A failed refresh still leaves cached world data usable for ordinary
    // comparison; it cannot establish a fresh baseline above.
    if (observed.sources.some(source => {
      const definition = this.sourceNames.get(source.name);
      return definition === undefined || this.sourceStates.get(definition)?.value === undefined;
    }) || !this.afterPredecessor(observed, prior)) return false;
    // History carries the item, not local UI or page values. This notice
    // identifies a possible reset, without claiming which input changed it.
    if (observed.local && observed.item !== undefined && observed.item !== prior.item) {
      this.log(`the reaction ${entry.name}: on push: UI state or page may have restarted`);
    }
    entry.last = this.point(observed);
    entry.inherited = undefined;
    return true;
  }

  /** Allow matching data to compare, but retain the boundary until a recent report arrives. */
  private sourcesCaughtUp(entry: ReactionEntry, observed: CandidateReading): boolean {
    let ready = true;
    for (const source of observed.sources) {
      if (observed.kept.some(kept => kept.name === source.name)) continue;
      const previous = entry.frontier?.get(source.name);
      if (previous === undefined) continue;
      const events = source.events;
      // A connection with no events can match another empty report, but it
      // cannot establish receipt time for an event it has never received.
      const reportHasData = events === undefined || events.length > 0 || source.digest === previous.digest;
      const byTime = reportHasData && source.at !== undefined && source.at >= previous.at;
      const byData = !byTime && (source.digest === previous.digest || events?.includes(previous.digest) === true);
      if (byTime || byData) {
        // An older match permits comparison but must not discard the newer boundary.
        if (!entry.reported.has(source.name)) {
          if (byData) {
            entry.reported.add(source.name);
            this.log(`the reaction ${entry.name}: on push: ${source.name} used an earlier matching report`);
          } else if (events !== undefined && source.digest !== previous.digest) {
            entry.reported.add(source.name);
            this.log(`the reaction ${entry.name}: on push: ${source.name} met the report time but may still lag in events`);
          }
        }
        if (byTime) entry.frontier?.delete(source.name);
      } else {
        ready = false;
        if (!entry.waiting.has(source.name)) {
          entry.waiting.add(source.name);
          this.log(`the reaction ${entry.name}: waiting on push: ${source.name} has not caught up`);
        }
      }
    }
    return ready;
  }

  /** Reading time orders observations only while the inherited comparison remains pending. */
  private afterPredecessor(observed: CandidateReading, prior: ReactionReading): boolean {
    return observed.at > prior.at;
  }

  /** Record an item before performing it, so refusals cannot create retries. */
  private enterReaction(entry: ReactionEntry, item: string | number | undefined): void {
    const previous = entry.item;
    entry.item = item;
    if (item === undefined || item === previous) return;
    const who = `the reaction ${entry.name}`;
    try { this.pressOn(item, entry.spec.enter, who); }
    catch (error) { this.log(`${who}: ${error instanceof Error ? error.message : String(error)}`); }
  }

  /**
   * Settle deck-wide entries in listing order after an event. Effects may
   * invalidate earlier reads, so another pass observes them. Each reaction
   * may enter only once within the event, even if its own effects re-key it.
   * First reports reset only the reactions that read that particular source.
   */
  private readReactions(baseline = false, mounting = false, alreadyEntered?: ReadonlySet<ReactionEntry>, input = false): void {
    if (this.stopped || this.retired || this.reacting) return;
    this.reacting = true;
    const entered = new Set(alreadyEntered);
    const repeated = new Set<ReactionEntry>();
    try {
      let before: number;
      do {
        before = this.revision;
        this.settlePresses();
        if (this.reactions.length > 0) this.resolveContainers();
        for (const entry of this.reactions) {
          // Reports elsewhere on the deck do not authorize work for this reaction.
          // Its latest dependency set defines which reports can recover another read.
          const retry: ReactionRetry = { input, reports: new Set([...this.retryReports].filter(source => entry.tracked?.deps.sources.has(source) === true)) };
          // Repainting the same tracked inputs is not a new read event. This
          // also prevents a load failure's redraw from becoming a retry loop.
          const failedRead = [...(entry.tracked?.deps.sources.keys() ?? [])].some(source => this.sourceStates.get(source)?.kept?.status === "unreadable" && this.mayRetry(source, retry));
          if (!baseline && !failedRead && entry.tracked !== undefined && this.fresh(entry.tracked)) continue;
          const prior = entry.tracked;
          const deps = newDeps();
          let item: string | number | undefined;
          const who = `the reaction ${entry.name}`;
          try {
            item = inPhase({ kind: "drawing", what: who }, () => entry.spec.read(this.view(deps, retry)));
            entry.failure = undefined;
          } catch (error) {
            if (mounting) throw error;
            const why = error instanceof Error ? error.message : String(error);
            if (entry.failure !== why) this.log(`${who}: ${why}`);
            entry.failure = why;
            continue;
          } finally {
            entry.tracked = { deps, beat: this.beat(), page: this.page };
          }
          const learning = [...this.firstReports].some((source) => prior?.deps.sources.has(source) === true || deps.sources.has(source));
          // Identity describes the authored derivation. The consulted branch
          // is observation evidence and may differ between matching builds.
          const reading = entry.reading;
          const sources = [...deps.sources.keys()].map(source => {
            const state = this.sourceStates.get(source);
            const at = state?.reportedAt ?? -Infinity;
            const report = state?.report;
            // Capturing the report object keeps an older observation independent
            // of later source deliveries, without hashing during ordinary reads.
            const digest = () => report === undefined ? undefined : this.fingerprint(report);
            const events = () => report?.feed === true ? this.eventFingerprints(report) : undefined;
            return { name: source.name, at: at === -Infinity ? undefined : at, get digest() { return digest(); }, get events() { return events(); } };
          });
          const kept = [...deps.sources.keys()].flatMap(source => {
            const hold = this.sourceStates.get(source)?.kept;
            return hold === undefined ? [] : [{ name: source.name, revision: hold.current }];
          });
          const observed: CandidateReading = { name: entry.name, reading, item, at: this.hostNow(), sources, kept, local: deps.page || deps.states.size > 0, complete: [...deps.sources.keys()].every(source => this.readSucceeded(source)), settled: [...deps.sources.keys()].every(source => this.readSettled(source)) };
          entry.observed = observed;
          if (this.complete(observed)) entry.completed = observed;
          const inherited = entry.inherited !== undefined;
          if (!this.acceptObservation(entry, observed)) continue;
          if (this.complete(observed)) entry.last = this.point(observed);
          const previous = entry.item;
          entry.item = item;
          if (baseline || !this.committed || (learning && !inherited) || item === undefined || item === previous) continue;
          if (entered.has(entry)) {
            if (!repeated.has(entry)) this.log(`${who}: entered again within one event; not performed`);
            repeated.add(entry);
            continue;
          }
          entered.add(entry);
          // An admitted entry is history even when a failed auxiliary refresh
          // left cached data readable. A successor must never repeat that entry.
          entry.last = this.point(observed);
          try { this.pressOn(item, entry.spec.enter, who); }
          catch (error) { this.log(`${who}: ${error instanceof Error ? error.message : String(error)}`); }
        }
      } while (!baseline && this.revision !== before);
    } finally {
      this.firstReports.clear();
      this.retryReports.clear();
      this.reacting = false;
    }
  }

  // ------------------------------------------------------------ the view

  /**
   * A view of the deck now. Given `deps`, it records what it touched: the
   * clock and the page through their getters, so only a read marks them.
   */
  private view(deps: Deps | undefined, retry?: ReactionRetry): View {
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
        // Actual reaction reads may recover failed loads. `load` marks the
        // source loading before calling the world, so readers share one attempt.
        if (retry !== undefined && state.kept?.status === "unreadable" && self.mayRetry(source, retry)) self.load(state);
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
        value: hold.internals.protected ? structuredClone(state.value) : hold.status === "loaded" ? state.value : undefined,
        stale: hold.readFailure !== undefined || hold.saveFailure !== undefined,
        expected: hold.undoEditing || hold.takeBacks.size > 0 || hold.pressesWaiting > 0,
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
    assertListedDue(this.spec.dueSources ?? [], source);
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
        reported: false,
        reportedAt: undefined,
        report: undefined,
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
            ? { internals, status: "loading", readFailure: undefined, saveFailure: undefined, writes: 0, current: undefined, saved: undefined, savedDigest: undefined, loadedDigest: undefined, loadedRevision: undefined, lineage: [this.owner], applied: [], reset: false, recovering: false, waiting: [], takeBacks: new Set(), pressesWaiting: 0, saving: false, queued: undefined, undoEditing: false }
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
        this.notify();
      });
    }
    return state;
  }

  private nextInOrder(): number {
    this.order += 1;
    return this.order;
  }

  /** Invalidate tracked reads for data or status changes without advancing a kept-value revision or recording a world report. */
  private bumpSource(state: SourceState): void {
    state.version += 1;
    this.touched();
  }

  /** Explicit data effects invalidate reads without claiming a new world report. */
  private sourceInput(state: SourceState): void {
    this.bumpSource(state);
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
    this.reported(state);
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
        this.sourceInput(this.sourceState(overlay.source));
      }
    }
    this.release(run);
  }

  /** Let a run go once its execution settled and it lays no expected change over the data. */
  private release(run: Run): void {
    if (run.settled && run.overlays.length === 0) this.held.delete(run);
  }

  /** Accept a valid feed event or keep the previous events stale on failure. */
  private receive(state: SourceState, event: unknown): void {
    const internals = sourceInternals(state.source) as FeedInternals;
    try {
      const schema = schemaFor(state.source.shape);
      const snapshot = snapshotDiagnostics(schema, event);
      const violations = snapshot.violations.length > 0 ? snapshot.violations : schemaDiagnostics(schema, snapshot.value);
      if (violations.length > 0) {
        this.failSource(state, composeDiagnostic("an event outside its shape was dropped: ", joinDiagnostics(violations, "; ")));
        return;
      }
      const stamped = { ...(snapshot.value as object), at: this.now(), seq: state.seq };
      state.seq += 1;
      const kept = [...((state.value as readonly unknown[] | undefined) ?? []), stamped].slice(-internals.keep);
      this.takeReport(state, kept, this.nextInOrder());
      this.logRecovery(state);
    } catch (error: unknown) {
      this.failSource(state, thrownDiagnostic(error));
    }
  }

  private markConnected(state: SourceState): void {
    if (!state.everConnected) {
      state.everConnected = true;
      state.value = [];
      this.reported(state);
    }
    state.stale = false;
    this.bumpSource(state);
  }

  /**
   * Fetch a polled source once through the world. The next fetch is due one
   * cadence after this one answers, so a slow fetch is never doubled. A
   * fetch superseded by a newer one of the same source (a replug) answers to
   * nobody: only the newest fetch's answer counts and schedules. Validate
   * the deck's own snapshot so producers can reuse their result objects.
   * Data that cannot be captured or is outside the source's shape is a failed
   * fetch: the source keeps its last data, marked stale. A failure is
   * logged once, again only when its reason changes, and a recovery is logged
   * once. A fetch the world refused for a missing secret puts that secret on
   * the source's reading.
   */
  private poll(state: SourceState): void {
    const internals = sourceInternals(state.source);
    if (internals.kind !== "polled") return;
    this.refreshLogSecrets();
    state.nextPollAt = undefined;
    const thisFetch = {};
    state.openFetch = thisFetch;
    const startedAt = this.nextInOrder();
    const cadence = internals.definition.cadenceMs;
    const failed = (why: string | Diagnostic, missingSecret?: MissingSecret) => { this.failSource(state, why, missingSecret); };
    this.world.fetch(state.source, { read: <Data>(source: KeptSource<Data>) => this.readKept(source) as Promise<Data> }).then(
      (data) => {
        if (this.stopped || state.openFetch !== thisFetch) return;
        state.openFetch = undefined;
        state.nextPollAt = this.clock + cadence;
        try {
          const schema = schemaFor(state.source.shape);
          const snapshot = snapshotDiagnostics(schema, data);
          const violations = snapshot.violations.length > 0 ? snapshot.violations : schemaDiagnostics(schema, snapshot.value);
          if (violations.length > 0) failed(composeDiagnostic("fetched data outside its shape: ", joinDiagnostics(violations, "; ")));
          else {
            this.logRecovery(state);
            this.takeReport(state, snapshot.value, startedAt);
          }
        } catch (error: unknown) {
          failed(thrownDiagnostic(error));
        }
        this.settleStep(() => { this.notify(); });
      },
      (error: unknown) => {
        if (this.stopped || state.openFetch !== thisFetch) return;
        state.openFetch = undefined;
        state.nextPollAt = this.clock + cadence;
        failed(diagnosticOf(error) ?? (error instanceof Error ? error.message : String(error)), missingSecretOf(error));
        this.settleStep(() => { this.notify(); });
      },
    );
  }

  /** Preserve the last reading and publish a failure only when its reason changes. */
  private failSource(state: SourceState, why: string | Diagnostic, missingSecret?: MissingSecret): void {
    state.stale = true;
    state.missingSecret = missingSecret;
    this.bumpSource(state);
    this.logFailure(state, why);
  }

  /** Log a source's failure unless the log already says the source is failing for this same reason. */
  private logFailure(state: SourceState, why: string | Diagnostic): void {
    const identity = typeof why === "string" ? why : renderDiagnostic(why, text => text, false);
    if (state.failure === identity) return;
    state.failure = identity;
    this.log(typeof why === "string" ? `${state.source.name}: ${why}` : composeDiagnostic(`${state.source.name}: `, why));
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
    this.refreshLogSecrets();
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
      this.settleStep(() => { this.notify(); });
    };
    this.world
      .connect(state.source as Feed<unknown>, {
        emit: (event) => {
          if (state.connection === controller && !controller.signal.aborted) {
            state.backoffMs = 1_000;
            this.receive(state, event);
            this.settleStep(() => { this.notify(); });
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

  // ------------------------------------------------------------ due work

  /** Validate the complete membership list before any registered source begins loading. */
  private checkDueSources(): void {
    const names = new Set<string>();
    for (const source of this.spec.dueSources ?? []) {
      if (this.dueEntries.has(source) || names.has(source.name)) throw new Error(`The deck's dueSources lists ${source.name} more than once or repeats its name.`);
      const definition = sourceInternals(source);
      if (definition.kind !== "kept" || definition.due === undefined) throw new TypeError(`${source.name} in dueSources must be a kept source with due work.`);
      names.add(source.name);
      this.dueEntries.set(source, { source, attempted: new Set(), version: -1, failure: undefined, description: undefined, piece: undefined, checked: false, dirtyExternal: false, externalMoment: undefined, holds: [] });
    }
  }

  /** Accepted descendants share lifetime without becoming a due-owned input barrier. */
  private inOperation(work: () => void, existing?: Operation): void {
    const previous = this.operation;
    const operation = existing ?? previous ?? { sources: new Set(), pending: 0, due: undefined };
    this.operations.add(operation);
    operation.pending += 1;
    this.operation = operation;
    try { work(); }
    finally { this.operation = previous; this.endOperation(operation); }
  }

  /** Source membership is conservative until all accepted descendants and writes settle. */
  private touchOperation(operation: Operation, source: Source<unknown>): void {
    operation.sources.add(source);
    const entry = this.dueEntries.get(source);
    if (entry !== undefined && operation.due?.entry !== entry) {
      if (!entry.dirtyExternal) {
        const state = this.sourceStates.get(source);
        try {
          entry.externalMoment = state?.kept?.status === "loaded"
            ? { at: dueWorkOf(state.kept.internals.due?.(state.value))?.at } : undefined;
        } catch { entry.externalMoment = undefined; }
      }
      entry.dirtyExternal = true;
    }
  }

  /**
   * A piece's own change of its source, made while another operation's
   * change of that source is open, is progression and not part of that
   * external change. Body writes wait for the other change to settle, so the
   * own change that can land inside it is the take-back of one of the
   * piece's runs, whatever ended that run: its failure, or a press or set
   * that superseded it. The superseder's own changes stay external. When the
   * moment the external comparison started from is still current, carry that
   * starting moment across the take-back, so the comparison sees only what
   * other operations moved. Once another operation has moved the moment, the
   * starting moment stays as it was.
   */
  private carryOwnProgress(piece: DuePiece, state: SourceState, value: unknown): void {
    const entry = piece.entry;
    if (state.source !== entry.source || !entry.dirtyExternal || entry.externalMoment === undefined) return;
    const due = state.kept?.internals.due;
    try {
      if (dueWorkOf(due?.(state.value))?.at === entry.externalMoment.at) entry.externalMoment = { at: dueWorkOf(due?.(value))?.at };
    } catch { /* A description that cannot be worked out leaves the comparison conservative. */ }
  }

  /** Settlement can release due waits, but never starts them from a stale read callback. */
  private endOperation(operation: Operation): void {
    operation.pending -= 1;
    if (operation.pending !== 0) return;
    this.operations.delete(operation);
    if (operation.sources.size > 0 || operation.due !== undefined) queueMicrotask(() => {
      this.settleStep(() => { this.notify(); });
    });
  }

  /**
   * A never-begun piece for one moment; only settlement can make one catching
   * up. `before` gives where the work before it reached when its runs
   * settled, on its own timeline and on the clock.
   */
  private duePiece(entry: DueEntry, at: number, catchingUp = false, before?: { readonly own: number; readonly clock: number }): DuePiece {
    return { entry, at, begun: false, begunAt: Math.max(at, before?.own ?? this.clock), readyAt: Math.max(at, before?.clock ?? this.clock), catchingUp, settledAt: undefined, waited: 0, cancelled: undefined, cancelledDiagnostic: undefined, waits: new Set(), parts: [], operation: undefined };
  }

  /**
   * Whether an accepted operation can still change the sources it touched.
   * A cancelled due piece whose bodies were all aborted has already taken its
   * changes back and can write nothing more, so its scope ends there even
   * while an aborted execution has not reported back.
   */
  private unfinished(operation: Operation): boolean {
    if (operation.pending === 0) return false;
    if (operation.due?.cancelled === undefined) return true;
    return [...this.held].some(run => run.operation === operation && run.status === "open");
  }

  /**
   * Record where a begun piece's own work had reached when its runs settled,
   * once: none of its runs is open. A continuation may still wait for
   * admission; if it is admitted, the time it waited is added to `waited`.
   * Its own saves may still be in flight; they hold its scope, not this
   * instant.
   */
  private noteRunsSettled(piece: DuePiece): void {
    if (!piece.begun || piece.settledAt !== undefined) return;
    if ([...this.held].some(run => run.operation.due === piece && run.status === "open")) return;
    piece.settledAt = this.clock - piece.waited;
  }

  /** An unfinished external writer of a source holds that source's comparison and any admission that touches it. */
  private externalChange(source: Source<unknown>, piece?: DuePiece): boolean {
    return [...this.operations].some(operation => this.unfinished(operation) && (piece === undefined || operation.due !== piece) && operation.sources.has(source));
  }

  /**
   * The other due piece whose unfinished operation is changing a listed due
   * source. A due write of that source would wait on it, which the
   * conservative conflict rule refuses instead, so no due write ever waits on
   * another piece and no cycle of waits can form.
   *
   * Checked when a write is called. A parked request needs no second check
   * when it applies: its operation already holds the source, so any other due
   * operation that would take the source meanwhile is refused at its own call
   * or, for an expected change, waits at admission.
   */
  private crossPieceChange(source: Source<unknown>, own: Operation): DuePiece | undefined {
    if (!this.dueEntries.has(source)) return undefined;
    for (const operation of this.operations) {
      if (operation !== own && operation.due !== undefined && this.unfinished(operation) && operation.sources.has(source)) return operation.due;
    }
    return undefined;
  }

  /** A due line names the scheduled moment, never kept values or action payloads. */
  private dueLog(piece: DuePiece, text: string | Diagnostic, part = false): void {
    const prefix = `${piece.entry.source.name}: what was due at ${new Date(piece.at).toISOString()}${part ? ":" : ""} `;
    this.log(typeof text === "string" ? `${prefix}${text}` : composeDiagnostic(prefix, text));
  }

  /** Pure descriptions may heal on later data without marking any scheduling attempt. */
  private describeDue(entry: DueEntry, state: SourceState): DueEntry["description"] {
    try {
      const description = dueWorkOf(state.kept?.internals.due?.(state.value));
      entry.failure = undefined;
      return description;
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      if (!this.retired && (entry.version !== state.kept?.writes || entry.failure !== why)) this.log(`${entry.source.name}: what is due could not be worked out: ${why}`);
      entry.failure = why;
      return undefined;
    } finally { entry.version = state.kept?.writes ?? -1; }
  }

  /** Cancel pending authority without claiming any already-dispatched effect was undone. */
  private cancelDue(piece: DuePiece, why: string, abort = true, diagnostic?: Diagnostic): void {
    let ended = false;
    if (piece.cancelled === undefined) {
      ended = true;
      piece.cancelled = why;
      piece.cancelledDiagnostic = diagnostic;
      this.dueLog(piece, diagnostic === undefined ? `was not performed: ${why}` : composeDiagnostic("was not performed: ", diagnostic));
      for (const part of piece.parts.splice(0)) this.dropDueEffects(piece, part.effects, why, diagnostic);
    }
    // Withdrawing continuations and aborting dispatched bodies are separate
    // responsibilities. A later overtaken write must still end the open
    // siblings of a piece whose group supersession already cancelled its parts.
    if (abort) for (const run of this.held) {
      if (run.operation.due !== piece || run.status !== "open") continue;
      ended = true;
      this.supersede(run, why);
    }
    // A cancel inside a due check comes while or after that check judged the
    // piece's entry, so the check judges it again before returning. Every
    // other cancel is followed by its caller's own settlement in the same turn.
    if (ended) this.noteRunsSettled(piece);
    if (ended && piece.begun && this.checkingDue) this.dueCancelledInCheck = true;
  }

  /** Lifecycle boundaries withdraw reached work; future descriptions belong to the next mount. */
  private cancelDueAdmissions(cause: "detach" | "stop"): void {
    for (const request of [...this.dueWrites]) request.refuse(cause === "detach" ? "this build detached" : "the deck stopped");
    const reachedAt = this.retiredAt ?? this.clock;
    for (const entry of this.dueEntries.values()) {
      const piece = entry.piece;
      if (piece === undefined || piece.at > reachedAt) continue;
      if (!piece.begun) this.cancelDue(piece, cause === "detach" ? "this build detached before it began" : "the deck stopped before it began", false);
      else for (const part of piece.parts.splice(0)) this.dropDueEffects(piece, part.effects, cause === "detach"
        ? "this build detached before the continuation began"
        : `the remaining work was cancelled after ${part.action}'s stop`);
    }
  }

  /** Name known pending parts without running a body to discover what it might return. */
  private dropDueEffects(piece: DuePiece, effects: readonly Do[], why: string, detail?: Diagnostic): void {
    for (const effect of effects) this.dueLog(piece, detail === undefined ? `${this.duePartName(effect)} was not performed: ${why}` : composeDiagnostic(`${this.duePartName(effect)} was not performed: `, detail), true);
  }

  /** Human-readable effect identities share the vocabulary of ordinary presses. */
  private duePartName(effect: Do): string {
    const target = doTarget(effect);
    return target.kind === "action" ? target.name : target.kind === "page" ? `showing ${target.page}` : "a message";
  }

  /** Waiting is a diagnostic subscription, never a reservation in an ordinary queue. */
  private waitDue(piece: DuePiece, why: string, part?: DuePart): void {
    const waits = part?.waits ?? piece.waits;
    if (waits.has(why)) return;
    waits.add(why);
    if (part === undefined) this.dueLog(piece, `is waiting: ${why}`);
    else {
      const first = part.effects[0];
      if (first !== undefined) this.dueLog(piece, `${this.duePartName(first)} is waiting: ${why}`, true);
    }
  }

  /** Check current group/source readiness and simulate all kept expectations before any prefix runs. */
  private dueReadiness(piece: DuePiece, admitted: readonly AdmittedEffect[]): string | { readonly unreadable: string } | undefined {
    const required = new Set<Source<unknown>>([piece.entry.source]);
    for (const { effect, expected } of admitted) {
      const target = doTarget(effect);
      if (target.kind === "action" && target.group.exclusive) {
        if (this.waitingPresses.some(press => press.target.group === target.group)) return "a press of its exclusive group is waiting";
        if ([...this.held].some(run => run.target.group === target.group && !run.settled && run.operation.due !== piece)) return "its exclusive group is busy";
      }
      // Another listed due source may change too: this piece's operation is
      // then an external change of that source, compared once it settles.
      for (const { source } of expected) required.add(source);
    }
    for (const source of required) {
      const state = this.sourceState(source);
      if (this.externalChange(source, piece)) return `an external change of ${source.name} has not settled`;
      if (state.kept?.status === "loading") return `the kept data of ${source.name} is loading`;
      if (state.kept?.status === "unreadable") return { unreadable: `${source.name} could not be read: ${state.kept.readFailure ?? "it has not loaded"}` };
    }
    const values = new Map<SourceState, unknown>();
    const siblings = new Map<GroupInternals, readonly TakeBack[]>();
    for (const { effect, expected } of admitted) {
      const target = doTarget(effect);
      if (target.kind !== "action") continue;
      if (target.group.exclusive) {
        // Simulate sibling take-back as well as any still-open predecessor
        // from this piece, so validation sees dispatch's actual starting data.
        const prior = siblings.get(target.group) ?? [...this.held].filter(run => run.target.group === target.group && run.status === "open").flatMap(run => run.takeBacks);
        for (const takeBack of prior) {
          const current = values.has(takeBack.state) ? values.get(takeBack.state) : takeBack.state.value;
          if (isPlainRecord(takeBack.before) && isPlainRecord(takeBack.written) && isPlainRecord(current)) {
            const restored = restoreFields(takeBack.before, takeBack.written, current);
            if (restored !== undefined) values.set(takeBack.state, restored);
          }
        }
      }
      const changes = new Map<SourceState, { readonly before: unknown; written: unknown }>();
      for (const { source, change } of expected) {
        const state = this.sourceState(source);
        if (state.kept === undefined) continue;
        const value = values.has(state) ? values.get(state) : state.value;
        const next = this.keptChange(state, value, change);
        if ("refused" in next) throw next.diagnostic === undefined ? new Error(`${source.name}: ${next.refused}`) : diagnosticError(composeDiagnostic(`${source.name}: `, next.diagnostic));
        const existing = changes.get(state);
        if (existing === undefined) changes.set(state, { before: value, written: next.value });
        else existing.written = next.value;
        values.set(state, next.value);
      }
      if (target.group.exclusive) siblings.set(target.group, [...changes].map(([state, value]) => ({ state, ...value })));
    }
    return undefined;
  }

  /** Planning refuses terminal errors once; unavailable prerequisites consume no attempt. */
  private planDue(piece: DuePiece, effects: readonly Do[], part?: DuePart): readonly AdmittedEffect[] | undefined {
    try {
      const admitted = this.admit(effects, `what ${piece.entry.source.name} has due`, undefined, false);
      const unavailable = this.dueReadiness(piece, admitted);
      if (typeof unavailable === "string") { this.waitDue(piece, unavailable, part); return undefined; }
      if (unavailable !== undefined) {
        // A read failure is recoverable data unavailability, not an invalid
        // plan. Keep its moment eligible while diagnosing each reason once.
        const why = unavailable.unreadable;
        const reported = part?.waits ?? piece.waits;
        if (!reported.has(why)) {
          reported.add(why);
          if (part === undefined) this.dueLog(piece, `was not performed: ${why}`);
          else this.dropDueEffects(piece, part.effects, why);
        }
        return undefined;
      }
      return admitted;
    } catch (error) {
      piece.entry.attempted.add(piece.at);
      const detail = diagnosticOf(error);
      this.cancelDue(piece, `its effects were refused: ${error instanceof Error ? error.message : String(error)}`, false, detail === undefined ? undefined : composeDiagnostic("its effects were refused: ", detail));
      return undefined;
    }
  }

  /** Only selected, fully ready effects can permanently claim action names. */
  private dispatchDue(piece: DuePiece, admitted: readonly AdmittedEffect[]): void {
    piece.entry.attempted.add(piece.at);
    // Time between the begin and the first admission is a wait behind other
    // work, so the piece's own run time counts from its begin.
    if (!piece.begun) {
      if (this.clock > piece.readyAt) piece.entry.holds.push({ from: piece.readyAt, until: this.clock, replayed: false });
      piece.waited = this.clock - piece.begunAt;
    } else if (piece.settledAt !== undefined) {
      // A continuation admitted after the piece's runs settled waited behind
      // other work for the time since then; its own run time counts from here.
      if (this.clock > piece.settledAt + piece.waited) piece.entry.holds.push({ from: piece.settledAt + piece.waited, until: this.clock, replayed: false });
      piece.waited = this.clock - piece.settledAt;
    }
    piece.begun = true;
    piece.settledAt = undefined;
    // A follow-on admitted after everything before it settled starts a further
    // scope; the sources its earlier runs touched ended with them.
    const operation = piece.operation !== undefined && piece.operation.pending > 0 ? piece.operation : { sources: new Set<Source<unknown>>(), pending: 0, due: piece };
    piece.operation = operation;
    this.inOperation(() => {
      // Validation already ran against the current data. Record the names
      // without calling author planning/expect callbacks a second time.
      const fresh = new Map<string, ClaimedAction>();
      for (const { effect } of admitted) {
        const target = doTarget(effect);
        if (target.kind === "action") this.claimActionName(target, `what ${piece.entry.source.name} has due`, fresh);
      }
      for (const [name, claim] of fresh) this.actionsByName.set(name, claim);
      for (let index = 0; index < admitted.length; index += 1) {
        const item = admitted[index];
        if (item === undefined) continue;
        if (this.retired || this.stopped || piece.cancelled !== undefined) {
          this.dropDueEffects(piece, admitted.slice(index).map(each => each.effect), this.retired ? "this build detached before the continuation began" : piece.cancelled ?? "the deck stopped before it began", this.retired ? undefined : piece.cancelledDiagnostic);
          break;
        }
        try { this.performEffect(item.effect, item.expected); }
        catch (error) {
          this.dueLog(piece, `${this.duePartName(item.effect)} was not performed: ${error instanceof Error ? error.message : String(error)}`, true);
          this.cancelDue(piece, `the remaining work was cancelled after ${this.duePartName(item.effect)}'s refusal`, false);
        }
      }
    }, operation);
    // A continuation can consist solely of effects that start no run. Its
    // work then settles here, before reactions or a later check move time.
    this.noteRunsSettled(piece);
  }

  /** Event-end admission uses only current data and the clock walk's endpoint. */
  private checkDueWork(): void {
    if (this.checkingDue || this.eventDepth > 0 || !this.committed || this.stopped || this.dueEntries.size === 0) return;
    this.checkingDue = true;
    try {
      do {
        this.dueCancelledInCheck = false;
        this.checkDueWorkOnce();
      } while (this.mustCheckDueAgain());
    } finally {
      this.checkingDue = false;
      this.dueCancelledInCheck = false;
    }
  }

  /** Whether the running due check must judge a piece it cancelled while or after judging its entry. */
  private mustCheckDueAgain(): boolean {
    return this.dueCancelledInCheck && !this.stopped;
  }

  /** One pass of a due check: judge every entry, then admit what is ready. */
  private checkDueWorkOnce(): void {
    // Derive all descriptions first so independent pieces dispatch by time,
    // then registration order, rather than by the order loads were requested.
    for (const entry of this.dueEntries.values()) {
      const state = this.sourceStates.get(entry.source);
      if (state?.kept?.status !== "loaded") continue;
      const piece = entry.piece;
      // Retirement withdraws admission, not ordinary source precedence over
      // a dispatched body. Reconcile only its still-open piece; deriving a
      // successor or reporting a settled recurrence belongs to an active deck.
      if (piece !== undefined) this.noteRunsSettled(piece);
      if (this.retired && (piece?.begun !== true || piece.cancelled !== undefined
        || ((piece.operation?.pending ?? 0) === 0 && piece.parts.length === 0))) continue;
      if (!this.externalChange(entry.source, piece)) {
        // A piece has ended once nothing it admitted can change data any
        // more. A cancelled piece ends when its bodies are aborted, not when
        // they report back, so its settlement never depends on that latency.
        // An ended piece has no run open, so the line above has recorded
        // where its own work reached; that instant is part of what ending
        // means here, not a separate condition.
        const settledAt = piece?.begun === true && piece.parts.length === 0 && (piece.operation === undefined || !this.unfinished(piece.operation)) ? piece.settledAt : undefined;
        const finished = settledAt !== undefined;
        if (piece?.begun !== true || entry.dirtyExternal || finished) {
          // A piece may already have consumed its own marker. Compare an
          // external change with its actual starting moment, not that piece's
          // original identity. Unknown starting data waits conservatively.
          if (piece?.begun === true && entry.dirtyExternal && entry.externalMoment === undefined && !finished) continue;
          const next = this.describeDue(entry, state);
          const moved = piece !== undefined && (piece.begun && entry.dirtyExternal ? entry.externalMoment?.at !== next?.at : next?.at !== piece.at);
          if (piece?.begun === true && !finished && !moved && piece.cancelled === undefined) {
            entry.dirtyExternal = false;
            entry.externalMoment = undefined;
            continue;
          }
          if (moved && !finished) this.cancelDue(piece, "a complete external change moved or removed its moment");
          if (this.retired) {
            entry.dirtyExternal = false;
            entry.externalMoment = undefined;
            continue;
          }
          if (finished || moved || piece?.cancelled !== undefined) entry.piece = undefined;
          // The piece's begin time divides a next moment its own settlement
          // derives that was reached when its runs settled, however the piece
          // ended. One that another operation put in place is judged by the
          // external comparison.
          //
          // Reachedness is judged on the piece's own timeline, which leaves
          // out every wait behind other work, so a short hold decides as no
          // hold would. A moment that timeline still treats as future but
          // that elapsed during a hold is late all the same. Each hold lets
          // one moment that elapsed during it run late, whether it is reached
          // on that timeline or not; a further one that elapsed during the
          // same hold is skipped as behind a catching-up piece, so a long
          // hold never replays missed moments. A moment that elapsed during no
          // hold is judged as if none had happened.
          let catchingUp = false;
          let before: { readonly own: number; readonly clock: number } | undefined;
          if (piece !== undefined && settledAt !== undefined && next !== undefined && !(entry.dirtyExternal && moved)) {
            before = { own: settledAt, clock: settledAt + piece.waited };
            const hold = entry.holds.find(each => each.from < next.at && next.at <= each.until);
            if (next.at === piece.at) this.dueLog(piece, "is still due after its actions settled; not repeated in this mount");
            else if (next.at <= settledAt || hold !== undefined) {
              const skip = next.at <= piece.begunAt ? "it was already due when the work before it began"
                : hold?.replayed === true || (next.at <= settledAt && piece.catchingUp) ? "it elapsed while the work before it was catching up" : undefined;
              if (skip !== undefined) {
                entry.attempted.add(next.at);
                this.dueLog(this.duePiece(entry, next.at), `was not performed: ${skip}`);
              } else {
                // Running late uses up the hold's one late run, whether the
                // piece's own timeline reached the moment or not.
                catchingUp = next.at <= settledAt;
                if (hold !== undefined) hold.replayed = true;
              }
            }
          }
          if (next !== undefined && entry.attempted.has(next.at) && entry.description?.at !== next.at && !finished) {
            this.dueLog(this.duePiece(entry, next.at), "was not performed: this moment was already attempted in this mount");
          }
          entry.description = next;
          entry.dirtyExternal = false;
          entry.externalMoment = undefined;
          if (entry.piece === undefined && next !== undefined && !entry.attempted.has(next.at)) entry.piece = this.duePiece(entry, next.at, catchingUp, before);
          // A successor's next moment at or before its begin is always
          // skipped as already due. A hold ending no later than that begin
          // therefore cannot affect any moment the successor can carry.
          // With no successor, a later external change starts a fresh
          // comparison, so no retained hold can affect it either.
          const successor = entry.piece;
          entry.holds = successor === undefined ? [] : entry.holds.filter(hold => hold.until > successor.begunAt);
        }
      }
    }
    // Reconcile the final ordinary value before a released own write can
    // consume its marker. Otherwise that acknowledgement could be mistaken
    // for the ordinary operation's final change.
    this.checkDueWrites();
    if (this.retired) return;
    const entries = [...this.dueEntries.values()].sort((one, other) => (one.piece?.at ?? Infinity) - (other.piece?.at ?? Infinity));
    for (const entry of entries) {
      const piece = entry.piece;
      if (piece === undefined || piece.cancelled !== undefined || piece.at > this.clock) continue;
      if (!piece.begun) {
        if (this.externalChange(entry.source, piece)) { this.waitDue(piece, `an external change of ${entry.source.name} has not settled`); continue; }
        let effects: readonly Do[];
        try { effects = effectsOf(entry.description?.work.perform(this.now())); }
        catch (error) {
          entry.attempted.add(piece.at);
          this.cancelDue(piece, `perform failed: ${error instanceof Error ? error.message : String(error)}`, false);
          continue;
        }
        const admitted = this.planDue(piece, effects);
        if (admitted === undefined) continue;
        if (admitted.length === 0) {
          entry.attempted.add(piece.at);
          this.dueLog(piece, "selected no effects; not repeated in this mount");
          entry.piece = undefined;
        } else { this.dispatchDue(piece, admitted); this.readReactions(); }
      }
      while (piece.parts.length > 0) {
        const part = piece.parts[0];
        if (part === undefined) break;
        const admitted = this.planDue(piece, part.effects, part);
        if (admitted === undefined) break;
        piece.parts.shift();
        this.dispatchDue(piece, admitted);
        this.readReactions();
      }
    }
    // First-check completion is independent of whether a body remains open
    // or a plan waits. Reactions observe immediate replay before rebasing.
    this.readReactions();
    for (const entry of this.dueEntries.values()) {
      const state = this.sourceStates.get(entry.source);
      if (state?.kept?.status !== "loaded" || entry.checked) continue;
      entry.checked = true;
      state.kept.recovering = false;
      for (const reaction of this.reactions) if (reaction.inherited?.kept.some(dependency => dependency.name === entry.source.name) === true) reaction.tracked = undefined;
    }
    this.readReactions();
  }

  // ------------------------------------------------------------ runs

  /**
   * Start a run of an admitted action. Everything that can refuse was decided
   * by `admit`, which also worked out `expected`, so this only changes state.
   */
  private startRun(target: ActionTarget, effect: Do, expected: readonly ExpectedChangeInternals[]): void {
    const kept = [...new Set(expected.filter(({ source }) => sourceInternals(source).kind === "kept").map(({ source }) => this.sourceState(source)))];
    const arrivedAt = this.nextInOrder();
    const operation = this.operation;
    if (operation === undefined) throw new Error("An action requires an accepted operation.");
    for (const { source } of expected) this.touchOperation(operation, source);
    operation.pending += 1;
    if (operation.due !== undefined) {
      this.startLoadedRun(arrivedAt, target, effect, expected, operation);
      return;
    }
    if (kept.length === 0 && this.waitingPresses.length === 0 && this.heldWrites.length === 0) {
      this.startLoadedRun(arrivedAt, target, effect, expected, operation);
      return;
    }
    // A press whose kept data has not loaded starts once it has, so a run
    // never reads kept data its own press has not written. A later press
    // that must follow it waits behind it, so presses keep input order.
    this.waitingPresses.push({ arrivedAt, target, effect, expected, kept, operation });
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
      const follows = (press.target.group.exclusive && blockedGroups.has(press.target.group)) || press.kept.some((state) => blockedKept.has(state));
      const loading = press.kept.some((state) => state.kept?.status === "loading");
      if (follows || loading) {
        blockedGroups.add(press.target.group);
        for (const state of press.kept) blockedKept.add(state);
        continue;
      }
      this.waitingPresses.splice(this.waitingPresses.indexOf(press), 1);
      for (const state of press.kept) {
        if (state.kept !== undefined) state.kept.pressesWaiting -= 1;
        this.bumpSource(state);
      }
      this.startLoadedRun(press.arrivedAt, press.target, press.effect, press.expected, press.operation);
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
   * now, with what it would take back.
   */
  private startLoadedRun(arrivedAt: number, target: ActionTarget, effect: Do, expected: readonly ExpectedChangeInternals[], operation: Operation): void {
    if (this.stopped) { this.endOperation(operation); return; }
    const unreadable = expected.map(({ source }) => this.sourceState(source)).find((state) => state.kept !== undefined && state.kept.status !== "loaded");
    if (unreadable !== undefined) {
      this.log(`${target.name} was not performed: ${unreadable.source.name} could not be read: ${unreadable.kept?.readFailure ?? "it has not loaded"}`);
      this.endOperation(operation);
      return;
    }
    const { hasPayload, payload } = doPayload(effect);
    const superseded = target.group.exclusive ? [...this.held].filter((run) => run.target.group === target.group && run.status === "open") : [];
    // Each change applies to what is kept once the runs this press
    // supersedes or overtakes are taken back, and is checked before anything
    // is cancelled or written: a refused press leaves everything as it was.
    const kept = [...new Set(expected.filter(({ source }) => sourceInternals(source).kind === "kept").map(({ source }) => this.sourceState(source)))];
    const overtaken = operation.due === undefined ? this.dueRunsOvertaken(kept, arrivedAt, superseded) : [];
    const after = new Map(this.takeBackWrites([...superseded, ...overtaken]).map(({ state, value }) => [state, value]));
    const values = new Map<SourceState, unknown>();
    for (const { source, change } of expected) {
      const state = this.sourceState(source);
      if (state.kept === undefined) continue;
      const value = values.has(state) ? values.get(state) : after.has(state) ? after.get(state) : state.value;
      const next = this.keptChange(state, value, change);
      if ("refused" in next) {
        this.log(next.diagnostic === undefined ? `${target.name} was not performed: ${source.name}: ${next.refused}` : composeDiagnostic(`${target.name} was not performed: ${source.name}: `, next.diagnostic));
        this.endOperation(operation);
        return;
      }
      values.set(state, next.value);
    }
    for (const each of superseded) {
      const sameSet = operation.due !== undefined && each.operation.due === operation.due;
      if (sameSet) this.dueLog(operation.due, `${each.action} was superseded by ${target.name} in the same set`, true);
      else if (each.operation.due !== undefined) this.cancelDue(each.operation.due, `${each.action} was superseded by another run of its group.`, false);
      this.supersede(each);
      // A different piece's work ends at supersession. A run from this same
      // piece is about to replace its sibling, so its work remains open.
      if (!sameSet && each.operation.due !== undefined) this.noteRunsSettled(each.operation.due);
    }
    if (target.group.exclusive) this.dropHeldWrites(target.group, arrivedAt);
    // Complete the validated cancellations before any expected source is
    // written. A piece can have expected fields on several of these sources.
    for (const state of values.keys()) if (operation.due === undefined) this.overtakeDueWrites(state, arrivedAt);
    const run: Run = { target, action: target.name, status: "open", settled: false, overlays: [], followOn: doFollowOn(effect), takeBacks: [], finishedAt: undefined, controller: new AbortController(), operation };
    for (const [state, next] of values) {
      const hold = state.kept;
      if (hold === undefined) continue;
      const before = state.value;
      void this.keepValue(state, next);
      const takeBack: TakeBack = { state, before, written: next };
      run.takeBacks.push(takeBack);
      hold.takeBacks.add(takeBack);
    }
    for (const { source, change } of expected) {
      if (sourceInternals(source).kind === "kept") continue;
      const overlay: Overlay = { run, source, change };
      run.overlays.push(overlay);
      const laid = this.overlays.get(source) ?? [];
      laid.push(overlay);
      this.overlays.set(source, laid);
      this.sourceInput(this.sourceState(source));
    }
    this.held.add(run);
    if (operation.due !== undefined && this.clock > operation.due.at) this.dueLog(operation.due, `${target.name} began late, at ${this.now().toISOString()}`, true);
    this.perform(run, payload, hasPayload);
  }

  private supersede(run: Run, why?: string): void {
    run.status = "superseded";
    run.controller.abort(new Error(why ?? `${run.action} was superseded by another run of its group.`));
    this.takeBack(run);
    this.dropOverlays(run);
  }

  private finishRun(run: Run): void {
    run.status = "worked";
    run.finishedAt = this.nextInOrder();
    this.endTakeBacks(run);
    this.release(run);
  }

  private failRunWith(run: Run, message: string, diagnostic?: Diagnostic): void {
    run.status = "failed";
    this.log(diagnostic === undefined ? `${run.action} failed: ${message}` : composeDiagnostic(`${run.action} failed: `, diagnostic));
    this.takeBack(run, message);
    this.dropOverlays(run);
  }

  // ------------------------------------------------------------ kept data

  /**
   * Read what is kept for a kept source from the world. Data that no longer
   * fits an ordinary shape is logged once and replaced by `initial`. A
   * failed protected read retains any earlier confirmed value for display,
   * marked stale and unavailable to commands. Either way, waiting work resumes.
   */
  private load(state: SourceState): void {
    const hold = state.kept;
    if (hold === undefined) return;
    // Retry authority applies equally to reaction reads, replug and explicit
    // kept-data operations. A closed store cannot be bypassed by another path.
    if (hold.status === "unreadable" && this.world.canRetryLoad?.() === false) return;
    hold.status = "loading";
    const loaded = (read: ReturnType<typeof readKeptDiagnostics> | undefined) => {
      this.reported(state);
      hold.status = "loaded";
      hold.recovering = true;
      const revision: KeptRevision = { lineage: hold.lineage, revision: 0 };
      hold.current = revision;
      hold.loadedRevision = revision;
      hold.saved = revision;
      // A refused value has no identity. Absence is a distinct storage state,
      // while present data is fingerprinted only after validation and conversion
      // to the same JSON form the save path records.
      hold.loadedDigest = undefined;
      if (read === undefined) {
        state.value = hold.internals.initial;
        hold.loadedDigest = reportDigest(undefined);
      } else if ("data" in read) {
        state.value = read.data;
        hold.loadedDigest = reportDigest(keptJson(read.data));
      } else {
        state.value = hold.internals.initial;
        hold.reset = true;
        hold.saved = undefined;
        this.log(composeDiagnostic(`${state.source.name}: what was kept does not fit its shape (`, joinDiagnostics(read.violations, "; "), "); starting from its initial value"));
      }
      hold.savedDigest = hold.loadedDigest;
      this.bindKept(state);
      if (hold.readFailure !== undefined || (hold.internals.protected && hold.saveFailure !== undefined)) {
        hold.readFailure = undefined;
        if (hold.internals.protected) hold.saveFailure = undefined;
        if (hold.saveFailure === undefined) this.logRecovery(state);
      }
    };
    const failed = (error: unknown) => {
      hold.status = "unreadable";
      if (!hold.internals.protected) state.value = undefined;
      hold.readFailure = error instanceof Error ? error.message : String(error);
      this.logFailure(state, `could not be read: ${hold.readFailure}`);
    };
    const settled = (succeeded: boolean) => {
      this.bumpSource(state);
      for (const waiting of hold.waiting.splice(0)) this.settleStep(waiting);
      if (this.stopped) return;
      this.settleStep(() => { this.startWaitingPresses(); });
      try { this.settleStep(() => { this.notify(); }); }
      finally {
        if (succeeded) {
          hold.recovering = this.dueEntries.get(state.source)?.checked === false;
          // A carried comparison still depends on this boundary even when its
          // latest branch no longer reads the source. Invalidate it once.
          for (const entry of this.reactions) {
            if (entry.inherited?.kept.some(dependency => dependency.name === state.source.name) === true) entry.tracked = undefined;
          }
        }
      }
      if (succeeded) this.settleStep(() => { this.notify(); });
    };
    let asked: Promise<unknown>;
    try {
      asked = this.world.load(hold.internals.source);
    } catch (error) {
      asked = Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
    asked.then(
      (json) => {
        const read = json === undefined ? undefined : readKeptDiagnostics(hold.internals.schema, json);
        // An unreadable undo could still be owed. Never replace it with an empty slot.
        if (hold.internals.protected && read !== undefined && "violations" in read) {
          try { this.settleStep(() => { failed(new Error("the saved undo does not fit its shape")); }); } finally { settled(false); }
        } else {
          try { this.settleStep(() => { loaded(read); }); } finally { settled(true); }
        }
      },
      (error: unknown) => { try { this.settleStep(() => { failed(error); }); } finally { settled(false); } },
    );
  }

  /**
   * Call `then` once a kept source's data has loaded, or once a read of it
   * has failed: at once when it is loaded, after the read in progress, or
   * after reading it again when it could not be read.
   */
  private whenLoaded(state: SourceState, then: () => void): void {
    const hold = state.kept;
    if (hold === undefined || hold.status === "loaded" || (hold.status === "unreadable" && this.world.canRetryLoad?.() === false)) {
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

  /** Ordinary write authority excludes protected slots, including from untyped and due actions. */
  private writableKeptState(source: Source<unknown>): SourceState {
    const internals = sourceInternals(source);
    if (internals.kind === "kept" && internals.protected) throw new TypeError(`${source.name} is a protected undo slot; it cannot be changed by write.`);
    return this.keptState(source);
  }

  /** A change applied to kept data, checked against the shape: the new value, or why it is refused. */
  private keptChange(state: SourceState, value: unknown, change: (data: unknown) => unknown): { readonly value: unknown } | { readonly refused: string; readonly diagnostic?: Diagnostic } {
    let next: unknown;
    try {
      next = change(value);
    } catch (error) {
      return { refused: error instanceof Error ? error.message : String(error) };
    }
    const violations = state.kept === undefined ? [] : keptDiagnostics(state.kept.internals.schema, next);
    if (violations.length === 0) return { value: normalizeKept(next) };
    const diagnostic = composeDiagnostic("a write outside its shape was refused: ", joinDiagnostics(violations, "; "));
    return { refused: renderDiagnostic(diagnostic, text => text, false), diagnostic };
  }

  /** What a kept source holds, once loaded: a run's and a fetch's `read`. */
  private readKept(source: Source<unknown>, signal?: AbortSignal): Promise<unknown> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted === true) { reject(abortError(signal)); return; }
      const state = this.keptState(source);
      const forget = () => { signal?.removeEventListener("abort", aborted); };
      const delivered = () => {
        forget();
        if (state.kept?.status === "loaded") resolve(state.kept.internals.protected ? this.reading(state).value : state.value);
        else reject(new Error(`${source.name} could not be read: ${state.kept?.readFailure ?? "it has not loaded"}`));
      };
      const aborted = () => {
        forget();
        const waiting = state.kept?.waiting;
        const index = waiting?.indexOf(delivered) ?? -1;
        if (waiting !== undefined && index >= 0) waiting.splice(index, 1);
        if (signal !== undefined) reject(abortError(signal));
      };
      signal?.addEventListener("abort", aborted, { once: true });
      this.whenLoaded(state, delivered);
    });
  }

  /** A protected command may use only the current committed mount. */
  private ensureUndoActive(run: Run): void {
    run.controller.signal.throwIfAborted();
    if (this.stopped || this.retired || !this.committed) throw new Error("this deck cannot perform protected undo commands");
  }

  /** Reserve the slot before any asynchronous work. One edit owns one exact, uncoalesced save. */
  private async editUndo(run: Run, state: SourceState, change: (before: unknown) => unknown): Promise<unknown> {
    const hold = state.kept;
    if (hold?.internals.protected !== true) throw new Error("the undo slot is not protected");
    if (hold.undoEditing) throw new Error("the undo slot is already saving");
    hold.undoEditing = true;
    this.bumpSource(state);
    try {
      if (hold.status !== "loaded") await this.readKept(hold.internals.source, run.controller.signal);
      this.ensureUndoActive(run);
      const before = state.value;
      const proposed = change(before);
      if (proposed === before) return before;
      const next = this.keptChange(state, before, () => proposed);
      if ("refused" in next) throw new Error(next.refused);
      // Read the proposed JSON by the same shape as a fresh mount. The
      // callbacks and readings can only observe what that JSON reproduces.
      const json = keptJson(next.value);
      const canonical = readKeptDiagnostics(hold.internals.schema, json);
      if ("violations" in canonical) throw new Error("the proposed undo does not fit its saved shape");
      const digest = reportDigest(json);
      hold.saving = true;
      try {
        if (this.world.keepUndo === undefined) throw new Error("the world cannot confirm a durable undo save");
        await this.world.keepUndo(hold.internals.source, json, pendingUndo(before)?.id ?? null);
      } catch (error: unknown) {
        // A failed reply may follow publication. Retain the confirmed value
        // for display and require a fresh load before another command.
        hold.status = "unreadable";
        hold.saved = undefined;
        hold.savedDigest = undefined;
        hold.saveFailure = error instanceof Error ? error.message : String(error);
        this.logFailure(state, `could not be kept: ${hold.saveFailure}`);
        throw new Error(`could not save the undo slot: ${hold.saveFailure}`, { cause: error });
      }
      hold.writes += 1;
      hold.current = { lineage: hold.lineage, revision: hold.writes };
      hold.saved = this.keptRevision(hold.current);
      hold.savedDigest = digest;
      state.value = canonical.data;
      return canonical.data;
    } finally {
      hold.saving = false;
      hold.undoEditing = false;
      this.bumpSource(state);
      if (!this.stopped) this.settleStep(() => { this.notify(); });
    }
  }

  /** The world sees only callbacks authorized by the saved record, and a successful undo can clear only its own ID. */
  private async performUndo(run: Run, command: NonNullable<ActionTarget["undo"]>, payload: unknown, dispatch: (record: unknown, guard: () => void) => Promise<Effects | undefined>): Promise<Effects | undefined> {
    this.ensureUndoActive(run);
    const state = this.keptState(command.source);
    const record = command.kind === "start"
      ? pendingUndo(await this.editUndo(run, state, before => {
        if (pendingUndo(before) !== undefined) throw new Error("an undo is already owed");
        if (!isPlainRecord(payload)) throw new TypeError("start requires undo data and a deadline");
        return { pending: { id: globalThis.crypto.randomUUID(), at: payload["at"], data: payload["data"] } };
      }))
      : pendingUndo(await this.readKept(command.source, run.controller.signal));
    if (record === undefined || (command.kind === "undo" && payload !== record.id)) throw new Error("no undo with that ID is owed");
    const guard = () => {
      this.ensureUndoActive(run);
      if (state.kept?.status !== "loaded" || state.kept.undoEditing || pendingUndo(state.value)?.id !== record.id) {
        throw new Error("the saved undo is no longer available for this command");
      }
    };
    guard();
    const effects = await dispatch(structuredClone(record), guard);
    if (command.kind === "undo") {
      await this.editUndo(run, state, before => pendingUndo(before)?.id === record.id ? {} : before);
    }
    return effects;
  }

  /**
   * An ordinary run's `write`: apply a change to what is kept at that moment, keep it,
   * and end the run's own take-back of that kept source. A write is held
   * while a press or write that came before it still waits (see
   * `mustHold`), and applied in input order once nothing ahead of it waits.
   * A write is dropped when it would land over a newer press, or after the
   * deck stopped: when made after its run is no longer open or the deck
   * has stopped, or when held behind a press of its run's exclusive group
   * that is then performed.
   *
   * Due-origin writes delegate before entering this input-order path.
   * Every rejection of an ordinary write, dropped or failed, is logged once and
   * marked handled before it is raised: code that awaits the write still
   * sees it, and a write nothing awaits (a callback, a timer, a write the
   * run never awaited) never surfaces as an unhandled rejection, which
   * would end a deck worker.
   */
  private writeKept(source: Source<unknown>, change: (data: unknown) => unknown, run: Run): Promise<void> {
    if (run.operation.due !== undefined) {
      return this.writeDueKept(source, change, run, run.operation.due);
    }
    this.touchOperation(run.operation, source);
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
      const detail = diagnosticOf(why);
      this.log(detail === undefined ? `${source.name}: a write from the run of ${run.action} failed: ${why.message}` : composeDiagnostic(`${source.name}: a write from the run of ${run.action} failed: `, detail));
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
      state = this.writableKeptState(source);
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
      // Validate against the same restored fields that cancellation will
      // keep. Invalid changes leave the due piece and its requests untouched.
      const after = new Map(this.takeBackWrites(this.dueRunsOvertaken([state], calledAt)).map(({ state: restored, value }) => [restored, value]));
      const next = this.keptChange(state, after.has(state) ? after.get(state) : state.value, change);
      if ("refused" in next) {
        fail(next.diagnostic === undefined ? new Error(`${source.name}: ${next.refused}`) : diagnosticError(composeDiagnostic(`${source.name}: `, next.diagnostic)));
        return;
      }
      for (const takeBack of run.takeBacks.filter((each) => each.state === state)) this.endTakeBack(run, takeBack);
      this.overtakeDueWrites(state, calledAt);
      void this.keepValue(state, next.value).then(() => { resolve(); });
      // The enclosing operation or due check settles its reactions once its
      // changes are complete; a standalone write must wake the deck itself.
      if (!this.stopped && this.operation === undefined && !this.checkingDue) this.notify();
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
    run.operation.pending += 1;
    const tracked = written.finally(() => { this.endOperation(run.operation); });
    void tracked.catch(() => undefined);
    return tracked;
  }

  /** An applied newer ordinary change must never be overwritten by an older parked due request. */
  private overtakeDueWrites(state: SourceState, calledAt: number): void {
    for (const request of [...this.dueWrites]) {
      if (request.state !== state || request.calledAt >= calledAt || !this.dueWrites.includes(request)) continue;
      request.refuse("a newer ordinary write overtook it");
      this.cancelDue(request.piece, `the remaining work was cancelled after ${request.run.action}'s overtaken write`);
    }
  }

  /**
   * Preview the runs an ordinary change will cancel, in actual take-back
   * order. Group supersession happens first; runs it already supersedes must
   * not contribute a second restoration. Other open siblings still belong
   * to overtaking, even when their piece's parts were cancelled earlier.
   * This preview performs no writes or
   * cancellation, so a refused ordinary change leaves existing work intact.
   */
  private dueRunsOvertaken(states: readonly SourceState[], calledAt: number, superseded: readonly Run[] = []): readonly Run[] {
    const cancelled = new Set(superseded);
    const pieces = new Set<DuePiece>();
    for (const state of states) for (const request of this.dueWrites) {
      if (request.state === state && request.calledAt < calledAt && !cancelled.has(request.run)) pieces.add(request.piece);
    }
    return [...pieces].flatMap(piece => [...this.held].filter(run => run.operation.due === piece && run.status === "open" && !cancelled.has(run)));
  }

  /** Current prerequisites only: due requests never reserve a source or propagate ordinary blockers. */
  private dueWriteWait(request: DueWrite): string | undefined {
    const { run, state } = request;
    if (state.kept?.status === "loading") return `the kept data of ${state.source.name} is loading`;
    if (run.target.group.exclusive && this.waitingPresses.some(press => press.target.group === run.target.group)) return "a press of its exclusive group is waiting";
    if (this.waitingPresses.some(press => press.kept.includes(state))) return `an ordinary press changing ${state.source.name} is waiting`;
    if (this.heldWrites.some(held => held.state === state)) return `an ordinary write of ${state.source.name} is waiting`;
    if ([...this.operations].some(operation => operation.due === undefined && this.unfinished(operation) && operation.sources.has(state.source))) return `an external change of ${state.source.name} has not settled`;
    return undefined;
  }

  /**
   * Refuse a due write of a listed due source that another piece's unfinished
   * operation is changing, and cancel the writer's piece. Whether the two
   * operations could actually form a cycle is deliberately not worked out.
   */
  private refuseCrossPiece(source: Source<unknown>, run: Run, piece: DuePiece, refuse: (why: string) => void): boolean {
    const other = this.crossPieceChange(source, run.operation);
    if (other === undefined) return false;
    refuse(`what ${other.entry.source.name} had due at ${new Date(other.at).toISOString()} is changing ${source.name}`);
    this.cancelDue(piece, `the remaining work was cancelled after ${run.action}'s cross-piece conflict`);
    // With no operation current, notify now, so the cancelled piece is not
    // left for whatever moves the clock or wakes the deck next. If no due
    // check or event is running either, that settles it before the write
    // returns; if one is, that check or event settles it when it ends, in the
    // same turn. A write made inside an operation leaves it to whatever
    // started that operation, which settles it when it ends, in the same turn.
    // Settling here would run reactions inside the enclosing operation and
    // attribute their runs to it.
    if (!this.stopped && this.operation === undefined) this.notify();
    return true;
  }

  /** Ready requests are ordered among themselves only; waiting requests never hold ordinary input. */
  private checkDueWrites(): void {
    if (this.checkingDueWrites || this.eventDepth > 0 || this.stopped) return;
    this.checkingDueWrites = true;
    try {
      const listed = [...this.dueEntries.keys()];
      const ordered = [...this.dueWrites].sort((one, other) => one.piece.at - other.piece.at
        || listed.indexOf(one.piece.entry.source) - listed.indexOf(other.piece.entry.source) || one.calledAt - other.calledAt);
      for (const request of ordered) {
        if (!this.dueWrites.includes(request)) continue;
        if (request.run.controller.signal.aborted || request.piece.cancelled !== undefined || request.run.status !== "open") {
          request.refuse(request.piece.cancelled ?? "its run has ended");
          continue;
        }
        const why = this.dueWriteWait(request);
        if (why === undefined) request.apply();
        else if (this.retired) request.refuse("it would wait after this build detached");
        else if (!request.waits.has(why)) {
          request.waits.add(why);
          this.dueLog(request.piece, `${request.run.action}: its write of ${request.state.source.name} is waiting: ${why}`, true);
        }
      }
    } finally { this.checkingDueWrites = false; }
  }

  /**
   * A due body owns cancellable requests, not positions in input order. Once
   * applied, a request joins the existing serial save path; fulfillment still
   * means the covering save settled, not that persistence succeeded.
   */
  private writeDueKept(source: Source<unknown>, change: (data: unknown) => unknown, run: Run, piece: DuePiece): Promise<void> {
    // eslint-disable-next-line @typescript-eslint/no-invalid-void-type
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    void promise.catch(() => undefined);
    const subscription: { request?: DueWrite } = {};
    const refuse = (why: string | Error) => {
      remove();
      // Final stop owns the last due outcome. Late body callbacks lose
      // authority without extending that already-published report.
      const detail = diagnosticOf(why);
      if (!this.stopped) this.dueLog(piece, detail === undefined ? `${run.action}: its write of ${source.name} was refused: ${why instanceof Error ? why.message : why}` : composeDiagnostic(`${run.action}: its write of ${source.name} was refused: `, detail), true);
      reject(why instanceof Error ? why : new Error(why));
    };
    const aborted = () => { refuse(run.controller.signal.reason instanceof Error ? run.controller.signal.reason.message : "its run was aborted"); };
    // The callback subscribes to the shared read, not the storage operation.
    // Removing it on cancellation prevents a later read from reviving authority.
    const loaded = () => { queueMicrotask(() => { this.settleStep(() => { this.notify(); }); }); };
    const remove = () => {
      const request = subscription.request;
      if (request === undefined) return;
      const index = this.dueWrites.indexOf(request);
      if (index >= 0) this.dueWrites.splice(index, 1);
      const waiting = request.state.kept?.waiting;
      const indexOfLoad = waiting?.indexOf(loaded) ?? -1;
      if (waiting !== undefined && indexOfLoad >= 0) waiting.splice(indexOfLoad, 1);
      run.controller.signal.removeEventListener("abort", aborted);
    };
    if (this.stopped || run.controller.signal.aborted || run.status !== "open" || piece.cancelled !== undefined) {
      refuse(this.stopped ? "the deck stopped" : piece.cancelled ?? "its run has ended");
      return promise;
    }
    let state: SourceState;
    try {
      // Grace may use already-loaded data, but cannot discover a source or
      // retry its failed load merely to reject a write that would wait.
      if (this.retired && this.sourceStates.get(source)?.kept?.status !== "loaded") {
        if (sourceInternals(source).kind !== "kept") throw new TypeError(`${source.name} is not a kept source; read and write take a kept source.`);
        assertListedDue(this.spec.dueSources ?? [], source);
        refuse("it would wait after this build detached");
        return promise;
      }
      state = this.writableKeptState(source);
    } catch (error) {
      refuse(error instanceof Error ? error : String(error));
      return promise;
    }
    if (this.refuseCrossPiece(source, run, piece, refuse)) return promise;
    const request: DueWrite = { run, piece, state, calledAt: this.nextInOrder(), waits: new Set(), refuse, apply: () => {
      remove();
      if (state.kept?.status !== "loaded") { refuse(`${source.name} could not be read: ${state.kept?.readFailure ?? "it has not loaded"}`); return; }
      const next = this.keptChange(state, state.value, change);
      if ("refused" in next) { refuse(next.diagnostic === undefined ? `${source.name}: ${next.refused}` : diagnosticError(composeDiagnostic(`${source.name}: `, next.diagnostic))); return; }
      for (const takeBack of run.takeBacks.filter(each => each.state === state)) this.endTakeBack(run, takeBack);
      void this.keepValue(state, next.value).then(() => { resolve(); });
    } };
    subscription.request = request;
    this.touchOperation(run.operation, source);
    run.operation.pending += 1;
    const tracked = promise.finally(() => { this.endOperation(run.operation); });
    void tracked.catch(() => undefined);
    this.dueWrites.push(request);
    run.controller.signal.addEventListener("abort", aborted, { once: true });
    this.whenLoaded(state, loaded);
    // Grace permits only a non-waiting application from this active body.
    // Otherwise one microtask batches ready calls across independently dispatched pieces.
    if (this.retired) {
      this.checkDueWork();
      // A reentrant event cannot leave a new grace request parked either.
      if (this.dueWrites.includes(request)) request.refuse("it would wait after this build detached");
    }
    else queueMicrotask(() => { this.settleStep(() => { this.notify(); }); });
    return tracked;
  }

  /** Hold a kept source's new value and save it; a write. Resolves once the save that covers it has settled. */
  private keepValue(state: SourceState, value: unknown, observe?: (outcome: SaveOutcome) => void): Promise<SaveOutcome> {
    state.value = value;
    if (state.kept !== undefined) {
      const hold = state.kept;
      // Bind the accepted value to its revision before invalidating reads or
      // beginning its save. Field restoration uses values, never this counter.
      hold.writes += 1;
      hold.current = { lineage: hold.lineage, revision: hold.writes };
      if (!this.committed) hold.applied.push(hold.current);
    }
    this.sourceInput(state);
    return this.save(state, observe);
  }

  /**
   * Save what a kept source holds. Saves go one at a time: one asked for
   * while another is in flight waits, and saves the latest value when it
   * goes, so the writes in between are never saved on their own. A failed
   * save leaves the value held and the kept source stale; it never rejects.
   */
  private save(state: SourceState, observe?: (outcome: SaveOutcome) => void): Promise<SaveOutcome> {
    const hold = state.kept;
    if (hold === undefined) return Promise.resolve({ kept: true });
    if (hold.queued === undefined) {
      const { promise: settled, resolve } = Promise.withResolvers<SaveOutcome>();
      const observers: KeptSave["observers"] = [];
      hold.queued = { settled, observers, settle: (outcome, report) => {
        try { if (report) for (const observer of observers) this.settleStep(() => { observer(outcome); }); }
        finally { resolve(outcome); }
      } };
    }
    if (observe !== undefined) hold.queued.observers.push(observe);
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
    // Capture the operation with its serialized value, before any later write.
    const revision = hold.current;
    // Admission validated this value; serialization gives the digest its own
    // JSON graph, shared with the load path's validated storage identity.
    const data = keptJson(state.value);
    const digest = reportDigest(data);
    let saving: Promise<void>;
    try {
      saving = this.world.keep(hold.internals.source, data);
    } catch (error) {
      saving = Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
    const finish = (outcome: SaveOutcome) => {
      hold.saving = false;
      this.bumpSource(state);
      round.settle(outcome, !this.stopped);
      if (!this.stopped && hold.queued !== undefined) this.settleStep(() => { this.saveNext(state); });
      if (!this.stopped) this.settleStep(() => { this.notify(); });
    };
    saving.then(
      () => {
        try {
          this.settleStep(() => {
            hold.saved = this.keptRevision(revision);
            hold.savedDigest = digest;
            // An older issued save cannot recover a newer queued save that
            // stop refused. Its own successful revision is still recorded.
            if (hold.saveFailure === undefined || this.stopped) return;
            hold.saveFailure = undefined;
            if (hold.readFailure === undefined) this.logRecovery(state);
          });
        } finally { finish({ kept: true }); }
      },
      (error: unknown) => {
        try {
          this.settleStep(() => {
            hold.saveFailure = error instanceof Error ? error.message : String(error);
            this.logFailure(state, `could not be kept: ${hold.saveFailure}`);
          });
        } finally { finish({ kept: false, why: error instanceof Error ? error.message : String(error) }); }
      },
    );
  }

  /** A run failed or was superseded: restore only its changed fields that still equal what it wrote. */
  private takeBack(run: Run, failure?: string): void {
    const writes = this.takeBackWrites([run]);
    const piece = run.operation.due;
    if (piece !== undefined && failure !== undefined) {
      for (const takeBack of run.takeBacks) {
        const { before, written, state } = takeBack;
        let changed = 0;
        let restored = 0;
        if (isPlainRecord(before) && isPlainRecord(written) && isPlainRecord(state.value)) {
          for (const field of new Set([...Object.keys(before), ...Object.keys(written)])) {
            if (sameValue(ownField(before, field), ownField(written, field))) continue;
            changed += 1;
            if (sameValue(ownField(state.value, field), ownField(written, field))) restored += 1;
          }
        }
        const disposition = restored === 0 ? "no changed fields restored" : restored === changed ? "all changed fields restored" : "some changed fields restored";
        this.dueLog(piece, `${run.action} failed: ${failure}; take-back of ${state.source.name}: ${disposition} in memory`, true);
      }
      if (!run.takeBacks.some(takeBack => takeBack.state.source === piece.entry.source)) {
        this.dueLog(piece, `${run.action} failed: ${failure}; take-back of ${piece.entry.source.name}: no expected change`, true);
      }
    }
    for (const takeBack of [...run.takeBacks]) this.endTakeBack(run, takeBack);
    for (const { state, value } of writes) {
      if (piece !== undefined) this.carryOwnProgress(piece, state, value);
      const observe = piece === undefined || failure === undefined ? undefined : (outcome: SaveOutcome) => {
        if (!outcome.kept) this.dueLog(piece, `take-back of ${state.source.name} was not kept: ${outcome.why ?? "the save did not complete"}`, true);
      };
      void this.keepValue(state, value, observe);
    }
  }

  /**
   * The writes that taking back these runs, in turn, would make, without
   * making them. A plain record's changed top-level fields return to their
   * values before the press only while they still deeply equal what it
   * wrote. Nested values are indivisible. Other fields retain their current
   * values. Admitted kept values are plain records with independent
   * top-level fields.
   *
   * Every planned write supplies the value for the next
   * run, matching successive `takeBack` calls during exclusive supersession.
   * Preflight must see the same data that actual supersession will keep.
   */
  private takeBackWrites(runs: readonly Run[]): readonly { readonly state: SourceState; readonly value: unknown }[] {
    const after = new Map<SourceState, Readonly<Record<string, unknown>>>();
    const planned: { readonly state: SourceState; readonly value: unknown }[] = [];
    for (const run of runs) {
      for (const { state, before, written } of run.takeBacks) {
        const current = after.get(state) ?? state.value;
        // SourceState also serves fetched data. Kept initialization, load
        // and write admission guarantee these generic values are records.
        if (!isPlainRecord(before) || !isPlainRecord(written) || !isPlainRecord(current)) throw new TypeError("Kept-source data must be a plain object.");
        const value = restoreFields(before, written, current);
        if (value === undefined) continue;
        planned.push({ state, value });
        after.set(state, value);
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

  /** Hand a run to the world with its context, then, once it has worked, perform what it resolves to and then the follow-on its `Do` was given, each admitted on its own. */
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
      read: <Data>(source: KeptSource<Data>) => this.readKept(source, run.operation.due === undefined ? undefined : signal) as Promise<Data>,
      write: <Data>(source: KeptSource<Data>, change: (data: Data) => Data) => this.writeKept(source, change as (data: unknown) => unknown, run),
    };
    const dispatch = (bodyPayload: unknown, guard?: () => void) => this.world.perform({
      action: run.action, payload: bodyPayload, hasPayload, secrets: run.target.group.secrets,
      expects: [...run.overlays.map(overlay => overlay.source), ...run.takeBacks.map(takeBack => takeBack.state.source)],
      run: guard === undefined ? run.target.run : (value, context) => { guard(); return run.target.run(value, context); },
      context,
    });
    let execution: Promise<Effects | undefined>;
    try {
      execution = run.target.undo === undefined ? dispatch(payload) : this.performUndo(run, run.target.undo, payload, dispatch);
    } catch (error) { execution = Promise.reject(error instanceof Error ? error : new Error(String(error))); }
    const settle = (next: Effects | undefined, error?: { readonly why: unknown }) => {
      run.settled = true;
      this.release(run);
      try {
        if (this.stopped) return;
        const due = run.operation.due;
        if (run.status !== "open") {
          if (due !== undefined) this.dropDueEffects(due, [...(error === undefined ? effectsOf(next) : []), ...run.followOn], due.cancelled ?? `${run.action}'s supersession`, due.cancelledDiagnostic);
          return;
        }
        if (error !== undefined) {
          this.failRunWith(run, error.why instanceof Error ? error.why.message : String(error.why), diagnosticOf(error.why));
          if (due !== undefined) {
            this.dropDueEffects(due, run.followOn, `the remaining work was cancelled after ${run.action}'s failure`);
            this.cancelDue(due, `the remaining work was cancelled after ${run.action}'s failure`, false);
          }
          return;
        }
        this.finishRun(run);
        if (due !== undefined) {
          const sets = [effectsOf(next), run.followOn];
          for (const effects of sets) {
            if (effects.length === 0) continue;
            if (this.retired || due.cancelled !== undefined) this.dropDueEffects(due, effects, this.retired ? "this build detached before the continuation began" : due.cancelled ?? "the remaining work was cancelled", this.retired ? undefined : due.cancelledDiagnostic);
            else due.parts.push({ effects, action: run.action, waits: new Set() });
          }
        } else this.inOperation(() => {
          this.performAfterRun(effectsOf(next), "what the run resolved to", `the run of ${run.action}`);
          this.performAfterRun(run.followOn, "an effect of the follow-on", `the follow-on of ${run.action}`);
        }, run.operation);
      } finally {
        if (run.operation.due !== undefined) this.noteRunsSettled(run.operation.due);
        this.endOperation(run.operation);
        this.settleStep(() => { this.notify(); });
      }
    };
    void execution.then(next => { this.settleStep(() => { settle(next); }); }, (why: unknown) => { this.settleStep(() => { settle(undefined, { why }); }); });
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
    if (!this.committed && effects.length > 0) this.log(`${claimedAs}: performing requested effects while the deck is uncommitted`);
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

  /** Leaving a page consumes every old press before the arriving page can receive input. */
  private showPage(name: string): void {
    if (this.page === name) return;
    this.page = name;
    if (!this.stopped && !this.retired) this.pressEnds.push(...this.keyDowns.values(), ...this.dialDowns.values());
    this.keyDowns.clear();
    this.dialDowns.clear();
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

  /** Consume a down before running its effects, so a press can end only once. */
  private takeDown<Id, Pressed extends Down>(downs: Map<Id, Pressed>, id: Id): Pressed | undefined {
    const down = downs.get(id);
    downs.delete(id);
    return down;
  }

  /** Whether a control released now was held: down for `HOLD_MS` or longer on the deck clock. */
  private wasHeld(down: Down): boolean {
    return this.clock - down.at >= HOLD_MS;
  }

  /** Admit cleanup as its own effects on the original reading and the current view. */
  private endPress(down: Down, reason: "released" | "cancelled"): void {
    const end = down.end;
    if (end === undefined) return;
    this.pressOn(down.it, typeof end === "function" ? (it, view) => end(reason, it, view) : end, `the end of ${down.what}`);
  }

  /** A failed ending is logged independently so it cannot strand another press. */
  private cancelPress(down: Down): void {
    if (!this.stopped && !this.retired) this.settleStep(() => { this.endPress(down, "cancelled"); });
  }

  /**
   * Match held keys to the current layout when an event settles, before drawing.
   * A container resolve or an ending can change what other held keys cover.
   */
  private settlePresses(): void {
    if (this.stopped || this.retired) return;
    let before: number;
    do {
      before = this.revision;
      for (const [id, down] of this.keyDowns) {
        this.settleStep(() => {
          if (this.keyStillThere(down)) return;
          this.keyDowns.delete(id);
          this.pressEnds.push(down);
        });
      }
      for (const down of this.pressEnds.splice(0)) this.cancelPress(down);
    } while (this.revision !== before);
  }

  /** A matching release keeps its gesture and up ordering, and always gets its own ending. */
  private releasePress(down: Down, gesture: Press<unknown> | undefined, up?: Press<unknown>): void {
    try {
      this.pressOn(down.it, gesture, down.what);
      this.pressOn(down.it, up, down.what);
    } catch (error) {
      this.settleStep(() => { this.endPress(down, "released"); });
      throw error;
    }
    this.endPress(down, "released");
  }

  /**
   * Perform a press's effects in order. All are checked before any is
   * performed, so a refused press does nothing. This is the one path from
   * effects to runs, messages and page changes: a control's press and the
   * mount's `perform` both come here.
   */
  private performEffects(effects: readonly Do[], what: string): void {
    this.inOperation(() => { this.performAdmitted(this.admit(effects, what)); });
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
  private admit(effects: readonly Do[], what: string, claimedAs: string = what, claim = true): readonly AdmittedEffect[] {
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
    if (claim) for (const [name, named] of fresh) this.actionsByName.set(name, { ...named, where: claimedAs });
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
  private findControl(page: string, row: number, column: number): KeyAt | undefined {
    const cell = this.cells.get(page)?.get(`${String(row)},${String(column)}`);
    if (page === this.page) {
      const showing = cell?.containers.find((instance) => instance.scope !== undefined);
      if (showing?.scope !== undefined) {
        const index = (row - showing.row) * showing.spec.area.columns + (column - showing.column);
        return { key: this.containerKeys(showing)[index], showing: showing.scope };
      }
    }
    return cell?.key === undefined ? undefined : { key: cell.key, showing: undefined };
  }

  /** Settle a held cell independently of layout errors elsewhere on the page. */
  private keyStillThere(down: KeyDown): boolean {
    const cell = this.cells.get(this.page)?.get(`${String(down.row)},${String(down.column)}`);
    for (const instance of cell?.containers ?? []) this.resolveContainer(instance);
    const showing = cell?.containers.find(instance => instance.scope !== undefined);
    if (showing?.scope !== down.showing) return false;
    if (showing === undefined) return cell?.key === down.key;
    // Ordinary gestures decide at release. Cleanup also tracks the key within the showing.
    return down.end === undefined || this.findControl(this.page, down.row, down.column)?.key === down.key;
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

  /** Slot loss consumes the down even when core has yet to change pages. */
  private cancelControlPress(control: Control): void {
    const down = control.kind === "key" ? this.takeDown(this.keyDowns, controlId(control)) : this.takeDown(this.dialDowns, control.dial);
    if (down?.end === undefined) return;
    this.event(() => { this.cancelPress(down); }, undefined, false);
  }

  /** Capture the control before its down effects can change what the cell shows. */
  private keyDown(row: number, column: number): void {
    const id = controlId({ kind: "key", row, column });
    const previous = this.takeDown(this.keyDowns, id);
    if (previous !== undefined) this.cancelPress(previous);
    this.resolveContainers();
    const placement = this.findControl(this.page, row, column);
    if (placement?.key === undefined) return;
    const { key, showing } = placement;
    const spec: KeySpec<unknown> = controlSpec(key).spec;
    if ([spec.down, spec.tap, spec.hold, spec.up, spec.end].every(press => press === undefined)) return;
    const what = `the key at ${this.page} ${String(row)},${String(column)}`;
    const it = this.readForPress(spec.read?.bind(spec), what);
    this.keyDowns.set(id, { at: this.clock, key, showing, row, column, what, it, end: spec.end });
    this.pressOn(it, spec.down, what);
  }

  /** The release belongs to the pressed placement and uses the ordinary input lookup. */
  private keyUp(row: number, column: number): void {
    const down = this.takeDown(this.keyDowns, controlId({ kind: "key", row, column }));
    if (down === undefined) return;
    this.event(() => {
      let found: KeyAt | undefined;
      try {
        this.resolveContainers();
        found = this.findControl(this.page, row, column);
      } catch (error) {
        this.cancelPress(down);
        throw error;
      }
      // A showing owns ordinary gestures across redraws. An ending belongs to the exact key.
      if (found === undefined || found.showing !== down.showing
        || ((found.showing === undefined || down.end !== undefined) && found.key !== down.key)) {
        this.cancelPress(down);
        return;
      }
      const { spec } = controlSpec(down.key);
      this.releasePress(down, this.wasHeld(down) ? (spec.hold ?? spec.tap) : spec.tap, spec.up);
    });
  }

  /** A dial press keeps the same reading for its release and ending. */
  private dialDown(number: DialNumber): void {
    const previous = this.takeDown(this.dialDowns, number);
    if (previous !== undefined) this.cancelPress(previous);
    this.resolveContainers();
    const spec = this.dialSpec(number);
    if (spec === undefined || [spec.press, spec.hold, spec.end].every(press => press === undefined)) return;
    const what = `the dial ${String(number)}`;
    const it = this.readForPress(spec.read?.bind(spec), what);
    this.dialDowns.set(number, { at: this.clock, spec, what, it, end: spec.end });
  }

  /** The dial's down is consumed once, even if another page has the same dial number. */
  private dialUp(number: DialNumber): void {
    const down = this.takeDown(this.dialDowns, number);
    if (down === undefined) return;
    const { spec } = down;
    this.event(() => {
      // An ordinary dial gesture keeps the same layout refusal as on down and turn.
      if (down.end === undefined) this.resolveContainers();
      this.releasePress(down, this.wasHeld(down) ? (spec.hold ?? spec.press) : spec.press);
    });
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
    this.closeLogSecrets();
    if (this.stopped) return;
    this.cancelDueAdmissions("stop");
    for (const run of this.held) if (run.status === "open" && run.operation.due !== undefined) {
      this.dueLog(run.operation.due, `${run.action} was interrupted after dispatch because the deck stopped; completion is unknown`, true);
      this.dropDueEffects(run.operation.due, run.followOn, `the remaining work was cancelled after ${run.action}'s stop`);
    }
    this.stopped = true;
    for (const run of this.held) if (run.status === "open") run.controller.abort(new Error("The deck stopped."));
    for (const held of this.heldWrites.splice(0)) {
      const { signal } = held.run.controller;
      held.drop(signal.aborted ? abortError(signal) : new Error("The deck stopped."));
    }
    for (const state of this.sourceStates.values()) state.connection?.abort(new Error("The deck stopped."));
    for (const state of this.sourceStates.values()) {
      const hold = state.kept;
      // Cleanup may finish an issued write, but cannot dispatch a queued save.
      if (hold?.queued !== undefined) {
        const failure = "the deck stopped before its queued save";
        hold.saveFailure = failure;
        hold.queued.settle({ kept: false, why: failure }, true);
        hold.queued = undefined;
        this.settleStep(() => { this.logFailure(state, `could not be kept: ${failure}`); });
      }
    }
    this.timers.clear();
  }

  private face(): MountedDeck {
    // eslint-disable-next-line @typescript-eslint/no-this-alias -- the face's getters read the running deck
    const self = this;
    return {
      commit: (history) => { self.commit(history); self.checkDueWork(); },
      commitWithoutHistory: (cause) => { self.commitWithoutHistory(cause); self.checkDueWork(); },
      retire: () => self.retire(),
      receiveKeptReceipt: receipt => { self.receiveKeptReceipt(receipt); },
      invalidateKeptReceipt: () => { self.invalidateKeptReceipt(); },
      get retirement() {
        const saving = [...self.sourceStates.values()].some(state => state.kept?.saving === true || state.kept?.queued !== undefined);
        return { pending: saving || self.waitingPresses.length > 0 || self.heldWrites.length > 0 || [...self.held].some(run => !run.settled),
          saving, receipt: keptReceiptOf(self.storageReports()) };
      },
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
      keyDown: (row, column) => { self.event(() => { self.keyDown(row, column); }); },
      keyUp: (row, column) => { self.keyUp(row, column); },
      dialDown: (number) => { self.event(() => { self.dialDown(number); }); },
      dialUp: (number) => { self.dialUp(number); },
      dialTurn: (number, ticks) => { self.event(() => { self.dialTurn(number, ticks); }); },
      touch: (slice) => { self.event(() => { self.touch(slice); }); },
      pageShown: (name) => { self.event(() => { self.pageShown(name); }); },
      read: (source) => {
        if (self.stopped) throw new Error("The deck has stopped, so it reads nothing.");
        return self.view(undefined).data(source);
      },
      perform: (effects) => { self.event(() => { self.performEffects(effectsOf(effects), "the mount's perform"); }); },
      appeared: (control) => {
        const id = controlId(control);
        self.hidden.delete(id);
        self.resend.add(id);
      },
      disappeared: (control) => {
        self.hidden.add(controlId(control));
      },
      cancelPress: (control) => { self.cancelControlPress(control); },
      replugged: () => { self.event(() => { self.replugged(); }); },
      advanceTo: (moment) => { self.event(() => { self.advanceTo(moment); }, undefined, false); },
      nextDue: () => {
        const next = earliest(self.nextDue(), self.nextAnimationStart());
        // Dates store whole milliseconds. Round fractional wake-ups upward
        // and keep the result strictly after the clock even when epoch-scale
        // floating-point precision has erased a positive remainder.
        return next === undefined ? undefined : new Date(Math.max(self.clock + 1, Math.ceil(next)));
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
