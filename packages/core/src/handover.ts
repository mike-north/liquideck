/** The host-facing contract for reaction and kept-data hand-over between deck builds. */
import type { KeptReceipt, ReactionHistory, ReactionHistoryUnavailableCause, RetirementReport } from "./reaction-history.js";

/**
 * Reaction history and kept data pass between builds through this object.
 * The host is the code that mounts the successor and stops the outgoing deck,
 * typically a surface or the shell that owns it. Use {@link MountedDeck.stop}
 * to stop the deck.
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
 * for scheduled due work and protected undo while the outgoing deck drains.
 * On a first mount or reinstall that starts uncommitted, call `commit()`
 * without history.
 *
 * The host must delay the successor's kept reads until the outgoing deck's
 * accepted work and covering saves settle or the retirement deadline passes.
 * Stop the outgoing deck before releasing its files. Once the bounded wait
 * for release ends, deliver a {@link KeptReceipt} or `"unknown"` through
 * {@link Handover.receiveKeptReceipt} before enabling ordinary kept reads.
 * Across successive pushes, the host must keep tracking any unconfirmed writer
 * for the profile until it releases the files or terminates. Deliver
 * `"unknown"` to every successor while any such writer can still write,
 * even if that push's outgoing deck confirms release. Also use `"unknown"`
 * whenever the host lacks a trustworthy release receipt.
 *
 * For each protected slot created by {@link defineUndo}, identified by a
 * {@link KeptStore.read} name ending in `.undo`, the store must leave the
 * read pending without reading storage until every earlier writer has
 * released the files or terminated. If the plugin's store already knows it
 * cannot locate the kept folder, it rejects the read immediately with that
 * error, even while an earlier writer is unconfirmed.
 * When a deck releases its files, its store must settle any reads still
 * waiting for access. Reject protected
 * reads whose access never opened. When the last previously unconfirmed
 * writer releases or terminates, the host must call
 * {@link Handover.invalidateKeptReceipt} on the successor before enabling
 * its protected reads.
 *
 * The host must handle throws and rejections from its own callbacks,
 * including callbacks that open access after late confirmation. Report the
 * failure. If the deck cannot continue, stop it and settle its gated reads. Keep
 * tracking earlier writers until they have released the files or terminated.
 *
 * After the host stops a deck, `retirement` and `openRuns` still report its
 * progress, and a repeated `retire()` returns the original history. The stopped
 * deck ignores commitment, receipt delivery, and receipt invalidation.
 *
 * @example
 * One push from A to B, with no writers before A. B is mounted uncommitted
 * and shares A's clock provider. The host stops routing input to A and waits
 * for its drain or deadline. `waitForFileRelease` returns true if A's store
 * confirms release and settlement of issued saves within the host's bound.
 * `allowKeptReads` enables ordinary reads and enables protected reads only
 * when its second argument is true. If release is unconfirmed, keep tracking
 * A under the rules above.
 * ```ts
 * stopForwardingInput(outgoing);
 * const deadline = Date.now() + 1_000;
 * successor.handover.commit(outgoing.handover.retire());
 * await waitForRetirement(outgoing, deadline);
 * outgoing.stop();
 * const released = await waitForFileRelease(outgoing);
 * successor.handover.receiveKeptReceipt(released ? outgoing.handover.retirement.receipt : "unknown");
 * allowKeptReads(successor, released);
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
   * An ordinary execution that ignores abort remains counted until its
   * outcome reaches the deck. An undo attempt waiting for its service stops
   * being counted once abort settles the deck's wait, even if the service
   * promise is still pending.
   * A completed run held only for an expected change awaiting source
   * confirmation is excluded, as are source fetches, feed connections and
   * user timers that outlive their action. After stop, the count still follows
   * the outcomes the deck observes.
   *
   * A host sampling open runs during retirement must read the count after
   * the last input it forwarded. To decide when to stop the outgoing deck
   * and release its files, wait for `retirement.pending` to clear or for the
   * deadline to pass. A zero count can still leave accepted presses, waiting
   * writes, or saves pending. See {@link Handover.retirement}.
   */
  readonly openRuns: number;
  /**
   * Start reactions and check for scheduled due work and protected undo on the
   * successor or a first deck mounted with {@link MountOptions.committed | committed: false}.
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
   * still write. Follow the protected-read ordering on {@link Handover}.
   * Ordinary requested work follows {@link MountOptions.committed}.
   * Protected undo commands require commitment. An uncommitted deck can
   * accept the input that requests one and then refuses the command.
   *
   * History does not restore UI state or the page. A push can still miss or
   * repeat entries; the comparisons, diagnostics and limits are described in
   * {@link https://github.com/mike-north/liquideck/blob/main/docs/research/reacting-to-data.md#push-history-and-its-cost | the push design}.
   * On an already committed, running deck, a repeated call commits nothing
   * and checks for new due work at once. On a retired or stopped deck it
   * starts nothing new. A retired deck can still reconcile due work that
   * already began.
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
   * An already committed, retired or stopped deck ignores `cause`.
   * On an already committed, running deck, a repeated call commits nothing
   * and checks for new due work at once. On a retired or stopped deck it
   * starts nothing new. A retired deck can still reconcile due work that
   * already began.
   *
   * Use `"failed"` when the outgoing deck failed before answering retirement,
   * or `"timeout"` when the host stopped waiting for its retirement reply.
   * When the call commits, an unknown cause is logged and treated as `"failed"`.
   *
   * A timeout leaves the outgoing deck's retirement unconfirmed. The host must
   * retire or stop that deck before making this call, and ignore any later
   * history reply.
   * A first mount or reinstall that starts uncommitted uses
   * {@link Handover.commit} without history.
   *
   * @param cause - Why the expected retirement reply was unavailable.
   */
  commitWithoutHistory(cause: ReactionHistoryUnavailableCause): void;
  /**
   * End the outgoing deck's automatic reaction entries and due admissions
   * permanently. Retirement cancels reached due work that has yet to begin
   * and drops waiting due continuations, logging that this build detached
   * (see {@link MountOptions.log}). Future obligations emit no missed-work
   * line even if the deck clock passes their moment during the retirement
   * drain. The successor derives them from its loaded record.
   * Protected undo attempts and their retries stop at retirement. A save
   * already issued can settle during the drain.
   * Already requested ordinary runs, their returned effects and `whenWorked`
   * follow-ons, and admitted presses keep settling until stop. The deck still
   * accepts explicit input, so the host stops routing it at retirement. Call
   * {@link MountedDeck.stop} once {@link Handover.retirement}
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
   * A failed save counts as settled. The retirement drain does not retry it.
   *
   * The retirement deadline is one second (1000 ms) from the host's first
   * call to {@link Handover.retire}, including history waiting and the
   * save drain. The host enforces it outside core. The host stops forwarding
   * input, then stops the outgoing deck when `pending` is false or the deadline
   * passes. Only then does the host release the files. Before `retire()` the
   * report describes current work and saves. The first retirement request
   * starts the deadline and freezes history. After stop, the report still
   * reflects issued saves as they settle. Sample its receipt for hand-over only
   * after `stop()` and once the store confirms release and any issued saves
   * have settled.
   */
  readonly retirement: RetirementReport;
  /**
   * Deliver the outgoing deck's storage evidence to the successor before
   * enabling ordinary kept reads, independently of reaction commitment.
   * Call after confirmed release or termination, or when the host's release
   * wait expires. The host chooses and enforces this separate wait from its
   * release request. The plugin shell allows 2000 ms after asking the worker
   * to release. Pass `"unknown"` when the wait expires without
   * confirmation, while any earlier writer may still write, or when no
   * trustworthy release receipt is available.
   *
   * Each delivery replaces the previously delivered receipt and preserves
   * evidence of a successful save by the successor.
   * Untouched sources forward inherited evidence even when unread or unreadable.
   * An earlier {@link Handover.invalidateKeptReceipt} also invalidates any
   * subsequently delivered evidence from the outgoing deck, while retaining
   * its source names.
   * A receipt that cannot be decoded is treated as `"unknown"`. The deck ignores
   * calls after {@link MountedDeck.stop}. Any effect on readings already taken
   * is unspecified.
   *
   * @param receipt - The outgoing deck's release receipt, or explicit unknown provenance.
   */
  receiveKeptReceipt(receipt: KeptReceipt | "unknown"): void;
  /**
   * The host calls this on the successor once all earlier writers have
   * released the files or terminated, if any was previously unconfirmed.
   * Call this before enabling the successor's protected reads that are still
   * waiting for access (the `.undo` names passed to {@link KeptStore.read}).
   * An earlier writer may have overwritten a successor save before confirmation.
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
   * establish new evidence. The deck ignores calls after {@link MountedDeck.stop}.
   */
  invalidateKeptReceipt(): void;
}
