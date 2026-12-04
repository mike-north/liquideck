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
 *    outgoing deck's {@link MountOptions.now} provider. The storage adapter
 *    supplied by the host must hold the successor's kept reads from mount:
 *    {@link KeptStore.read} under {@link liveWorld}, or {@link World.load}
 *    in a custom world. A protected slot comes from {@link defineUndo}. Its
 *    live-world read name ends in `.undo`. In a custom world, a protected
 *    load receives the same `source` object as its registered {@link Undo}
 *    slot, so the adapter can identify it by object identity. An adapter that already knows
 *    it cannot open the files may reject a read immediately with that reason,
 *    even while an earlier writer is unconfirmed.
 *
 * 2. Retire the outgoing deck. Stop forwarding input to it before calling
 *    {@link Handover.retire}. Allow one second (1000 ms) from the first
 *    retirement request for the history reply and the drain together.
 *    Order reads of {@link Handover.retirement} and {@link Handover.openRuns}
 *    after the last input you forwarded.
 *
 * 3. Commit the successor. Pass the unchanged history to
 *    {@link Handover.commit}. The successor can commit during the drain.
 *    If expected history is unavailable, use {@link Handover.commitWithoutHistory}
 *    and ignore any later reply. After a retirement timeout, confirm that
 *    the outgoing deck has retired or stopped before calling it. For an
 *    uncommitted first mount or reinstall, call `commit()` without history.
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
 * 5. Hand over kept data. Before enabling ordinary kept reads, pass the
 *    release receipt unchanged within the same profile through
 *    {@link Handover.receiveKeptReceipt}. Treat it as opaque and keep it in
 *    memory only for this host's lifetime. Track unconfirmed writers across
 *    pushes until they release the files or terminate. Use `"unknown"` for
 *    every successor while any earlier writer may still save, even if its
 *    outgoing deck confirms release, or when no trustworthy receipt is
 *    available. The adapter must leave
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
 * settled and false when release is unconfirmed. `allowKeptReads` enables
 * ordinary reads and also opens protected access when its second argument
 * is true.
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
   * Count unsettled action executions. An ordinary run counts until the deck
   * observes the world's outcome, even if it ignores abort. A protected undo
   * command counts from preparation through settlement, including reads and
   * saves. If abort ends the deck's wait for an undo service, the attempt
   * leaves the count even if the service promise remains pending.
   *
   * Settled runs awaiting source confirmation, fetches, feed connections, and
   * timers that outlive a run are excluded. The count stays live after stop.
   * See {@link Handover} for when to sample retirement.
   */
  readonly openRuns: number;
  /**
   * Commit a deck mounted uncommitted. Start its reactions and check for
   * scheduled due work and protected undo as their kept data becomes available.
   * Ordinary input, `perform`, run results, and `whenWorked` follow-ons can
   * run before commitment. An uncommitted deck refuses protected undo commands.
   *
   * Without history, current data establishes starting points without an entry.
   * Valid history continues matching reaction items when newer data catches
   * up. Incompatible or unavailable history starts fresh and logs why.
   * History carries no UI state or page. See the
   * {@link https://github.com/mike-north/liquideck/blob/main/docs/research/reacting-to-data.md#push-history-and-its-cost | push limits}.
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
   * continuations are canceled. Moments still in the future at retirement
   * produce no missed-work line during the drain.
   *
   * Retirement refuses new protected undo commands, cancels retries, and
   * aborts reversals that have reached the service or are saving completion.
   * A reversal waiting for its slot to load still counts in
   * {@link Handover.openRuns} until the read settles or the deck stops. It
   * cannot reach the service after retirement. Issued saves can settle.
   * Requested ordinary work can settle until stop, with its usual logs.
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
   * saves combined in core that have yet to issue. Read again to see progress. A failed
   * save counts as settled in the drain, which does not retry it. Reading
   * before retirement leaves the deck running. After stop, the report reflects
   * issued saves as they settle. See {@link Handover} for the drain deadline
   * and when this sample provides a release receipt.
   */
  readonly retirement: RetirementReport;
  /**
   * Replace inherited storage evidence independently of reaction commitment.
   * Successful saves by this deck keep their own evidence. Untouched sources
   * carry inherited evidence even if unread or unreadable. An unreadable
   * receipt is treated as `"unknown"`. A stopped deck ignores the call.
   * A first mount or reinstall receives no call. Use `"unknown"` for a
   * successor without a trustworthy receipt. The effect of late delivery
   * on reads already taken is unspecified.
   * See {@link Handover} for when to deliver a receipt.
   *
   * @param receipt - Release receipt or unknown saved evidence.
   */
  receiveKeptReceipt(receipt: KeptReceipt | "unknown"): void;
  /**
   * Withdraw saved evidence for ordinary kept sources that an earlier writer
   * may have overwritten. This covers inherited sources, including later
   * receipt deliveries, and warns for each ordinary kept source this deck
   * knows locally. Held values stay as they are and no repair save runs.
   * A later successful own save can establish new evidence. A stopped deck
   * ignores the call. See {@link Handover} for when to invalidate.
   */
  invalidateKeptReceipt(): void;
}
