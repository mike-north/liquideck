/** The host-facing contract for reaction and kept-data hand-over between deck builds. */
import type { KeptReceipt, ReactionHistory, ReactionHistoryUnavailableCause, RetirementReport } from "./reaction-history.js";

/**
 * Hand over reaction history and kept data between builds of a deck.
 *
 * @remarks
 * The host is the code that mounts the successor and stops the outgoing deck.
 * For a `HostedDeck` from `@liquideck/stream-deck-app`, use `HostedDeck.stop()`,
 * which also stops the frame timer. Set `committed`, `now`, and `log` on
 * `HostOptions` in place of the corresponding `MountOptions`.
 *
 * 1. Prepare the successor. Mount with `committed: false` and share the
 *    outgoing deck's {@link MountOptions.now} provider so observations can
 *    be ordered across builds, including in separate workers. The host's
 *    storage adapter must hold the successor's kept reads from mount:
 *    {@link KeptStore.read} under {@link liveWorld}, or {@link World.load}
 *    in a custom world. A protected slot comes from {@link defineUndo}. Its
 *    live-world read name ends in `.undo`. In a custom world, a protected
 *    load receives the same `source` object as its registered {@link Undo}
 *    slot, so the adapter can identify it by object identity. An adapter that
 *    already knows it cannot open the files may reject a read immediately with
 *    that reason, even while an earlier writer is unconfirmed.
 *
 * 2. Retire the outgoing deck. Stop forwarding input to it before calling
 *    {@link Handover.retire}. Allow one second (1000 ms) from the first
 *    retirement request for the history reply and the drain together.
 *    Core and the hosted surface leave enforcement to the host.
 *    Order reads of {@link Handover.retirement} and {@link Handover.openRuns}
 *    after the last input you forwarded.
 *
 * 3. Commit the successor. Pass the unchanged history to
 *    {@link Handover.commit}. The successor can commit during the drain.
 *    If expected history is unavailable, use {@link Handover.commitWithoutHistory}
 *    and ignore any later reply. After a retirement timeout, confirm that
 *    the outgoing deck has retired or stopped before calling it. If there is
 *    no outgoing deck, call `commit()` without history.
 *
 * 4. Drain and release. Once `retirement.pending` is false or the retirement
 *    deadline passes, call {@link MountedDeck.stop} before releasing the
 *    outgoing deck's files. If the outgoing deck fails, stop it without
 *    waiting for a drain report. Bound any release wait separately, from
 *    the release request. It can end at confirmed release, confirmed
 *    termination, or expiry of that wait. Sample `retirement.receipt` only
 *    after the stopped deck's store confirms release with all issued saves
 *    settled.
 *
 * 5. Hand over kept data. When replacing an outgoing deck, finish step 4
 *    and pass its release receipt unchanged within the same profile through
 *    {@link Handover.receiveKeptReceipt} before enabling any kept reads,
 *    including protected reads. Treat the receipt as opaque and keep it in
 *    memory only for this host's lifetime. Deliver `"unknown"` if no trustworthy
 *    receipt is available or any earlier writer may still save. With no outgoing
 *    deck, omit receipt delivery. Open ordinary reads once step 4's release
 *    wait, if any, has ended and any receipt is delivered, even if release
 *    is still unconfirmed.
 *    Track earlier writers across pushes until release or termination is
 *    confirmed, including failed builds whose termination is unconfirmed.
 *    For every successor, apart from the immediate rejection in step 1, leave
 *    protected reads pending without reading storage until every earlier
 *    writer has released the files or terminated. After the last previously
 *    unconfirmed writer releases or terminates, call
 *    {@link Handover.invalidateKeptReceipt} on every live successor affected
 *    by the uncertainty, including one still being prepared, before opening
 *    its protected access. If confirmation comes before a successor mounts,
 *    apply the invalidation as soon as it mounts.
 *
 * 6. Handle failures. Catch and report failures in host work that
 *    releases files or opens access, including throws and rejections after
 *    a hand-over call returns. Stop a deck that cannot continue. At file
 *    release, or when a deck is abandoned and its adapter stays alive, have
 *    the adapter settle any reads still waiting for access. It must reject
 *    protected reads whose access never opened. Stopping a deck alone can
 *    leave those reads pending in the adapter.
 *
 * @example
 * One push from A to B, with no writers before A. The `MountedDeck` values
 * `outgoing` and `successor` represent A and the uncommitted B. The host's
 * `waitForFileRelease` returns true for confirmed release with issued saves
 * settled, or false if the wait expires with A's ownership unconfirmed.
 * `allowKeptReads` enables
 * ordinary reads and also opens protected access when its second argument
 * is true. `waitForRetirement` returns when the drain settles or the deadline
 * passes. `onFileReleaseOrTermination` calls its handler once confirmation
 * arrives, including if it has already arrived.
 * ```ts
 * stopForwardingInput(outgoing);
 * const deadline = Date.now() + 1_000;
 * successor.handover.commit(outgoing.handover.retire());
 * await waitForRetirement(outgoing, deadline);
 * outgoing.stop();
 * const released = await waitForFileRelease(outgoing);
 * successor.handover.receiveKeptReceipt(released ? outgoing.handover.retirement.receipt : "unknown");
 * allowKeptReads(successor, released);
 * if (!released) onFileReleaseOrTermination(outgoing, () => {
 *   successor.handover.invalidateKeptReceipt();
 *   allowProtectedReads(successor);
 * });
 * ```
 *
 * @public
 */
export interface Handover {
  /**
   * Count unsettled action executions. An ordinary run, including a synchronous
   * action, counts until the deck observes the world's outcome, even after
   * abort, supersession, or stop. A protected undo command counts from
   * preparation through settlement, including reads and saves. If abort
   * ends the deck's wait for an undo service, the attempt
   * leaves the count even if the service promise remains pending.
   *
   * Settled runs awaiting source confirmation, fetches, feed connections, and
   * timers that outlive a run are excluded. The count stays live after stop.
   * At zero, user resources may still be live and the deck may still be
   * draining. Use {@link Handover.retirement} to check accepted queues and saves.
   */
  readonly openRuns: number;
  /**
   * Commit a deck mounted uncommitted. Start its reactions and check for
   * scheduled due work and protected undo as their kept data becomes available.
   * Ordinary input, `perform`, run results, and `whenWorked` follow-ons can
   * run before commitment. An uncommitted deck refuses protected undo commands.
   *
   * Without history, current data establishes starting points without an entry.
   * Valid history continues a reaction with the same name and reading
   * definition once it has a newer observation and caught-up data.
   * Incompatible or unavailable history starts fresh and logs why. A reaction
   * with unreadable required kept data withholds entries while that data is unavailable.
   * History carries no UI state or page. The
   * {@link https://github.com/mike-north/liquideck/blob/main/docs/research/reacting-to-data.md#push-history-and-its-cost | push limits}
   * explain how entries can still be missed or repeated.
   *
   * An already committed, retired, or stopped deck ignores the commitment
   * request and its history. A running deck still checks for due work when
   * already committed. A retired deck can reconcile due work that began before
   * retirement, and a stopped deck skips the check. See {@link Handover} for
   * commitment order.
   *
   * @param history - The outgoing deck's retired reaction history, if available.
   */
  commit(history?: ReactionHistory): void;
  /**
   * Commit with fresh reaction starting points and log why expected history
   * was unavailable once the required reads succeed. Uses the same due-work
   * checks as {@link Handover.commit}. An already committed, retired, or
   * stopped deck ignores the cause. During commitment, an unrecognized cause
   * is logged and treated as `"failed"`. See {@link Handover} for when to use this.
   *
   * @param cause - Why the expected retirement reply was unavailable.
   */
  commitWithoutHistory(cause: ReactionHistoryUnavailableCause): void;
  /**
   * Freeze reaction history and permanently end new reaction entries and
   * due admissions. Reached due work that has not started and waiting due
   * continuations are canceled with the detach reason. Moments still in the
   * future at retirement produce no missed-work line during the drain.
   *
   * Retirement refuses new protected undo commands, cancels retries, and
   * aborts reversals that have reached the service or are saving completion.
   * A reversal waiting for its slot to load still counts in
   * {@link Handover.openRuns} until the read settles or the deck stops. It
   * cannot reach the service after retirement. Issued saves can settle.
   * An accepted protected `start` is refused if its service callback has
   * yet to begin, even if the saved record still owes undo. A `start`
   * callback already running can settle until stop.
   * Until stop, the deck still accepts explicit input. Admitted presses,
   * requested ordinary runs, their results, and `whenWorked` follow-ons can
   * settle with their usual refusal and failure logs.
   *
   * Repeated calls return the same history, including after stop.
   * See {@link Handover} for retiring and draining a deck.
   *
   * @returns The reaction history to pass unchanged to the successor's {@link Handover.commit}.
   */
  retire(): ReactionHistory;
  /**
   * Each read returns a fresh report fixed at that moment. It covers admitted
   * presses, waiting writes, unsettled runs, and covering saves, including
   * saves combined in core that have yet to issue. Read again to see progress.
   * A failed save counts as settled in the drain, which does not retry it.
   * Reading before retirement only samples current work and saves. After stop,
   * the report reflects issued saves as they settle. See {@link Handover} for
   * the drain deadline and when this sample provides a release receipt.
   */
  readonly retirement: RetirementReport;
  /**
   * Replace inherited storage evidence independently of reaction commitment.
   * Successful saves by this deck keep their own evidence. Untouched sources
   * carry inherited evidence even if unread or unreadable. An unreadable
   * receipt is treated as `"unknown"`. A stopped deck ignores the call.
   * If no receipt is delivered, a valid ordinary load on a fresh mount can
   * establish saved evidence. Passing `"unknown"` leaves the load without
   * a saved revision until this deck saves the source. The effect of late
   * delivery on reads already taken is unspecified.
   * See {@link Handover} for when a host delivers a receipt or omits delivery.
   *
   * @param receipt - Release receipt or unknown saved evidence.
   */
  receiveKeptReceipt(receipt: KeptReceipt | "unknown"): void;
  /**
   * Withdraw saved evidence for ordinary kept sources that an earlier writer
   * may have overwritten. Source names stay known and ordinary saved revisions
   * stay absent from {@link RetirementReport.receipt} until a successful own
   * save establishes new evidence. This also invalidates inherited saved
   * evidence delivered later. The deck warns for each ordinary kept source it
   * knows locally. Held values stay as they are and no repair save runs.
   * A stopped deck ignores the call. See {@link Handover} for when to invalidate.
   */
  invalidateKeptReceipt(): void;
}
