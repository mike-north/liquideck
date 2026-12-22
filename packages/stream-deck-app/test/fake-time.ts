/**
 * Time a test drives by hand, shared by the surface and the emulated app.
 *
 * The surface draws frames on timers, and the emulated app answers page
 * requests and lets keys come up on timers, so both must run on one clock
 * for their orderings to mean anything. A test moves that clock; every
 * timer fires at its own moment, in order, including timers set by timers
 * that fire on the way.
 *
 * It also holds the seeded random numbers the model-based tests draw from,
 * so that a test that varies timings is the same test on every run.
 *
 * This is internal test infrastructure for `@liquideck/stream-deck-app`.
 */

import { SWITCH_DELAY_MS, type PageRequest, type Timer } from "../src/index.js";

/**
 * A wall clock and its timers, moved only by the test.
 */
export interface FakeTime {
  /** The wall clock, in milliseconds since the epoch. */
  readonly now: () => number;
  /** Elapsed time and scheduled callbacks, advanced together by this fixture. */
  readonly timer: Timer;
  /** How many timers are set and not yet fired or cancelled. */
  readonly pending: () => number;
  /** Advance by a finite, nonnegative `ms`, firing due timers in order without undoing a nested advance. */
  advance(ms: number): void;
  /** Fire whatever is due now. */
  flush(): void;
}

/** The moment every fake clock starts at: a fixed date, so no test depends on when it runs. */
export const FAKE_TIME_START = new Date("2026-11-02T10:40:00.000Z").getTime();

/**
 * Make a clock that starts at {@link FAKE_TIME_START} and moves only when told.
 *
 * Timers due at the same moment fire in the order they were set.
 *
 * @returns The clock.
 */
export function fakeTime(): FakeTime {
  let now = FAKE_TIME_START;
  let order = 0;
  const timers: { at: number; order: number; fire: () => void }[] = [];

  const advance = (ms: number): void => {
    if (!Number.isFinite(ms) || ms < 0) throw new RangeError("Clock advances must be finite and nonnegative.");
    const target = now + ms;
    for (;;) {
      const next = timers.filter((timer) => timer.at <= target).sort((a, b) => a.at - b.at || a.order - b.order)[0];
      if (next === undefined) break;
      now = Math.max(now, next.at);
      timers.splice(timers.indexOf(next), 1);
      next.fire();
    }
    // A callback may have driven farther than this caller originally asked.
    now = Math.max(now, target);
  };

  const timer: Timer = {
    elapsed: () => now,
    schedule(fire, ms) {
      order += 1;
      const waiting = { at: now + ms, order, fire };
      timers.push(waiting);
      return () => {
        const index = timers.indexOf(waiting);
        if (index !== -1) timers.splice(index, 1);
      };
    },
  };
  return {
    now: timer.elapsed,
    timer,
    pending: () => timers.length,
    advance,
    flush() {
      advance(0);
    },
  };
}

/**
 * A native-host test double with whole-millisecond time and Node's timeout rounding: fractional
 * delays truncate and delays below one millisecond wait one millisecond.
 * This deliberately permits the native host's early arrivals rather than
 * the precise due-time guarantee of the ordinary hand-driven fixture.
 *
 * @returns A hand-driven clock whose elapsed time and timers use whole milliseconds.
 * @internal
 */
export function nodeTime(): FakeTime {
  const time = fakeTime();
  return {
    ...time,
    timer: { ...time.timer, schedule: (fire, ms) => time.timer.schedule(fire, Math.max(1, Math.trunc(ms))) },
    advance: (ms) => { time.advance(Math.trunc(ms)); },
  };
}

/**
 * An adversarial native-host test double whose callbacks observe a wall clock before the
 * requested target when the minimum delay permits it. Frame
 * scheduling must retain its armed grid line across that early callback.
 *
 * @param earlyBy - Milliseconds by which callbacks precede their requested target.
 * @returns A whole-millisecond clock with early timeout observations.
 * @internal
 */
export function earlyNodeTime(earlyBy: number): FakeTime {
  const time = nodeTime();
  return { ...time, timer: { ...time.timer, schedule: (fire, ms) => time.timer.schedule(fire, Math.max(1, Math.trunc(ms) - earlyBy)) } };
}

/**
 * A seeded source of random numbers in [0, 1): the same seed gives the same
 * sequence on every run (mulberry32).
 *
 * @param seed - Any 32-bit integer.
 * @returns The next number, each time it is called.
 */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A whole number drawn evenly from `min` to `max`, both included.
 *
 * @param random - The source, from {@link seededRandom}.
 * @param min - The smallest number it may draw.
 * @param max - The largest number it may draw.
 * @returns The number.
 */
export function between(random: () => number, min: number, max: number): number {
  return min + Math.floor(random() * (max - min + 1));
}

/**
 * Switch delays drawn from a seed: each request gets a whole number of ms
 * within `SWITCH_DELAY_MS`, the same sequence on every run.
 *
 * @param random - The source, from {@link seededRandom}.
 * @returns A `switchDelayMs` for the emulation's test settings.
 */
export function seededSwitchDelays(random: () => number): (request: PageRequest) => number {
  return () => between(random, SWITCH_DELAY_MS.shortest, SWITCH_DELAY_MS.longest);
}
