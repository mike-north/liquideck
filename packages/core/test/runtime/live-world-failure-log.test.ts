/**
 * Regression: `liveWorld` logged a polled source's failure on every fetch, on
 * top of the deck's once-per-reason log, so one repeated failure ("not wired")
 * wrote 841 `systemStats` lines in 28 minutes at a 2 s cadence
 * (`findings/08-device-checks.md`, the prioritised item about the log). With
 * the live world mounted, a source failing repeatedly for one reason is one
 * line, and its recovery is one more.
 */
import { noSecrets } from "../../src/index.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { defineSource, key, liveWorld, mountDeck, type View } from "../../src/index.js";
import { MONDAY, label, oneKey } from "./helpers.js";

describe("a live-world polled source failing repeatedly for one reason (841 systemStats lines in 28 minutes)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(MONDAY);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("logs the failure once and the recovery once, nothing per fetch", async () => {
    const cadenceMs = 2_000;
    let wired = false;
    let fetches = 0;
    const systemStats = defineSource({
      name: "systemStats",
      cadenceMs,
      shape: { n: "integer" },
      fetch: () => {
        fetches += 1;
        return wired ? Promise.resolve({ n: 1 }) : Promise.reject(new Error("not wired"));
      },
    });
    const logged: string[] = [];
    const running = mountDeck(oneKey(key({ read: (view: View) => view.data(systemStats), show: () => label("x") })), {
      at: MONDAY,
      world: liveWorld({ secrets: noSecrets }),
      log: (line) => logged.push(line),
    });

    let elapsed = 0;
    const poll = async () => {
      await vi.advanceTimersByTimeAsync(0);
      elapsed += cadenceMs;
      running.advanceTo(new Date(MONDAY.getTime() + elapsed));
      await vi.advanceTimersByTimeAsync(0);
    };
    for (let i = 0; i < 6; i += 1) await poll();
    expect(fetches).toBeGreaterThanOrEqual(5);

    wired = true;
    await poll();
    await poll();
    await poll();

    expect(logged).toEqual(["systemStats: not wired", "systemStats: recovered"]);
  });
});
