/** Controlled host deadlines leave native worker/file I/O available to lifecycle tests. */
import { vi } from "vitest";

/** Native polling must not spend the host's deliberately frozen retirement budget. */
const nativeTimeout = setTimeout;
const nativeClear = clearTimeout;

/**
 * Freeze retirement, optionally including release/native-join cleanup bounds.
 * Callers restore mocks and real timers before disposing their shell. Date is
 * controlled too, so a report cannot change the remaining retirement budget.
 */
export function freezeRetirement(cleanupBounds = false): void {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  const timer = setTimeout;
  const clear = clearTimeout;
  vi.spyOn(globalThis, "setTimeout").mockImplementation((...args: Parameters<typeof setTimeout>) => (args[1] === 1_000 || (cleanupBounds && (args[1] === 2_000 || args[1] === 10_000))) ? timer(...args) : nativeTimeout(...args));
  vi.spyOn(globalThis, "clearTimeout").mockImplementation(handle => { clear(handle); nativeClear(handle); });
}
