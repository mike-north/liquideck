/**
 * Regression (#122): a source whose secret is missing left its key showing
 * `…`, and the sentence saying how to store the secret reached only the
 * plugin's log. With the live world mounted, a source or feed refused for a
 * missing secret reads stale with that secret's name and the store's
 * sentence on its reading, so a key can say which secret is missing. The
 * reading carries a name and a sentence, never a failure's message, so no
 * key can show a secret's value; and once the secret is stored the next
 * fetch clears it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { defineFeed, defineSource, key, liveWorld, mountDeck, type MountedDeck, type Reading, type SecretStore, type Source, type View } from "../../src/index.js";
import { MONDAY, label, oneKey } from "./helpers.js";

/** A value no real secret looks like. */
const SENTINEL = "sentinel-6c1e-not-a-real-key";

/** A store the test writes to while the deck runs; it says how to store a secret in one fixed sentence. */
function writableStore(): { readonly store: SecretStore; readonly values: Record<string, string> } {
  const values: Record<string, string> = {};
  return { values, store: { read: (name) => Promise.resolve(values[name]), howToStore: (name) => `Run: pbpaste | liquideck-secrets set ${name}` } };
}

/** Mount a deck of one key that keeps the last reading of a source it reads. */
function mountReading(source: Source<unknown>, store: SecretStore): { readonly running: MountedDeck; readonly reading: () => Reading<unknown> } {
  let last: Reading<unknown> | undefined;
  const mountStore1 = store;
  const running = mountDeck(
    oneKey(
      key({
        read: (view: View) => view.data(source),
        show: (reading) => {
          last = reading;
          return label(reading.missingSecret === undefined ? "ok" : `store ${reading.missingSecret.name}`);
        },
      }),
    ),
    {  at: MONDAY, world: liveWorld({ secrets: mountStore1 }), log: () => undefined },
  );
  return {
    running,
    reading: () => {
      running.frame();
      if (last === undefined) throw new Error("The key was never drawn.");
      return last;
    },
  };
}

describe("a missing secret on a source's reading (#122)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(MONDAY);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("names the secret a polled source is missing, with how to store it, and clears it once the secret is stored", async () => {
    const { store, values } = writableStore();
    const tasks = defineSource({ name: "tasks", cadenceMs: 1_000, secrets: ["mactsApiKey"], shape: { n: "integer" }, fetch: () => Promise.resolve({ n: 3 }) });
    const { running, reading } = mountReading(tasks, store);
    running.frame();
    await vi.advanceTimersByTimeAsync(0);

    expect(reading()).toEqual({
      value: undefined,
      stale: true,
      expected: false,
      missingSecret: { name: "mactsApiKey", howToStore: "Run: pbpaste | liquideck-secrets set mactsApiKey" },
    });
    expect(running.key(0, 0).texts).toEqual(["store mactsApiKey"]);

    values["mactsApiKey"] = SENTINEL;
    running.advanceTo(new Date(MONDAY.getTime() + 1_000));
    await vi.advanceTimersByTimeAsync(0);

    expect(reading()).toEqual({ value: { n: 3 }, stale: false, expected: false, missingSecret: undefined });
    expect(running.key(0, 0).texts).toEqual(["ok"]);
    running.stop();
  });

  it("names the first missing secret in the order the source declares them, then the next once that one is stored", async () => {
    const { store, values } = writableStore();
    const tasks = defineSource({ name: "tasks", cadenceMs: 1_000, secrets: ["accountId", "mactsApiKey"], shape: { n: "integer" }, fetch: () => Promise.resolve({ n: 3 }) });
    const { running, reading } = mountReading(tasks, store);
    running.frame();
    await vi.advanceTimersByTimeAsync(0);
    expect(reading().missingSecret?.name).toBe("accountId");

    values["accountId"] = SENTINEL;
    running.advanceTo(new Date(MONDAY.getTime() + 1_000));
    await vi.advanceTimersByTimeAsync(0);
    expect(reading().missingSecret?.name).toBe("mactsApiKey");
    running.stop();
  });

  it("names the first missing secret a feed declares", async () => {
    const { store } = writableStore();
    const pushes = defineFeed({ name: "pushes", keep: 5, secrets: ["pushAccount", "pushApiKey"], shape: { title: "string" }, connect: () => new Promise(() => undefined) });
    const { running, reading } = mountReading(pushes, store);
    running.frame();
    await vi.advanceTimersByTimeAsync(0);
    expect(reading().missingSecret?.name).toBe("pushAccount");
    running.stop();
  });

  it("treats a secret stored empty as missing", async () => {
    const { store, values } = writableStore();
    values["mactsApiKey"] = "";
    const tasks = defineSource({ name: "tasks", secrets: ["mactsApiKey"], shape: { n: "integer" }, fetch: () => Promise.resolve({ n: 3 }) });
    const { running, reading } = mountReading(tasks, store);
    running.frame();
    await vi.advanceTimersByTimeAsync(0);

    expect(reading().missingSecret?.name).toBe("mactsApiKey");
    running.stop();
  });

  it("reports no missing secret for a source stale for another reason, and never the failure's message", async () => {
    const { store, values } = writableStore();
    values["mactsApiKey"] = SENTINEL;
    const tasks = defineSource({
      name: "tasks",
      secrets: ["mactsApiKey"],
      shape: { n: "integer" },
      fetch: ({ secrets }) => Promise.reject(new Error(`401 for key ${secrets.mactsApiKey}`)),
    });
    const { running, reading } = mountReading(tasks, store);
    running.frame();
    await vi.advanceTimersByTimeAsync(0);

    expect(reading()).toEqual({ value: undefined, stale: true, expected: false, missingSecret: undefined });
    expect(JSON.stringify(reading())).not.toContain(SENTINEL);
    running.stop();
  });

  it("names the secret a feed is missing while it cannot connect", async () => {
    const { store } = writableStore();
    const pushes = defineFeed({ name: "pushes", keep: 5, secrets: ["pushApiKey"], shape: { title: "string" }, connect: () => new Promise(() => undefined) });
    const { running, reading } = mountReading(pushes, store);
    running.frame();
    await vi.advanceTimersByTimeAsync(0);

    expect(reading()).toMatchObject({ stale: true, missingSecret: { name: "pushApiKey", howToStore: "Run: pbpaste | liquideck-secrets set pushApiKey" } });
    running.stop();
  });
});
