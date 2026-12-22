/** Covering saves and storage evidence required by due-work.md's ordinary hand-over. */
import { expect, it } from "vitest";
import { action, defineActions, defineKeptSource, key, mountDeck, STREAM_DECK_PLUS_XL, defineDeck, page, reaction, type World } from "../../src/index.js";
import { decodeKeptReceipt, snapshotOf } from "../../src/reaction-history.js";
import { MONDAY, flush, label, oneKey, recordingWorld } from "./helpers.js";

/** Each accepted press changes ordinary data, without a due obligation. */
const count = defineKeptSource({ name: "count", shape: { n: "integer" }, initial: { n: 0 } });
const { bump } = defineActions({ bump: action(() => undefined, { expect: () => count.patch(({ n }) => ({ n: n + 1 })) }) });
const deck = oneKey(key({ read: view => view.data(count), show: () => label("count") }));

/** The world controls each save independently, including a core-coalesced successor. */
async function controlled() {
  const recording = recordingWorld();
  const saves: { readonly data: unknown; readonly finish: () => void; readonly fail: () => void }[] = [];
  const world: World = { ...recording.world, keep: (_source, data) => new Promise<void>((resolve, reject) => {
    saves.push({ data, finish: resolve, fail: () => { reject(new Error("disk full")); } });
  }) };
  const logs: string[] = [];
  const running = mountDeck(deck, {  at: MONDAY, world, log: line => { logs.push(line); } });
  await flush();
  return { running, saves, recording, logs };
}

it("does not report retirement settled at zero runs while a coalesced covering save remains", async () => {
  const { running, saves, recording } = await controlled();
  for (let i = 0; i < 3; i += 1) running.perform(bump());
  for (const run of recording.runs) run.work();
  await flush();
  running.handover.retire();
  expect(running.handover.openRuns).toBe(0);
  expect(running.handover.retirement).toMatchObject({ pending: true, saving: true });
  saves[0]?.finish();
  await flush();
  expect(saves.map(save => save.data)).toEqual([{ n: 1 }, { n: 3 }]);
  expect(running.handover.retirement.pending).toBe(true);
  saves[1]?.finish();
  await flush();
  expect(running.handover.retirement).toMatchObject({ pending: false, saving: false });
  const report = decodeKeptReceipt(running.handover.retirement.receipt)?.[0];
  expect(report?.saved?.revision).toBe(3);
  expect(report?.saving).toBe(false);
});

it("settles a failed save without retrying or claiming the held revision was saved", async () => {
  const { running, saves, recording } = await controlled();
  running.perform(bump());
  recording.runs[0]?.work();
  running.handover.retire();
  saves[0]?.fail();
  await flush();
  expect(running.handover.retirement.pending).toBe(false);
  const report = decodeKeptReceipt(running.handover.retirement.receipt)?.[0];
  expect(report?.held?.revision).toBe(1);
  expect(report?.saved?.revision).toBe(0);
  expect(saves).toHaveLength(1);
});

it("covers a write made inside a throwing save with the next save", async () => {
  const recording = recordingWorld();
  const secondSave = Promise.withResolvers<undefined>();
  const issued: unknown[] = [];
  const completed: string[] = [];
  const logs: string[] = [];
  let writeAgain: (() => void) | undefined;
  const running = mountDeck(deck, {
    at: MONDAY,
    log: line => { logs.push(line); },
    world: { ...recording.world, keep(_source, data) {
      issued.push(data);
      if (issued.length === 1) {
        writeAgain?.();
        throw new RangeError("disk full");
      }
      return secondSave.promise;
    } },
  });

  try {
    await flush();
    const { edit } = defineActions({ edit: action(() => undefined) });
    running.perform(edit());
    const context = recording.runs[0]?.request.context;
    if (context === undefined) throw new Error("edit did not start");
    writeAgain = () => {
      void context.write(count, ({ n }) => ({ n: n + 1 })).then(() => { completed.push("second"); });
    };
    const first = context.write(count, ({ n }) => ({ n: n + 1 })).then(() => { completed.push("first"); });

    expect(issued).toEqual([{ n: 1 }]);
    expect(running.read(count).value).toEqual({ n: 2 });
    await first;
    expect(issued).toEqual([{ n: 1 }, { n: 2 }]);
    expect(completed).toEqual(["first"]);
    expect(running.read(count).stale).toBe(true);
    expect(logs).toEqual(["count: could not be kept: disk full"]);

    secondSave.resolve(undefined);
    recording.runs[0]?.work();
    await flush();
    expect(completed).toEqual(["first", "second"]);
    expect(running.read(count).stale).toBe(false);
    expect(logs).toEqual(["count: could not be kept: disk full", "count: recovered"]);
    expect(decodeKeptReceipt(running.handover.retirement.receipt)?.[0]?.saved?.revision).toBe(2);
  } finally { running.stop(); }
});

it("stop refuses core-queued saves instead of issuing more writes during cleanup", async () => {
  const { running, saves, logs } = await controlled();
  running.perform(bump());
  running.perform(bump());
  running.handover.retire();
  running.stop();
  saves[0]?.finish();
  await flush();
  expect(saves.map(save => save.data)).toEqual([{ n: 1 }]);
  expect(logs).toContain("count: could not be kept: the deck stopped before its queued save");
  expect(logs).not.toContain("count: recovered");
});

it.each(["unread", "failed"] as const)("forwards storage evidence unchanged through an %s intermediate", async state => {
  const { running } = await controlled();
  const receipt = running.handover.retirement.receipt;
  const intermediate = mountDeck(oneKey(key({ show: () => label("other") })), {
    at: MONDAY, world: { ...recordingWorld().world, load: () => Promise.reject(new Error("unreadable")) },
  });
  intermediate.handover.receiveKeptReceipt(receipt);
  if (state === "failed") { intermediate.read(count); await flush(); }
  intermediate.handover.retire();
  expect(decodeKeptReceipt(intermediate.handover.retirement.receipt)).toEqual(decodeKeptReceipt(receipt));
});

it("forwards explicit unknown evidence and never invents a receipt from an unconfirmed writer", async () => {
  const { running } = await controlled();
  running.handover.receiveKeptReceipt("unknown");
  running.handover.retire();
  const receipts = decodeKeptReceipt(running.handover.retirement.receipt);
  expect(receipts).toHaveLength(1);
  expect(receipts?.[0]).toHaveProperty("name", "count");
  expect(receipts?.[0]).toHaveProperty("saved", undefined);
  expect(receipts?.[0]?.digest).toBeUndefined();
});


it("invalidates pre-confirmation successor receipts without resaving, then trusts a later successful save", async () => {
  const { running, saves, recording } = await controlled();
  running.handover.receiveKeptReceipt("unknown");
  running.perform(bump()); recording.runs[0]?.work();
  saves[0]?.finish(); await flush();
  expect(decodeKeptReceipt(running.handover.retirement.receipt)?.[0]?.saved?.revision).toBe(1);
  // A previously unreachable writer finally released. Its last write may
  // have overwritten the successor's save; confirmation cannot relabel it.
  running.handover.invalidateKeptReceipt();
  expect(decodeKeptReceipt(running.handover.retirement.receipt)?.[0]?.saved).toBeUndefined();
  expect(saves).toHaveLength(1);
  expect(running.read(count).value).toEqual({ n: 1 });
  running.perform(bump()); recording.runs[1]?.work();
  saves[1]?.finish(); await flush();
  expect(decodeKeptReceipt(running.handover.retirement.receipt)?.[0]?.saved?.revision).toBe(2);
});


it.each([1, 99])("binds a post-drain saved revision only to the JSON actually loaded (%i)", async loaded => {
  const { running, saves, recording } = await controlled();
  running.perform(bump()); recording.runs[0]?.work();
  const history = running.handover.retire();
  saves[0]?.finish(); await flush();
  const receipt = running.handover.retirement.receipt;
  const observed = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [])], reactions: [reaction({
    name: "counting", read: view => view.data(count).value?.n, enter: () => undefined,
  })] });
  const next = mountDeck(observed, {  at: MONDAY, committed: false, world: {
    ...recordingWorld().world, load: () => Promise.resolve({ n: loaded }),
  }, log: () => undefined });
  next.handover.receiveKeptReceipt(receipt);
  await flush(); next.handover.commit(history);
  const reading = snapshotOf(next.handover.retire()).readings[0]?.kept[0]?.revision;
  const saved = decodeKeptReceipt(receipt)?.[0]?.saved;
  if (loaded === 1) expect(reading).toEqual(saved);
  else {
    const own = snapshotOf(next.handover.retire()).kept.find(source => source.name === "count")?.held;
    expect(own).toMatchObject({ revision: 0, lineage: [expect.any(String)] });
    expect(own?.lineage).not.toEqual(saved?.lineage);
    expect(reading).toEqual(own);
  }
});


it("validates loaded kept fields before identity calculation can read an accessor", async () => {
  let reads = 0;
  const raw = { get n() { reads += 1; return 23; } };
  const logs: string[] = [];
  const running = mountDeck(deck, {  at: MONDAY, world: {
    ...recordingWorld().world, load: () => Promise.resolve(raw),
  }, log: line => { logs.push(line); } });
  await flush();
  expect(reads).toBe(0);
  expect(running.read(count).value).toEqual({ n: 0 });
  expect(logs).toHaveLength(1);
  expect(logs[0]).toContain("an accessor field was given");
  expect(decodeKeptReceipt(running.handover.retirement.receipt)?.[0]?.digest).toBeUndefined();
  running.stop();
});

it("gives a refused load no saved identity for the initial value it substitutes", async () => {
  const running = mountDeck(deck, {  at: MONDAY, world: {
    ...recordingWorld().world, load: () => Promise.resolve({ n: "invalid" }),
  }, log: () => undefined });
  await flush();
  expect(running.read(count).value).toEqual({ n: 0 });
  const receipt = decodeKeptReceipt(running.handover.retirement.receipt)?.[0];
  expect(receipt?.digest).toBeUndefined();
  expect(receipt?.saved).toBeUndefined();
  running.stop();
});

it("uses the same stored identity for a validated date load and a later save", async () => {
  const timer = defineKeptSource({ name: "timer", shape: { endsAt: "date", "left?": "integer" }, initial: { endsAt: new Date(0), left: undefined } });
  const { rewrite } = defineActions({ rewrite: action(() => undefined, { expect: () => timer.patch(value => value) }) });
  const running = mountDeck(oneKey(key({ read: view => view.data(timer), show: () => label("timer") })), {
    at: MONDAY, world: { ...recordingWorld().world,
      load: () => Promise.resolve({ endsAt: "2026-11-02T12:40:00+02:00", left: undefined }),
    },
  });
  await flush();
  const loaded = decodeKeptReceipt(running.handover.retirement.receipt)?.[0]?.digest;
  expect(loaded).toBeDefined();
  running.perform(rewrite());
  await flush();
  expect(decodeKeptReceipt(running.handover.retirement.receipt)?.[0]?.digest).toBe(loaded);
  running.stop();
});

it("distinguishes an absent file from initial data until that data is saved", async () => {
  const absent = mountDeck(deck, {  at: MONDAY, world: recordingWorld().world });
  const stored = mountDeck(deck, {  at: MONDAY, world: {
    ...recordingWorld().world, load: () => Promise.resolve({ n: 0 }),
  } });
  await flush();
  const missing = decodeKeptReceipt(absent.handover.retirement.receipt)?.[0]?.digest;
  const present = decodeKeptReceipt(stored.handover.retirement.receipt)?.[0]?.digest;
  expect(missing).toBeDefined(); expect(present).toBeDefined();
  expect(missing).not.toBe(present);
  const { rewrite } = defineActions({ rewrite: action(() => undefined, { expect: () => count.patch(value => value) }) });
  absent.perform(rewrite());
  await flush();
  expect(decodeKeptReceipt(absent.handover.retirement.receipt)?.[0]?.digest).toBe(present);
  absent.stop(); stored.stop();
});


it("accepts a replacement storage receipt instead of retaining an earlier delivery", async () => {
  const first = await controlled();
  const second = await controlled();
  second.running.perform(bump()); second.recording.runs[0]?.work();
  second.saves[0]?.finish(); await flush();
  const receipt = second.running.handover.retirement.receipt;
  const next = mountDeck(oneKey(key({ show: () => label("other") })), {  at: MONDAY, world: recordingWorld().world });
  next.handover.receiveKeptReceipt(first.running.handover.retirement.receipt);
  next.handover.receiveKeptReceipt(receipt);
  expect(decodeKeptReceipt(next.handover.retirement.receipt)).toEqual(decodeKeptReceipt(receipt));
  first.running.stop(); second.running.stop(); next.stop();
});

it("retains names from a receipt delivered after predecessor evidence was invalidated", async () => {
  const { running } = await controlled();
  const next = mountDeck(oneKey(key({ show: () => label("other") })), {  at: MONDAY, world: recordingWorld().world });
  next.handover.invalidateKeptReceipt();
  next.handover.receiveKeptReceipt(running.handover.retirement.receipt);
  const receipts = decodeKeptReceipt(next.handover.retirement.receipt);
  expect(receipts).toHaveLength(1);
  expect(receipts?.[0]).toMatchObject({ name: "count", saved: undefined });
  expect(receipts?.[0]?.digest).toBeUndefined();
  running.stop(); next.stop();
});

it("delivering unknown predecessor evidence again does not invalidate a successful own save", async () => {
  const { running, saves, recording } = await controlled();
  running.handover.receiveKeptReceipt("unknown");
  running.perform(bump()); recording.runs[0]?.work(); saves[0]?.finish(); await flush();
  const saved = decodeKeptReceipt(running.handover.retirement.receipt)?.[0];
  running.handover.receiveKeptReceipt("unknown");
  expect(decodeKeptReceipt(running.handover.retirement.receipt)?.[0]).toEqual(saved);
  running.stop();
});

it("reports an unloaded inherited source as explicit unknown when no storage receipt was delivered", async () => {
  const { running } = await controlled();
  const next = mountDeck(oneKey(key({ show: () => label("other") })), {  at: MONDAY, committed: false, world: recordingWorld().world });
  next.handover.commit(running.handover.retire());
  const receipts = decodeKeptReceipt(next.handover.retirement.receipt);
  expect(receipts).toHaveLength(1);
  expect(receipts?.[0]).toHaveProperty("name", "count");
  expect(receipts?.[0]).toHaveProperty("saved", undefined);
  expect(receipts?.[0]?.digest).toBeUndefined();
  running.stop(); next.stop();
});
