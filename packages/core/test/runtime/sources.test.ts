/**
 * Sources through the world port. A polled source is fetched when the deck
 * mounts if any control on any page reads it (architecture review, finding
 * 5), then on its cadence from each answer; the live world fetches through
 * the polled client, so data outside the shape (a value outside a `oneOf`
 * included) is a failed refresh, and the deck reads the source as stale with
 * its last data. A feed follows the pass's answer to open question
 * 5: `undefined` before it first connects, `[]` once connected, the last
 * `keep` events stamped with `at` (the beat the clock is in) and `seq`,
 * stale while not connected, and connected again after 1 s, doubling to
 * 60 s while it fails.
 *
 * @see docs/research/paradigm-simplification.md, section 3, question 5
 */
import { noSecrets } from "../../src/index.js";
import { describe, expect, it } from "vitest";

import { STREAM_DECK_PLUS_XL, at, defineDeck, defineFeed, defineKeptSource, defineSource, key, liveWorld, mountDeck, oneOf, page, state, type Reading, type View, type World } from "../../src/index.js";
import { DEFAULT_CADENCE_MS } from "../../src/source-client.js";
import { MONDAY, flush, label, later, oneKey, onePage, recordingWorld, storeWith, tap } from "./helpers.js";

/** A key that shows a reading: its value as JSON and whether it is stale. */
const reading = (read: (view: View) => Reading<unknown>) =>
  key({ read, show: ({ value, stale }) => label(`${value === undefined ? "undefined" : JSON.stringify(value)}${stale ? " stale" : ""}`) });

const liveDeck = (control: Parameters<typeof oneKey>[0], secrets: Readonly<Record<string, string>> = {}) => {
  const store = storeWith(secrets);
  return mountDeck(oneKey(control), {  at: MONDAY, world: liveWorld({ secrets: store }), log: () => undefined });
};

describe("nested oneOf list fields", () => {
  /** The same field name can introduce a list, while a string choice retains its enum meaning. */
  const shape = { choice: { oneOf: [{ label: "string" }] }, mode: oneOf("on", "off") } as const;
  /** One report in the data type inferred from the shared shape. */
  const data = { choice: { oneOf: [{ label: "example" }] }, mode: "on" } as const;

  it("accepts the kept source's initial data", async () => {
    const source = defineKeptSource({ name: "ListRecord", shape, initial: data });
    const running = liveDeck(reading((view) => view.data(source)));
    await flush();
    expect(running.read(source).value).toEqual(data);
  });

  it("accepts a null-prototype dictionary as the list item shape", async () => {
    const item = { label: "string" } as const;
    Object.setPrototypeOf(item, null);
    const initial = { choice: { oneOf: [{ label: "example" }] } };
    const source = defineKeptSource({ name: "DictionaryList", shape: { choice: { oneOf: [item] } }, initial });
    const running = liveDeck(reading((view) => view.data(source)));
    try {
      await flush();
      expect(running.read(source).value).toEqual(initial);
    } finally {
      running.stop();
    }
  });

  it("keeps the list and its sibling field in a nested record", async () => {
    const initial = { choice: { oneOf: [{ label: "example" }], enabled: true } };
    const source = defineKeptSource({
      name: "ListWithSibling",
      shape: { choice: { oneOf: [{ label: "string" }], enabled: "boolean" } },
      initial,
    });
    const running = liveDeck(reading((view) => view.data(source)));
    try {
      await flush();
      expect(running.read(source).value).toEqual(initial);
    } finally {
      running.stop();
    }
  });

  it("delivers a polled source's report", async () => {
    const source = defineSource({ name: "ListRecord", shape, fetch: () => Promise.resolve(data) });
    const running = liveDeck(reading((view) => view.data(source)));
    await flush();
    expect(running.read(source).value).toEqual(data);
  });

  it("delivers a feed's stamped event", async () => {
    const source = defineFeed({
      name: "ListRecord",
      shape,
      keep: 1,
      connect: ({ emit, signal }) => {
        emit(data);
        return new Promise((resolve) => {
          signal.addEventListener("abort", () => { resolve(); }, { once: true });
        });
      },
    });
    const running = liveDeck(reading((view) => view.data(source)));
    try {
      await flush();
      expect(running.read(source).value).toEqual([{ ...data, at: MONDAY, seq: 1 }]);
    } finally {
      running.stop();
    }
  });
});

describe("legacy array-valued oneOf declarations", () => {
  /** A sparse choice array with a missing first slot and a string in the second. */
  const sparseChoices = new Array<unknown>(2);
  sparseChoices[1] = "on";

  it.each([
    { case: "a number", choices: [42] },
    { case: "a date", choices: [new Date(0)] },
    { case: "two records", choices: [{ label: "string" }, {}] },
    { case: "a record beside a string", choices: [{ label: "string" }, "on"] },
    { case: "a hole beside a string", choices: sparseChoices },
    { case: "an empty array", choices: [] },
  ])("refuses record data for $case", ({ choices }) => {
    expect(() => defineKeptSource({
      name: "UntypedChoices",
      // @ts-expect-error These malformed declarations can reach core from JavaScript.
      shape: { choice: { oneOf: choices } },
      initial: { choice: { oneOf: [] } },
    })).toThrow(/\$\.choice: expected a string/);
  });
});

describe("a polled source", () => {
  it("has no value while the first fetch is pending, becomes stale if it fails, and clears stale on its first report", async () => {
    let rejectFirst: (error: Error) => void = () => undefined;
    let first = true;
    const source = defineSource({
      name: "first report",
      cadenceMs: 1_000,
      shape: { n: "integer" },
      fetch: () => {
        if (!first) return Promise.resolve({ n: 1 });
        first = false;
        return new Promise<{ n: number }>((_resolve, reject) => { rejectFirst = reject; });
      },
    });
    const running = liveDeck(reading((view) => view.data(source)));
    await flush();
    expect(running.key(0, 0).texts).toEqual(["undefined"]);
    rejectFirst(new Error("source unavailable"));
    await flush();
    expect(running.key(0, 0).texts).toEqual(["undefined stale"]);
    running.advanceTo(later(1_000));
    await flush();
    expect(running.key(0, 0).texts).toEqual(['{"n":1}']);
  });

  it("is fetched when the deck mounts, then on its cadence, with its secrets", async () => {
    const asked: string[] = [];
    let count = 0;
    const counter = defineSource({
      name: "counter",
      cadenceMs: 5_000,
      secrets: ["token"],
      shape: { n: "integer" },
      fetch: ({ secrets }) => {
        asked.push(secrets.token);
        count += 1;
        return Promise.resolve({ n: count });
      },
    });
    const running = liveDeck(reading((view) => view.data(counter)), { token: "sentinel-for-the-test" });
    await flush();
    expect(running.key(0, 0).texts).toEqual(['{"n":1}']);
    running.advanceTo(later(4_999));
    await flush();
    expect(running.key(0, 0).texts).toEqual(['{"n":1}']);
    running.advanceTo(later(5_000));
    await flush();
    expect(running.key(0, 0).texts).toEqual(['{"n":2}']);
    expect(asked).toEqual(["sentinel-for-the-test", "sentinel-for-the-test"]);
  });

  it("is fetched from the start when only a key on a page not shown reads it", () => {
    const recording = recordingWorld();
    const tasks = defineSource({ name: "tasks", shape: { n: "integer" }, fetch: () => Promise.resolve({ n: 0 }) });
    const away = key({ read: (view) => view.data(tasks), show: () => null });
    mountDeck(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", []), page("away", [at(0, 0, away)])] }), {  at: MONDAY, world: recording.world });
    expect(recording.fetched).toEqual([tasks]);
  });

  it("is next due one cadence after the answer, not the ask, so a slow fetch is never doubled", async () => {
    let answer: (data: { n: number }) => void = () => undefined;
    const slow = defineSource({ name: "slow", cadenceMs: 1_000, shape: { n: "integer" }, fetch: () => Promise.resolve({ n: 0 }) });
    let fetches = 0;
    const world: World = {
      ...recordingWorld().world,
      fetch: () => {
        fetches += 1;
        return new Promise((resolve) => { answer = resolve; });
      },
    };
    const running = mountDeck(oneKey(reading((view) => view.data(slow))), {  at: MONDAY, world });
    running.advanceTo(later(3_000));
    expect(fetches).toBe(1);
    expect(running.nextDue()).toBeUndefined();
    answer({ n: 1 });
    await flush();
    expect(running.nextDue()).toEqual(later(4_000));
  });

  it("is stale with its last data when a refresh delivers a value outside a oneOf", async () => {
    let state = "on";
    const lamp = defineSource({ name: "lamp", cadenceMs: 1_000, shape: { state: oneOf("on", "off") }, fetch: () => Promise.resolve({ state } as { state: "on" | "off" }) });
    const running = liveDeck(reading((view) => view.data(lamp)));
    await flush();
    state = "dimmed";
    running.advanceTo(later(1_000));
    await flush();
    expect(running.key(0, 0).texts).toEqual(['{"state":"on"} stale']);
  });

  it("tells the surface the deck changed when an answer arrives", async () => {
    let changed = 0;
    const counter = defineSource({ name: "counter", shape: { n: "integer" }, fetch: () => Promise.resolve({ n: 1 }) });
    mountDeck(oneKey(reading((view) => view.data(counter))), {  at: MONDAY, world: liveWorld({ secrets: noSecrets }), changed: () => { changed += 1; } });
    expect(changed).toBe(0);
    await flush();
    expect(changed).toBe(1);
  });
});

describe("when a polled source is next fetched", () => {
  /** A source fetched every five seconds. */
  const lamp = defineSource({ name: "lamp", cadenceMs: 5_000, shape: { on: "boolean" }, fetch: () => Promise.resolve({ on: true }) });
  /** A source that names no cadence, so the deck's default applies. */
  const counts = defineSource({ name: "counts", shape: { n: "integer" }, fetch: () => Promise.resolve({ n: 0 }) });

  it("is one cadence after the last fetch answered, the source's own or the default", async () => {
    const recording = recordingWorld();
    const running = mountDeck(onePage(at(0, 0, reading((view) => view.data(lamp))), at(0, 1, reading((view) => view.data(counts)))), {  at: MONDAY, world: recording.world });
    running.advanceTo(later(2_000));
    recording.answer(lamp, { on: true });
    recording.answer(counts, { n: 1 });
    await flush();
    expect(running.nextFetch(lamp)).toEqual(later(7_000));
    expect(running.nextFetch(counts)).toEqual(later(2_000 + DEFAULT_CADENCE_MS));
  });

  it("is the moment the deck fetches it, so advancing there fetches it", async () => {
    const recording = recordingWorld();
    const running = mountDeck(oneKey(reading((view) => view.data(lamp))), {  at: MONDAY, world: recording.world });
    recording.answer(lamp, { on: true });
    await flush();
    const next = running.nextFetch(lamp);
    expect(next).toBeDefined();
    if (next === undefined) return;
    running.advanceTo(new Date(next.getTime() - 1));
    expect(recording.fetched).toEqual([lamp]);
    running.advanceTo(next);
    expect(recording.fetched).toEqual([lamp, lamp]);
  });

  it("is undefined while a fetch is in flight, for a source the deck has not read, for a feed, and after stop", async () => {
    const recording = recordingWorld();
    const pushed = defineFeed({ name: "pushed", keep: 1, shape: { n: "integer" }, connect: () => Promise.resolve() });
    const running = mountDeck(onePage(at(0, 0, reading((view) => view.data(lamp))), at(0, 1, reading((view) => view.data(pushed)))), {  at: MONDAY, world: recording.world });
    await flush();
    expect(running.nextFetch(lamp)).toBeUndefined();
    expect(running.nextFetch(counts)).toBeUndefined();
    expect(running.nextFetch(pushed)).toBeUndefined();
    recording.answer(lamp, { on: true });
    await flush();
    expect(running.nextFetch(lamp)).toEqual(later(5_000));
    running.stop();
    expect(running.nextFetch(lamp)).toBeUndefined();
  });

  it("is the clock itself from the read that starts a source until the caller next awaits, when its first fetch goes out on its own", async () => {
    const recording = recordingWorld();
    const running = mountDeck(oneKey(reading((view) => view.data(lamp))), {  at: MONDAY, world: recording.world });
    running.advanceTo(later(1_500));
    running.read(counts);
    const next = running.nextFetch(counts);
    expect(next).toEqual(later(1_500));
    // That moment is not after the clock, so moving there does nothing.
    if (next !== undefined) running.advanceTo(next);
    expect(recording.fetched).toEqual([lamp]);
    await flush();
    expect(recording.fetched).toEqual([lamp, counts]);
    expect(running.nextFetch(counts)).toBeUndefined();
  });

  it("is exact, not on the beat: one cadence after where the clock stood when the fetch failed", async () => {
    const recording = recordingWorld();
    const dueWhenRead: (Date | undefined)[] = [];
    const failure = Object.defineProperty(new Error(), "message", {
      get: () => {
        dueWhenRead.push(running.nextFetch(lamp));
        return "the lamp is unplugged";
      },
    });
    const failing: World = { ...recording.world, fetch: () => Promise.reject(failure) };
    const running = mountDeck(oneKey(reading((view) => view.data(lamp))), {  at: MONDAY, world: failing, log: () => undefined });
    await flush();
    running.advanceTo(later(5_000));
    running.advanceTo(later(5_001));
    await flush();
    expect(running.nextFetch(lamp)).toEqual(later(10_001));
    expect(dueWhenRead).toEqual([later(5_000), later(10_001)]);
  });

  it("is undefined while any fetch of the source is open: a replug's fetch replaces the one in flight, whose later answer schedules nothing", async () => {
    const answers: ((data: { on: boolean }) => void)[] = [];
    const world: World = { ...recordingWorld().world, fetch: () => new Promise((resolve) => { answers.push(resolve); }) };
    const running = mountDeck(oneKey(reading((view) => view.data(lamp))), {  at: MONDAY, world });
    await flush();
    expect(answers).toHaveLength(1);
    running.replugged();
    await flush();
    // A replug fetches again at once, so that a fetch hung on the old connection cannot end polling.
    expect(answers).toHaveLength(2);

    // The fetch the replug replaced answers while its replacement is still out.
    const dueWhenRead: (Date | undefined)[] = [];
    const answer = (on: boolean) => ({
      get on() {
        dueWhenRead.push(running.nextFetch(lamp));
        return on;
      },
    });
    answers[0]?.(answer(false));
    await flush();
    expect(dueWhenRead).toEqual([]);
    expect(running.nextFetch(lamp)).toBeUndefined();
    running.advanceTo(later(5_000));
    await flush();
    expect(answers).toHaveLength(2);

    // The replacement answers: now none is open, and the next fetch is a cadence away.
    answers[1]?.(answer(true));
    await flush();
    expect(dueWhenRead).toEqual([later(10_000)]);
    expect(running.nextFetch(lamp)).toEqual(later(10_000));
    running.advanceTo(later(10_000));
    await flush();
    expect(answers).toHaveLength(3);
  });

  it("does not mark the source stale or schedule when a fetch a replug replaced rejects while its replacement is open", async () => {
    const calls: { resolve: (data: { on: boolean }) => void; reject: (error: Error) => void }[] = [];
    const world: World = { ...recordingWorld().world, fetch: () => new Promise((resolve, reject) => { calls.push({ resolve, reject }); }) };
    const running = mountDeck(oneKey(reading((view) => view.data(lamp))), {  at: MONDAY, world });
    await flush();
    running.replugged();
    await flush();
    expect(calls).toHaveLength(2);

    const reads: string[] = [];
    calls[0]?.reject(Object.defineProperty(new Error(), "message", {
      get: () => { reads.push("message"); return "connection lost"; },
    }));
    await flush();
    expect(reads).toEqual([]);
    expect(running.nextFetch(lamp)).toBeUndefined();
    expect(running.key(0, 0).texts).toEqual(["undefined"]);
    running.advanceTo(later(5_000));
    await flush();
    expect(calls).toHaveLength(2);

    calls[1]?.resolve({ on: true });
    await flush();
    expect(running.nextFetch(lamp)).toEqual(later(10_000));
    expect(running.key(0, 0).texts).toEqual(['{"on":true}']);
  });

  it("counts only the newest fetch when a replug happens while its replacement is itself still out", async () => {
    const answers: ((data: { on: boolean }) => void)[] = [];
    const world: World = { ...recordingWorld().world, fetch: () => new Promise((resolve) => { answers.push(resolve); }) };
    const running = mountDeck(oneKey(reading((view) => view.data(lamp))), {  at: MONDAY, world });
    await flush();
    running.replugged();
    await flush();
    running.replugged();
    await flush();
    expect(answers).toHaveLength(3);

    answers[0]?.({ on: false });
    answers[1]?.({ on: false });
    await flush();
    expect(running.nextFetch(lamp)).toBeUndefined();
    expect(running.key(0, 0).texts).toEqual(["undefined"]);

    answers[2]?.({ on: true });
    await flush();
    expect(running.nextFetch(lamp)).toEqual(later(5_000));
    expect(running.key(0, 0).texts).toEqual(['{"on":true}']);
  });

  it("schedules nothing and changes nothing when the deck stops with two fetches of a source open", async () => {
    const answers: ((data: { on: boolean }) => void)[] = [];
    const world: World = { ...recordingWorld().world, fetch: () => new Promise((resolve) => { answers.push(resolve); }) };
    const running = mountDeck(oneKey(reading((view) => view.data(lamp))), {  at: MONDAY, world });
    await flush();
    running.replugged();
    await flush();
    expect(answers).toHaveLength(2);

    running.stop();
    answers[0]?.({ on: false });
    answers[1]?.({ on: true });
    await flush();
    expect(running.nextFetch(lamp)).toBeUndefined();
    expect(running.key(0, 0).texts).toEqual(["undefined"]);
    running.advanceTo(later(20_000));
    await flush();
    expect(answers).toHaveLength(2);
  });

  it("agrees with nextDue after stop: no source's fetch, nor a feed's reconnection, is due once the deck stopped", async () => {
    const recording = recordingWorld();
    let connects = 0;
    // A connection that ends at once, so the deck has a reconnection due a second later.
    const world: World = { ...recording.world, connect: () => { connects += 1; return Promise.resolve(); } };
    const dropping = defineFeed({ name: "dropping", keep: 1, shape: { n: "integer" }, connect: () => Promise.resolve() });
    const running = mountDeck(onePage(at(0, 0, reading((view) => view.data(lamp))), at(0, 1, reading((view) => view.data(dropping)))), {  at: MONDAY, world, log: () => undefined });
    recording.answer(lamp, { on: true });
    await flush();
    expect(running.nextDue()).toEqual(later(1_000));

    running.stop();
    expect(running.nextFetch(lamp)).toBeUndefined();
    expect(running.nextDue()).toBeUndefined();
    running.advanceTo(later(60_000));
    await flush();
    expect(recording.fetched).toEqual([lamp]);
    expect(connects).toBe(1);
  });

  it("does not start a source the deck has not read", async () => {
    const recording = recordingWorld();
    const running = mountDeck(oneKey(reading((view) => view.data(lamp))), {  at: MONDAY, world: recording.world });
    running.nextFetch(counts);
    await flush();
    expect(recording.fetched).toEqual([lamp]);
  });
});

describe("a source first read after the deck mounted", () => {
  it("is fetched, or connected, once the read is over, without waiting for the clock to move", async () => {
    const recording = recordingWorld();
    const lateSource = defineSource({ name: "later", shape: { n: "integer" }, fetch: () => Promise.resolve({ n: 0 }) });
    const pushedLater = defineFeed({ name: "pushed later", keep: 1, shape: { text: "string" }, connect: () => Promise.resolve() });
    const reads = state({ initial: false, on: { start: () => true } });
    const control = key({
      read: (view) => (view.state(reads) ? [view.data(lateSource).value?.n, view.data(pushedLater).value?.length] : "idle"),
      show: (it) => label(JSON.stringify(it)),
      tap: reads.start(),
    });
    const running = mountDeck(oneKey(control), {  at: MONDAY, world: recording.world });
    expect(recording.fetched).toEqual([]);
    tap(running, 0, 0);
    expect(running.key(0, 0).texts).toEqual(["[null,null]"]);
    await flush();
    expect(recording.fetched).toEqual([lateSource]);
    expect(recording.connected.map(({ feed }) => feed)).toEqual([pushedLater]);
    recording.answer(lateSource, { n: 4 });
    await flush();
    expect(running.key(0, 0).texts).toEqual(["[4,0]"]);
  });
});

describe("a feed", () => {
  /** A deck reading a feed through a world whose connections the test drives: each is recorded with its emit, how to end it, and when it was asked for. */
  const pushed = () => {
    const connections: { emit: (event: unknown) => void; end: (error?: Error) => void; at: number }[] = [];
    const source = defineFeed({ name: "pushed", keep: 2, shape: { text: "string" }, connect: () => Promise.reject(new Error("the test's world connects")) });
    const control = reading((view) => view.data(source));
    let clock = () => 0;
    const world: World = {
      ...recordingWorld().world,
      connect: (_source, connection) =>
        new Promise<void>((resolve, reject) => {
          connections.push({
            emit: connection.emit,
            end: (error) => {
              if (error === undefined) resolve();
              else reject(error);
            },
            at: clock(),
          });
        }),
    };
    const running = mountDeck(oneKey(control), {  at: MONDAY, world, log: () => undefined });
    clock = () => running.clock.getTime() - MONDAY.getTime();
    return { running, connections, source };
  };

  it("is [] once connected, keeps the last events stamped with at and seq, and is stale while not connected", async () => {
    const { running, connections } = pushed();
    expect(running.key(0, 0).texts).toEqual(["[]"]);

    running.advanceTo(later(50));
    for (const text of ["a", "b", "c"]) connections[0]?.emit({ text });
    // Stamped with the beat the clock is in, 10:40:00.000, not one that has not come.
    const at = MONDAY.toISOString();
    expect(running.key(0, 0).texts).toEqual([JSON.stringify([{ text: "b", at, seq: 2 }, { text: "c", at, seq: 3 }])]);

    connections[0]?.end(new Error("watch failed"));
    await flush();
    expect(running.key(0, 0).texts[0]?.endsWith(" stale")).toBe(true);
    expect(running.key(0, 0).texts[0]).toContain('"seq":3');
  });

  it("connects again after 1 s, doubling while it fails, and back to 1 s after a connection that worked", async () => {
    const { running, connections } = pushed();
    for (let failed = 0; failed < 3; failed += 1) {
      connections.at(-1)?.end(new Error("refused"));
      await flush();
      running.advanceTo(later(60_000 * (failed + 1)));
    }
    connections.at(-1)?.emit({ text: "hello" });
    connections.at(-1)?.end();
    await flush();
    running.advanceTo(later(240_000));
    // Connected at 0; failed at 0 → 1 s; failed at 60 s → 2 s later; failed at 120 s → 4 s later; worked and ended at 180 s → 1 s later.
    expect(connections.map((each) => each.at)).toEqual([0, 1_000, 62_000, 124_000, 181_000]);
  });

  it("uses the outstanding delay when a quiet connection ends and resets the delay for the following retry", async () => {
    const { running, connections } = pushed();
    connections[0]?.end(new Error("refused"));
    await flush();
    running.advanceTo(later(1_000));

    connections[1]?.end();
    await flush();
    running.advanceTo(later(3_000));
    connections[2]?.end(new Error("refused"));
    await flush();
    running.advanceTo(later(4_000));
    expect(connections.map(each => each.at)).toEqual([0, 1_000, 3_000, 4_000]);
  });

  it("reconnects immediately on replug and retries that connection after one second if it fails", async () => {
    const { running, connections } = pushed();
    connections[0]?.end(new Error("refused"));
    await flush();
    running.advanceTo(later(250));
    running.replugged();
    connections[1]?.end(new Error("refused again"));
    await flush();
    running.advanceTo(later(1_250));
    expect(connections.map(each => each.at)).toEqual([0, 250, 1_250]);
  });

  it("drops an event outside its shape, keeping the rest", () => {
    const { running, connections } = pushed();
    connections[0]?.emit({ text: "kept" });
    connections[0]?.emit({ text: 7 });
    expect(running.key(0, 0).texts[0]).toContain('"seq":1');
    expect(running.key(0, 0).texts[0]).not.toContain("7");
  });

  it("is given its emit by the live world, with the source's secrets", async () => {
    const seen: string[] = [];
    const source = defineFeed({
      name: "pushed",
      keep: 5,
      secrets: ["token"],
      shape: { text: "string" },
      connect: ({ emit, secrets }) => {
        seen.push(secrets.token);
        emit({ text: "hello" });
        return new Promise(() => undefined);
      },
    });
    const running = liveDeck(reading((view) => view.data(source)), { token: "sentinel-for-the-test" });
    await flush();
    expect(seen).toEqual(["sentinel-for-the-test"]);
    expect(running.key(0, 0).texts[0]).toContain('"text":"hello"');
  });
});

describe("what the world answers", () => {
  it("counts a fetch answered with data outside the source's shape as failed: stale, keeping the last data, and logged", async () => {
    const recording = recordingWorld();
    const logged: string[] = [];
    const counter = defineSource({ name: "counter", shape: { n: "integer" }, fetch: () => Promise.resolve({ n: 0 }) });
    const running = mountDeck(oneKey(reading((view) => view.data(counter))), {  at: MONDAY, world: recording.world, log: (line) => logged.push(line) });
    recording.answer(counter, { n: 1 });
    await flush();
    expect(running.key(0, 0).texts).toEqual(['{"n":1}']);
    running.advanceTo(later(30_000));
    recording.answer(counter, { n: 2.5 });
    await flush();
    expect(running.key(0, 0).texts).toEqual(['{"n":1} stale']);
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatch(/^counter: fetched data outside its shape: /);
  });
});
