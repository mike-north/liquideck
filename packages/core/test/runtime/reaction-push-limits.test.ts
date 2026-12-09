/** Report-floor outcomes at replacement: the remaining limits and the cases a retained floor prevents. */
import {expect,it} from "vitest";
import {STREAM_DECK_PLUS_XL,action,defineActions,defineDeck,defineFeed,defineSource,mountDeck,page,reaction,state,type Connection,type View,type World} from "../../src/index.js";
import {snapshotOf} from "../../src/reaction-history.js";
import {MONDAY,flush,recordingWorld} from "./helpers.js";
const T0=MONDAY.getTime();
/** Isolate reaction effects from explicit input actions. */
const marks=(...worlds:ReturnType<typeof recordingWorld>[])=>worlds.flatMap(w=>w.runs.filter(({request})=>request.action==="mark").map(({request})=>request.payload));
/** Preserve independent connection ports for deliberately lagging deliveries. */
const feedWorld=()=>{const r=recordingWorld();const conns:Connection[]=[];const world:World={...r.world,connect:(_source,c)=>{conns.push(c);return new Promise(()=>undefined);}};return {...r,world,conns};};

it.each([2, 3])("limit: a repeated event can match an earlier occurrence (capacity %i)", async keep => {
  let now = T0;
  const presence = defineFeed({ name: "presence", keep, shape: { where: "string" }, connect: () => Promise.resolve() });
  const dim = state({ initial: false, on: { toggle: (v: boolean) => !v } });
  const { mark } = defineActions({ mark: action<string>(() => undefined) });
  const read = (view: View) => { const last = view.data(presence).value?.at(-1); return last === undefined ? undefined : (view.state(dim) ? "dim-" : "") + last.where; };
  const deck = (label: string) => defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "presence", read, enter: item => mark(`${label}:${item}`) })] });
  const a = feedWorld(); const old = mountDeck(deck("old"), {  at: MONDAY, world: a.world, now: () => now, log: () => undefined }); await flush();
  now = T0 + 500; const b = feedWorld(); const logs: string[] = [];
  const candidate = mountDeck(deck("new"), {  at: new Date(now), committed: false, world: b.world, now: () => now, log: line => { logs.push(line); } }); await flush();
  now = T0 + 1_000; a.conns[0]?.emit({ where: "home" }); b.conns[0]?.emit({ where: "home" }); await flush();
  now = T0 + 2_000; a.conns[0]?.emit({ where: "car" }); b.conns[0]?.emit({ where: "car" }); await flush();
  now = T0 + 10_000; a.conns[0]?.emit({ where: "home" }); await flush();
  now = T0 + 10_001; candidate.handover.commit(old.handover.retire()); await flush();
  now = T0 + 10_002; candidate.perform(dim.toggle()); await flush();
  now = T0 + 10_003; b.conns[0]?.emit({ where: "home" }); await flush();
  const performed = marks(a, b);
  expect(performed).toEqual(["old:home", "old:car", "old:home", "new:dim-car", "new:dim-home"]);
  expect(logs).toEqual(["the reaction presence: on push: presence used an earlier matching report", "the reaction presence: on push: UI state or page may have restarted"]);
  old.stop(); candidate.stop();
});
it("limit: a short branch visit can end before a cadence-bound hold", async () => {
  let now = T0;
  const focus = defineSource({ name: "focus", shape: { running: "boolean" }, cadenceMs: 10_000, fetch: () => Promise.resolve({ running: false }) });
  const dnd = defineSource({ name: "dnd", shape: { on: "boolean" }, cadenceMs: 60_000, fetch: () => Promise.resolve({ on: false }) });
  const { mark } = defineActions({ mark: action<string>(() => undefined) });
  const read = (view: View) => { const f = view.data(focus).value; if (f === undefined) return undefined; if (!f.running) return "idle"; const d = view.data(dnd).value; return d === undefined ? undefined : d.on ? "quiet" : "focus"; };
  const deck = (label: string) => defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "focus mode", read, enter: item => mark(`${label}:${item}`) })] });
  const aw = recordingWorld(); const logs: string[] = [];
  const a = mountDeck(deck("old"), {  at: MONDAY, world: aw.world, now: () => now, log: () => undefined });
  aw.answer(focus, { running: true }); await flush(); aw.answer(dnd, { on: false }); await flush();
  now = T0 + 5_000; const bw = recordingWorld();
  const b = mountDeck(deck("new"), {  at: new Date(now), committed: false, world: bw.world, now: () => now, log: line => { logs.push(line); } });
  bw.answer(focus, { running: true }); await flush(); bw.answer(dnd, { on: false }); await flush();
  now = T0 + 60_000; a.advanceTo(new Date(now)); aw.answer(dnd, { on: true }); await flush();
  aw.answer(focus, { running: false }); await flush();
  now = T0 + 62_000; b.handover.commit(a.handover.retire()); await flush();
  now = T0 + 63_000; b.advanceTo(new Date(now)); bw.answer(focus, { running: false }); await flush();
  now = T0 + 75_000; b.advanceTo(new Date(now)); bw.answer(focus, { running: true }); await flush();
  now = T0 + 85_000; b.advanceTo(new Date(now)); bw.answer(focus, { running: false }); await flush();
  now = T0 + 90_000; bw.answer(dnd, { on: true }); await flush();
  expect(marks(bw)).toEqual([]);
  expect(logs).toEqual(["the reaction focus mode: waiting on push: focus has not caught up","the reaction focus mode: waiting on push: dnd has not caught up"]);
  a.stop(); b.stop();
});

it.each([1,2,3])("limit: repeated switch content can hide a pending event (capacity %i)", async keep => {
  let now = T0;
  const mic = defineFeed({ name: "mic", keep, shape: { on: "boolean" }, connect: () => Promise.resolve() });
  const wake = state({ initial: 0, on: { pulse: (n: number) => n + 1 } });
  const { mark } = defineActions({ mark: action<string>(() => undefined) });
  const read = (view: View) => { view.state(wake); const last = view.data(mic).value?.at(-1); return last === undefined ? undefined : last.on ? "on" : "off"; };
  const deck = (label: string) => defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "mic", read, enter: item => mark(`${label}:${item}`) })] });
  const a = feedWorld(); const old = mountDeck(deck("old"), {  at: MONDAY, world: a.world, now: () => now, log: () => undefined }); await flush();
  const b = feedWorld(); const logs: string[] = [];
  const candidate = mountDeck(deck("new"), {  at: MONDAY, committed: false, world: b.world, now: () => now, log: line => { logs.push(line); } }); await flush();
  now = T0 + 1_000; a.conns[0]?.emit({ on: true }); await flush();
  now = T0 + 1_100; b.conns[0]?.emit({ on: true }); await flush();
  now = T0 + 2_000; a.conns[0]?.emit({ on: false }); await flush();
  now = T0 + 2_100; b.conns[0]?.emit({ on: false }); await flush();
  now = T0 + 10_000; a.conns[0]?.emit({ on: true }); await flush();
  now = T0 + 12_000; candidate.handover.commit(old.handover.retire()); await flush();
  now = T0 + 13_000; candidate.perform(wake.pulse()); await flush();
  now = T0 + 14_000; b.conns[0]?.emit({ on: true }); await flush();
  expect(marks(a)).toEqual(["old:on", "old:off", "old:on"]);
  expect(marks(b)).toEqual(keep===1?[]:["new:off","new:on"]);
  expect(logs).toEqual(keep===1?["the reaction mic: waiting on push: mic has not caught up"]:["the reaction mic: on push: mic used an earlier matching report", "the reaction mic: on push: UI state or page may have restarted"]);
  old.stop(); candidate.stop();
});


it("preserves the inherited boundary across an early prepared third build", async () => {
  let now = T0;
  const s = defineSource({ name: "cal", shape: { v: "string" }, cadenceMs: 30_000, fetch: () => Promise.resolve({ v: "V" }) });
  const wake = state({ initial: 0, on: { pulse: (n: number) => n + 1 } });
  const { mark } = defineActions({ mark: action<string>(() => undefined) });
  const read = (view: View) => { view.state(wake); return view.data(s).value?.v; };
  const deck = (label: string) => defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "cal", read, enter: item => mark(`${label}:${item}`) })] });
  const aw = recordingWorld(); const a = mountDeck(deck("A"), {  at: MONDAY, world: aw.world, now: () => now, log: () => undefined });
  aw.answer(s, { v: "V" }); await flush();
  now = T0 + 1_000; const bw = recordingWorld(); const bl: string[] = [];
  const b = mountDeck(deck("B"), {  at: new Date(now), committed: false, world: bw.world, now: () => now, log: line => { bl.push(line); } });
  bw.answer(s, { v: "V" }); await flush();
  now = T0 + 30_000; a.advanceTo(new Date(now)); aw.answer(s, { v: "X" }); await flush();
  now = T0 + 40_000; const cw = recordingWorld(); const cl: string[] = [];
  const c = mountDeck(deck("C"), {  at: new Date(now), committed: false, world: cw.world, now: () => now, log: line => { cl.push(line); } });
  cw.answer(s, { v: "X" }); await flush();
  now = T0 + 60_000; a.advanceTo(new Date(now)); aw.answer(s, { v: "V" }); await flush();
  now = T0 + 62_000; b.handover.commit(a.handover.retire()); await flush();
  now = T0 + 63_000; b.perform(wake.pulse()); await flush();
  now = T0 + 64_000; const token = b.handover.retire();
  const reports = snapshotOf(token).reports;
  now = T0 + 65_000; c.handover.commit(structuredClone(token)); await flush();
  now = T0 + 66_000; c.perform(wake.pulse()); await flush();
  now = T0 + 70_000; c.advanceTo(new Date(now)); cw.answer(s, { v: "V" }); await flush();
  expect(marks(aw)).toEqual(["A:X", "A:V"]);
  expect(reports.map(r=>({name:r.name,at:r.at-T0}))).toEqual([{name:"cal",at:60_000}]);
  expect(marks(bw)).toEqual([]);expect(marks(cw)).toEqual([]);
  now = T0 + 100_000; c.advanceTo(new Date(now)); cw.answer(s, { v: "Y" }); await flush();
  expect(marks(cw)).toEqual(["C:Y"]);
  expect(bl).toEqual(["the reaction cal: on push: cal used an earlier matching report"]);expect(cl).toEqual(["the reaction cal: waiting on push: cal has not caught up"]);
  a.stop(); b.stop(); c.stop();
});



it("retains the boundary when older equal data precedes cached differing data", async () => {
  let now = T0;
  const s = defineSource({ name: "primary", shape: { v: "string" }, cadenceMs: 30_000, fetch: () => Promise.resolve({ v: "V" }) });
  const t = defineSource({ name: "aux", shape: { ok: "boolean" }, cadenceMs: 10_000, fetch: () => Promise.resolve({ ok: true }) });
  const { mark } = defineActions({ mark: action<string>(() => undefined) });
  const read = (view: View) => { const sv = view.data(s).value; const tv = view.data(t).value; return sv === undefined || tv === undefined ? undefined : sv.v; };
  const deck = (label: string) => defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "pair", read, enter: item => mark(`${label}:${item}`) })] });
  const aw = recordingWorld(); const a = mountDeck(deck("old"), {  at: MONDAY, world: aw.world, now: () => now, log: () => undefined });
  aw.answer(s, { v: "V" }); aw.answer(t, { ok: true }); await flush();
  now = T0 + 5_000; const bw = recordingWorld(); const logs: string[] = [];
  const b = mountDeck(deck("new"), {  at: new Date(now), committed: false, world: bw.world, now: () => now, log: line => { logs.push(line); } });
  bw.answer(s, { v: "V" }); bw.answer(t, { ok: true }); await flush();
  now = T0 + 15_000; b.advanceTo(new Date(now)); await flush();
  now = T0 + 30_000; a.advanceTo(new Date(now)); aw.answer(s, { v: "X" }); await flush();
  now = T0 + 35_000; b.advanceTo(new Date(now)); await flush();
  bw.answer(t, { ok: "broken" }); await flush();
  bw.answer(s, { v: "X" }); await flush();
  now = T0 + 60_000; a.advanceTo(new Date(now)); aw.answer(s, { v: "V" }); await flush();
  now = T0 + 62_000; b.handover.commit(a.handover.retire()); await flush();
  now = T0 + 70_000; b.advanceTo(new Date(now)); await flush();
  bw.answer(t, { ok: true }); await flush();
  bw.answer(s, { v: "V" }); await flush();
  expect(marks(aw)).toEqual(["old:X", "old:V"]);
  expect(marks(bw)).toEqual([]);
  now = T0 + 100_000; b.advanceTo(new Date(now)); bw.answer(s, { v: "Y" }); await flush();
  expect(marks(bw)).toEqual(["new:Y"]);
  expect(logs.filter(line=>line.includes(": on push: "))).toEqual(["the reaction pair: on push: primary used an earlier matching report"]);
  expect(logs.filter(line=>line.includes("waiting on push"))).toEqual(["the reaction pair: waiting on push: primary has not caught up"]);
  a.stop(); b.stop();
});


it.each([1, 2])("limit: repeated content can hide a whole event cycle (capacity %i)", async keep => {
  let now = T0;
  const mic = defineFeed({ name: "mic2", keep, shape: { on: "boolean" }, connect: () => Promise.resolve() });
  const { mark } = defineActions({ mark: action<string>(() => undefined) });
  const read = (view: View) => { const last = view.data(mic).value?.at(-1); return last === undefined ? undefined : last.on ? "on" : "off"; };
  const deck = (label: string) => defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "mic2", read, enter: item => mark(`${label}:${item}`) })] });
  const a = feedWorld(); const old = mountDeck(deck("old"), {  at: MONDAY, world: a.world, now: () => now, log: () => undefined }); await flush();
  const b = feedWorld(); const logs: string[] = [];
  const candidate = mountDeck(deck("new"), {  at: MONDAY, committed: false, world: b.world, now: () => now, log: line => { logs.push(line); } }); await flush();
  now = T0 + 1_000; a.conns[0]?.emit({ on: true }); await flush();
  now = T0 + 1_100; b.conns[0]?.emit({ on: true }); await flush();
  now = T0 + 2_000; a.conns[0]?.emit({ on: false }); await flush();
  now = T0 + 3_000; a.conns[0]?.emit({ on: true }); await flush();
  now = T0 + 12_000; candidate.handover.commit(old.handover.retire()); await flush();
  now = T0 + 13_000; b.conns[0]?.emit({ on: false }); await flush();
  now = T0 + 14_000; b.conns[0]?.emit({ on: true }); await flush();
  expect(marks(b)).toEqual(["new:off","new:on"]);
  expect(logs).toEqual(["the reaction mic2: on push: mic2 used an earlier matching report"]);
  old.stop(); candidate.stop();
});
