/** The host-facing contract for reaction and kept-data hand-over between deck builds. */
import type { KeptReceipt, ReactionHistory, ReactionHistoryUnavailableCause, RetirementReport } from "./reaction-history.js";

/**
 * A host uses this object on each deck to hand over reaction history and kept
 * data during a push. Call `stop()` on the mounted or hosted deck itself.
 *
 * Prepare the successor with `committed: false` and hold its kept reads.
 * On the outgoing deck, stop forwarding input at retirement and call
 * {@link Handover.retire} to freeze its reaction history. Check
 * {@link Handover.retirement} until accepted work and covering saves settle
 * or the retirement deadline passes. Then stop the deck before releasing
 * its kept files. {@link Handover.openRuns} counts unsettled action executions.
 *
 * On the successor, call {@link Handover.commit} with the outgoing deck's
 * history, or {@link Handover.commitWithoutHistory} if that history was expected
 * and is unavailable. Reaction commitment can proceed while the outgoing deck
 * settles its accepted work. On a first mount or reinstall that starts
 * uncommitted, call `commit()` without history.
 *
 * Before allowing the successor's first ordinary kept read, call
 * {@link Handover.receiveKeptReceipt} with the release receipt or `"unknown"`.
 * The protected undo slot stays unread until the host confirms that earlier
 * writers can no longer write, through file release or termination. If that
 * confirmation arrives late, call {@link Handover.invalidateKeptReceipt} on
 * the successor before opening the protected slot.
 *
 * After the host stops a deck, `retirement` and `openRuns` still report its
 * progress, and a repeated `retire()` returns the original history. The stopped
 * deck ignores commitment, receipt delivery, and receipt invalidation.
 *
 * @example
 * The successor is already mounted uncommitted, with the same clock provider
 * as the outgoing deck and both kinds of kept read gated by the host.
 * `waitUntil` polls until the drain settles or the retirement deadline passes.
 * `releaseFiles` makes a bounded wait for file release and issued saves.
 * When release is unconfirmed, `whenFenced` resolves once all earlier writers
 * have released the files or terminated.
 * ```ts
 * import type { MountedDeck } from "@liquideck/core";
 *
 * type DeckHandle = Pick<MountedDeck, "handover" | "stop">;
 * type FileRelease =
 *   | { confirmed: true }
 *   | { confirmed: false; whenFenced: Promise<void> };
 *
 * async function handOver(
 *   outgoing: DeckHandle,
 *   successor: DeckHandle,
 *   host: {
 *     stopForwardingInput: (deck: DeckHandle) => void;
 *     waitUntil: (ready: () => boolean, deadline: number) => Promise<void>;
 *     releaseFiles: (deck: DeckHandle) => Promise<FileRelease>;
 *     allowOrdinaryKeptReads: (deck: DeckHandle) => void;
 *     allowProtectedUndoRead: (deck: DeckHandle) => void;
 *   },
 * ): Promise<void> {
 *   host.stopForwardingInput(outgoing);
 *   const deadline = Date.now() + 1_000;
 *   const history = outgoing.handover.retire();
 *   successor.handover.commit(history);
 *
 *   await host.waitUntil(() => !outgoing.handover.retirement.pending, deadline);
 *   outgoing.stop();
 *   const release = await host.releaseFiles(outgoing);
 *   successor.handover.receiveKeptReceipt(
 *     release.confirmed ? outgoing.handover.retirement.receipt : "unknown",
 *   );
 *   host.allowOrdinaryKeptReads(successor);
 *   if (!release.confirmed) {
 *     await release.whenFenced;
 *     successor.handover.invalidateKeptReceipt();
 *   }
 *   host.allowProtectedUndoRead(successor);
 * }
 * ```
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
   * user timers that outlive their action. After stop, the count still follows
   * the outcomes the deck observes.
   *
   * Before handing over the outgoing deck's files, the host waits for
   * {@link Handover.retirement} within its deadline. A zero execution count can
   * still leave accepted presses, held writes, or covering saves pending.
   */
  readonly openRuns: number;
  /**
   * Start reactions on the successor or on a first deck mounted with
   * {@link MountOptions.committed | committed: false}.
   * Without history, current data establishes starting points and enters nothing.
   * With retired history, reactions with matching names and reads continue from
   * their previous items. Comparison waits for newer observations and source data
   * that catches up; incompatible or unavailable history starts fresh and logs why.
   * Required kept data that cannot be loaded continues to withhold entries.
   *
   * The outgoing and successor decks must share {@link MountOptions.now}.
   * The host delays the successor's kept reads while the outgoing deck's
   * accepted work and covering saves settle, up to the retirement deadline.
   * The host then stops the outgoing deck and releases its files. After the
   * bounded wait for release, call {@link Handover.receiveKeptReceipt} before
   * allowing ordinary kept reads. Pass `"unknown"` if release is unconfirmed
   * and keep the protected undo slot closed until the host confirms that earlier
   * writers can no longer write. Requested work follows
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
   * Begin reacting on the successor when the predecessor could not supply
   * history. Each reaction establishes a fresh baseline under the named cause,
   * once its reads succeed.
   * The host gates kept reads as for {@link Handover.commit}. Already
   * committed, retired or stopped decks ignore this call.
   * An unknown cause is logged and treated as `failed`.
   *
   * A timeout leaves the outgoing deck's retirement unconfirmed. The host must
   * retire or stop that deck before making this call, and ignore any later
   * history reply.
   * A first mount or reinstall that starts uncommitted uses
   * {@link Handover.commit} without history.
   *
   * @param cause - Failed predecessor or unanswered retirement request.
   */
  commitWithoutHistory(cause: ReactionHistoryUnavailableCause): void;
  /**
   * End the outgoing deck's automatic reaction entries and due admissions
   * permanently. Retirement cancels reached due work that has yet to begin
   * and drops waiting due continuations with the detach reason. Future
   * obligations emit no missed-work line, even if grace advances beyond their
   * moment. The successor derives them from its loaded record.
   * Already requested ordinary runs, their returned effects and `whenWorked`
   * follow-ons, and admitted presses keep settling until stop. The deck still
   * accepts explicit input, so the host stops routing it at retirement. Call
   * `stop()` on the mounted or hosted deck once {@link Handover.retirement}
   * reports no pending work or its deadline passes.
   * The usual refusal and failure logs still apply.
   *
   * The host can immediately pass the frozen history to the successor's
   * {@link Handover.commit}. It then waits for accepted work and covering saves
   * through {@link Handover.retirement} within the deadline, measured from
   * this request. Stop the outgoing deck before releasing its files. Once
   * the store confirms release and settlement of issued saves, read
   * `retirement.receipt` on the stopped deck for the successor's kept reads.
   * Retirement is permanent. Repeated calls, including after stop, return the
   * same token, and commitment cannot resume this deck.
   *
   * @returns Opaque history the host forwards unchanged to the successor's `commit`.
   */
  retire(): ReactionHistory;
  /**
   * A fresh {@link RetirementReport} for the outgoing deck at each read, showing
   * whether accepted work and covering saves remain and what the deck has
   * saved so far. The host must order each read after its last forwarded input.
   * Pending includes accepted queues, unsettled executions and
   * covering saves, including saves still coalesced in core. Save failure settles
   * the drain without promising persistence or retrying.
   *
   * The retirement deadline is one second (1000 ms) from the host's first
   * call to {@link Handover.retire}, including history waiting and the
   * save drain. The host enforces it outside core. The host stops forwarding
   * input, then stops the outgoing deck once `pending` is false or the deadline
   * passes, before releasing its files. Before `retire()` the report only samples current
   * work and saves. The first retirement request starts the deadline and
   * freezes history. After stop the report still reflects issued saves as
   * they settle. Sample its receipt for hand-over after confirming that the
   * deck released its files.
   */
  readonly retirement: RetirementReport;
  /**
   * Deliver predecessor storage evidence to the successor before permitting kept reads,
   * independently of reaction commitment. `"unknown"` explicitly supplies no
   * predecessor saved evidence: pass it when ownership is unconfirmed or no
   * trustworthy release receipt is available. Delivery replaces the
   * predecessor receipt; it never invalidates a successful own save or silently
   * discards a later receipt.
   * Untouched sources forward inherited evidence even when unread or unreadable.
   * An earlier {@link Handover.invalidateKeptReceipt} also invalidates any
   * subsequently delivered predecessor evidence, while retaining its source names.
   * A receipt that cannot be decoded is treated as `"unknown"`. The deck ignores
   * calls after the host calls `stop()` on the mounted or hosted deck. Deliver the
   * receipt before the first kept read. Any effect on readings already taken
   * is unspecified.
   *
   * @param receipt - The predecessor's release receipt, or explicit unknown provenance.
   *
   * @example
   * The host's bounded wait for the outgoing deck to release its files has
   * ended without confirmation. The successor receives unknown provenance
   * before the host allows its kept reads.
   * ```ts
   * successor.handover.receiveKeptReceipt("unknown");
   * ```
   */
  receiveKeptReceipt(receipt: KeptReceipt | "unknown"): void;
  /**
   * The host calls this on the successor once a predecessor whose file ownership
   * was unconfirmed is confirmed released or terminated. That predecessor may
   * have overwritten the successor's saves before confirmation. A warning names
   * each ordinary kept source known to the successor so the host can check its saved
   * value and redo the change if needed. An affected source reports no saved
   * revision in {@link RetirementReport.receipt} until the successor saves it
   * successfully after this call.
   *
   * The host may call this before any predecessor receipt arrives; saved evidence
   * in later deliveries is invalidated too. Held values stay unchanged and no
   * repair save is dispatched. A successful own save after this boundary can
   * establish new evidence. The deck ignores calls after the host calls
   * `stop()` on the mounted or hosted deck.
   */
  invalidateKeptReceipt(): void;
}
