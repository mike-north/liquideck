/**
 * A surface counts unsettled action executions before retiring a deck. The
 * report must follow actual settlement, including after abort, without counting
 * retained expectations, source work or user resources left behind by a run.
 */
import { noSecrets } from "../../src/index.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { action, across, defineActions, defineFeed, defineSource, key, liveWorld, mountDeck, type Do, type Effects, type MountedDeck } from "../../src/index.js";
import { heldRuns } from "../../src/runtime.js";
import { MONDAY, flush, later, oneKey, onePage, tap } from "./helpers.js";

/** A real action or source operation whose settlement the test controls. */
function deferred<T = void>() {
  return Promise.withResolvers<T>();
}

/** Every mounted deck is stopped even when an assertion fails. */
const decks: MountedDeck[] = [];
afterEach(() => {
  for (const deck of decks.splice(0)) deck.stop();
  vi.useRealTimers();
});

/** Mount real actions on an empty secret store; tests supply all their work. */
function mount(...effects: readonly Do[]): MountedDeck {
  const deck = mountDeck(onePage(across(0, 0, effects.map((effect) => key({ show: () => null, tap: effect })))), {
    at: MONDAY,
    world: liveWorld({ secrets: noSecrets }),
    log: () => undefined,
  });
  decks.push(deck);
  return deck;
}

describe("a mounted deck's open runs", () => {
  it.each(["resolve", "reject"] as const)("counts a real outstanding action until it %ss", async (outcome) => {
    const work = deferred();
    const { write } = defineActions({ write: action(() => work.promise) });
    const deck = mount(write());
    expect(deck.handover.openRuns).toBe(0);
    tap(deck, 0, 0);
    await flush();
    expect(deck.handover.openRuns).toBe(1);
    if (outcome === "resolve") work.resolve();
    else work.reject(new Error("sentinel failure"));
    await flush();
    expect(deck.handover.openRuns).toBe(0);
  });

  it("counts overlapping runs independently, including repeated executions of one action", async () => {
    const first = deferred();
    const second = deferred();
    const third = deferred();
    const work = [first, second, third];
    const { write } = defineActions({ write: action((index: number) => work[index]?.promise) });
    const deck = mount(write(0), write(1), write(2));
    for (let column = 0; column < 3; column += 1) tap(deck, 0, column);
    await flush();
    expect(deck.handover.openRuns).toBe(3);
    second.resolve();
    await flush();
    expect(deck.handover.openRuns).toBe(2);
    first.reject(new Error("sentinel failure"));
    await flush();
    expect(deck.handover.openRuns).toBe(1);
    third.resolve();
    await flush();
    expect(deck.handover.openRuns).toBe(0);
  });

  it("reports the next serial run before notifying the surface that its predecessor finished", async () => {
    const first = deferred<Effects>();
    const second = deferred();
    const { next } = defineActions({ next: action(() => second.promise) });
    const { start } = defineActions({ start: action(() => first.promise) });
    const observed: number[] = [];
    const deck = mountDeck(oneKey(key({ show: () => null, tap: start() })), {
      at: MONDAY,
      world: liveWorld({ secrets: noSecrets }),
      changed: () => { observed.push(deck.handover.openRuns); },
    });
    decks.push(deck);
    tap(deck, 0, 0);
    await flush();
    expect(deck.handover.openRuns).toBe(1);
    first.resolve(next());
    await flush();
    expect(deck.handover.openRuns).toBe(1);
    expect(observed).toEqual([1]);
    second.resolve();
    await flush();
    expect(deck.handover.openRuns).toBe(0);
    expect(observed).toEqual([1, 0]);
  });

  it.each(["return", "throw"] as const)("settles a synchronous action that %ss without effects", async (outcome) => {
    const { write } = defineActions({ write: action(() => {
      if (outcome === "throw") throw new Error("sentinel failure");
    }) });
    const deck = mount(write());
    tap(deck, 0, 0);
    expect(deck.handover.openRuns).toBe(1);
    await flush();
    expect(deck.handover.openRuns).toBe(0);
  });

  it("counts an action waiting on the deck clock until that wait really settles", async () => {
    const { wait } = defineActions({ wait: action(async (_: undefined, { after }) => { await after(50, { exact: true }); }) });
    const deck = mount(wait());
    tap(deck, 0, 0);
    await flush();
    deck.advanceTo(later(49));
    await flush();
    expect(deck.handover.openRuns).toBe(1);
    deck.advanceTo(later(50));
    await flush();
    expect(deck.handover.openRuns).toBe(0);
  });

  it("removes an abort-aware superseded execution only when it settles", async () => {
    const replacement = deferred();
    const { wait, replace } = defineActions({ exclusive: true }, {
      wait: action(async (_: undefined, { after }) => { await after(60_000); }),
      replace: action(() => replacement.promise),
    });
    const deck = mount(wait(), replace());
    tap(deck, 0, 0);
    await flush();
    tap(deck, 0, 1);
    expect(deck.handover.openRuns).toBe(2);
    await flush();
    expect(deck.handover.openRuns).toBe(1);
    replacement.resolve();
    await flush();
    expect(deck.handover.openRuns).toBe(0);
  });

  it.each(["resolve", "reject"] as const)("keeps an abort-ignoring superseded execution open until it %ss, without chaining", async (outcome) => {
    const old = deferred<Effects>();
    const replacement = deferred();
    let signal: AbortSignal | undefined;
    let chained = false;
    const { next } = defineActions({ next: action(() => { chained = true; }) });
    const { wait, replace } = defineActions({ exclusive: true }, {
      wait: action((_: undefined, context) => { signal = context.signal; return old.promise; }),
      replace: action(() => replacement.promise),
    });
    const deck = mount(wait(), replace());
    tap(deck, 0, 0);
    await flush();
    tap(deck, 0, 1);
    await flush();
    expect(signal?.aborted).toBe(true);
    expect(deck.handover.openRuns).toBe(2);
    replacement.resolve();
    await flush();
    expect(deck.handover.openRuns).toBe(1);
    if (outcome === "resolve") old.resolve(next());
    else old.reject(new Error("sentinel failure"));
    await flush();
    expect(deck.handover.openRuns).toBe(0);
    expect(heldRuns(deck)).toBe(0);
    expect(chained).toBe(false);
  });

  it("reports zero after a stopped abort-aware action settles", async () => {
    const { wait } = defineActions({ wait: action(async (_: undefined, { after }) => { await after(60_000); }) });
    const deck = mount(wait());
    tap(deck, 0, 0);
    await flush();
    expect(deck.handover.openRuns).toBe(1);
    deck.stop();
    await flush();
    expect(deck.handover.openRuns).toBe(0);
    expect(heldRuns(deck)).toBe(0);
  });

  it.each(["resolve", "reject"] as const)("stopping does not report settlement for an abort-ignoring action until it %ss", async (outcome) => {
    const work = deferred();
    let signal: AbortSignal | undefined;
    const { wait } = defineActions({ wait: action((_: undefined, context) => { signal = context.signal; return work.promise; }) });
    const deck = mount(wait());
    tap(deck, 0, 0);
    await flush();
    deck.stop();
    await flush();
    expect(signal?.aborted).toBe(true);
    expect(deck.handover.openRuns).toBe(1);
    if (outcome === "resolve") work.resolve();
    else work.reject(new Error("sentinel failure"));
    await flush();
    expect(deck.handover.openRuns).toBe(0);
  });

  it("reports zero after success while the expected change is still held for source confirmation", async () => {
    const work = deferred();
    const report = deferred<{ on: boolean }>();
    const light = defineSource({ name: "light", shape: { on: "boolean" }, fetch: () => report.promise });
    const { turnOn } = defineActions({ turnOn: action(() => work.promise, { expect: () => light.patch(() => ({ on: true })) }) });
    const deck = mountDeck(oneKey(key({ read: (view) => view.data(light), show: () => null, tap: turnOn() })), {  at: MONDAY, world: liveWorld({ secrets: noSecrets }) });
    decks.push(deck);
    report.resolve({ on: false });
    await flush();
    tap(deck, 0, 0);
    await flush();
    expect(deck.handover.openRuns).toBe(1);
    work.resolve();
    await flush();
    expect(deck.handover.openRuns).toBe(0);
    expect(heldRuns(deck)).toBe(1);
  });

  it("excludes outstanding source fetches, feed connections and a timer left by a completed action", async () => {
    vi.useFakeTimers();
    const report = deferred<{ n: number }>();
    const connection = deferred();
    const source = defineSource({ name: "polled", shape: { n: "integer" }, fetch: () => report.promise });
    const feed = defineFeed({ name: "feed", shape: { n: "integer" }, keep: 1, connect: () => connection.promise });
    let ticks = 0;
    let timer: ReturnType<typeof setInterval> | undefined;
    const { leaveTimer } = defineActions({ leaveTimer: action(() => { timer = setInterval(() => { ticks += 1; }, 10); }) });
    const deck = mountDeck(oneKey(key({ read: (view) => [view.data(source), view.data(feed)], show: () => null, tap: leaveTimer() })), {  at: MONDAY, world: liveWorld({ secrets: noSecrets }) });
    decks.push(deck);
    try {
      await vi.advanceTimersByTimeAsync(0);
      expect(deck.handover.openRuns).toBe(0);
      tap(deck, 0, 0);
      expect(deck.handover.openRuns).toBe(1);
      await vi.advanceTimersByTimeAsync(20);
      expect(ticks).toBe(2);
      expect(deck.handover.openRuns).toBe(0);
      // The action's own timer still runs even though the run has finished.
      await vi.advanceTimersByTimeAsync(10);
      expect(ticks).toBe(3);
      expect(deck.handover.openRuns).toBe(0);
    } finally {
      clearInterval(timer);
    }
  });
});
