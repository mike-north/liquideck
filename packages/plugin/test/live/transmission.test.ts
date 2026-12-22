/** The stable relay paces actual image calls, independent of SDK settlement or deck generation. */
import { BEAT_MS, IMAGES_PER_SECOND } from "@liquideck/core";
import type { StreamDeckApp, Timer } from "@liquideck/stream-deck-app";
import { expect, it, vi } from "vitest";

import type { AppCommand } from "../../src/live/protocol.js";
import { Transmission } from "../../src/live/transmission.js";

/** Explicit settlement separates transmission capacity from an SDK promise's lifetime. */
function barrier() {
  let release = (): void => { throw new Error("Uninitialized barrier"); };
  let fail: (error: Error) => void = () => { throw new Error("Uninitialized barrier"); };
  const ready = new Promise<void>((resolve, reject) => { release = resolve; fail = reject; });
  return { ready, release, fail };
}

/** Every timer runs at its scheduled moment; no wall-clock load can change these transmission assertions. */
function fixture(origin = 0) {
  let elapsed = origin;
  const timers = new Set<{ readonly at: number; readonly fire: () => void }>();
  const timer: Timer = {
    elapsed: () => elapsed,
    schedule(fire, ms) {
      const waiting = { at: elapsed + ms, fire }; timers.add(waiting);
      return () => { timers.delete(waiting); };
    },
  };
  const sent: { readonly method: string; readonly slot: string; readonly image: string; readonly at: number }[] = [];
  const navigation: number[] = [];
  let acknowledge: (image: string) => Promise<void> = () => Promise.resolve();
  const image = (method: string, slot: string, picture: string): Promise<void> => {
    sent.push({ method, slot, image: picture, at: elapsed }); return acknowledge(picture);
  };
  const app: StreamDeckApp = {
    listen() { throw new Error("The transmitter never takes app listeners"); },
    setKeyImage: (slot, picture) => image("key", slot, picture),
    setSliceImage: (slot, picture) => image("slice", slot, picture),
    showDevicePage(_device, pageIndex) { navigation.push(pageIndex); return Promise.resolve(); },
    alertSlot() { return Promise.resolve(); },
  };
  return {
    transmission: new Transmission(app, timer), app, timer, sent, navigation,
    acknowledge(callback: (picture: string) => Promise<void>) { acknowledge = callback; },
    pending: () => timers.size,
    advance(ms: number) {
      const target = elapsed + ms;
      for (;;) {
        const next = [...timers].filter(timer => timer.at <= target).sort((a, b) => a.at - b.at)[0];
        if (next === undefined) break;
        timers.delete(next); elapsed = next.at; next.fire();
      }
      elapsed = target;
    },
  };
}

/** Both physical image kinds consume the same queue, regardless of worker command ids. */
const output = (slot: string, image: string, kind: "key" | "slice" = "key"): AppCommand => ({
  type: "command", id: 1, method: kind === "key" ? "setKeyImage" : "setSliceImage", args: [slot, image],
});

it("shares the unchanged image budget across keys and slices while an earlier SDK acknowledgement remains held", async () => {
  const p = fixture();
  const held = barrier();
  p.acknowledge(image => image === "first" ? held.ready : Promise.resolve());
  const first = p.transmission.send(output("first", "first"), () => true);
  const rest = Array.from({ length: 41 }, (_, i) => p.transmission.send(output(String(i), "picture", i % 2 === 0 ? "key" : "slice"), () => true));
  p.advance(BEAT_MS);
  expect(p.sent).toHaveLength(42);
  for (let i = 1; i < p.sent.length; i += 1) {
    expect((p.sent[i]?.at ?? 0) - (p.sent[i - 1]?.at ?? 0)).toBeGreaterThanOrEqual(1_000 / IMAGES_PER_SECOND);
  }
  await Promise.all(rest);
  held.release(); await first;
  expect(p.pending()).toBe(0);
  p.transmission.stop();
});

it("coalesces queued pictures without acknowledging a replay waiter before the replacement picture's SDK result", async () => {
  const p = fixture();
  await p.transmission.send(output("seed", "seed"), () => true);
  const held = barrier();
  p.acknowledge(image => image === "latest" ? held.ready : Promise.resolve());
  let completed = 0;
  const older = p.transmission.send(output("slot", "older"), () => true).then(() => { completed += 1; });
  const newer = p.transmission.send(output("slot", "latest"), () => true).then(() => { completed += 1; });
  p.advance(BEAT_MS);
  await Promise.resolve();
  expect(p.sent.map(send => send.image)).toEqual(["seed", "latest"]);
  expect(completed).toBe(0);
  held.release(); await Promise.all([older, newer]);
  expect(completed).toBe(2);
  p.transmission.stop();
});

it("drops superseded generation/slot pictures at actual send time and preserves navigation while image capacity is occupied", async () => {
  const p = fixture();
  await p.transmission.send(output("seed", "seed"), () => true);
  let generation = "old";
  let visible = true;
  const hidden = p.transmission.send(output("hidden", "hidden"), () => visible);
  const obsolete = p.transmission.send(output("same-slot", "obsolete"), () => generation === "old");
  generation = "new"; visible = false;
  const current = p.transmission.send(output("same-slot", "current"), () => generation === "new");
  await p.transmission.send({ type: "command", id: 2, method: "showDevicePage", args: ["device", 1] }, () => generation === "new");
  expect(p.navigation).toEqual([1]);
  p.advance(BEAT_MS);
  await Promise.all([hidden, obsolete, current]);
  expect(p.sent.map(send => send.image)).toEqual(["seed", "current"]);
  p.transmission.stop();
});

it("shutdown discards queued work and cancels its timer while retaining ownership of an already-issued SDK rejection", async () => {
  const p = fixture();
  const held = barrier();
  p.acknowledge(() => held.ready);
  const first = p.transmission.send(output("first", "first"), () => true);
  const failed = expect(first).rejects.toThrow("late SDK failure");
  const queued = p.transmission.send(output("queued", "queued"), () => true);
  p.transmission.stop(); await queued;
  expect(p.pending()).toBe(0);
  held.fail(new Error("late SDK failure")); await failed;
  await p.transmission.send(output("later", "later"), () => true);
  p.advance(1_000);
  expect(p.sent.map(send => send.image)).toEqual(["first"]);
});

/** Elapsed time may start before zero without reserving nonexistent capacity. */
it.each([-5000, 0, 5000])("transmits immediately at elapsed origin %i and paces the next image", async (origin) => {
  const p = fixture(origin);
  try {
    const first = p.transmission.send(output("first", "first"), () => true);
    expect(p.sent).toHaveLength(1);
    const second = p.transmission.send(output("second", "second"), () => true);
    p.advance(1);
    expect(p.sent).toHaveLength(1);
    p.advance(1);
    expect(p.sent).toHaveLength(2);
    await Promise.all([first, second]);
  } finally { p.transmission.stop(); }
});

/** Capacity already spent must drain on the native default's millisecond clock. */
it("paces the production transmission default through a wall-clock correction", async () => {
  let transmission: Transmission | undefined;
  try {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    vi.setSystemTime(1800000000000);
    const sent: string[] = [];
    const app: StreamDeckApp = {
      listen() { throw new Error("Transmission does not listen"); },
      setKeyImage(_slot, picture) { sent.push(picture); return Promise.resolve(); },
      setSliceImage: () => Promise.resolve(), showDevicePage: () => Promise.resolve(), alertSlot: () => Promise.resolve(),
    };
    transmission = new Transmission(app);
    await transmission.send(output("one", "one"), () => true);
    vi.advanceTimersByTime(1);
    vi.setSystemTime(Date.now() + 5000);
    const second = transmission.send(output("two", "two"), () => true);
    vi.advanceTimersByTime(0);
    expect(sent).toEqual(["one"]);
    vi.advanceTimersByTime(1);
    expect(sent).toEqual(["one", "two"]);
    await second;
  } finally { transmission?.stop(); vi.restoreAllMocks(); vi.useRealTimers(); }
});

/** A replacement worker changes authority without replenishing the installed relay's capacity. */
it("carries predecessor debt into a new generation's first replay image", async () => {
  const p = fixture();
  const held = barrier();
  p.acknowledge(image => image === "old issued" ? held.ready : Promise.resolve());
  let generation = "old";
  const first = p.transmission.send(output("old", "old issued"), () => true);
  const obsolete = p.transmission.send(output("obsolete", "old queued"), () => generation === "old");
  generation = "new";
  const replay = p.transmission.send(output("new", "new replay"), () => generation === "new");
  try {
    p.advance(1);
    expect(p.sent.map(image => image.image)).toEqual(["old issued"]);
    p.advance(1);
    expect(p.sent.map(image => image.image)).toEqual(["old issued", "new replay"]);
    expect(p.sent.at(-1)?.at).toBe(2);
    await Promise.all([obsolete, replay]);
    held.release(); await first;
  } finally { held.release(); p.transmission.stop(); }
});

/** A fresh process lifetime gets its own origin and capacity; unsent predecessor work is retired. */
it("starts a fresh relay immediately on its new origin without reviving the closed relay's queued images", async () => {
  const p = fixture();
  const held = barrier();
  p.acknowledge(image => image === "old issued" ? held.ready : Promise.resolve());
  const first = p.transmission.send(output("old", "old issued"), () => true);
  const discarded = p.transmission.send(output("unsent", "old queued"), () => true);
  p.transmission.stop();
  const fresh = new Transmission(p.app, { ...p.timer, elapsed: () => -5000 + p.timer.elapsed() });
  try {
    const replay = fresh.send(output("fresh", "fresh first"), () => true);
    expect(p.sent.map(image => image.image)).toEqual(["old issued", "fresh first"]);
    expect(p.sent.at(-1)?.at).toBe(0);
    await replay;
    p.advance(100);
    await discarded;
    expect(p.sent.map(image => image.image)).toEqual(["old issued", "fresh first"]);
    held.release(); await first;
  } finally { held.release(); fresh.stop(); p.transmission.stop(); }
});
