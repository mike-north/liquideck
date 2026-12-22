/**
 * The worker's frame wake-ups release replay completions captured before
 * that frame runs. A draw may schedule later work or add another replay;
 * those completions belong to a later callback, not the captured batch.
 */
import { nativeTimer, type Timer } from "@liquideck/stream-deck-app";

/**
 * Observe native frame scheduling without changing its elapsed clock.
 *
 * @param waiters - Replays awaiting their scheduled frame; each callback takes the current batch.
 * @param scheduled - Records that a draw was requested, independently of future polling or animation.
 * @returns The native timer with replay completion around each callback.
 *
 * @internal
 */
export function replayTimer(waiters: Set<() => void>, scheduled: () => void): Timer {
  return {
    ...nativeTimer,
    schedule(fire, ms) {
      scheduled();
      return nativeTimer.schedule(() => {
        const completed = [...waiters];
        waiters.clear();
        fire();
        for (const done of completed) done();
      }, ms);
    },
  };
}
