/** Each replacement observation must justify the data it actually used. */
import { expect, it, vi } from "vitest";
import { STREAM_DECK_PLUS_XL, action, defineActions, defineDeck, defineFeed, defineKeptSource, defineSource, mountDeck, page, reaction, state, type Connection, type View, type World } from "../../src/index.js";
import * as digests from "../../src/report-digest.js";
import { snapshotOf } from "../../src/reaction-history.js";
import { MONDAY, flush, recordingWorld } from "./helpers.js";

const T0 = MONDAY.getTime();
/** Collect only reaction effects, excluding explicit input actions. */
const marks = (...worlds: ReturnType<typeof recordingWorld>[]) => worlds.flatMap(world => world.runs.filter(({ request }) => request.action === "mark").map(({ request }) => request.payload));

it("retains a skipped dependency floor after comparing an unchanged selector", async () => {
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
  now = T0 + 60_000; a.advanceTo(new Date(now));
  aw.answer(dnd, { on: true }); await flush();
  aw.answer(focus, { running: false }); await flush();
  now = T0 + 62_000; b.handover.commit(a.handover.retire()); await flush();
  now = T0 + 63_000; b.advanceTo(new Date(now)); bw.answer(focus, { running: false }); await flush();
  now = T0 + 75_000; b.advanceTo(new Date(now)); bw.answer(focus, { running: true }); await flush();
  now = T0 + 76_000; bw.answer(dnd, { on: true }); await flush();
  const performed = marks(aw, bw);
  expect(performed).toEqual(["old:quiet", "old:idle", "new:quiet"]);
  expect(logs).toEqual(["the reaction focus mode: waiting on push: focus has not caught up", "the reaction focus mode: waiting on push: dnd has not caught up"]);
  a.stop(); b.stop();
});

/** Hold emission ports independently so connections can receive data in either order. */
const feedWorld = () => { const r = recordingWorld(); const conns: Connection[] = []; const world: World = { ...r.world, connect: (_s, c) => { conns.push(c); return new Promise(() => undefined); } }; return { ...r, world, conns }; };

it.each([1, 2, 3])("accepts a shared event with different retained history (capacity %i)", async keep => {
  let now = T0;
  const presence = defineFeed({ name: "presence", keep, shape: { where: "string" }, connect: () => Promise.resolve() });
  const dim = state({ initial: false, on: { toggle: (v: boolean) => !v } });
  const { mark } = defineActions({ mark: action<string>(() => undefined) });
  const read = (view: View) => { const last = view.data(presence).value?.at(-1); if (last === undefined) return undefined; return (view.state(dim) ? "dim-" : "") + last.where; };
  const deck = (label: string) => defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "presence", read, enter: item => mark(`${label}:${item}`) })] });
  const a = feedWorld(); const old = mountDeck(deck("old"), {  at: MONDAY, world: a.world, now: () => now, log: () => undefined }); await flush();
  now = T0 + 1_000; a.conns[0]?.emit({ where: "home" }); await flush();
  now = T0 + 2_000; a.conns[0]?.emit({ where: "car" }); await flush();
  now = T0 + 5_000; const b = feedWorld(); const logs: string[] = [];
  const candidate = mountDeck(deck("new"), {  at: new Date(now), committed: false, world: b.world, now: () => now, log: line => { logs.push(line); } }); await flush();
  now = T0 + 10_000; b.conns[0]?.emit({ where: "office" }); await flush();
  now = T0 + 10_001; a.conns[0]?.emit({ where: "office" }); await flush();
  now = T0 + 12_000; candidate.handover.commit(old.handover.retire()); await flush();
  now = T0 + 20_000; candidate.perform(dim.toggle()); await flush();
  expect(marks(a, b)).toEqual(["old:home", "old:car", "old:office", "new:dim-office"]);
  now = T0 + 3_600_000; candidate.advanceTo(new Date(now)); await flush();
  const performed = marks(a, b);
  expect(performed).toEqual(["old:home", "old:car", "old:office", "new:dim-office"]);
  expect(logs).toEqual(["the reaction presence: on push: presence used an earlier matching report", "the reaction presence: on push: UI state or page may have restarted"]);
  old.stop(); candidate.stop();
});


it("preserves report waits and diagnostics through three replacements", async () => {
  let now = T0;
  const source = defineSource({ name: "cal", shape: { busy: "boolean" }, cadenceMs: 30_000, fetch: () => Promise.resolve({ busy: false }) });
  const dim = state({ initial: false, on: { toggle: (value: boolean) => !value } });
  const { mark } = defineActions({ mark: action<string>(() => undefined) });
  const read = (view: View) => `${view.state(dim) ? "dim-" : ""}${view.data(source).value?.busy === true ? "busy" : "free"}`;
  const definition = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "lights", read, enter: mark })] });
  const mk = (offset: number, logs: string[]) => { const w = recordingWorld(); const d = mountDeck(definition, {  at: new Date(T0 + offset), committed: false, world: w.world, now: () => now, log: line => { logs.push(line); } }); return { w, d }; };
  const aw = recordingWorld(); const a = mountDeck(definition, {  at: MONDAY, world: aw.world, now: () => now }); aw.answer(source, { busy: false }); await flush();
  const bl: string[] = [], cl: string[] = [], dl: string[] = [];
  now = T0 + 5_000; const b = mk(5_000, bl); b.w.answer(source, { busy: false }); await flush();
  now = T0 + 6_000; const c = mk(6_000, cl); c.w.answer(source, { busy: false }); await flush();
  now = T0 + 7_000; const d = mk(7_000, dl); d.w.answer(source, { busy: false }); await flush();
  now = T0 + 30_000; a.advanceTo(new Date(now)); aw.answer(source, { busy: true }); await flush();
  now += 1_000; b.d.handover.commit(a.handover.retire()); await flush();
  now += 1_000; b.d.perform(dim.toggle()); await flush();
  now += 1_000; c.d.handover.commit(structuredClone(b.d.handover.retire())); await flush();
  now += 1_000; c.d.perform(dim.toggle()); await flush();
  now += 1_000; d.d.handover.commit(structuredClone(c.d.handover.retire())); await flush();
  now += 1_000; d.d.perform(dim.toggle()); await flush();
  const before = marks(b.w, c.w, d.w);
  now = T0 + 40_000; d.d.advanceTo(new Date(now)); d.w.answer(source, { busy: true }); await flush();
  expect(before).toEqual([]);
  expect(marks(d.w)).toEqual(["dim-busy"]);
  for (const logs of [bl, cl, dl]) expect(logs.filter(line => line.includes("waiting on push"))).toEqual(["the reaction lights: waiting on push: cal has not caught up"]);
  a.stop(); b.d.stop(); c.d.stop(); d.d.stop();
});


it("retains a skipped dependency floor when the selector matched before commit", async () => {
  let now = T0;
  const focus = defineSource({ name: "fastFocus", shape: { running: "boolean" }, cadenceMs: 2_000, fetch: () => Promise.resolve({ running: true }) });
  const dnd = defineSource({ name: "slowDnd", shape: { on: "boolean" }, cadenceMs: 60_000, fetch: () => Promise.resolve({ on: false }) });
  const { mark } = defineActions({ mark: action<string>(() => undefined) });
  const read = (view: View) => { const f = view.data(focus).value; if (f === undefined) return undefined; if (!f.running) return "idle"; const d = view.data(dnd).value; if (d === undefined) return undefined; return d.on ? "quiet" : "focus"; };
  const deck = (label: string) => defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "focus branch", read, enter: item => mark(`${label}:${item}`) })] });
  const aw = recordingWorld(); const a = mountDeck(deck("old"), {  at: MONDAY, world: aw.world, now: () => now, log: () => undefined });
  aw.answer(focus, { running: true }); await flush(); aw.answer(dnd, { on: false }); await flush();
  now = T0 + 5_000; const bw = recordingWorld(); const logs: string[] = [];
  const b = mountDeck(deck("new"), {  at: new Date(now), committed: false, world: bw.world, now: () => now, log: line => { logs.push(line); } });
  bw.answer(focus, { running: true }); await flush(); bw.answer(dnd, { on: false }); await flush();
  now = T0 + 60_000; a.advanceTo(new Date(now)); aw.answer(dnd, { on: true }); await flush(); aw.answer(focus, { running: false }); await flush();
  now = T0 + 62_000; b.advanceTo(new Date(now)); bw.answer(focus, { running: false }); await flush();
  now = T0 + 63_000; b.handover.commit(a.handover.retire()); await flush();
  now = T0 + 64_000; b.advanceTo(new Date(now)); bw.answer(focus, { running: true }); await flush();
  now = T0 + 65_000; b.advanceTo(new Date(now)); bw.answer(dnd, { on: true }); await flush();
  expect(marks(aw, bw)).toEqual(["old:quiet", "old:idle", "new:quiet"]);
  expect(logs).toEqual(["the reaction focus branch: waiting on push: slowDnd has not caught up"]);
  a.stop(); b.stop();
});

it("rejects a completed item whose report differs from a later cached report", async () => {
  let now = T0;
  const s = defineSource({ name: "primaryReport", shape: { v: "string" }, cadenceMs: 30_000, fetch: () => Promise.resolve({ v: "X" }) });
  const t = defineSource({ name: "auxiliaryReport", shape: { ok: "boolean" }, cadenceMs: 10_000, fetch: () => Promise.resolve({ ok: true }) });
  const { mark } = defineActions({ mark: action<string>(() => undefined) });
  const read = (view: View) => { const sv = view.data(s).value; const tv = view.data(t).value; if (sv === undefined || tv === undefined) return undefined; return sv.v; };
  const deck = (label: string) => defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "combined reports", read, enter: item => mark(`${label}:${item}`) })] });
  const aw = recordingWorld(); const a = mountDeck(deck("old"), {  at: MONDAY, world: aw.world, now: () => now, log: () => undefined });
  aw.answer(s, { v: "X" }); await flush(); aw.answer(t, { ok: true }); await flush();
  now = T0 + 5_000; const bw = recordingWorld(); const logs: string[] = []; let tFail = false;
  const b = mountDeck(deck("new"), {  at: new Date(now), committed: false, now: () => now, log: line => { logs.push(line); },
    world: { ...bw.world, fetch: (src, r) => src === t && tFail ? Promise.reject(new Error("t offline")) : bw.world.fetch(src, r) } });
  bw.answer(s, { v: "X" }); await flush(); bw.answer(t, { ok: true }); await flush();
  now = T0 + 30_000; a.advanceTo(new Date(now)); aw.answer(s, { v: "V" }); await flush();
  now = T0 + 31_000; b.advanceTo(new Date(now)); bw.answer(t, { ok: true }); await flush();
  now = T0 + 41_000; tFail = true; b.advanceTo(new Date(now)); await flush(); bw.answer(s, { v: "V" }); await flush();
  now = T0 + 42_000; b.handover.commit(a.handover.retire()); await flush();
  now = T0 + 51_000; b.advanceTo(new Date(now)); await flush();
  expect(marks(aw, bw)).toEqual(["old:V"]);
  a.stop(); b.stop();
});

it("clears independently met reports while another dependency still waits", async () => {
  let now = T0;
  const first = defineSource({name:"firstFloor",shape:{n:"integer"},cadenceMs:30_000,fetch:()=>Promise.resolve({n:0})});
  const second = defineSource({name:"secondFloor",shape:{n:"integer"},cadenceMs:30_000,fetch:()=>Promise.resolve({n:0})});
  const { mark } = defineActions({ mark: action<string>(() => undefined) });
  const read = (view: View) => { const a=view.data(first).value?.n; const b=view.data(second).value?.n; return a===undefined || b===undefined ? undefined : `${String(a)}:${String(b)}`; };
  const definition=defineDeck({device:STREAM_DECK_PLUS_XL,pages:[page("home",[])],reactions:[reaction({name:"two floors",read,enter:mark})]});
  const aw=recordingWorld(); const a=mountDeck(definition,{ at:MONDAY,world:aw.world,now:()=>now});
  aw.answer(first,{n:0}); aw.answer(second,{n:0}); await flush();
  now=T0+5_000; const bw=recordingWorld(); const logs:string[]=[];
  const b=mountDeck(definition,{ at:new Date(now),committed:false,world:bw.world,now:()=>now,log:line=>{logs.push(line);}});
  bw.answer(first,{n:0}); bw.answer(second,{n:0}); await flush();
  now=T0+30_000; a.advanceTo(new Date(now)); aw.answer(first,{n:1}); aw.answer(second,{n:1}); await flush();
  now+=2_000; b.handover.commit(a.handover.retire()); b.frame(); b.frame();
  expect(logs).toEqual(["the reaction two floors: waiting on push: firstFloor has not caught up","the reaction two floors: waiting on push: secondFloor has not caught up"]);
  now=T0+36_000; b.advanceTo(new Date(T0+35_000)); bw.answer(first,{n:1}); await flush();
  now=T0+20_000; b.advanceTo(new Date(T0+65_000)); bw.answer(first,{n:2}); await flush();
  now=T0+70_000; bw.answer(second,{n:1}); await flush();
  expect(marks(bw)).toEqual(["2:1"]); expect(logs).toHaveLength(2); a.stop(); b.stop();
});

it("reports a loaded own root even while a different required read withholds its baseline", async () => {
  const held=defineKeptSource({name:"pendingOwnRoot",shape:{n:"integer"},initial:{n:0}});
  const polled=defineSource({name:"pendingRootClock",shape:{ok:"boolean"},fetch:()=>Promise.resolve({ok:true})});
  const { update,mark }=defineActions({update:action(()=>undefined,{expect:()=>held.patch(()=>({n:1}))}),mark:action<number>(()=>undefined)});
  const read=(view:View)=>{const n=view.data(held).value?.n; return view.data(polled).value?.ok===true ? n : undefined;};
  const definition=defineDeck({device:STREAM_DECK_PLUS_XL,pages:[page("home",[])],reactions:[reaction({name:"root waiting",read,enter:mark})]});
  const aw=recordingWorld(); aw.failing.save="sentinel save failure";
  const a=mountDeck(definition,{ at:MONDAY,world:aw.world,log:()=>undefined}); aw.answer(polled,{ok:true}); await flush(); a.perform(update()); await flush();
  const bw=recordingWorld(); const b=mountDeck(definition,{ at:new Date(T0+1_000),committed:false,world:bw.world,log:()=>undefined}); await flush(); b.handover.commit(a.handover.retire()); await flush();
  const history=snapshotOf(b.handover.retire()); const report=history.kept.find(value=>value.name===held.name);
  expect(report?.held?.revision).toBe(0); expect(report?.saved).toEqual(report?.held); expect(history.readings[0]?.item).toBe(1);
  expect(marks(bw)).toEqual([]); a.stop(); b.stop();
});

it("defers report fingerprints until replacement and reuses each report's result", async () => {
  const hashed=vi.spyOn(digests,"reportDigest");
  const source=defineSource({name:"lazyReports",shape:{n:"integer"},cadenceMs:1_000,fetch:()=>Promise.resolve({n:0})});
  const feed=defineFeed({name:"lazyFeed",keep:1_000,shape:{n:"integer"},connect:()=>Promise.resolve()});
  const read=(view:View)=>{view.data(feed);return view.data(source).value?.n;};
  const definition=defineDeck({device:STREAM_DECK_PLUS_XL,pages:[page("home",[])],reactions:[reaction({name:"lazy",read,enter:[]})]});
  const world=recordingWorld(); const connections:Connection[]=[];
  const port:World={...world.world,connect:(_source,connection)=>{connections.push(connection);return new Promise(()=>undefined);}};
  const deck=mountDeck(definition,{ at:MONDAY,world:port});
  try {
    world.answer(source,{n:0}); await flush(); deck.advanceTo(new Date(T0+1_000)); world.answer(source,{n:1}); await flush();
    connections[0]?.emit({n:1}); connections[0]?.emit({n:2}); await flush();
    deck.frame(); expect(hashed).not.toHaveBeenCalled();
    deck.handover.retire(); const count=hashed.mock.calls.length; expect(count).toBe(2);
  } finally {deck.stop();hashed.mockRestore();}
});

it("preserves one saved transition when a host drains the old writer before the new load", async () => {
  let file:unknown={n:0};
  const drain=Promise.withResolvers<undefined>(); let finish=()=>undefined;
  const source=defineKeptSource({name:"drainedRoot",shape:{n:"integer"},initial:{n:0}});
  const { bump,mark }=defineActions({bump:action(()=>undefined,{expect:()=>source.patch(()=>({n:1}))}),mark:action<string>(()=>undefined)});
  const read=(view:View)=>view.data(source).value?.n;
  const definition=(label:string)=>defineDeck({device:STREAM_DECK_PLUS_XL,pages:[page("home",[])],reactions:[reaction({name:"saved transition",read,enter:n=>mark(`${label}:${String(n)}`)})]});
  const aw=recordingWorld();
  const a=mountDeck(definition("old"),{ at:MONDAY,world:{...aw.world,load:()=>Promise.resolve(file),keep:(_source,value)=>new Promise<void>(resolve=>{finish=()=>{file=value;resolve();};})}});
  await flush(); a.perform(bump()); await flush();
  const bw=recordingWorld(); let loaded=false;
  const b=mountDeck(definition("middle"),{ at:new Date(T0+1_000),committed:false,world:{...bw.world,load:async()=>{await drain.promise;loaded=true;return file;}},log:()=>undefined});
  b.handover.commit(a.handover.retire()); await flush(); expect(loaded).toBe(false);
  finish(); await flush(); drain.resolve(undefined); await flush(); expect(loaded).toBe(true);
  const cw=recordingWorld(); const c=mountDeck(definition("last"),{ at:new Date(T0+2_000),committed:false,world:{...cw.world,load:()=>Promise.resolve(file)}});
  await flush(); c.handover.commit(b.handover.retire()); await flush();
  expect(marks(aw,bw,cw)).toEqual(["old:1"]); a.stop(); b.stop(); c.stop();
});

it("accepts an inherited feed event anywhere in the candidate's retained window", async () => {
  let now=T0;
  const source=defineFeed({name:"window",keep:3,shape:{where:"string"},connect:()=>Promise.resolve()});
  const {mark}=defineActions({mark:action<string>(()=>undefined)});
  const wake=state({initial:0,on:{pulse:(n:number)=>n+1}});
  const read=(view:View)=>{view.state(wake);return view.data(source).value?.at(-1)?.where;};
  const definition=defineDeck({device:STREAM_DECK_PLUS_XL,pages:[page("home",[])],reactions:[reaction({name:"window",read,enter:mark})]});
  const world=()=>{const w=recordingWorld();const connections:Connection[]=[];return {...w,connections,world:{...w.world,connect:(_source:unknown,connection:Connection)=>{connections.push(connection);return new Promise<void>(()=>undefined);}}};};
  const aw=world();const a=mountDeck(definition,{ at:MONDAY,world:aw.world,now:()=>now});await flush();
  now=T0+5_000;const bw=world();const b=mountDeck(definition,{ at:new Date(now),committed:false,world:bw.world,now:()=>now});await flush();
  now=T0+10_000;bw.connections[0]?.emit({where:"office"});await flush();
  now=T0+20_000;bw.connections[0]?.emit({where:"car"});await flush();
  now=T0+30_000;aw.connections[0]?.emit({where:"office"});await flush();
  now=T0+32_000;b.handover.commit(a.handover.retire());await flush();
  expect(marks(bw)).toEqual([]); now+=1_000;b.perform(wake.pulse());await flush();
  expect(marks(bw)).toEqual(["car"]);a.stop();b.stop();
});
