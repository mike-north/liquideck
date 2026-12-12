/** A live poll's elapsed-time limit preserves the last usable reading and lets polling recover. */
import { getActiveResourcesInfo } from "node:process";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { defineSource, key, liveWorld, mountDeck, noSecrets, type Source, type World } from "../../src/index.js";
import { MONDAY, flush, label, later, oneKey } from "./helpers.js";

/** A mounted key exposes the reading and every notification the surface would receive. */
function mountCounter(source: Source<{ n: number }>, world = liveWorld({ secrets: noSecrets })) {
  const logged: string[] = [];
  const changed = vi.fn();
  const running = mountDeck(oneKey(key({
    read: view => view.data(source),
    show: ({ value, stale }) => label(`${String(value?.n ?? "empty")}${stale ? " stale" : ""}`),
  })), { at: MONDAY, world, log: line => logged.push(line), changed });
  return { running, logged, changed };
}

/** Only referenced native timers keep a Node host alive. */
function activeTimers(): number {
  return getActiveResourcesInfo().filter(resource => resource === "Timeout").length;
}

it.each(["direct", "delegated"])("keeps no Node host alive with a stalled %s live poll's deadline", async (kind) => {
  const before = activeTimers();
  const pending = Promise.withResolvers<{ n: number }>();
  const fetch = vi.fn(() => pending.promise);
  const source = defineSource({ name: "counter", shape: { n: "integer" }, fetch });
  const inner = liveWorld({ secrets: noSecrets });
  // A wrapper may rebuild the public fetch context from what it declares.
  const world: World = kind === "direct" ? inner : { ...inner, fetch: (each, context) => inner.fetch(each, { read: context.read }) };
  const { running } = mountCounter(source, world);
  try {
    await flush();
    expect(fetch).toHaveBeenCalledOnce();
    expect(activeTimers()).toBe(before);
    running.replugged();
    await flush();
    running.stop();
    expect(activeTimers()).toBe(before);
  } finally {
    running.stop();
    pending.resolve({ n: 0 });
  }
});

describe("the live world's polled fetch deadline", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(MONDAY);
  });
  afterEach(() => { vi.useRealTimers(); });

  it.each(["success", "failure", "schema diagnostic"])("retries after 60 seconds of elapsed time and ignores a late %s", async (outcome) => {
    const abandoned = Promise.withResolvers<{ n: number }>();
    const fetch = vi.fn(() => Promise.resolve({ n: 3 }))
      .mockResolvedValueOnce({ n: 1 })
      .mockImplementationOnce(() => abandoned.promise);
    const source = defineSource({ name: "counter", cadenceMs: 1_000, shape: { n: "integer" }, fetch });
    const { running, logged, changed } = mountCounter(source);
    try {
      await vi.advanceTimersByTimeAsync(0);
      expect(running.key(0, 0).texts).toEqual(["1"]);
      running.advanceTo(later(1_000));

      // A large deck-clock walk cannot spend any of the real-time budget.
      running.advanceTo(later(120_000));
      await vi.advanceTimersByTimeAsync(59_999);
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(running.key(0, 0).texts).toEqual(["1"]);
      expect(running.nextFetch(source)).toBeUndefined();
      expect(logged).toEqual([]);

      await vi.advanceTimersByTimeAsync(1);
      expect(running.key(0, 0).texts).toEqual(["1 stale"]);
      expect(logged).toEqual(["counter: fetch timed out after 60 seconds"]);
      expect(running.nextFetch(source)).toEqual(later(121_000));

      running.advanceTo(later(121_000));
      await vi.advanceTimersByTimeAsync(0);
      expect(fetch).toHaveBeenCalledTimes(3);
      expect(running.key(0, 0).texts).toEqual(["3"]);
      const notifications = changed.mock.calls.length;

      if (outcome === "failure") {
        abandoned.reject(new Error("late failure"));
      } else {
        abandoned.resolve({ n: outcome === "success" ? 2 : 2.5 });
      }
      await vi.advanceTimersByTimeAsync(0);

      expect(changed).toHaveBeenCalledTimes(notifications);
      expect(running.key(0, 0).texts).toEqual(["3"]);
      expect(running.nextFetch(source)).toEqual(later(122_000));
      expect(logged).toEqual(["counter: fetch timed out after 60 seconds", "counter: recovered"]);
    } finally {
      running.stop();
    }
  });

  it.each(["success", "failure"])("clears the timer after a prompt %s", async (outcome) => {
    const source = defineSource({ name: "counter", shape: { n: "integer" }, fetch: () =>
      outcome === "success" ? Promise.resolve({ n: 1 }) : Promise.reject(new Error("unavailable")),
    });
    const { running } = mountCounter(source);
    try {
      await vi.advanceTimersByTimeAsync(0);
      expect(running.key(0, 0).texts).toEqual([outcome === "success" ? "1" : "empty stale"]);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      running.stop();
    }
  });

  it("uses a secret read after expiry to redact later deck logs", async () => {
    const secretName = "timeoutFixtureToken";
    const oldValue = 'fixture-rotated"\\token';
    const escaped = JSON.stringify(oldValue).slice(1, -1);
    const abandoned = Promise.withResolvers<string>();
    const credentials = defineSource({
      name: "credentials", secrets: [secretName], cadenceMs: 180_000, shape: { n: "integer" },
      fetch: () => Promise.resolve({ n: 1 }),
    });
    const upstream = defineSource({
      name: "upstream", cadenceMs: 1_000, shape: { n: "integer" },
      fetch: vi.fn((): Promise<{ n: number }> => Promise.reject(new Error(`upstream echoed ${oldValue} and ${escaped}`))).mockResolvedValueOnce({ n: 1 }),
    });
    const store = {
      // Only the abandoned poll sees the old credential. The mount's own
      // log-protection reads always see the replacement.
      read: vi.fn((name: string): Promise<string | undefined> => Promise.resolve(name === secretName ? "fixture-current-token" : undefined))
        .mockImplementationOnce(() => abandoned.promise),
      howToStore: () => "fixture store",
    };
    const logged: string[] = [];
    const running = mountDeck(oneKey(key({
      read: view => [view.data(credentials), view.data(upstream)],
      show: () => null,
    })), { at: MONDAY, world: liveWorld({ secrets: store }), log: line => logged.push(line) });
    try {
      expect(store.read).toHaveBeenNthCalledWith(1, secretName);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(running.read(credentials).stale).toBe(true);
      expect(logged).toEqual(["credentials: fetch timed out after 60 seconds"]);

      abandoned.resolve(oldValue);
      await vi.advanceTimersByTimeAsync(0);
      running.advanceTo(later(1_000));
      await vi.advanceTimersByTimeAsync(0);

      expect(running.read(credentials).stale).toBe(true);
      expect(logged).toEqual([
        "credentials: fetch timed out after 60 seconds",
        // The recorded credential is the second value seen under this name.
        "upstream: upstream echoed [secret timeoutFixtureToken_] and [secret timeoutFixtureToken_]",
      ]);
    } finally {
      running.stop();
    }
  });
});
