/**
 * Failed reads retain inherited points; retry permission belongs to the observing reaction.
 * Withheld permission models an unconfirmed writer, whose later confirmation can allow a retry.
 */
import { olderEvidence } from "./reaction-history-fixtures.js";
import { snapshotOf } from "../../src/reaction-history.js";
import { expect, it } from "vitest";
import { STREAM_DECK_PLUS_XL, action, at, defineActions, defineDeck, defineKeptSource, defineSource, key, mountDeck, page, reaction, state, type View } from "../../src/index.js";
import { MONDAY, flush, later, recordingWorld } from "./helpers.js";

it.each([true, false])("keeps a deep point through a transient focus failure (initial retry authority: %s)", async retryAllowed => {
  const focus = defineKeptSource({ name: "routineFocus", shape: { running: "boolean", n: "integer" }, initial: { running: false, n: 0 } });
  const dnd = defineKeptSource({ name: "routineDnd", shape: { on: "boolean", n: "integer" }, initial: { on: true, n: 0 } });
  const input = state({ initial: 0, on: { pulse: (n: number) => n + 1 } });
  const { start, quiet, mark } = defineActions({
    start: action(() => undefined, { expect: () => focus.patch(({ n }) => ({ running: true, n: n + 1 })) }),
    quiet: action(() => undefined, { expect: () => dnd.patch(({ n }) => ({ on: true, n: n + 1 })) }),
    mark: action<string>(() => undefined),
  });
  const read = (view: View) => {
    if (view.data(focus).value?.running !== true) return "idle";
    return view.data(dnd).value?.on === true ? "deep" : "focusing";
  };
  const visible = key({ read: view => view.data(dnd), show: () => null });
  const definition = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [at(0, 0, visible)])], reactions: [reaction({ name: "focusMode", read, enter: mark })] });
  const aWorld = recordingWorld(); const a = mountDeck(definition, {  at: MONDAY, world: aWorld.world }); await flush();
  a.perform(quiet()); a.perform(quiet()); a.perform(quiet()); await flush();
  a.perform(start()); a.perform(start()); a.perform(start()); a.perform(start()); await flush();
  const history = a.handover.retire();
  expect(snapshotOf(history).readings[0]?.item).toBe("deep");
  expect(snapshotOf(history).kept.find(report => report.name === focus.name)?.saved?.revision).toBe(4);
  expect(snapshotOf(history).kept.find(report => report.name === dnd.name)?.saved?.revision).toBe(3);
  const bWorld = recordingWorld(); const logs: string[] = []; let attempts = 0;
  const b = mountDeck(definition, {  at: later(1_000), committed: false, world: { ...bWorld.world, canRetryLoad: () => retryAllowed, load: source => {
    if (source.name !== focus.name) return Promise.resolve({ on: true, n: 3 });
    attempts += 1;
    return attempts === 1 ? Promise.reject(new Error("focus temporarily unavailable")) : Promise.resolve({ running: true, n: 4 });
  } }, log: line => { logs.push(line); } });
  b.handover.commit(history); await flush();
  expect(logs.filter(line => line.startsWith("the reaction"))).toEqual([]);
  expect(bWorld.runs).toEqual([]);
  b.perform(input.pulse()); await flush();
  expect(attempts).toBe(retryAllowed ? 2 : 1);
  retryAllowed = true; b.perform(input.pulse()); await flush();
  expect(attempts).toBe(2);
  expect(logs.filter(line => line.startsWith("the reaction"))).toEqual([]);
  expect(aWorld.runs.filter(({ request }) => request.action === "mark").map(({ request }) => request.payload)).toEqual(["deep"]);
  expect(bWorld.runs).toEqual([]);
  expect(snapshotOf(b.handover.retire()).readings[0]?.item).toBe("deep");
  a.stop(); b.stop();
});

it("waits for a calendar value after a failed first poll before comparing quiet", async () => {
  const calendar = defineSource({ name: "meetingCalendar", shape: { meeting: "boolean" }, cadenceMs: 1_000, fetch: () => Promise.resolve({ meeting: true }) });
  const dnd = defineKeptSource({ name: "meetingDnd", shape: { on: "boolean" }, initial: { on: true } });
  const { mark } = defineActions({ mark: action<string>(() => undefined) });
  const read = (view: View) => view.data(calendar).value?.meeting === true ? view.data(dnd).value?.on === true ? "quiet" : "meeting" : "idle";
  const definition = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "meetingLights", read, enter: mark })] });
  const aWorld = recordingWorld(); const a = mountDeck(definition, {  at: MONDAY, world: aWorld.world });
  aWorld.answer(calendar, { meeting: false }); await flush();
  // Load DND independently so the meeting is a real transition, not its first report.
  a.read(dnd); await flush();
  a.advanceTo(later(1_000)); aWorld.answer(calendar, { meeting: true }); await flush();
  const history = a.handover.retire(); expect(snapshotOf(history).readings[0]?.item).toBe("quiet");
  const bWorld = recordingWorld(); const logs: string[] = []; let polls = 0;
  const b = mountDeck(definition, {  at: later(2_000), committed: false, world: { ...bWorld.world,
    fetch: () => { polls += 1; return polls === 1 ? Promise.reject(new Error("calendar unavailable")) : Promise.resolve({ meeting: true }); },
    load: () => Promise.resolve({ on: true }),
  }, log: line => { logs.push(line); } });
  b.handover.commit(history); await flush();
  expect(logs.filter(line => line.startsWith("the reaction"))).toEqual(["the reaction meetingLights: waiting on push: meetingCalendar has not caught up"]);
  expect(bWorld.runs).toEqual([]);
  b.advanceTo(later(3_000)); await flush();
  expect(polls).toBe(2);
  expect(logs.filter(line => line.startsWith("the reaction"))).toEqual(["the reaction meetingLights: waiting on push: meetingCalendar has not caught up"]);
  expect(aWorld.runs.map(({ request }) => request.payload)).toEqual(["quiet"]);
  expect(bWorld.runs).toEqual([]);
  expect(snapshotOf(b.handover.retire()).readings[0]?.item).toBe("quiet");
  a.stop(); b.stop();
});

it.each([true, false])("does not baseline disk-full recovery after a failed focus read (initial retry authority: %s)", async retryAllowed => {
  const focus = defineKeptSource({ name: "failedWalkFocus", shape: { running: "boolean" }, initial: { running: true } });
  const dnd = defineKeptSource({ name: "failedWalkDnd", shape: { n: "integer" }, initial: { n: 0 } });
  const input = state({ initial: 0, on: { pulse: (n: number) => n + 1 } });
  const { end, quiet, mark } = defineActions({
    end: action(() => undefined, { expect: () => focus.patch(() => ({ running: false })) }),
    quiet: action(() => undefined, { expect: () => dnd.patch(({ n }) => ({ n: n + 1 })) }),
    mark: action<string>(() => undefined),
  });
  const read = (view: View) => {
    // Both dependencies are consulted before a failed focus can return its fallback item.
    view.data(dnd);
    return view.data(focus).value?.running === false ? "idle" : "focusing";
  };
  const definition = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "failed walk", read, enter: mark })] });
  const aWorld = recordingWorld(); const a = mountDeck(definition, {  at: MONDAY, world: aWorld.world, log: () => undefined }); await flush();
  a.perform(quiet()); a.perform(quiet()); await flush();
  aWorld.failing.save = "disk full"; a.perform(quiet()); a.perform(end()); await flush();
  const history = a.handover.retire();
  expect(snapshotOf(history).readings[0]?.item).toBe("idle");
  expect(snapshotOf(history).kept.find(report => report.name === focus.name)?.saved?.revision).toBe(0);
  expect(snapshotOf(history).kept.find(report => report.name === focus.name)?.held?.revision).toBe(1);
  expect(snapshotOf(history).kept.find(report => report.name === dnd.name)?.saved?.revision).toBe(2);
  expect(snapshotOf(history).kept.find(report => report.name === dnd.name)?.held?.revision).toBe(3);
  const bWorld = recordingWorld(); const logs: string[] = []; const during: string[][] = [];
  const focusLoad = Promise.withResolvers<unknown>(); let attempts = 0; let replayed = false;
  const b = mountDeck(definition, {  at: later(1_000), committed: false, world: { ...bWorld.world, canRetryLoad: () => retryAllowed, load: source => {
    if (source.name === dnd.name) return Promise.resolve({ n: 2 });
    attempts += 1;
    return attempts === 1 ? Promise.reject(new Error("focus load failed")) : focusLoad.promise;
  } }, log: line => { logs.push(line); }, changed: () => {
    if (replayed || b.read(focus).value?.running !== true) return;
    replayed = true; during.push(logs.filter(line => line.startsWith("the reaction")));
    b.perform(end()); during.push(logs.filter(line => line.startsWith("the reaction")));
  } });
  b.handover.commit(olderEvidence(history)); await flush();
  expect(logs.filter(line => line.startsWith("the reaction"))).toEqual([]);
  expect(bWorld.runs).toEqual([]);
  b.perform(input.pulse()); await flush();
  expect(attempts).toBe(retryAllowed ? 2 : 1);
  retryAllowed = true; b.perform(input.pulse()); focusLoad.resolve({ running: true }); await flush();
  expect(replayed).toBe(true); expect(during).toEqual([[], []]);
  expect(logs.filter(line => line.startsWith("the reaction"))).toEqual(["the reaction failed walk: starting fresh on push: its kept data went back to an older saved revision"]);
  expect([...aWorld.runs, ...bWorld.runs].filter(({ request }) => request.action === "mark").map(({ request }) => request.payload)).toEqual(["idle"]);
  expect(bWorld.runs.map(({ request }) => request.action)).toEqual(["end"]);
  a.stop(); b.stop();
});

it("does not grant retries from successful reports outside the reaction's reads", async () => {
  const kept = defineKeptSource({ name: "scopedKept", shape: { n: "integer" }, initial: { n: 0 } });
  const reports = defineSource({ name: "outsideReports", shape: { n: "integer" }, cadenceMs: 1_000, fetch: () => Promise.resolve({ n: 0 }) });
  const input = state({ initial: 0, on: { pulse: (n: number) => n + 1 } });
  const visible = key({ read: view => view.data(reports), show: () => null });
  const definition = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [at(0, 0, visible)])], reactions: [reaction({ name: "scoped", read: view => view.data(kept).value?.n, enter: [] })] });
  const aWorld = recordingWorld(); const a = mountDeck(definition, {  at: MONDAY, world: aWorld.world }); aWorld.answer(reports, { n: 0 }); await flush();
  const bWorld = recordingWorld(); let attempts = 0;
  const b = mountDeck(definition, {  at: later(1_000), committed: false, world: { ...bWorld.world, load: () => {
    attempts += 1; return Promise.reject(new Error("kept unavailable"));
  } }, log: () => undefined });
  b.handover.commit(a.handover.retire()); await flush(); expect(attempts).toBe(1);
  bWorld.answer(reports, { n: 1 }); await flush(); expect(attempts).toBe(1);
  b.keyUp(0, 0); b.dialUp(1); await flush(); expect(attempts).toBe(1);
  b.perform(input.pulse()); await flush(); expect(attempts).toBe(2);
  a.stop(); b.stop();
});
