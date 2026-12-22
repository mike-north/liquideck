/** Replay completion observes a frame callback while using native elapsed time. */
import { expect, it, vi } from "vitest";

import { replayTimer } from "../../src/live/replay-timer.js";

it("keeps the worker's native millisecond clock and releases only the captured replay batch", () => {
  try {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    vi.setSystemTime(1800000000000);
    const events: string[] = [];
    const waiters = new Set<() => void>([() => { events.push("replayed"); }]);
    const timer = replayTimer(waiters, () => { events.push("scheduled"); });
    expect(timer.elapsed()).toBe(0);
    vi.advanceTimersByTime(20);
    expect(timer.elapsed()).toBe(20);
    vi.setSystemTime(Date.now() + 5000);
    expect(timer.elapsed()).toBe(20);
    timer.schedule(() => {
      events.push("drawn");
      waiters.add(() => { events.push("next replay"); });
    }, 10);
    expect(events).toEqual(["scheduled"]);
    vi.advanceTimersByTime(9);
    expect(events).toEqual(["scheduled"]);
    vi.advanceTimersByTime(1);
    expect(timer.elapsed()).toBe(30);
    expect(events).toEqual(["scheduled", "drawn", "replayed"]);
    expect(waiters.size).toBe(1);
    const cancel = timer.schedule(() => { events.push("cancelled draw"); }, 10);
    cancel();
    vi.advanceTimersByTime(10);
    expect(events).toEqual(["scheduled", "drawn", "replayed", "scheduled"]);
    expect(waiters.size).toBe(1);
  } finally { vi.restoreAllMocks(); vi.useRealTimers(); }
});
