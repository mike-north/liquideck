/** The shared native default exposes elapsed time and the host's timeout lifecycle. */
import { expect, it, vi } from "vitest";

import { nativeTimer } from "../src/index.js";

it.each(["elapsed", "schedule"] as const)("rejects replacement of nativeTimer.%s", (member) => {
  const original = nativeTimer[member];
  try {
    const replacement = () => { throw new Error("A consumer must not replace the shared timer"); };
    expect(Reflect.set(nativeTimer, member, replacement)).toBe(false);
    expect(nativeTimer[member]).toBe(original);
  } finally {
    // Restore a writable implementation too, so a failing regression cannot
    // redirect other tests that use the same default in this process.
    Reflect.set(nativeTimer, member, original);
  }
});

/** The public clock name identifies elapsed time rather than a wall moment. */
it("exposes elapsed milliseconds without a now member", () => {
  try {
    vi.useFakeTimers({ toFake: ["performance", "Date"] });
    expect(nativeTimer).not.toHaveProperty("now");
    expect(nativeTimer.elapsed()).toBe(0);
    vi.advanceTimersByTime(25);
    vi.setSystemTime(Date.now() - 300);
    expect(nativeTimer.elapsed()).toBe(25);
  } finally { vi.restoreAllMocks(); vi.useRealTimers(); }
});

/** The portable native timeout interval includes zero and the signed 32-bit upper bound. */
it.each([0, 1, 2_147_483_647])("accepts a delay of %i ms and fires once", (ms) => {
  try {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const observed: number[] = [];
    const start = nativeTimer.elapsed();
    const fire = vi.fn(() => { observed.push(nativeTimer.elapsed() - start); });
    const cancel = nativeTimer.schedule(fire, ms);
    expect(fire).not.toHaveBeenCalled();
    if (ms > 0) {
      vi.advanceTimersByTime(ms - 1);
      expect(fire).not.toHaveBeenCalled();
    }
    vi.advanceTimersByTime(1);
    expect(fire).toHaveBeenCalledTimes(1);
    expect(observed[0]).toBeGreaterThanOrEqual(ms);
    cancel();
    vi.advanceTimersByTime(1);
    expect(fire).toHaveBeenCalledTimes(1);
  } finally { vi.restoreAllMocks(); vi.useRealTimers(); }
});

/** Callers enforcing a deadline round upward because the host can discard a fraction. */
it("allows the native host to truncate fractional milliseconds", () => {
  try {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const observed: number[] = [];
    const fire = vi.fn(() => { observed.push(nativeTimer.elapsed()); });
    nativeTimer.schedule(fire, 2.75);
    vi.advanceTimersByTime(1);
    expect(fire).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(fire).toHaveBeenCalledTimes(1);
    expect(observed).toEqual([2]);
  } finally { vi.restoreAllMocks(); vi.useRealTimers(); }
});

/** Repeating cancellation cannot restore queued work or disturb another callback. */
it("cancels pending work repeatedly without affecting other work", () => {
  try {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const cancelled = vi.fn();
    const other = vi.fn();
    const cancel = nativeTimer.schedule(cancelled, 10);
    nativeTimer.schedule(other, 10);
    cancel(); cancel();
    vi.advanceTimersByTime(10);
    expect(cancelled).not.toHaveBeenCalled();
    expect(other).toHaveBeenCalledTimes(1);
  } finally { vi.restoreAllMocks(); vi.useRealTimers(); }
});

/** Once a callback has run, its cancellation handle has no further authority. */
it("leaves completed and pending callbacks alone when cancelled after firing", () => {
  try {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const completed = vi.fn();
    const other = vi.fn();
    const cancel = nativeTimer.schedule(completed, 1);
    vi.advanceTimersByTime(1);
    expect(completed).toHaveBeenCalledTimes(1);
    nativeTimer.schedule(other, 1);
    cancel(); cancel();
    vi.advanceTimersByTime(1);
    expect(completed).toHaveBeenCalledTimes(1);
    expect(other).toHaveBeenCalledTimes(1);
  } finally { vi.restoreAllMocks(); vi.useRealTimers(); }
});

/** The native adapter forwards unsupported values instead of turning them into an infinite wait or a range error. */
it.each([-1, Number.NaN, Number.POSITIVE_INFINITY, 2_147_483_648])("leaves an unsupported delay of %s to the native host", (ms) => {
  try {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const fire = vi.fn();
    nativeTimer.schedule(fire, ms);
    expect(fire).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(fire).toHaveBeenCalledTimes(1);
  } finally { vi.restoreAllMocks(); vi.useRealTimers(); }
});
