/** A push compares kept operations, not the time an older saved value was loaded. */
import { snapshotOf } from "../../src/reaction-history.js";
import { expect, it } from "vitest";
import { STREAM_DECK_PLUS_XL, action, defineActions, defineDeck, defineKeptSource, defineSource, mountDeck, page, reaction, type View, type World } from "../../src/index.js";
import { MONDAY, flush, later, recordingWorld } from "./helpers.js";

/** The only persistence here is an in-memory file; failed saves leave its earlier value. */
function storage() {
  let value: unknown = { on: true };
  let failing = false;
  const world = () => {
    const recorded = recordingWorld();
    const port: World = { ...recorded.world,
      load: () => Promise.resolve(value),
      keep: (_source, data) => {
        if (failing) return Promise.reject(new Error("sentinel save failure"));
        value = data;
        return Promise.resolve();
      },
    };
    return { ...recorded, world: port };
  };
  return { world, fail: () => { failing = true; }, read: () => value };
}

it.each([false, true])("keeps one idle entry when an unsaved end is followed by an older load (queued replay: %s)", async replay => {
  const files = storage();
  const focus = defineKeptSource({ name: "focus", shape: { on: "boolean" }, initial: { on: true } });
  const { end, mark } = defineActions({ end: action(() => undefined, { expect: () => focus.patch(() => ({ on: false })) }), mark: action<string>(() => undefined) });
  const read = (view: View) => { if (view.now.getTime() < 0) return undefined; const data = view.data(focus).value; return data === undefined ? undefined : data.on ? "focus" : "idle"; };
  const deck = (label: string) => defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "focus mode", read, enter: item => mark(`${label}:${item}`) })] });
  const oldWorld = files.world();
  const old = mountDeck(deck("old"), {  at: MONDAY, world: oldWorld.world, log: () => undefined });
  await flush(); files.fail();
  old.advanceTo(later(30_000)); old.perform(end()); await flush();
  const load = Promise.withResolvers<unknown>();
  const nextWorld = files.world();
  const logs: string[] = [];
  const candidate = mountDeck(deck("new"), {  at: later(30_125), committed: false, world: { ...nextWorld.world, load: () => load.promise }, log: line => { logs.push(line); } });
  candidate.handover.commit(old.handover.retire());
  if (replay) candidate.perform(end());
  candidate.advanceTo(later(31_000)); load.resolve(files.read()); await flush();
  candidate.advanceTo(later(31_500)); await flush();
  expect([...oldWorld.runs, ...nextWorld.runs].filter(({ request }) => request.action === "mark").map(({ request }) => request.payload)).toEqual(["old:idle"]);
  expect(logs.filter(line => line === "the reaction focus mode: starting fresh on push: its kept revision could not be established")).toHaveLength(1);
  old.stop(); candidate.stop();
});

it("ends an older-kept comparison at load so later fetched entries keep working", async () => {
  const files = storage();
  const focus = defineKeptSource({ name: "focus", shape: { on: "boolean" }, initial: { on: true } });
  const calendar = defineSource({ name: "calendar", shape: { n: "integer" }, cadenceMs: 30_000, fetch: () => Promise.resolve({ n: 0 }) });
  const { end, mark } = defineActions({ end: action(() => undefined, { expect: () => focus.patch(() => ({ on: false })) }), mark: action<string>(() => undefined) });
  const read = (view: View) => {
    const data = view.data(focus).value;
    const n = view.data(calendar).value?.n;
    return data === undefined || n === undefined ? undefined : `${data.on ? "focus" : "idle"}:${String(n)}`;
  };
  const deck = (label: string) => defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "calendar mode", read, enter: item => mark(`${label}:${item}`) })] });
  const oldWorld = files.world();
  const old = mountDeck(deck("old"), {  at: MONDAY, world: oldWorld.world, log: () => undefined });
  oldWorld.answer(calendar, { n: 0 }); await flush(); files.fail();
  old.advanceTo(later(30_000)); old.perform(end()); await flush();
  const nextWorld = files.world();
  const load = Promise.withResolvers<unknown>();
  const logs: string[] = [];
  const candidate = mountDeck(deck("new"), {  at: later(30_125), committed: false, world: { ...nextWorld.world, load: () => load.promise }, log: line => { logs.push(line); } });
  nextWorld.answer(calendar, { n: 1 }); await flush();
  candidate.handover.commit(old.handover.retire());
  candidate.advanceTo(later(31_000)); load.resolve(files.read()); await flush();
  expect(nextWorld.runs).toEqual([]);
  candidate.advanceTo(later(61_000)); nextWorld.answer(calendar, { n: 2 }); await flush();
  candidate.advanceTo(later(91_000)); nextWorld.answer(calendar, { n: 2 }); await flush();
  expect(nextWorld.runs.map(({ request }) => request.payload)).toEqual(["new:focus:2"]);
  expect(logs.filter(line => line.includes("its kept revision could not be established"))).toHaveLength(1);
  old.stop(); candidate.stop();
});

it("reports a saved end without an older-load fallback", async () => {
  const files = storage();
  const focus = defineKeptSource({ name: "focus", shape: { on: "boolean" }, initial: { on: true } });
  const { end } = defineActions({ end: action(() => undefined, { expect: () => focus.patch(() => ({ on: false })) }) });
  const read = (view: View) => view.data(focus).value?.on ? "focus" : "idle";
  const definition = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "saved mode", read, enter: [] })] });
  const old = mountDeck(definition, {  at: MONDAY, world: files.world().world });
  await flush(); old.advanceTo(later(30_000)); old.perform(end()); await flush();
  const points = old.handover.retire();
  const kept = snapshotOf(points).kept[0];
  const used = snapshotOf(points).readings[0]?.kept[0]?.revision;
  expect(used?.revision).toBe(1);
  expect(kept?.held).toEqual(used);
  expect(kept?.saved).toEqual(used);
  const logs: string[] = [];
  const candidate = mountDeck(definition, {  at: later(31_000), committed: false, world: files.world().world, log: line => { logs.push(line); } });
  candidate.handover.commit(points); await flush();
  expect(logs).toEqual([]);
  old.stop(); candidate.stop();
});

it("reports the revision serialized by a coalesced save, not the newer memory value", async () => {
  const source = defineKeptSource({ name: "counter", shape: { n: "integer" }, initial: { n: 0 } });
  const { set } = defineActions({ set: action<number>(() => undefined, { expect: n => source.patch(() => ({ n })) }) });
  const first = Promise.withResolvers<undefined>();
  const writes: unknown[] = [];
  const recorded = recordingWorld();
  const running = mountDeck(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "counter mode", read: view => view.data(source).value?.n, enter: [] })] }), {
    at: MONDAY, world: { ...recorded.world, keep: (_source, data) => { writes.push(data); return writes.length === 1 ? first.promise : new Promise(() => undefined); } },
  });
  await flush(); running.perform(set(1)); running.perform(set(2)); running.perform(set(3));
  first.resolve(undefined); await flush();
  expect(writes).toEqual([{ n: 1 }, { n: 3 }]);
  const report = snapshotOf(running.handover.retire()).kept[0];
  expect(report?.held?.revision).toBe(3);
  expect(report?.saved?.revision).toBe(1);
  expect(report?.saving).toBe(true);
  running.stop();
});


it("waits for every carried kept revision before one whole-reaction rebase", async () => {
  const first = defineKeptSource({ name: "first", shape: { n: "integer" }, initial: { n: 0 } });
  const second = defineKeptSource({ name: "second", shape: { n: "integer" }, initial: { n: 0 } });
  const { set, mark } = defineActions({ set: action(() => undefined, { expect: () => first.patch(() => ({ n: 1 })) }), mark: action<string>(() => undefined) });
  const read = (view: View) => {
    const a = view.data(first).value?.n;
    const b = view.data(second).value?.n;
    return a === undefined || b === undefined ? undefined : `${String(a)}:${String(b)}`;
  };
  const definition = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "both", read, enter: mark })] });
  const oldWorld = recordingWorld();
  const old = mountDeck(definition, {  at: MONDAY, world: { ...oldWorld.world, keep: () => Promise.reject(new Error("not saved")) }, log: () => undefined });
  await flush(); old.advanceTo(later(1_000)); old.perform(set()); await flush();
  const a = Promise.withResolvers<unknown>();
  const b = Promise.withResolvers<unknown>();
  const nextWorld = recordingWorld();
  const logs: string[] = [];
  const candidate = mountDeck(definition, {  at: later(2_000), committed: false, world: { ...nextWorld.world, load: source => source.name === "first" ? a.promise : b.promise }, log: line => { logs.push(line); } });
  candidate.handover.commit(old.handover.retire()); a.resolve({ n: 0 }); await flush();
  candidate.advanceTo(later(3_000));
  expect(logs).toEqual([]);
  expect(snapshotOf(candidate.handover.retire()).readings[0]?.item).toBe("1:0");
  // A separate candidate reaches the second load; retirement above permanently retired the first.
  const candidate2 = mountDeck(definition, {  at: later(2_000), committed: false, world: { ...nextWorld.world, load: source => source.name === "first" ? a.promise : b.promise }, log: line => { logs.push(line); } });
  candidate2.handover.commit(old.handover.retire()); await flush();
  expect(logs).toEqual([]);
  b.resolve({ n: 0 }); await flush();
  expect(logs).toEqual(["the reaction both: starting fresh on push: its kept revision could not be established"]);
  expect(nextWorld.runs).toEqual([]);
  candidate2.advanceTo(later(4_000)); candidate2.perform(set()); await flush();
  expect(nextWorld.runs.filter(({ request }) => request.action === "mark").map(({ request }) => request.payload)).toEqual(["1:0"]);
  old.stop(); candidate.stop(); candidate2.stop();
});

it("starts fresh when an outstanding save makes the loaded revision unprovable", async () => {
  const source = defineKeptSource({ name: "pending", shape: { n: "integer" }, initial: { n: 0 } });
  const { set, mark } = defineActions({ set: action<number>(() => undefined, { expect: n => source.patch(() => ({ n })) }), mark: action<number>(() => undefined) });
  const definition = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "pending", read: view => view.data(source).value?.n, enter: mark })] });
  const oldWorld = recordingWorld();
  const pending = Promise.withResolvers<undefined>();
  const old = mountDeck(definition, {  at: MONDAY, world: { ...oldWorld.world, keep: () => pending.promise } });
  await flush(); old.advanceTo(later(1_000)); old.perform(set(1));
  const history = old.handover.retire();
  const nextWorld = recordingWorld(); const logs: string[] = [];
  const candidate = mountDeck(definition, {  at: later(2_000), committed: false, world: nextWorld.world, log: line => { logs.push(line); } });
  candidate.handover.commit(history); await flush();
  expect(nextWorld.runs).toEqual([]);
  expect(logs).toEqual(["the reaction pending: starting fresh on push: its kept revision could not be established"]);
  pending.resolve(undefined); await flush();
  expect(old.handover.retire()).toEqual(history);
  candidate.advanceTo(later(3_000)); candidate.perform(set(1)); await flush();
  expect(nextWorld.runs.filter(({ request }) => request.action === "mark").map(({ request }) => request.payload)).toEqual([1]);
  expect(logs).toHaveLength(1);
  old.stop(); candidate.stop();
});

it("counts equal-value writes and reports kept sources without a reaction", async () => {
  const source = defineKeptSource({ name: "unobserved", shape: { n: "integer" }, initial: { n: 0 } });
  const { set } = defineActions({ set: action(() => undefined, { expect: () => source.patch(() => ({ n: 0 })) }) });
  const running = mountDeck(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])] }), {  at: MONDAY, world: recordingWorld().world });
  running.perform(set()); await flush(); running.perform(set()); await flush();
  const history = running.handover.retire();
  expect(snapshotOf(history).readings).toEqual([]);
  expect(snapshotOf(history).kept[0]?.held?.revision).toBe(2);
  expect(snapshotOf(history).kept[0]?.saved).toEqual(snapshotOf(history).kept[0]?.held);
  expect(snapshotOf(history).kept[0]?.held?.lineage).toHaveLength(1);
  running.stop();
});

it("keeps the revision used by a successful read separate from the later held revision", async () => {
  const source = defineKeptSource({ name: "fallible", shape: { n: "integer" }, initial: { n: 0 } });
  const { set } = defineActions({ set: action(() => undefined, { expect: () => source.patch(() => ({ n: 1 })) }) });
  const running = mountDeck(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({
    name: "fallible", read: view => { const n = view.data(source).value?.n; if (n === 1) throw new Error("reading unavailable"); return n; }, enter: [],
  })] }), {  at: MONDAY, world: recordingWorld().world, log: () => undefined });
  await flush(); running.advanceTo(later(1_000)); running.perform(set()); await flush();
  const history = running.handover.retire();
  expect(snapshotOf(history).readings[0]?.kept[0]?.revision?.revision).toBe(0);
  expect(snapshotOf(history).readings[0]?.at).toBe(MONDAY.getTime());
  expect(snapshotOf(history).kept[0]?.held?.revision).toBe(1);
  expect(snapshotOf(history).kept[0]?.saved?.revision).toBe(1);
  running.stop();
});

it("compares only the latest completed candidate observation at commit", async () => {
  const source = defineSource({ name: "preparing", shape: { n: "integer" }, cadenceMs: 1_000, fetch: () => Promise.resolve({ n: 0 }) });
  const { mark } = defineActions({ mark: action<number>(() => undefined) });
  const definition = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "preparing", read: view => view.data(source).value?.n, enter: mark })] });
  const oldWorld = recordingWorld(); const nextWorld = recordingWorld();
  const old = mountDeck(definition, {  at: MONDAY, world: oldWorld.world });
  oldWorld.answer(source, { n: 0 }); await flush();
  const candidate = mountDeck(definition, {  at: later(1_000), committed: false, world: nextWorld.world });
  nextWorld.answer(source, { n: 1 }); await flush();
  candidate.advanceTo(later(2_000)); nextWorld.answer(source, { n: 0 }); await flush();
  candidate.handover.commit(old.handover.retire());
  expect(nextWorld.runs).toEqual([]);
  candidate.advanceTo(later(3_000)); nextWorld.answer(source, { n: 2 }); await flush();
  expect(nextWorld.runs.map(({ request }) => request.payload)).toEqual([2]);
  old.stop(); candidate.stop();
});


it.each(["loading", "failed"] as const)("keeps the inherited point through another push while a required load is %s", async status => {
  const source = defineKeptSource({ name: "forwarded", shape: { n: "integer" }, initial: { n: 0 } });
  const { set, mark } = defineActions({ set: action<number>(() => undefined, { expect: n => source.patch(() => ({ n })) }), mark: action<number>(() => undefined) });
  const definition = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "forwarded", read: view => view.data(source).value?.n, enter: mark })] });
  const firstWorld = recordingWorld();
  const first = mountDeck(definition, {  at: MONDAY, world: { ...firstWorld.world, keep: () => Promise.reject(new Error("not saved")) }, log: () => undefined });
  await flush(); first.advanceTo(later(1_000)); first.perform(set(1)); await flush();
  const original = first.handover.retire();
  const waitingWorld = recordingWorld();
  const waiting = mountDeck(definition, {  at: later(2_000), committed: false, world: { ...waitingWorld.world, load: () => status === "loading" ? new Promise(() => undefined) : Promise.reject(new Error("unavailable")) }, log: () => undefined });
  waiting.handover.commit(original); await flush();
  const forwarded = waiting.handover.retire();
  expect(snapshotOf(forwarded).readings).toEqual(snapshotOf(original).readings);
  const lastWorld = recordingWorld(); const logs: string[] = [];
  const last = mountDeck(definition, {  at: later(3_000), committed: false, world: lastWorld.world, log: line => { logs.push(line); } });
  last.handover.commit(forwarded); await flush();
  expect(lastWorld.runs).toEqual([]);
  expect(logs).toEqual(["the reaction forwarded: starting fresh on push: its kept revision could not be established"]);
  first.stop(); waiting.stop(); last.stop();
});

it("uses a new build lineage for a genuine successor write", async () => {
  const source = defineKeptSource({ name: "lineage", shape: { n: "integer" }, initial: { n: 0 } });
  const { set, mark } = defineActions({ set: action<number>(() => undefined, { expect: n => source.patch(() => ({ n })) }), mark: action<number>(() => undefined) });
  const definition = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "lineage", read: view => view.data(source).value?.n, enter: mark })] });
  let saved: unknown = { n: 0 };
  const world = () => ({ ...recordingWorld().world, load: () => Promise.resolve(saved), keep: (_source: unknown, value: unknown) => { saved = value; return Promise.resolve(); } });
  const first = mountDeck(definition, {  at: MONDAY, world: world() });
  await flush(); first.perform(set(1)); first.perform(set(2)); first.perform(set(3)); await flush();
  const original = first.handover.retire();
  const second = mountDeck(definition, {  at: later(1_000), committed: false, world: world() });
  second.handover.commit(original); await flush(); second.advanceTo(later(2_000)); second.perform(set(4)); await flush();
  const transferred = second.handover.retire();
  expect(snapshotOf(transferred).kept[0]?.held?.revision).toBe(1);
  expect(snapshotOf(transferred).kept[0]?.held?.lineage.slice(0, -1)).toEqual(snapshotOf(original).kept[0]?.held?.lineage);
  expect(snapshotOf(transferred).kept[0]?.held?.lineage.at(-1)).not.toBe(snapshotOf(original).kept[0]?.held?.lineage.at(-1));
  const thirdWorld = recordingWorld(); const logs: string[] = [];
  const third = mountDeck(definition, {  at: later(3_000), committed: false, world: { ...thirdWorld.world, load: () => Promise.resolve(saved) }, log: line => { logs.push(line); } });
  third.handover.commit(transferred); await flush();
  expect(thirdWorld.runs).toEqual([]);
  expect(logs).toEqual([]);
  first.stop(); second.stop(); third.stop();
});

it("uses the latest completed observation when preparation is now waiting on a new source", async () => {
  const source = defineSource({ name: "complete", shape: { n: "integer" }, cadenceMs: 1_000, fetch: () => Promise.resolve({ n: 0 }) });
  const next = defineKeptSource({ name: "later", shape: { n: "integer" }, initial: { n: 0 } });
  const { mark } = defineActions({ mark: action<number>(() => undefined) });
  const read = (view: View) => view.now.getTime() >= later(2_000).getTime() ? view.data(next).value?.n : view.data(source).value?.n;
  const definition = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "complete", read, enter: mark })] });
  const oldWorld = recordingWorld();
  const old = mountDeck(definition, {  at: MONDAY, world: oldWorld.world });
  oldWorld.answer(source, { n: 0 }); await flush();
  const nextWorld = recordingWorld();
  const candidate = mountDeck(definition, {  at: later(1_000), committed: false, world: { ...nextWorld.world, load: () => new Promise(() => undefined) } });
  nextWorld.answer(source, { n: 1 }); await flush();
  candidate.advanceTo(later(2_000));
  candidate.handover.commit(old.handover.retire());
  expect(nextWorld.runs.map(({ request }) => request.payload)).toEqual([1]);
  old.stop(); candidate.stop();
});


it("reports the confirmed revision of an explicit write made before commitment", async () => {
  const source = defineKeptSource({ name: "prepared", shape: { n: "integer" }, initial: { n: 0 } });
  const { set } = defineActions({ set: action<number>(() => undefined, { expect: n => source.patch(() => ({ n })) }) });
  const definition = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "prepared", read: view => view.data(source).value?.n, enter: [] })] });
  const first = mountDeck(definition, {  at: MONDAY, world: recordingWorld().world });
  await flush();
  const candidate = mountDeck(definition, {  at: later(1_000), committed: false, world: recordingWorld().world });
  await flush(); candidate.perform(set(1)); await flush();
  candidate.handover.commit(first.handover.retire());
  const report = snapshotOf(candidate.handover.retire()).kept[0];
  expect(report?.held?.revision).toBe(1);
  expect(report?.saved).toEqual(report?.held);
  first.stop(); candidate.stop();
});

it("counts a body write and a failure take-back as applied operations", async () => {
  const source = defineKeptSource({ name: "operations", shape: { n: "integer" }, initial: { n: 0 } });
  const { set, body } = defineActions({
    set: action(() => undefined, { expect: () => source.patch(() => ({ n: 1 })) }),
    body: action<undefined>(async (_payload, context) => { await context.write(source, () => ({ n: 2 })); }),
  });
  const world = recordingWorld();
  const running = mountDeck(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])] }), {  at: MONDAY, world: world.world, log: () => undefined });
  running.perform(set()); await flush(); world.runs[0]?.fail("restore"); await flush();
  running.perform(body());
  const request = world.runs[1]?.request;
  if (request === undefined) throw new Error("The body write must be requested");
  await request.run(undefined, { ...request.context, secrets: {} });
  await flush();
  const report = snapshotOf(running.handover.retire()).kept[0];
  expect(report?.held?.revision).toBe(3);
  expect(report?.saved).toEqual(report?.held);
  expect(world.stored.get(source.name)).toEqual({ n: 2 });
  running.stop();
});


it("starts fresh when its current branch abandons an outstanding carried load", async () => {
  const first = defineKeptSource({ name: "branchFirst", shape: { n: "integer" }, initial: { n: 0 } });
  const second = defineKeptSource({ name: "branchSecond", shape: { n: "integer" }, initial: { n: 0 } });
  const { set, mark } = defineActions({ set: action(() => undefined, { expect: () => first.patch(() => ({ n: 1 })) }), mark: action<string>(() => undefined) });
  const read = (view: View) => {
    if (view.now.getTime() >= later(3_000).getTime()) return "manual";
    const a = view.data(first).value?.n; const b = view.data(second).value?.n;
    return a === undefined || b === undefined ? undefined : `${String(a)}:${String(b)}`;
  };
  const definition = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "branch", read, enter: mark })] });
  const oldWorld = recordingWorld();
  const old = mountDeck(definition, {  at: MONDAY, world: { ...oldWorld.world, keep: () => Promise.reject(new Error("not saved")) }, log: () => undefined });
  await flush(); old.advanceTo(later(1_000)); old.perform(set()); await flush();
  const a = Promise.withResolvers<unknown>(); const b = Promise.withResolvers<unknown>();
  const nextWorld = recordingWorld(); const logs: string[] = [];
  const candidate = mountDeck(definition, {  at: later(2_000), committed: false, world: { ...nextWorld.world, load: source => source.name === first.name ? a.promise : b.promise }, log: line => { logs.push(line); } });
  candidate.handover.commit(old.handover.retire()); a.resolve({ n: 0 }); await flush();
  candidate.advanceTo(later(3_000));
  expect(logs).toEqual(["the reaction branch: starting fresh on push: a carried kept source is no longer read"]);
  expect(nextWorld.runs).toEqual([]);
  b.resolve({ n: 0 }); await flush();
  expect(logs).toEqual(["the reaction branch: starting fresh on push: a carried kept source is no longer read"]);
  expect(nextWorld.runs).toEqual([]);
  old.stop(); candidate.stop();
});

it("keeps a failed carried load pending until a successful retry establishes its revision", async () => {
  const first = defineKeptSource({ name: "retryFirst", shape: { n: "integer" }, initial: { n: 0 } });
  const second = defineKeptSource({ name: "retrySecond", shape: { n: "integer" }, initial: { n: 0 } });
  const { set, retry } = defineActions({ set: action(() => undefined, { expect: () => first.patch(() => ({ n: 1 })) }), retry: action(() => undefined, { expect: () => second.patch(data => data) }) });
  const read = (view: View) => {
    const a = view.data(first).value?.n; const b = view.data(second).value?.n;
    return a === undefined || b === undefined ? undefined : `${String(a)}:${String(b)}`;
  };
  const definition = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "retry", read, enter: [] })] });
  const oldWorld = recordingWorld();
  const old = mountDeck(definition, {  at: MONDAY, world: { ...oldWorld.world, keep: () => Promise.reject(new Error("not saved")) }, log: () => undefined });
  await flush(); old.advanceTo(later(1_000)); old.perform(set()); await flush();
  let attempts = 0;
  const nextWorld = recordingWorld(); const logs: string[] = [];
  const candidate = mountDeck(definition, {  at: later(2_000), committed: false, world: { ...nextWorld.world, load: source => source.name !== second.name || attempts++ > 0 ? Promise.resolve({ n: 0 }) : Promise.reject(new Error("unavailable")) }, log: line => { logs.push(line); } });
  candidate.handover.commit(old.handover.retire()); await flush();
  expect(logs.filter(line => line.startsWith("the reaction"))).toEqual([]);
  candidate.perform(retry()); await flush();
  expect(logs.filter(line => line.startsWith("the reaction"))).toEqual(["the reaction retry: starting fresh on push: its kept revision could not be established"]);
  old.stop(); candidate.stop();
});


it("keeps an unread-dependency fresh start after a later branch discovers that source", async () => {
  const first = defineKeptSource({ name: "unseenFirst", shape: { n: "integer" }, initial: { n: 0 } });
  const second = defineKeptSource({ name: "unseenSecond", shape: { n: "integer" }, initial: { n: 0 } });
  const { set } = defineActions({ set: action(() => undefined, { expect: () => first.patch(() => ({ n: 1 })) }) });
  const read = (view: View) => {
    const a = view.data(first).value?.n;
    const current = view.now.getTime();
    if (current >= later(2_000).getTime() && current < later(4_000).getTime()) return a === undefined ? undefined : String(a);
    const b = view.data(second).value?.n;
    return a === undefined || b === undefined ? undefined : `${String(a)}:${String(b)}`;
  };
  const definition = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "unseen", read, enter: [] })] });
  const oldWorld = recordingWorld();
  const old = mountDeck(definition, {  at: MONDAY, world: oldWorld.world, log: () => undefined });
  await flush(); old.advanceTo(later(1_000)); old.perform(set()); await flush();
  const original = old.handover.retire();
  const nextWorld = recordingWorld(); const logs: string[] = [];
  const candidate = mountDeck(definition, {  at: later(2_000), committed: false, world: nextWorld.world, log: line => { logs.push(line); } });
  candidate.handover.commit(original); await flush();
  expect(logs).toEqual(["the reaction unseen: starting fresh on push: a carried kept source is no longer read"]);
  candidate.advanceTo(later(4_000)); await flush();
  expect(logs).toEqual(["the reaction unseen: starting fresh on push: a carried kept source is no longer read"]);
  old.stop(); candidate.stop();
});
