/** The host-facing contract for reaction and kept-data hand-over between deck builds. */
import type { KeptReceipt, ReactionHistory, ReactionHistoryUnavailableCause, RetirementReport } from "./reaction-history.js";

/**
 * The running deck's side of a build hand-over. A host uses it to pass reaction
 * history and kept-data evidence between builds, and to observe the outgoing
 * deck's accepted work and saves before releasing its files. The host owns
 * input routing, file access and the retirement deadline.
 *
 * @public
 */
export interface Handover {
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
   * host supplies {@link Handover.receiveKeptReceipt} before those reads.
   * Requested work follows
   * {@link MountOptions.committed} independently of reaction commitment.
   *
   * History does not restore UI state or the page. A push can still miss or
   * repeat entries; the comparisons, diagnostics and limits are described in
   * {@link https://github.com/mike-north/liquideck/blob/main/docs/research/reacting-to-data.md#push-history-and-its-cost | the push design}.
   * Already committed, retired or stopped decks ignore this call.
   *
   * @param history - The predecessor's unchanged retired token. Omit at a first
   * mount or reinstall; use {@link Handover.commitWithoutHistory} for a missing reply.
   */
  commit(history?: ReactionHistory): void;
  /**
   * Begin reacting when the predecessor could not supply history. Each reaction
   * establishes a fresh baseline under the named cause, once its reads succeed.
   * Uses the storage precondition of {@link Handover.commit}. Already
   * committed, retired or stopped mounts ignore this call.
   * An unknown cause is logged and treated as `failed`.
   *
   * A timeout does not end the old deck's authority. The host must retire or
   * stop that deck before making this call, and ignore any later history reply.
   * First mounts and reinstalls use {@link Handover.commit} without history.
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
   * once {@link Handover.retirement} reports no pending work or the
   * retirement deadline stated there passes. Zero {@link Handover.openRuns} alone excludes
   * queued saves and is insufficient for file hand-over.
   * The usual refusal and failure logs still apply.
   *
   * The returned token continues reaction history through {@link Handover.commit};
   * it freezes comparison history immediately. The host then drains accepted
   * work and covering saves through {@link Handover.retirement} within the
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
   * first call to {@link Handover.retire}, including history waiting and the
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
   * An earlier {@link Handover.invalidateKeptReceipt} also invalidates any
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
   * successor.handover.receiveKeptReceipt("unknown");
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
}
