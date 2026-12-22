/**
 * Test control over the shell's bounded waits.
 *
 * The shell guards its worker and app exchanges with ordinary timers of fixed
 * length. Tests that need one of those waits to run out hold it back from its
 * real expiry and deliver it at the point the behaviour is reached, so the
 * outcome never depends on how long a busy machine takes to elapse the
 * duration.
 */
import { vi } from "vitest";

/**
 * Take ownership of every timer of exactly `duration` milliseconds scheduled
 * from now on. A delivered wait runs its native callback unchanged. The spies
 * are removed by a function pushed onto `cleanup`, which the caller runs after
 * each test.
 */
export function ownDeadlines(duration: number, cleanup: (() => Promise<unknown>)[]) {
  const native = globalThis.setTimeout;
  const nativeClear = globalThis.clearTimeout;
  const held = new Map<ReturnType<typeof setTimeout>, () => void>();
  const setSpy = vi.spyOn(globalThis, "setTimeout").mockImplementation((fire, ms, ...args) => {
    if (ms !== duration) return native(fire, ms, ...args);
    // Parked on a far-future real timer, so only delivery ends the wait.
    const timer = native(() => undefined, 2 ** 31 - 1);
    held.set(timer, () => { fire(...args); });
    return timer;
  });
  const clearSpy = vi.spyOn(globalThis, "clearTimeout").mockImplementation(timer => {
    if (typeof timer === "object") held.delete(timer);
    nativeClear(timer);
  });
  cleanup.push(() => {
    for (const timer of held.keys()) nativeClear(timer);
    setSpy.mockRestore();
    clearSpy.mockRestore();
    return Promise.resolve();
  });
  return {
    /** Waits scheduled and neither delivered nor cancelled. */
    pending: (): number => held.size,
    /** Expire every pending wait now. */
    expire: (): void => {
      for (const [timer, fire] of [...held]) { held.delete(timer); nativeClear(timer); fire(); }
    },
  };
}
