/** Cross-build comparisons preserve source frontiers and entries already performed. */
import { snapshotOf } from "../../src/reaction-history.js";
import { expect, it } from "vitest";
import { STREAM_DECK_PLUS_XL, action, defineActions, defineDeck, defineKeptSource, defineSource, mountDeck, page, reaction, state, type View } from "../../src/index.js";
import { MONDAY, flush, later, recordingWorld } from "./helpers.js";

const T0 = MONDAY.getTime();

it("waits for fresh source reports before entering a changed UI-derived item", async () => {
  let now = T0;
  const calendar = defineSource({ name: "calendar", shape: { busy: "boolean" }, cadenceMs: 30_000, fetch: () => Promise.resolve({ busy: false }) });
  const dim = state({ initial: false, on: { toggle: (v: boolean) => !v } });
  const { mark } = defineActions({ mark: action<string>(() => undefined) });
  const read = (view: View) => {
    const prefix = view.state(dim) ? "dim-" : "";
    const busy = view.data(calendar).value?.busy;
    if (busy === undefined) return undefined;
    return prefix + (busy ? "meeting" : "free");
  };
  const deck = (label: string) => defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "lights", read, enter: item => mark(`${label}:${item}`) })] });
  const oldWorld = recordingWorld();
  const old = mountDeck(deck("old"), {  at: MONDAY, world: oldWorld.world, now: () => now, log: () => undefined });
  oldWorld.answer(calendar, { busy: false }); await flush();            // A :00 free
  const nextWorld = recordingWorld(); const logs: string[] = [];
  now = T0 + 20_000;
  const candidate = mountDeck(deck("new"), {  at: new Date(now), committed: false, world: nextWorld.world, now: () => now, log: line => { logs.push(line); } });
  now = T0 + 25_000; nextWorld.answer(calendar, { busy: false }); await flush(); // B :25 free (before meeting)
  now = T0 + 30_000; old.advanceTo(new Date(now)); oldWorld.answer(calendar, { busy: true }); await flush(); // A :30 meeting -> enters
  now = T0 + 32_000; candidate.handover.commit(old.handover.retire()); await flush();
  now = T0 + 33_000; candidate.perform(dim.toggle()); await flush();      // user toggles dim on the committed candidate
  now = T0 + 55_000; candidate.advanceTo(new Date(now)); nextWorld.answer(calendar, { busy: true }); await flush();
  const performed = [...oldWorld.runs, ...nextWorld.runs].filter(({ request }) => request.action === "mark").map(({ request }) => request.payload);
  expect(performed).toEqual(["old:meeting", "new:dim-meeting"]);
  old.stop(); candidate.stop();
});

it("starts without a push diagnostic when no predecessor exists", async () => {
  const calendar = defineSource({ name: "calendar", shape: { busy: "boolean" }, cadenceMs: 30_000, fetch: () => Promise.resolve({ busy: false }) });
  const { mark } = defineActions({ mark: action<string>(() => undefined) });
  const read = (view: View) => view.data(calendar).value?.busy === true ? "meeting" : "free";
  const definition = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "lights", read, enter: mark })] });
  const world = recordingWorld(); const logs: string[] = [];
  const deck = mountDeck(definition, {  at: MONDAY, committed: false, world: world.world, log: line => { logs.push(line); } });
  world.answer(calendar, { busy: false }); await flush();
  deck.handover.commit();
  expect(logs).toEqual([]);
  deck.stop();
});

it("retains cold-start kept provenance without requiring a write", async () => {
  let value: unknown = { on: true };
  const focus = defineKeptSource({ name: "focus", shape: { on: "boolean" }, initial: { on: false } });
  const { mark } = defineActions({ mark: action<string>(() => undefined) });
  const read = (view: View) => { const d = view.data(focus).value; return d === undefined ? undefined : d.on ? "focus" : "idle"; };
  const definition = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "focus mode", read, enter: mark })] });
  const w1 = recordingWorld();
  const first = mountDeck(definition, {  at: MONDAY, committed: false, world: { ...w1.world, load: () => Promise.resolve(value), keep: (_s, d) => { value = d; return Promise.resolve(); } }, log: () => undefined });
  first.handover.commit(); await flush();
  const history = first.handover.retire();
  const w2 = recordingWorld(); const logs: string[] = [];
  const second = mountDeck(definition, {  at: later(1_000), committed: false, world: { ...w2.world, load: () => Promise.resolve(value), keep: (_s, d) => { value = d; return Promise.resolve(); } }, log: line => { logs.push(line); } });
  await flush();
  second.handover.commit(history); await flush();
  expect(logs.filter(line => line.includes("starting fresh"))).toEqual([]);
  first.stop(); second.stop();
});

it("requires storage evidence before interpreting a failed save as rollback", async () => {
  let value: unknown = { on: true };
  let failing = false;
  const focus = defineKeptSource({ name: "focus", shape: { on: "boolean" }, initial: { on: true } });
  const { end, mark } = defineActions({ end: action(() => undefined, { expect: () => focus.patch(() => ({ on: false })) }), mark: action<string>(() => undefined) });
  const read = (view: View) => { const d = view.data(focus).value; return d === undefined ? undefined : d.on ? "focus" : "idle"; };
  const definition = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "focus mode", read, enter: mark })] });
  const port = () => { const r = recordingWorld(); return { ...r, world: { ...r.world, load: () => Promise.resolve(value), keep: (_s: unknown, d: unknown) => failing ? Promise.reject(new Error("sentinel disk full")) : (value = d, Promise.resolve()) } }; };
  const a = port();
  const old = mountDeck(definition, {  at: MONDAY, world: a.world, log: () => undefined });
  await flush(); failing = true; old.perform(end()); await flush();
  const history = old.handover.retire();
  const report = snapshotOf(history).kept[0];
  const b = port(); const logs: string[] = [];
  const next = mountDeck(definition, {  at: later(1_000), committed: false, world: b.world, log: line => { logs.push(line); } });
  next.handover.commit(history); await flush();
  expect({ held: report?.held?.revision, saved: report?.saved?.revision, saving: report?.saving }).toEqual({ held: 1, saved: 0, saving: false });
  expect(logs.filter(line => line.includes("starting fresh"))).toEqual(["the reaction focus mode: starting fresh on push: its kept revision could not be established"]);
  old.stop(); next.stop();
});

it.each([false, true])("compares conditional sources against the inherited item (narrowing: %s)", async narrowing => {
  let now = T0;
  const focus = defineSource({ name: "focus", shape: { running: "boolean" }, cadenceMs: 30_000, fetch: () => Promise.resolve({ running: false }) });
  const dnd = defineSource({ name: "dnd", shape: { on: "boolean" }, cadenceMs: 30_000, fetch: () => Promise.resolve({ on: false }) });
  const { mark } = defineActions({ mark: action<string>(() => undefined) });
  const read = (view: View) => {
    const f = view.data(focus).value;
    if (f === undefined) return undefined;
    if (!f.running) return "idle";
    const d = view.data(dnd).value;
    return d === undefined ? undefined : d.on ? "quiet" : "running";
  };
  const deck = (label: string) => defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "focus mode", read, enter: item => mark(`${label}:${item}`) })] });
  const oldWorld = recordingWorld();
  const old = mountDeck(deck("old"), {  at: MONDAY, world: oldWorld.world, now: () => now, log: () => undefined });
  oldWorld.answer(focus, { running: narrowing }); await flush();
  if (narrowing) { oldWorld.answer(dnd, { on: false }); await flush(); } // A :00 idle (reads focus only)
  const nextWorld = recordingWorld(); const logs: string[] = [];
  now = T0 + 20_000;
  const candidate = mountDeck(deck("new"), {  at: new Date(now), committed: false, world: nextWorld.world, now: () => now, log: line => { logs.push(line); } });
  nextWorld.answer(focus, { running: !narrowing }); await flush();
  if (!narrowing) { nextWorld.answer(dnd, { on: false }); await flush(); } // focus started at :10; B :20 running
  now = T0 + 22_000; candidate.handover.commit(old.handover.retire()); await flush();
  now = T0 + 50_000; candidate.advanceTo(new Date(now)); nextWorld.answer(focus, { running: !narrowing }); await flush();
  if (!narrowing) { nextWorld.answer(dnd, { on: false }); await flush(); }
  const performed = [...oldWorld.runs, ...nextWorld.runs].filter(({ request }) => request.action === "mark").map(({ request }) => request.payload);
  expect(performed).toEqual([narrowing ? "new:idle" : "new:running"]);
  old.stop(); candidate.stop();
});

it("carries an entry performed with a failed auxiliary refresh and cached data", async () => {
  let now = T0;
  const calendar = defineSource({ name: "calendar", shape: { busy: "boolean" }, cadenceMs: 30_000, fetch: () => Promise.resolve({ busy: false }) });
  const weather = defineSource({ name: "weather", shape: { t: "integer" }, cadenceMs: 30_000, fetch: () => Promise.resolve({ t: 1 }) });
  let weatherFails = false;
  const { mark } = defineActions({ mark: action<string>(() => undefined) });
  const read = (view: View) => { view.data(weather); return view.data(calendar).value?.busy === true ? "meeting" : undefined; };
  const deck = (label: string) => defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "lights", read, enter: mark(label) })] });
  const oldWorld = recordingWorld();
  const oldPort = { ...oldWorld.world, fetch: (source: Parameters<typeof oldWorld.world.fetch>[0], reads: Parameters<typeof oldWorld.world.fetch>[1]) => source.name === "weather" && weatherFails ? Promise.reject(new Error("sentinel weather failure")) : oldWorld.world.fetch(source, reads) };
  const oldLogs: string[] = [];
  const old = mountDeck(deck("old"), {  at: MONDAY, world: oldPort, now: () => now, log: line => { oldLogs.push(line); } });
  oldWorld.answer(calendar, { busy: false }); oldWorld.answer(weather, { t: 1 }); await flush();
  weatherFails = true;
  now = T0 + 30_000; old.advanceTo(new Date(now)); await flush();
  expect(oldLogs).toContain("weather: sentinel weather failure");
  oldWorld.answer(calendar, { busy: true }); await flush();
  const nextWorld = recordingWorld(); const logs: string[] = [];
  const candidate = mountDeck(deck("new"), {  at: new Date(now), committed: false, world: nextWorld.world, now: () => now, log: line => { logs.push(line); } });
  now = T0 + 31_000; nextWorld.answer(calendar, { busy: true }); nextWorld.answer(weather, { t: 1 }); await flush();
  now = T0 + 32_000; const history = old.handover.retire(); candidate.handover.commit(history); await flush();
  const performed = [...oldWorld.runs, ...nextWorld.runs].filter(({ request }) => request.action === "mark").map(({ request }) => request.payload);
  expect(performed).toEqual(["old"]);
  old.stop(); candidate.stop();
});

it.each(["ui", "prefs"] as const)("does not retire the report frontier after an equal item from a %s change", async change => {
  let now = MONDAY.getTime();
  const calendar = defineSource({ name: "equalCalendar", shape: { busy: "boolean" }, cadenceMs: 30_000, fetch: () => Promise.resolve({ busy: false }) });
  const ui = state({ initial: 0, on: { next: (n: number) => n + 1 } });
  const prefs = defineKeptSource({ name: "prefs", shape: { n: "integer" }, initial: { n: 0 } });
  const { update, mark } = defineActions({ update: action(() => undefined, { expect: () => prefs.patch(({ n }) => ({ n: n + 1 })) }), mark: action<string>(() => undefined) });
  const read = (view: View) => { view.state(ui); view.data(prefs); return view.data(calendar).value?.busy === true ? "meeting" : undefined; };
  const definition = (who: string) => defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "equal", read, enter: mark(who) })] });
  const aWorld = recordingWorld(); const a = mountDeck(definition("old"), {  at: MONDAY, world: aWorld.world, now: () => now });
  aWorld.answer(calendar, { busy: false }); await flush();
  const bWorld = recordingWorld(); now += 25_000;
  const b = mountDeck(definition("new"), {  at: new Date(now), committed: false, world: bWorld.world, now: () => now });
  bWorld.answer(calendar, { busy: false }); await flush();
  now = later(30_000).getTime(); a.advanceTo(new Date(now)); aWorld.answer(calendar, { busy: true }); await flush();
  now = later(32_000).getTime(); b.handover.commit(a.handover.retire());
  now = later(33_000).getTime(); b.perform(change === "ui" ? ui.next() : update()); await flush();
  now = later(55_000).getTime(); b.advanceTo(new Date(now)); bWorld.answer(calendar, { busy: true }); await flush();
  expect([...aWorld.runs, ...bWorld.runs].filter(({ request }) => request.action === "mark").map(({ request }) => request.payload)).toEqual(["old"]);
  a.stop(); b.stop();
});

it("matches a calendar reading when the meeting branch first consults its room", async () => {
  let now = MONDAY.getTime();
  const calendar = defineSource({ name: "roomCalendar", shape: { busy: "boolean" }, cadenceMs: 30_000, fetch: () => Promise.resolve({ busy: false }) });
  const room = defineSource({ name: "room", shape: { available: "boolean" }, cadenceMs: 30_000, fetch: () => Promise.resolve({ available: true }) });
  const { mark } = defineActions({ mark: action<string>(() => undefined) });
  const read = (view: View) => view.data(calendar).value?.busy === true ? view.data(room).value?.available === true ? "running" : undefined : "idle";
  const definition = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "room mode", read, enter: mark })] });
  const aWorld = recordingWorld(); const a = mountDeck(definition, {  at: MONDAY, world: aWorld.world, now: () => now });
  aWorld.answer(calendar, { busy: false }); await flush();
  now += 20_000; const bWorld = recordingWorld(); const logs: string[] = [];
  const b = mountDeck(definition, {  at: new Date(now), committed: false, world: bWorld.world, now: () => now, log: line => { logs.push(line); } });
  bWorld.answer(calendar, { busy: true }); await flush(); bWorld.answer(room, { available: true }); await flush();
  now += 2_000; b.handover.commit(a.handover.retire());
  expect(bWorld.runs.map(({ request }) => request.payload)).toEqual(["running"]);
  expect(logs).toEqual([]); a.stop(); b.stop();
});
