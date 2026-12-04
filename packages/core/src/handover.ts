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
 * and is unavailable. Commitment lets the successor begin reacting and check
 * for due work while the outgoing deck settles its accepted work. On a first
 * mount or reinstall that starts uncommitted, call `commit()` without history.
 *
 * Before allowing the successor's first ordinary kept read, call
 * {@link Handover.receiveKeptReceipt} with the release receipt or `"unknown"`.
 * Use `"unknown"` while any earlier writer for the profile may still write,
 * even if the outgoing deck itself has confirmed release. For each protected
 * slot created by {@link defineUndo}, identified by a {@link KeptStore.read}
 * name ending in `.undo`, the host's store must leave the read pending,
 * without reading storage, until every earlier writer has released the files
 * or terminated. When the last confirmation arrives late, call
 * {@link Handover.invalidateKeptReceipt} on the successor before allowing
 * its protected reads.
 *
 * After the host stops a deck, `retirement` and `openRuns` still report its
 * progress, and a repeated `retire()` returns the original history. The stopped
 * deck ignores commitment, receipt delivery, and receipt invalidation.
 *
 * @example
 * The successor is already mounted uncommitted, with the same clock provider
 * as the outgoing deck. The host holds ordinary and protected kept reads
 * separately. Reuse one host and its `fileAccess` state for every push of this
 * profile. Start with an empty set when there are no earlier writers, and
 * await each call before starting the next push. A call can finish while a
 * protected read is still waiting.
 *
 * `waitUntil` polls until accepted work settles or the retirement deadline
 * passes. `releaseFiles` waits within a bound for the outgoing deck to release
 * its files and finish its issued saves. If its release is unconfirmed,
 * `whenFenced` resolves only once that writer has released the files or
 * terminated.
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
 *     fileAccess: {
 *       unconfirmedWriters: Set<Promise<void>>;
 *       waitingForWriters: DeckHandle | undefined;
 *     };
 *     stopForwardingInput: (deck: DeckHandle) => void;
 *     waitUntil: (ready: () => boolean, deadline: number) => Promise<void>;
 *     releaseFiles: (deck: DeckHandle) => Promise<FileRelease>;
 *     allowOrdinaryKeptReads: (deck: DeckHandle) => void;
 *     allowProtectedUndoRead: (deck: DeckHandle) => void;
 *   },
 * ): Promise<void> {
 *   const { fileAccess } = host;
 *   const hadUnconfirmedWriters = fileAccess.unconfirmedWriters.size > 0;
 *   // The outgoing deck might still be waiting when this push starts.
 *   fileAccess.waitingForWriters = undefined;
 *   host.stopForwardingInput(outgoing);
 *   const deadline = Date.now() + 1_000;
 *   const history = outgoing.handover.retire();
 *   successor.handover.commit(history);
 *
 *   await host.waitUntil(() => !outgoing.handover.retirement.pending, deadline);
 *   outgoing.stop();
 *   const release = await host.releaseFiles(outgoing);
 *   if (!release.confirmed) {
 *     const confirmation = release.whenFenced;
 *     fileAccess.unconfirmedWriters.add(confirmation);
 *     void confirmation.then(() => {
 *       fileAccess.unconfirmedWriters.delete(confirmation);
 *       const waiting = fileAccess.waitingForWriters;
 *       if (fileAccess.unconfirmedWriters.size === 0 && waiting !== undefined) {
 *         fileAccess.waitingForWriters = undefined;
 *         waiting.handover.invalidateKeptReceipt();
 *         host.allowProtectedUndoRead(waiting);
 *       }
 *     }, () => undefined);
 *   }
 *
 *   const allReleased = fileAccess.unconfirmedWriters.size === 0;
 *   // An earlier writer may have changed the outgoing deck's files during this push.
 *   successor.handover.receiveKeptReceipt(
 *     allReleased && !hadUnconfirmedWriters ? outgoing.handover.retirement.receipt : "unknown",
 *   );
 *   if (allReleased && hadUnconfirmedWriters) successor.handover.invalidateKeptReceipt();
 *   host.allowOrdinaryKeptReads(successor);
 *   if (allReleased) host.allowProtectedUndoRead(successor);
 *   else fileAccess.waitingForWriters = successor;
 * }
 * ```
 *
 * @public
 */
export interface Handover {
  /**
   * Each read counts the deck's action executions still in progress at that
   * moment. An ordinary action counts until the deck observes the outcome
   * from the world, even if the action ran synchronously. A protected undo
   * command counts from preparation to settlement, including time to read or
   * save the record, run the action, and finish any save afterward.
   *
   * Aborting, superseding or stopping a run does not itself settle its
   * execution: one that ignores abort remains counted until it settles.
   * A completed run held only for an expected change awaiting source
   * confirmation is excluded, as are source fetches, feed connections and
   * user timers that outlive their action. After stop, the count still follows
   * the outcomes the deck observes.
   *
   * The host orders a fresh count after the last input it forwarded. Before
   * handing over the outgoing deck's files, wait for `retirement.pending` to
   * clear or for the deadline to pass. A zero count can still leave accepted
   * presses, waiting writes, or saves pending. See {@link Handover.retirement}.
   */
  readonly openRuns: number;
  /**
   * Start reactions and check due work on the successor or a first deck mounted with
   * {@link MountOptions.committed | committed: false}.
   * Without history, current data establishes starting points and enters nothing.
   * With retired history, reactions with matching names and reads continue from
   * their previous items. Comparison waits for newer observations and source data
   * that catches up; incompatible or unavailable history starts fresh and logs why.
   * Reactions that need unavailable kept data still wait for it. The deck
   * checks for due work against its own clock and loaded kept data. It checks
   * again as the kept data it needs becomes available.
   *
   * The outgoing and successor decks must share {@link MountOptions.now}.
   * The host must delay the successor's kept reads until the outgoing deck's
   * accepted work and covering saves settle or the retirement deadline passes.
   * The host must then stop the outgoing deck before releasing its files.
   * After the bounded wait for release, call {@link Handover.receiveKeptReceipt}
   * before allowing ordinary kept reads. Pass `"unknown"` if any earlier writer may
   * still write. The host must keep {@link KeptStore.read} for protected undo
   * slots waiting until every earlier writer has released the files or
   * terminated. Requested work follows
   * {@link MountOptions.committed} independently of reaction commitment.
   *
   * History does not restore UI state or the page. A push can still miss or
   * repeat entries; the comparisons, diagnostics and limits are described in
   * {@link https://github.com/mike-north/liquideck/blob/main/docs/research/reacting-to-data.md#push-history-and-its-cost | the push design}.
   * A deck that is already committed, retired or stopped ignores the call to
   * commit its reactions. The call can still check eligible due work.
   *
   * @param history - The outgoing deck's unchanged retired token. Omit at a first
   * mount or reinstall; use {@link Handover.commitWithoutHistory} for a missing reply.
   */
  commit(history?: ReactionHistory): void;
  /**
   * Begin reacting on the successor when the outgoing deck could not supply
   * history. Each reaction establishes a fresh baseline under the named cause,
   * once its reads succeed. The deck checks due work just as in
   * {@link Handover.commit}, using its own clock and kept data. The host must
   * hold the successor's kept reads as {@link Handover.commit} requires.
   * A deck that is already committed, retired or stopped ignores the call to
   * commit its reactions. The call can still check eligible due work.
   * An unknown cause is logged and treated as `failed`.
   *
   * A timeout leaves the outgoing deck's retirement unconfirmed. The host must
   * retire or stop that deck before making this call, and ignore any later
   * history reply.
   * A first mount or reinstall that starts uncommitted uses
   * {@link Handover.commit} without history.
   *
   * @param cause - Failed outgoing deck or unanswered retirement request.
   */
  commitWithoutHistory(cause: ReactionHistoryUnavailableCause): void;
  /**
   * End the outgoing deck's automatic reaction entries and due admissions
   * permanently. Retirement cancels reached due work that has yet to begin
   * and drops waiting due continuations with the detach reason. Future
   * obligations emit no missed-work line, even if grace advances beyond their
   * moment. The successor derives them from its loaded record.
   * Protected undo attempts and their retries stop at retirement. A save
   * already issued can settle during the drain.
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
   * Each read gives the host a current {@link RetirementReport} for the outgoing
   * deck. The host must order the read after its last forwarded input.
   * `pending` covers accepted presses, waiting writes, ongoing action
   * executions and saves, including saves the deck combined and has yet to issue.
   * A failed save can settle without keeping the data.
   *
   * The retirement deadline is one second (1000 ms) from the host's first
   * call to {@link Handover.retire}, including history waiting and the
   * save drain. The host enforces it outside core. The host stops forwarding
   * input, then stops the outgoing deck when `pending` is false or the deadline
   * passes. Only then does the host release the files. Before `retire()` the
   * report describes current work and saves. The first retirement request
   * starts the deadline and freezes history. After stop, the report still
   * reflects issued saves as they settle. Sample its receipt for hand-over
   * once the store confirms release and any issued saves have settled.
   */
  readonly retirement: RetirementReport;
  /**
   * Deliver the outgoing deck's storage evidence to the successor before
   * permitting kept reads, independently of reaction commitment. Pass `"unknown"` while
   * any earlier writer may still write or when no trustworthy release receipt
   * is available. Each delivery replaces the previously delivered receipt and
   * preserves evidence of a successful save by the successor.
   * Untouched sources forward inherited evidence even when unread or unreadable.
   * An earlier {@link Handover.invalidateKeptReceipt} also invalidates any
   * subsequently delivered evidence from the outgoing deck, while retaining
   * its source names.
   * A receipt that cannot be decoded is treated as `"unknown"`. The deck ignores
   * calls after the host calls `stop()` on the mounted or hosted deck. Deliver the
   * receipt before the first kept read. Any effect on readings already taken
   * is unspecified.
   *
   * @param receipt - The outgoing deck's release receipt, or explicit unknown provenance.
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
   * The host calls this on the successor once all earlier writers have
   * released the files or terminated, if any was previously unconfirmed. An
   * earlier writer may have overwritten a successor save before confirmation.
   * This clears saved evidence for ordinary kept sources, including every
   * ordinary source in the inherited receipt, even if the successor never
   * read it. The deck logs a warning for each ordinary kept source it knows
   * locally. An affected ordinary source reports no saved revision in
   * {@link RetirementReport.receipt} until the successor saves it successfully
   * after this call.
   *
   * The host may call this before the outgoing deck's receipt arrives. This also
   * invalidates saved evidence in later deliveries. Held values stay unchanged
   * and no repair save is dispatched. A successful own save after this boundary can
   * establish new evidence. The deck ignores calls after the host calls
   * `stop()` on the mounted or hosted deck.
   */
  invalidateKeptReceipt(): void;
}
