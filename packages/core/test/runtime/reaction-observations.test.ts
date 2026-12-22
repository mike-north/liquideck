/** Replacement decisions use settled reads and preserve the complete recovery turn. */
import { olderEvidence } from "./reaction-history-fixtures.js";
import { snapshotOf } from "../../src/reaction-history.js";
import { expect, it } from "vitest";
import { STREAM_DECK_PLUS_XL, action, at, defineActions, defineDeck, defineKeptSource, defineSource, key, mountDeck, page, reaction, state, type View } from "../../src/index.js";
import { MONDAY, flush, later, recordingWorld } from "./helpers.js";

it.each([
  ["kept", false], ["kept", true], ["polled", false], ["polled", true],
] as const)("does not classify an unreached conditional dependency during a pending %s read (new input: %s)", async (kind, changed) => {
  const focus = kind === "kept"
    ? defineKeptSource({ name: "conditionalFocus", shape: { running: "boolean" }, initial: { running: true } })
    : defineSource({ name: "conditionalFocus", shape: { running: "boolean" }, cadenceMs: 30_000, fetch: () => Promise.resolve({ running: true }) });
  const dnd = defineKeptSource({ name: "conditionalDnd", shape: { on: "boolean" }, initial: { on: false } });
  const manual = state({ initial: false, on: { select: () => true } });
  const { mark } = defineActions({ mark: action<string>(() => undefined) });
  const read = (view: View) => {
    const current = view.data(focus).value;
    if (current?.running !== true) return "idle";
    const quiet = view.data(dnd).value;
    return quiet === undefined ? undefined : view.state(manual) ? "manual" : quiet.on ? "quiet" : "running";
  };
  const definition = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "conditional", read, enter: mark })] });
  const oldWorld = recordingWorld();
  const old = mountDeck(definition, {  at: MONDAY, world: oldWorld.world });
  if (kind === "polled") { oldWorld.answer(focus, { running: true }); }
  await flush();
  const focusLoad = Promise.withResolvers<unknown>(); const dndLoad = Promise.withResolvers<unknown>();
  const nextWorld = recordingWorld(); const logs: string[] = []; const loads: string[] = [];
  const candidate = mountDeck(definition, {  at: later(2_000), committed: false, world: { ...nextWorld.world, load: source => {
    loads.push(source.name);
    return source.name === focus.name ? focusLoad.promise : dndLoad.promise;
  } }, log: line => { logs.push(line); } });
  candidate.handover.commit(old.handover.retire());
  if (changed) { candidate.perform(manual.select()); }
  expect(logs).toEqual(kind === "polled" ? ["the reaction conditional: waiting on push: conditionalFocus has not caught up"] : []);
  expect(loads).not.toContain(dnd.name);
  expect(nextWorld.runs).toEqual([]);
  if (kind === "kept") { focusLoad.resolve({ running: true }); }
  else { nextWorld.answer(focus, { running: true }); }
  await flush();
  expect(logs).toEqual(kind === "polled" ? ["the reaction conditional: waiting on push: conditionalFocus has not caught up"] : []);
  expect(loads.filter(name => name === dnd.name)).toHaveLength(1);
  dndLoad.resolve({ on: false }); await flush();
  // Only a differing initial comparison using local state emits the push notice.
  expect(logs).toEqual([
    ...(kind === "polled" ? ["the reaction conditional: waiting on push: conditionalFocus has not caught up"] : []),
    ...(changed ? ["the reaction conditional: on push: UI state or page may have restarted"] : []),
  ]);
  expect(nextWorld.runs.map(({ request }) => request.payload)).toEqual(changed ? ["manual"] : []);
  candidate.advanceTo(later(3_000)); candidate.frame(); await flush();
  expect(nextWorld.runs.map(({ request }) => request.payload)).toEqual(changed ? ["manual"] : []);
  old.stop(); candidate.stop();
});

it.each([true, false])("keeps synchronous replay inside the load recovery turn (receipt evidence: %s)", async receipt => {
  const focus = defineKeptSource({ name: "replayFocus", shape: { running: "boolean" }, initial: { running: true } });
  const dnd = defineKeptSource({ name: "replayDnd", shape: { n: "integer" }, initial: { n: 0 } });
  const { end, quiet, mark } = defineActions({
    end: action(() => undefined, { expect: () => focus.patch(() => ({ running: false })) }),
    quiet: action(() => undefined, { expect: () => dnd.patch(({ n }) => ({ n: n + 1 })) }),
    mark: action<string>(() => undefined),
  });
  const read = (view: View) => {
    const current = view.data(focus).value;
    if (current === undefined) return undefined;
    if (current.running) return "focusing";
    return view.data(dnd).value === undefined ? undefined : "idle";
  };
  /** A visible independent read makes DND available before the focus load. */
  const status = key({ read: view => view.data(dnd), show: () => null });
  const definition = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [at(0, 0, status)])], reactions: [reaction({ name: "replay", read, enter: mark })] });
  const oldWorld = recordingWorld();
  const old = mountDeck(definition, {  at: MONDAY, world: oldWorld.world, log: () => undefined });
  await flush();
  old.perform(quiet()); old.perform(quiet()); old.perform(quiet()); await flush();
  old.advanceTo(later(1_000)); oldWorld.failing.save = "disk full"; old.perform(end()); await flush();
  const history = old.handover.retire();
  expect(snapshotOf(history).readings[0]?.item).toBe("idle");
  expect(snapshotOf(history).kept.find(report => report.name === focus.name)?.held?.revision).toBe(1);
  expect(snapshotOf(history).kept.find(report => report.name === focus.name)?.saved?.revision).toBe(0);
  expect(snapshotOf(history).kept.find(report => report.name === dnd.name)?.saved?.revision).toBe(3);
  const load = Promise.withResolvers<unknown>(); const nextWorld = recordingWorld();
  const logs: string[] = []; const during: string[][] = [];
  let replayed = false;
  const candidate = mountDeck(definition, {  at: later(2_000), committed: false, world: { ...nextWorld.world,
    load: source => source.name === focus.name ? load.promise : Promise.resolve({ n: 3 }),
  }, log: line => { logs.push(line); }, changed: () => {
    if (replayed || candidate.read(focus).value?.running !== true) return;
    replayed = true;
    during.push([...logs]);
    candidate.perform(end());
    during.push([...logs]);
  } });
  candidate.handover.commit(receipt ? olderEvidence(history) : history); await flush();
  load.resolve({ running: true }); await flush();
  expect(replayed).toBe(true);
  expect(during).toEqual([[], []]);
  expect(nextWorld.runs.map(({ request }) => request.action)).toEqual(["end"]);
  expect([...oldWorld.runs, ...nextWorld.runs].filter(({ request }) => request.action === "mark").map(({ request }) => request.payload)).toEqual(["idle"]);
  expect(logs).toEqual([`the reaction replay: starting fresh on push: ${receipt ? "its kept data went back to an older saved revision" : "its kept revision could not be established"}`]);
  old.stop(); candidate.stop();
});

it("does not retry a failed kept read on clock beats even when that reaction reads time", async () => {
  const source = defineKeptSource({ name: "clockRetry", shape: { n: "integer" }, initial: { n: 0 } });
  const read = (view: View) => view.now.getTime() < 0 ? undefined : view.data(source).value?.n;
  const definition = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "clock retry", read, enter: [] })] });
  const old = mountDeck(definition, {  at: MONDAY, world: recordingWorld().world }); await flush();
  let attempts = 0;
  const nextWorld = recordingWorld();
  const candidate = mountDeck(definition, {  at: later(1_000), committed: false, world: { ...nextWorld.world, load: () => {
    attempts += 1; return Promise.reject(new Error("read failed"));
  } }, log: () => undefined });
  candidate.handover.commit(old.handover.retire()); await flush();
  candidate.advanceTo(later(1_125)); await flush(); candidate.advanceTo(later(2_000)); await flush();
  expect(attempts).toBe(1);
  old.stop(); candidate.stop();
});

it("retries shared failed reads on ordinary input and consulted successful reports even without tracked changes", async () => {
  const source = defineKeptSource({ name: "eventRetry", shape: { n: "integer" }, initial: { n: 0 } });
  const reports = defineSource({ name: "retryReports", shape: { n: "integer" }, cadenceMs: 1_000, fetch: () => Promise.resolve({ n: 0 }) });
  const unrelated = state({ initial: 0, on: { pulse: (value: number) => value + 1 } });
  const read = (view: View) => { view.data(reports); return view.data(source).value?.n; };
  const visible = key({ read: view => view.data(reports), show: () => null });
  const definition = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [at(0, 0, visible)])], reactions: [
    reaction({ name: "event first", read, enter: [] }), reaction({ name: "event second", read, enter: [] }),
  ] });
  const oldWorld = recordingWorld(); const old = mountDeck(definition, {  at: MONDAY, world: oldWorld.world });
  oldWorld.answer(reports, { n: 0 }); await flush();
  const nextWorld = recordingWorld(); const attempt = Promise.withResolvers<unknown>(); let attempts = 0;
  const candidate = mountDeck(definition, {  at: later(1_000), committed: false, world: { ...nextWorld.world, load: () => {
    attempts += 1;
    return attempts === 1 ? Promise.reject(new Error("read failed")) : attempt.promise;
  } }, log: () => undefined });
  candidate.handover.commit(old.handover.retire()); await flush();
  candidate.perform(unrelated.pulse());
  expect(attempts).toBe(2);
  nextWorld.answer(reports, { n: 1 }); await flush();
  candidate.perform(unrelated.pulse());
  expect(attempts).toBe(2);
  attempt.reject(new Error("still failed")); await flush(); await flush();
  expect(attempts).toBe(2);
  candidate.advanceTo(later(2_000)); nextWorld.answer(reports, { n: 2 }); await flush();
  expect(attempts).toBe(3);
  old.stop(); candidate.stop();
});

it("names an omitted carried source separately from missing revision evidence", async () => {
  const source = defineKeptSource({ name: "droppedReason", shape: { n: "integer" }, initial: { n: 0 } });
  const read = (view: View) => view.now.getTime() >= later(1_000).getTime() ? "manual" : view.data(source).value?.n;
  const definition = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "dropped", read, enter: [] })] });
  const old = mountDeck(definition, {  at: MONDAY, world: recordingWorld().world }); await flush();
  const logs: string[] = [];
  const candidate = mountDeck(definition, {  at: later(2_000), committed: false, world: recordingWorld().world, log: line => { logs.push(line); } });
  candidate.handover.commit(old.handover.retire());
  expect(logs).toEqual(["the reaction dropped: starting fresh on push: a carried kept source is no longer read"]);
  old.stop(); candidate.stop();
});

it.each(["released", "unconfirmed-writer"] as const)("holds history without retries when the storage authority is %s", async authority => {
  const source = defineKeptSource({ name: "closedRetry", shape: { n: "integer" }, initial: { n: 0 } });
  const reports = defineSource({ name: "closedReports", shape: { n: "integer" }, fetch: () => Promise.resolve({ n: 0 }) });
  const unrelated = state({ initial: 0, on: { pulse: (value: number) => value + 1 } });
  const read = (view: View) => view.now.getTime() < 0 ? undefined : view.data(source).value?.n;
  const visible = key({ read: view => view.data(reports), show: () => null });
  const definition = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [at(0, 0, visible)])], reactions: [reaction({ name: "closed retry", read, enter: [] })] });
  const oldWorld = recordingWorld(); const old = mountDeck(definition, {  at: MONDAY, world: oldWorld.world });
  oldWorld.answer(reports, { n: 0 }); await flush();
  const nextWorld = recordingWorld(); let attempts = 0; const logs: string[] = [];
  const candidate = mountDeck(definition, {  at: later(1_000), committed: false, world: { ...nextWorld.world,
    canRetryLoad: () => false,
    load: () => { attempts += 1; return Promise.reject(new Error(`storage ${authority}`)); },
  }, log: line => { logs.push(line); } });
  const history = old.handover.retire(); candidate.handover.commit(history); await flush();
  expect(logs.filter(line => line.startsWith("the reaction"))).toEqual([]);
  candidate.replugged(); await flush();
  expect(attempts).toBe(1);
  candidate.advanceTo(later(1_125)); candidate.perform(unrelated.pulse());
  nextWorld.answer(reports, { n: 1 }); await flush();
  expect(attempts).toBe(1);
  expect(nextWorld.runs).toEqual([]);
  expect(logs.filter(line => line.startsWith("the reaction"))).toHaveLength(0);
  expect(snapshotOf(candidate.handover.retire()).readings).toEqual(snapshotOf(history).readings);
  old.stop(); candidate.stop();
});

it("rejects an explicit kept read after retry authority is withdrawn instead of leaving it waiting", async () => {
  const source = defineKeptSource({ name: "closedExplicitRead", shape: { n: "integer" }, initial: { n: 0 } });
  const { inspect } = defineActions({ inspect: action(() => undefined) });
  const world = recordingWorld(); let attempts = 0;
  const running = mountDeck(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])] }), {  at: MONDAY, world: { ...world.world,
    canRetryLoad: () => false,
    load: () => { attempts += 1; return Promise.reject(new Error("storage released")); },
  }, log: () => undefined });
  running.perform(inspect());
  const context = world.runs[0]?.request.context;
  if (context === undefined) throw new Error("The inspecting run must have its kept-read port");
  await expect(context.read(source)).rejects.toThrow("storage released");
  await expect(context.read(source)).rejects.toThrow("storage released");
  expect(attempts).toBe(1);
  running.stop();
});

it("retains a point through a failed selector and uses it when that selector recovers", async () => {
  const focus = defineSource({ name: "failedSelector", shape: { running: "boolean" }, cadenceMs: 1_000, fetch: () => Promise.resolve({ running: true }) });
  const dnd = defineKeptSource({ name: "failedSelectorDnd", shape: { on: "boolean" }, initial: { on: false } });
  const manual = state({ initial: false, on: { select: () => true } });
  const { mark } = defineActions({ mark: action<string>(() => undefined) });
  const read = (view: View) => {
    const selected = view.state(manual);
    if (view.data(focus).value?.running !== true) return "unavailable";
    const quiet = view.data(dnd).value;
    return quiet === undefined ? undefined : selected ? "manual" : String(quiet.on);
  };
  const definition = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "failed selector", read, enter: mark })] });
  const oldWorld = recordingWorld(); const old = mountDeck(definition, {  at: MONDAY, world: oldWorld.world });
  oldWorld.answer(focus, { running: true }); await flush();
  const nextWorld = recordingWorld(); const logs: string[] = []; let polls = 0;
  const candidate = mountDeck(definition, {  at: later(1_000), committed: false, world: { ...nextWorld.world, fetch: (source, reads) => ++polls === 1 ? Promise.reject(new Error("selector unavailable")) : nextWorld.world.fetch(source, reads) }, log: line => { logs.push(line); } });
  const history = old.handover.retire(); candidate.handover.commit(history); await flush();
  candidate.perform(manual.select());
  expect(logs.filter(line => line.startsWith("the reaction"))).toEqual(["the reaction failed selector: waiting on push: failedSelector has not caught up"]);
  expect(nextWorld.keptReads.size).toBe(0);
  expect(nextWorld.runs).toEqual([]);
  candidate.advanceTo(later(2_000)); nextWorld.answer(focus, { running: true }); await flush();
  expect(nextWorld.runs.map(({ request }) => request.payload)).toEqual(["manual"]);
  const carried = snapshotOf(candidate.handover.retire()).readings[0];
  expect(carried?.item).toBe("manual");
  expect(snapshotOf(history).readings[0]?.item).toBe("false");
  expect(logs.filter(line => line.startsWith("the reaction"))).toEqual([
    "the reaction failed selector: waiting on push: failedSelector has not caught up",
    "the reaction failed selector: on push: UI state or page may have restarted",
  ]);
  old.stop(); candidate.stop();
});

it("does not grant a kept retry when a different source's report fails", async () => {
  const source = defineKeptSource({ name: "failedReportKept", shape: { n: "integer" }, initial: { n: 0 } });
  const reports = defineSource({ name: "failedReportPolled", shape: { n: "integer" }, fetch: () => Promise.resolve({ n: 0 }) });
  const read = (view: View) => {
    const value = view.data(source).value; const other = view.data(reports).value;
    return value === undefined || other === undefined ? undefined : value.n;
  };
  const definition = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "failed reports", read, enter: [] })] });
  const oldWorld = recordingWorld(); const old = mountDeck(definition, {  at: MONDAY, world: oldWorld.world });
  oldWorld.answer(reports, { n: 0 }); await flush();
  const nextWorld = recordingWorld(); const failure = Promise.withResolvers<unknown>(); let attempts = 0;
  const candidate = mountDeck(definition, {  at: later(1_000), committed: false, world: { ...nextWorld.world,
    load: () => { attempts += 1; return Promise.reject(new Error("kept unavailable")); },
    fetch: () => failure.promise,
  }, log: () => undefined });
  candidate.handover.commit(old.handover.retire()); await flush();
  failure.reject(new Error("report failed")); await flush(); await flush();
  expect(attempts).toBe(1);
  old.stop(); candidate.stop();
});
