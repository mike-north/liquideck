/** Replacement compares reported data across independently scheduled connections. */
import { expect, it } from "vitest";
import { STREAM_DECK_PLUS_XL, action, defineActions, defineDeck, defineFeed, defineKeptSource, defineSource, mountDeck, page, reaction, state, type Connection, type World, type View, type ReactionHistory } from "../../src/index.js";
import { snapshotOf } from "../../src/reaction-history.js";
import { MONDAY, flush, recordingWorld } from "./helpers.js";

const T0 = MONDAY.getTime();
/** Entry effects from successive builds, excluding explicit user actions. */
const marks = (...worlds: ReturnType<typeof recordingWorld>[]) => worlds.flatMap(world => world.runs.filter(({ request }) => request.action === "mark").map(({ request }) => request.payload));

it("ends unconsulted floors when an omitted kept dependency requires a fresh baseline", async () => {
  let now = T0;
  const calendar = defineSource({ name: "freshCalendar", shape: { busy: "boolean" }, cadenceMs: 30_000, fetch: () => Promise.resolve({ busy: false }) });
  const kept = defineKeptSource({ name: "freshKept", shape: { n: "integer" }, initial: { n: 0 } });
  const mode = state({ initial: 0, on: { select: (_value: number, event: { readonly payload: number }) => event.payload } });
  const { mark } = defineActions({ mark: action<string>(() => undefined) });
  const read = (view: View) => {
    const selected = view.state(mode);
    if (selected === 1) return "manual";
    if (selected === 0) view.data(kept);
    return view.data(calendar).value?.busy === true ? "busy" : "free";
  };
  const definition = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "fresh floors", read, enter: mark })] });
  const aw = recordingWorld(); const a = mountDeck(definition, {  at: MONDAY, world: aw.world, now: () => now }); aw.answer(calendar, { busy: false }); await flush();
  now += 5_000; const bw = recordingWorld(); const logs: string[] = [];
  const b = mountDeck(definition, {  at: new Date(now), committed: false, world: bw.world, now: () => now, log: line => { logs.push(line); } }); bw.answer(calendar, { busy: false }); await flush();
  now = T0 + 30_000; a.advanceTo(new Date(now)); aw.answer(calendar, { busy: true }); await flush();
  now += 2_000; b.perform(mode.select(1)); b.handover.commit(a.handover.retire()); await flush();
  now += 1_000; b.perform(mode.select(2)); await flush();
  expect(logs).toEqual(["the reaction fresh floors: starting fresh on push: a carried kept source is no longer read"]);
  expect(marks(bw)).toEqual(["free"]); a.stop(); b.stop();
});

it("preserves a valid token even when JavaScript also supplies an unavailable cause", async () => {
  let value = 0;
  const { mark } = defineActions({ mark: action<number>(() => undefined) });
  const read = () => value;
  const definition = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "token", read, enter: mark })] });
  const a = mountDeck(definition, {  at: MONDAY, world: recordingWorld().world }); value = 1;
  const world = recordingWorld(); const logs: string[] = [];
  const b = mountDeck(definition, {  at: new Date(T0 + 1_000), committed: false, world: world.world, log: line => { logs.push(line); } });
  // Deliberately violate the typed call contract as an untyped host could.
  b.handover.commit(...([a.handover.retire(), "timeout"] as unknown as [ReactionHistory])); await flush();
  expect(marks(world)).toEqual([1]); expect(logs).toEqual([]); a.stop(); b.stop();
});

it("forwards an unmet report floor through a second replacement", async () => {
  let now = T0;
  const source = defineSource({ name: "forwardedCalendar", shape: { busy: "boolean" }, cadenceMs: 30_000, fetch: () => Promise.resolve({ busy: false }) });
  const dim = state({ initial: false, on: { toggle: (value: boolean) => !value } });
  const { mark } = defineActions({ mark: action<string>(() => undefined) });
  const read = (view: View) => `${view.state(dim) ? "dim-" : ""}${view.data(source).value?.busy === true ? "busy" : "free"}`;
  const definition = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "forwarded lights", read, enter: mark })] });
  const aw = recordingWorld(); const a = mountDeck(definition, {  at: MONDAY, world: aw.world, now: () => now }); aw.answer(source, { busy: false }); await flush();
  now += 5_000; const bw = recordingWorld(); const b = mountDeck(definition, {  at: new Date(now), committed: false, world: bw.world, now: () => now, log: () => undefined }); bw.answer(source, { busy: false }); await flush();
  now += 5_000; const cw = recordingWorld(); const c = mountDeck(definition, {  at: new Date(now), committed: false, world: cw.world, now: () => now, log: () => undefined }); cw.answer(source, { busy: false }); await flush();
  now = T0 + 30_000; a.advanceTo(new Date(now)); aw.answer(source, { busy: true }); await flush();
  now += 2_000; b.handover.commit(a.handover.retire()); now += 2_000; c.handover.commit(structuredClone(b.handover.retire()));
  now += 2_000; c.perform(dim.toggle()); await flush(); expect(marks(cw)).toEqual([]);
  now = T0 + 40_000; c.advanceTo(new Date(now)); cw.answer(source, { busy: true }); await flush();
  expect(marks(cw)).toEqual(["dim-busy"]); a.stop(); b.stop(); c.stop();
});

it.each([true, false])("uses equal cached reports during a failed refresh (equal: %s)", async equal => {
  let now = T0;
  const source = defineSource({ name: "room", shape: { busy: "boolean" }, cadenceMs: 30_000, fetch: () => Promise.resolve({ busy: false }) });
  const dim = state({ initial: false, on: { toggle: (value: boolean) => !value } });
  const { mark } = defineActions({ mark: action<string>(() => undefined) });
  const read = (view: View) => `${view.state(dim) ? "dim-" : ""}${view.data(source).value?.busy === true ? "busy" : "free"}`;
  const definition = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "room lights", read, enter: mark })] });
  const aWorld = recordingWorld(); const a = mountDeck(definition, {  at: MONDAY, world: aWorld.world, now: () => now });
  aWorld.answer(source, { busy: false }); await flush();
  const bWorld = recordingWorld(); const logs: string[] = []; let failing = false;
  now += 5_000;
  const b = mountDeck(definition, {  at: new Date(now), committed: false, world: { ...bWorld.world, fetch: (s, r) => failing ? Promise.reject(new Error("sentinel room offline")) : bWorld.world.fetch(s, r) }, now: () => now, log: line => { logs.push(line); } });
  bWorld.answer(source, { busy: false }); await flush();
  now = T0 + 30_000; a.advanceTo(new Date(now)); aWorld.answer(source, { busy: !equal }); await flush();
  now = T0 + 35_000; failing = true; b.advanceTo(new Date(now)); await flush();
  expect(logs).toContain("room: sentinel room offline");
  now += 1_000; b.handover.commit(a.handover.retire()); b.perform(dim.toggle()); await flush();
  const waiting = "the reaction room lights: waiting on push: room has not caught up";
  expect(logs.filter(line => line.includes("waiting on push"))).toEqual(equal ? [] : [waiting]);
  expect(marks(bWorld)).toEqual(equal ? ["dim-free"] : []);
  b.perform(dim.toggle()); b.perform(dim.toggle()); await flush();
  expect(logs.filter(line => line.includes("waiting on push"))).toHaveLength(equal ? 0 : 1);
  if (!equal) {
    failing = false; now = T0 + 65_000; b.advanceTo(new Date(now)); bWorld.answer(source, { busy: true }); await flush();
    expect(marks(bWorld)).toEqual(["dim-busy"]);
  }
  a.stop(); b.stop();
});

it("retires a met floor before a later backward step of the report clock", async () => {
  let now = T0;
  const source = defineSource({ name: "clocked", shape: { n: "integer" }, cadenceMs: 1_000, fetch: () => Promise.resolve({ n: 0 }) });
  const { mark } = defineActions({ mark: action<number>(() => undefined) });
  const read = (view: View) => view.data(source).value?.n;
  const definition = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "clocked", read, enter: mark })] });
  const aw = recordingWorld(); const a = mountDeck(definition, {  at: MONDAY, world: aw.world, now: () => now });
  aw.answer(source, { n: 0 }); await flush();
  now += 1_000; const bw = recordingWorld(); const b = mountDeck(definition, {  at: new Date(now), committed: false, world: bw.world, now: () => now });
  bw.answer(source, { n: 0 }); await flush(); b.handover.commit(a.handover.retire());
  now -= 10_000; b.advanceTo(new Date(T0 + 2_000)); bw.answer(source, { n: 1 }); await flush();
  expect(marks(bw)).toEqual([1]); a.stop(); b.stop();
});

it.each([undefined, {}, { opaque: undefined }, { version: 1, opaque: { kept: null } }, { version: 1, opaque: { reactions: [null], readings: [], kept: [], reports: [] } }, { version: 1, opaque: { reactions: [], readings: [], kept: [{ name: "broken", held: { lineage: null, revision: 0 }, saving: false }], reports: [] } }])("baselines an unrecognised history safely: %j", async invalid => {
  let value = 0; const logs: string[] = []; const world = recordingWorld();
  const wake = state({ initial: 0, on: { next: (n: number) => n + 1 } });
  const { mark } = defineActions({ mark: action<number>(() => undefined) });
  const definition = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "safe", read: view => { view.state(wake); return value; }, enter: mark })] });
  const deck = mountDeck(definition, {  at: MONDAY, committed: false, world: world.world, log: line => { logs.push(line); } });
  expect(() => { deck.handover.commit(invalid as ReactionHistory); }).not.toThrow();
  expect(logs).toEqual(invalid === undefined ? [] : ["Reaction history was not recognised; successor reactions are starting fresh.", "the reaction safe: starting fresh on push: the predecessor failed"]);
  value = 1; deck.perform(wake.next()); await flush(); expect(marks(world)).toEqual([1]); deck.stop();
});

it("reestablishes a saved root after a successful load following an unproven save", async () => {
  const source = defineKeptSource({ name: "localRoot", shape: { n: "integer" }, initial: { n: 0 } });
  const { update, mark } = defineActions({ update: action(() => undefined, { expect: () => source.patch(() => ({ n: 1 })) }), mark: action<number>(() => undefined) });
  const dim = state({ initial: false, on: { toggle: (value: boolean) => !value } });
  const read = (view: View) => { const n = view.data(source).value?.n; return n === undefined ? undefined : n + (view.state(dim) ? 10 : 0); };
  const definition = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "root", read, enter: mark })] });
  const aw = recordingWorld(); aw.failing.save = "sentinel unsaved";
  const a = mountDeck(definition, {  at: MONDAY, world: aw.world, log: () => undefined }); await flush(); a.perform(update()); await flush();
  let history = a.handover.retire();
  for (const hop of [1, 2, 3]) {
    const logs: string[] = []; const world = recordingWorld();
    const deck = mountDeck(definition, {  at: new Date(T0 + hop * 1_000), committed: false, world: world.world, log: line => { logs.push(line); } }); await flush();
    if (hop === 2) deck.perform(dim.toggle());
    deck.handover.commit(history); await flush();
    expect(marks(world)).toEqual(hop === 1 ? [] : [hop === 2 ? 10 : 0]);
    expect(logs.filter(line => line.includes("starting fresh"))).toEqual(hop === 1 ? ["the reaction root: starting fresh on push: its kept revision could not be established"] : []);
    history = deck.handover.retire();
    const report = snapshotOf(history).kept[0]; expect(report?.held).toEqual(report?.saved); expect(report?.held).toBeDefined();
    deck.stop();
  }
  a.stop();
});
it("waits for a previously read branch source before admitting a resumed mode", async () => {
  let now = T0;
  const focus = defineSource({ name: "focus", shape: { running: "boolean" }, cadenceMs: 30_000, fetch: () => Promise.resolve({ running: false }) });
  const dnd = defineSource({ name: "dnd", shape: { on: "boolean" }, cadenceMs: 30_000, fetch: () => Promise.resolve({ on: false }) });
  const { mark } = defineActions({ mark: action<string>(() => undefined) });
  const read = (view: View) => { const f = view.data(focus).value; if (f === undefined) return undefined; if (!f.running) return "idle"; const d = view.data(dnd).value; return d === undefined ? undefined : d.on ? "quiet" : "focus"; };
  const deck = (label: string) => defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "focus mode", read, enter: item => mark(`${label}:${item}`) })] });
  const oldWorld = recordingWorld();
  const old = mountDeck(deck("old"), {  at: MONDAY, world: oldWorld.world, now: () => now, log: () => undefined });
  oldWorld.answer(focus, { running: true }); await flush(); oldWorld.answer(dnd, { on: false }); await flush(); // Both dependencies contribute to the initial mode.
  now = T0 + 5_000;
  const nextWorld = recordingWorld(); const logs: string[] = [];
  const candidate = mountDeck(deck("new"), {  at: new Date(now), committed: false, world: nextWorld.world, now: () => now, log: line => { logs.push(line); } });
  nextWorld.answer(focus, { running: true }); await flush(); nextWorld.answer(dnd, { on: false }); await flush(); // This connection still holds the earlier quiet-mode switch.
  now = T0 + 30_000; old.advanceTo(new Date(now));
  oldWorld.answer(dnd, { on: true }); await flush();      // The auxiliary source changes before the selector leaves its branch.
  oldWorld.answer(focus, { running: false }); await flush(); // The final observation no longer consults the auxiliary source.
  now = T0 + 35_000; candidate.advanceTo(new Date(now));
  nextWorld.answer(focus, { running: true }); await flush(); // A newer selector report must not validate the old auxiliary value.
  now = T0 + 36_000; candidate.handover.commit(old.handover.retire()); await flush();
  now = T0 + 37_000; nextWorld.answer(dnd, { on: true }); await flush(); // The required auxiliary report finally arrives.
  const performed = marks(oldWorld, nextWorld);
  // Resuming with the old switch value would create an extra entry.
  expect(performed).toEqual(["old:quiet", "old:idle", "new:quiet"]);
  old.stop(); candidate.stop();
});

it.each(["candidate first", "predecessor first", "repeat event"] as const)("compares equal feed data independently of delivery order (%s)", async order => {
  let now = T0;
  const presence = defineFeed({ name: "presence", keep: 1, shape: { where: "string" }, connect: () => Promise.resolve() });
  const dim = state({ initial: false, on: { toggle: (v: boolean) => !v } });
  const { mark } = defineActions({ mark: action<string>(() => undefined) });
  const read = (view: View) => { const events = view.data(presence).value; const last = events?.at(-1); if (last === undefined) return undefined; return (view.state(dim) ? "dim-" : "") + last.where; };
  const deck = (label: string) => defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "presence", read, enter: item => mark(`${label}:${item}`) })] });
  const feedWorld = () => { const r = recordingWorld(); const conns: Connection[] = []; const world: World = { ...r.world, connect: (_s, c) => { conns.push(c); return new Promise(() => undefined); } }; return { ...r, world, conns }; };
  const a = feedWorld();
  const old = mountDeck(deck("old"), {  at: MONDAY, world: a.world, now: () => now, log: () => undefined });
  await flush();
  now = T0 + 5_000;
  const b = feedWorld(); const logs: string[] = [];
  const candidate = mountDeck(deck("new"), {  at: new Date(now), committed: false, world: b.world, now: () => now, log: line => { logs.push(line); } });
  await flush();
  // Receipt timestamps and local feed counters do not identify the event data.
  if (order === "predecessor first") {
    now = T0 + 10_000; a.conns[0]?.emit({ where: "office" }); await flush();
    now = T0 + 10_001; b.conns[0]?.emit({ where: "office" }); await flush();
  } else {
    now = T0 + 10_000; b.conns[0]?.emit({ where: "office" }); await flush();
    now = T0 + 10_001; a.conns[0]?.emit({ where: "office" }); await flush();
  }
  now = T0 + 12_000; candidate.handover.commit(old.handover.retire()); await flush();
  now = T0 + 20_000; candidate.perform(dim.toggle()); await flush();
  expect(marks(a, b)).toEqual(["old:office", "new:dim-office"]);
  if (order === "repeat event") { now = T0 + 601_000; b.conns[0]?.emit({ where: "office" }); await flush(); }
  now = T0 + 600_000; candidate.advanceTo(new Date(now)); await flush();
  const performed = marks(a, b);
  expect(performed).toEqual(["old:office", "new:dim-office"]);
  old.stop(); candidate.stop();
});

it("retains the inherited point when a failed refresh changes the branch after catch-up", async () => {
  let now = T0;
  const focus = defineSource({ name: "staleFocus", shape: { running: "boolean" }, cadenceMs: 30_000, fetch: () => Promise.resolve({ running: true }) });
  const dnd = defineKeptSource({ name: "staleDnd", shape: { on: "boolean" }, initial: { on: true } });
  const { mark } = defineActions({ mark: action<string>(() => undefined) });
  const read = (view: View) => { const f = view.data(focus); if (f.stale) return "unavailable"; if (f.value === undefined) return undefined; return f.value.running ? String(view.data(dnd).value?.on) : "idle"; };
  const definition = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "stale selector", read, enter: mark })] });
  const aWorld = recordingWorld();
  const a = mountDeck(definition, {  at: MONDAY, world: aWorld.world, now: () => now, log: () => undefined });
  aWorld.answer(focus, { running: true }); await flush();
  now = T0 + 5_000;
  let failNext = false;
  const bWorld = recordingWorld(); const logs: string[] = [];
  const b = mountDeck(definition, {  at: new Date(now), committed: false, now: () => now, world: { ...bWorld.world, fetch: (s, r) => failNext ? Promise.reject(new Error("sentinel focus unavailable")) : bWorld.world.fetch(s, r) }, log: line => { logs.push(line); } });
  bWorld.answer(focus, { running: true }); await flush();            // A usable observation has already satisfied the report floor.
  now = T0 + 35_000; failNext = true; b.advanceTo(new Date(now)); await flush(); // Failure changes the branch without supplying baseline data.
  now = T0 + 36_000; const history=a.handover.retire(); b.handover.commit(history); await flush();
  // The earlier usable observation cannot license a baseline for this failed branch.
  expect(logs.filter(line => line.includes("starting fresh"))).toEqual([]);
  expect(snapshotOf(b.handover.retire()).readings).toEqual(snapshotOf(history).readings);
  expect(marks(bWorld)).toEqual([]);
  a.stop(); b.stop();
});
