/** The public host exposes settlement and carries settled page changes through stop without exposing the mounted runtime. */
import { noSecrets } from "@liquideck/core";
import { setImmediate } from "node:timers/promises";
import { STREAM_DECK_PLUS_XL, action, at, defineActions, defineDeck, defineSource, key, liveWorld, page, showPage } from "@liquideck/core";
import { expect, it } from "vitest";

import { hostDeck, type AppListeners, type StreamDeckApp } from "../src/index.js";
import { fakeTime } from "./fake-time.js";

it.each(["resolve", "reject"] as const)("reports real %s settlement after stop, without equating abort with completion", async outcome => {
  const work = Promise.withResolvers<undefined>();
  let signal: AbortSignal | undefined;
  const { write } = defineActions({ write: action((_: undefined, context) => { signal = context.signal; return work.promise; }) });
  const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("Home", [at(0, 0, key({ show: () => null, tap: write() }))])] });
  const time = fakeTime();
  let listeners: AppListeners | undefined;
  const app: StreamDeckApp = {
    listen(next) { listeners = next; },
    setKeyImage: () => Promise.resolve(), setSliceImage: () => Promise.resolve(),
    showDevicePage: () => Promise.resolve(), alertSlot: () => Promise.resolve(),
  };
  const hosted = hostDeck(app, deck, {  world: liveWorld({ secrets: noSecrets }), log: () => undefined, now: time.now, timer: time.timer });
  try {
    expect(hosted.handover.openRuns).toBe(0);
    listeners?.slotAppeared({ slot: "key", kind: "key", deviceId: "sentinel", pageIndex: 0, coordinates: { row: 0, column: 0 } });
    listeners?.keyDown("key");
    listeners?.keyUp("key");
    await setImmediate();
    expect(hosted.handover.openRuns).toBe(1);
    hosted.stop();
    expect(signal?.aborted).toBe(true);
    expect(hosted.handover.openRuns).toBe(1);
    if (outcome === "resolve") work.resolve(undefined);
    else work.reject(new Error("sentinel rejection"));
    await setImmediate();
    expect(hosted.handover.openRuns).toBe(0);
    expect(time.pending()).toBe(0);
    // Try a complete gesture to prove that stop fences further input.
    listeners?.keyDown("key");
    listeners?.keyUp("key");
    await setImmediate();
    expect(hosted.handover.openRuns).toBe(0);
  } finally { hosted.stop(); }
});

it("reports zero while a successful execution's expected change still awaits source confirmation", async () => {
  const work = Promise.withResolvers<undefined>();
  const source = defineSource({ name: "sentinel", shape: { on: "boolean" }, fetch: () => Promise.resolve({ on: false }) });
  const { write } = defineActions({ write: action(() => work.promise, { expect: () => source.patch(() => ({ on: true })) }) });
  let expected = false;
  const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("Home", [at(0, 0, key({
    read: view => view.data(source),
    show: reading => { expected = reading.expected; return null; },
    tap: write(),
  }))])] });
  const time = fakeTime();
  let listeners: AppListeners | undefined;
  const app: StreamDeckApp = {
    listen(next) { listeners = next; },
    setKeyImage: () => Promise.resolve(), setSliceImage: () => Promise.resolve(),
    showDevicePage: () => Promise.resolve(), alertSlot: () => Promise.resolve(),
  };
  const hosted = hostDeck(app, deck, {  world: liveWorld({ secrets: noSecrets }), log: () => undefined, now: time.now, timer: time.timer });
  try {
    await setImmediate();
    listeners?.slotAppeared({ slot: "key", kind: "key", deviceId: "sentinel", pageIndex: 0, coordinates: { row: 0, column: 0 } });
    listeners?.keyDown("key");
    listeners?.keyUp("key");
    time.advance(125);
    expect(hosted.handover.openRuns).toBe(1);
    expect(expected).toBe(true);
    work.resolve(undefined);
    await setImmediate();
    time.advance(125);
    expect(hosted.handover.openRuns).toBe(0);
    expect(expected).toBe(true);
  } finally { hosted.stop(); }
});

it("requests a settled run's page before stopping without drawing a new frame", async () => {
  const work = Promise.withResolvers<ReturnType<typeof showPage>>();
  const { navigate } = defineActions({ navigate: action(() => work.promise) });
  const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [
    page("home", [at(0, 0, key({ show: () => null, tap: navigate() }))]),
    page("away", []),
  ] });
  const time = fakeTime();
  let listeners: AppListeners | undefined;
  const pages: number[] = [];
  const images: string[] = [];
  const app: StreamDeckApp = {
    listen(next) { listeners = next; },
    setKeyImage: slot => { images.push(slot); return Promise.resolve(); },
    setSliceImage: slot => { images.push(slot); return Promise.resolve(); },
    showDevicePage: (_device, index) => { pages.push(index); return Promise.resolve(); },
    alertSlot: () => Promise.resolve(),
  };
  const hosted = hostDeck(app, deck, {  world: liveWorld({ secrets: noSecrets }), log: () => undefined, now: time.now, timer: time.timer });
  try {
    listeners?.slotAppeared({ slot: "key", kind: "key", deviceId: "sentinel", pageIndex: 0, coordinates: { row: 0, column: 0 } });
    time.flush();
    listeners?.keyDown("key");
    listeners?.keyUp("key");
    await setImmediate();
    hosted.handover.retire();
    work.resolve(showPage("away"));
    await setImmediate();
    expect(hosted.handover.openRuns).toBe(0);
    expect(pages).toEqual([]);
    const before = images.length;
    hosted.stop();
    expect(pages).toEqual([1]);
    expect(images).toHaveLength(before);
    time.advance(1000);
    expect(pages).toEqual([1]);
    expect(images).toHaveLength(before);
  } finally { hosted.stop(); }
});
