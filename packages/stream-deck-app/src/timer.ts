/**
 * Elapsed time and scheduled work on one host. The surface spends image
 * capacity on this clock; the app measures image backlog and schedules its
 * answers on the same timer.
 * Deck moments remain on the separate wall clock.
 */

/** Largest delay supported by native hosts and by the timer contract. @internal */
export const MAX_TIMER_DELAY_MS = 2_147_483_647;

/**
 * One host's elapsed clock and scheduled work: frame wake-ups and image
 * capacity for the surface, plus install, page and input answers and FIFO
 * capacity for the emulated app. Deck moments use the separate wall `now`.
 *
 * Readings never decrease within a timer's lifetime. Their starting value
 * may be negative; consumers compare differences, not distance from zero.
 * Every implementation delivers each uncancelled request exactly once. An
 * implementation advanced by a test moves `elapsed` to the due reading or
 * later before delivering the callback, never earlier. {@link nativeTimer}
 * can deliver slightly early or late.
 *
 * @public
 */
export interface Timer {
  /**
   * Elapsed milliseconds from an arbitrary monotonic origin, unaffected
   * by changes to wall time.
   */
  readonly elapsed: () => number;
  /**
   * Request one callback on this elapsed clock, unless it is cancelled.
   * An implementation advanced by a test cannot invoke it before its due reading
   * and must update `elapsed` before the callback observes time. Native
   * hosts can instead deliver slightly early or late callbacks.
   *
   * The caller supplies a finite delay between 0 and 2,147,483,647 ms,
   * inclusive. This is an input precondition; implementations must support
   * that interval and have no obligation outside it. A caller protecting
   * a deadline rounds up and rechecks `elapsed` on waking, since native
   * hosts may truncate fractions or impose a minimum wait.
   *
   * Cancellation affects only this callback while it is pending. Once it
   * fires or is cancelled, additional cancellation calls change nothing.
   *
   * @param fire - Called once unless cancelled; a test-driven timer has advanced
   * `elapsed` to at least the due reading first, while native delivery can
   * be slightly early or late.
   * @param ms - The requested elapsed milliseconds within the range above.
   * @returns A function that cancels the pending callback; it has no effect
   * after delivery or cancellation.
   */
  readonly schedule: (fire: () => void, ms: number) => () => void;
}

/**
 * The default for {@link @liquideck/stream-deck-app#HostOptions.timer} and
 * {@link @liquideck/stream-deck-app#EmulatedAppOptions.timer}. Reads monotonic
 * elapsed milliseconds from `performance.now`, with an arbitrary origin
 * unrelated to wall time. Callbacks use `setTimeout`; cancellation uses
 * `clearTimeout`.
 * Unsupported delay values are forwarded too, without validation. The
 * host's `setTimeout` rules can turn them into a minimal wait; in Node,
 * out-of-range or non-finite delays can therefore fire almost immediately.
 *
 * Its members cannot be replaced, so a caller cannot redirect timing for
 * other callers using the same default.
 *
 * @public
 */
export const nativeTimer: Timer = Object.freeze<Timer>({
  elapsed: () => performance.now(),
  schedule(fire, ms) {
    const handle = setTimeout(fire, ms);
    return () => { clearTimeout(handle); };
  },
});
