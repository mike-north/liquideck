/**
 * Actions: runs handed to the world with their group's secrets, `after` on
 * the deck clock, exclusive groups, chaining, and expected changes settled
 * by the pass's rule: laid over the data from the press until the first
 * report *fetched after* the run finished, and dropped at once if the run
 * fails or is superseded. A run is held only while it is open or lays an
 * expected change over the data (architecture review, finding 4).
 *
 * @see docs/research/paradigm-simplification.md, section 2, decisions 4 and 6, and section 3, question 8
 */
import { noSecrets } from "../../src/index.js";
import { describe, expect, it } from "vitest";

import { STREAM_DECK_PLUS_XL, across, action, defineActions, defineDeck, defineSource, key, liveWorld, mountDeck, page, type Do, type World } from "../../src/index.js";
import { heldRuns } from "../../src/runtime.js";
import { MONDAY, flush, label, later, oneKey, outcomes, recordingWorld, storeWith, tap, watching } from "./helpers.js";

/** Something a test resolves by hand: a run or a fetch that waits until the test says. */
interface Gate<T> {
  readonly promise: Promise<T>;
  readonly open: (value: T) => void;
  readonly shut: (reason: Error) => void;
}

function gate<T = void>(): Gate<T> {
  let open: (value: T) => void = () => undefined;
  let shut: (reason: Error) => void = () => undefined;
  const promise = new Promise<T>((resolve, reject) => {
    open = resolve;
    shut = reject;
  });
  return { promise, open, shut };
}

/** A key that fires `effect` on a tap. */
const firing = (effect: Do) => key({ show: () => label("go"), tap: effect });

/** One key firing `effect`, mounted on the live world with the given secrets, watched. */
const live = (effect: Do, secrets: Readonly<Record<string, string>> = {}) => {
  const store = storeWith(secrets);
  const watched = watching(liveWorld({ secrets: store }));
  const running = mountDeck(oneKey(firing(effect)), {  at: MONDAY, world: watched.world, log: () => undefined });
  return { running, watched };
};

describe("a run", () => {
  it("is given its group's secrets, read from the store", async () => {
    const seen: string[] = [];
    const { call } = defineActions({ secrets: ["apiKey"] }, { call: action((_: undefined, { secrets }) => { seen.push(secrets.apiKey); }) });
    const { running, watched } = live(call(), { apiKey: "sentinel-for-the-test" });
    tap(running, 0, 0);
    await flush();
    expect(seen).toEqual(["sentinel-for-the-test"]);
    expect(outcomes(watched)).toEqual(["call:worked"]);
  });

  it("fails without running when a secret its group declares is not stored, naming the secret", async () => {
    let ran = false;
    const { call } = defineActions({ secrets: ["apiKey"] }, { call: action(() => { ran = true; }) });
    const { running, watched } = live(call());
    tap(running, 0, 0);
    await flush();
    expect(ran).toBe(false);
    expect(watched.runs[0]).toMatchObject({ outcome: "failed", failure: 'call needs the secret "apiKey", which is not stored. Store apiKey first.' });
  });

  it("waits with after on the deck clock, snapped up to the beat, and exactly when asked", async () => {
    const { wait } = defineActions({
      wait: action(async (exactly: boolean, { after }) => {
        await after(1_010, { exact: exactly });
      }),
    });
    const snapped = live(wait(false));
    tap(snapped.running, 0, 0);
    await flush();
    snapped.running.advanceTo(later(1_124));
    await flush();
    expect(outcomes(snapped.watched)).toEqual(["wait:open"]);
    snapped.running.advanceTo(later(1_125));
    await flush();
    expect(outcomes(snapped.watched)).toEqual(["wait:worked"]);

    const exactly = live(wait(true));
    tap(exactly.running, 0, 0);
    await flush();
    exactly.running.advanceTo(later(1_009));
    await flush();
    expect(outcomes(exactly.watched)).toEqual(["wait:open"]);
    exactly.running.advanceTo(later(1_010));
    await flush();
    expect(outcomes(exactly.watched)).toEqual(["wait:worked"]);
  });

  it("is given a date in its payload as the Date the press made, and so is its expect (#133)", async () => {
    const until = new Date("2026-11-03T09:00");
    const ran: unknown[] = [];
    const expected: unknown[] = [];
    const snoozed = defineSource({ name: "snoozed", shape: { "until?": "date" }, fetch: () => Promise.resolve({ until: undefined }) });
    const { snooze } = defineActions({
      snooze: action(
        (payload: { readonly until: Date }) => {
          ran.push(payload.until);
        },
        {
          expect: (payload) => {
            expected.push(payload.until);
            return snoozed.patch(() => ({ until: payload.until }));
          },
        },
      ),
    });
    const { running, watched } = live(snooze({ until }));
    tap(running, 0, 0);
    await flush();
    expect(outcomes(watched)).toEqual(["snooze:worked"]);
    // The very object the press made: a Date at the same moment, never the string JSON would make of it.
    expect(ran).toEqual([until]);
    expect(ran[0]).toBeInstanceOf(Date);
    expect(expected).toEqual([until]);
    expect(expected[0]).toBeInstanceOf(Date);
  });

  it("performs what it resolves to next, in order", async () => {
    const order: string[] = [];
    const { second } = defineActions({ second: action(() => { order.push("second"); }) });
    const { first } = defineActions({ first: action(() => { order.push("first"); return second(); }) });
    const { running, watched } = live(first());
    tap(running, 0, 0);
    await flush();
    expect(order).toEqual(["first", "second"]);
    expect(outcomes(watched)).toEqual(["first:worked", "second:worked"]);
  });

  it("tells the surface the deck changed when it finishes, since no input of the surface's did that", async () => {
    let changed = 0;
    const { call } = defineActions({ call: action(() => undefined) });
    const running = mountDeck(oneKey(firing(call())), {  at: MONDAY, world: liveWorld({ secrets: noSecrets }), changed: () => { changed += 1; } });
    tap(running, 0, 0);
    expect(changed).toBe(0);
    await flush();
    expect(changed).toBe(1);
  });
});

describe("an exclusive group", () => {
  it("aborts the group's open run when another of its actions runs, so the first never chains", async () => {
    const chimed: string[] = [];
    const { chime } = defineActions({ chime: action(() => { chimed.push("chime"); }) });
    const { start, pause } = defineActions(
      { exclusive: true },
      {
        start: action(async (_: undefined, { after }) => {
          await after(60_000);
          return chime();
        }),
        pause: action(() => undefined),
      },
    );
    const watched = watching(liveWorld({ secrets: noSecrets }));
    const running = mountDeck(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [across(0, 0, [firing(start()), firing(pause())])])] }), {
      at: MONDAY,
      world: watched.world,
      log: () => undefined,
    });
    tap(running, 0, 0);
    await flush();
    running.advanceTo(later(1_000));
    tap(running, 0, 1);
    await flush();
    running.advanceTo(later(120_000));
    await flush();
    expect(chimed).toEqual([]);
    expect(outcomes(watched)).toEqual(["start:superseded", "pause:worked"]);
  });

  it("leaves runs of another group alone", async () => {
    const { slow } = defineActions({ exclusive: true }, { slow: action(async (_: undefined, { after }) => { await after(5_000); }) });
    const { other } = defineActions({ exclusive: true }, { other: action(() => undefined) });
    const watched = watching(liveWorld({ secrets: noSecrets }));
    const running = mountDeck(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [across(0, 0, [firing(slow()), firing(other())])])] }), {
      at: MONDAY,
      world: watched.world,
      log: () => undefined,
    });
    tap(running, 0, 0);
    tap(running, 0, 1);
    await flush();
    running.advanceTo(later(5_000));
    await flush();
    expect(outcomes(watched)).toEqual(["slow:worked", "other:worked"]);
  });
});

describe("an expected change", () => {
  /** A light that reports `on`, fetched through a gate the test opens; and a toggle that expects the change. */
  const setup = () => {
    const fetches: Gate<{ on: boolean }>[] = [];
    const runs: Gate<void>[] = [];
    const logged: string[] = [];
    const light = defineSource({ name: "light", cadenceMs: 10_000, shape: { on: "boolean" }, fetch: () => Promise.reject(new Error("the test's world fetches")) });
    const { setOn } = defineActions({ setOn: action<boolean>(() => undefined, { expect: (on) => light.patch(() => ({ on })) }) });
    const world: World = {
      secrets: noSecrets,
      perform: () => {
        const next = gate();
        runs.push(next);
        return next.promise.then(() => undefined);
      },
      fetch: () => {
        const next = gate<{ on: boolean }>();
        fetches.push(next);
        return next.promise;
      },
      connect: () => new Promise(() => undefined),
      load: () => Promise.resolve(undefined),
      keep: () => Promise.resolve(),
    };
    const toggle = key({ read: (view) => view.data(light), show: ({ value, expected }) => label(`${String(value?.on)}${expected ? " expected" : ""}`), tap: setOn(true) });
    const running = mountDeck(oneKey(toggle), {  at: MONDAY, world, log: (line) => { logged.push(line); } });
    return { running, fetches, runs, logged };
  };

  it("shows at once, holds through a report fetched before the run finished, and drops at the first fetched after", async () => {
    const { running, fetches, runs } = setup();
    fetches[0]?.open({ on: false });
    await flush();
    expect(running.key(0, 0).texts).toEqual(["false"]);

    tap(running, 0, 0);
    expect(running.key(0, 0).texts).toEqual(["true expected"]);

    // A poll starts while the write is in flight, and the world has not caught up when it answers.
    running.advanceTo(later(10_000));
    expect(fetches).toHaveLength(2);
    runs[0]?.open();
    await flush();
    fetches[1]?.open({ on: false });
    await flush();
    expect(running.key(0, 0).texts).toEqual(["true expected"]);

    // The next poll starts after the run finished: its report replaces the expected change.
    running.advanceTo(later(20_000));
    fetches[2]?.open({ on: true });
    await flush();
    expect(running.key(0, 0).texts).toEqual(["true"]);
  });

  it("drops at once when the run fails, and logs the failure", async () => {
    const { running, fetches, runs, logged } = setup();
    fetches[0]?.open({ on: false });
    await flush();
    tap(running, 0, 0);
    runs[0]?.shut(new Error("device busy"));
    await flush();
    expect(running.key(0, 0).texts).toEqual(["false"]);
    expect(logged).toEqual(["setOn failed: device busy"]);
  });

  it("lays several changes on one source in the order they were pressed", async () => {
    const counter = defineSource({ name: "counter", shape: { n: "integer" }, fetch: () => Promise.resolve({ n: 0 }) });
    const { add, double } = defineActions({
      add: action<undefined>(() => undefined, { expect: () => counter.patch(({ n }) => ({ n: n + 1 })) }),
      double: action<undefined>(() => undefined, { expect: () => counter.patch(({ n }) => ({ n: n * 2 })) }),
    });
    const shows = key({ read: (view) => view.data(counter).value?.n, show: (n) => label(String(n)), tap: [add(), double(), add()] });
    const recording = recordingWorld();
    const running = mountDeck(oneKey(shows), {  at: MONDAY, world: recording.world });
    recording.answer(counter, { n: 3 });
    await flush();
    tap(running, 0, 0);
    // ((3 + 1) × 2) + 1
    expect(running.key(0, 0).texts).toEqual(["9"]);
  });
});

describe("what the deck holds of its runs", () => {
  it("lets a run go once it worked and no expected change of its is laid over the data, so a deck pressed all day holds nothing", async () => {
    const recording = recordingWorld();
    const { ping } = defineActions({ ping: action(() => undefined) });
    const running = mountDeck(oneKey(firing(ping())), {  at: MONDAY, world: recording.world });
    for (let presses = 0; presses < 1_000; presses += 1) tap(running, 0, 0);
    expect(heldRuns(running)).toBe(1_000);
    for (const run of recording.runs) run.work();
    await flush();
    expect(heldRuns(running)).toBe(0);
  });

  it("holds a worked run while its expected change is still laid over the data, and lets it go with the change", async () => {
    const recording = recordingWorld();
    const light = defineSource({ name: "light", shape: { on: "boolean" }, fetch: () => Promise.resolve({ on: false }) });
    const { setOn } = defineActions({ setOn: action<boolean>(() => undefined, { expect: (on) => light.patch(() => ({ on })) }) });
    const running = mountDeck(oneKey(key({ read: (view) => view.data(light), show: () => null, tap: setOn(true) })), {  at: MONDAY, world: recording.world });
    recording.answer(light, { on: false });
    await flush();
    tap(running, 0, 0);
    recording.runs[0]?.work();
    await flush();
    expect(heldRuns(running)).toBe(1);
    // The next fetch, started after the run worked, takes the change off.
    running.advanceTo(later(30_000));
    recording.answer(light, { on: true });
    await flush();
    expect(heldRuns(running)).toBe(0);
  });
});
