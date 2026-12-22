/** Live replacement preserves file evidence without keeping abandoned reads waiting. */
import { snapshotOf, historyOf } from "../../src/reaction-history.js";
import { expect, it } from "vitest";
import { STREAM_DECK_PLUS_XL, action, defineActions, defineDeck, defineKeptSource, mountDeck, page, reaction, state, type View } from "../../src/index.js";
import { MONDAY, flush, later, recordingWorld } from "./helpers.js";

it("starts fresh when its current branch never reads a carried source", async () => {
  const source = defineKeptSource({ name: "unread", shape: { n: "integer" }, initial: { n: 0 } });
  const mode = state({ initial: "manual", on: { select: (_value: string, message: { readonly payload: string }) => message.payload } });
  const { set, mark } = defineActions({ set: action(() => undefined, { expect: () => source.patch(() => ({ n: 1 })) }), mark: action<string>(() => undefined) });
  const read = (view: View) => view.now.getTime() >= later(1_000).getTime() ? view.state(mode) : String(view.data(source).value?.n);
  const definition = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "unread", read, enter: mark })] });
  const originalWorld = recordingWorld();
  originalWorld.failing.save = "not saved";
  const original = mountDeck(definition, {  at: MONDAY, world: originalWorld.world, log: () => undefined });
  await flush(); original.advanceTo(later(500)); original.perform(set()); await flush();
  const history = original.handover.retire();
  const nextWorld = recordingWorld(); const logs: string[] = [];
  const candidate = mountDeck(definition, {  at: later(2_000), committed: false, world: nextWorld.world, log: line => { logs.push(line); } });
  candidate.handover.commit(history); await flush();
  expect(logs).toEqual(["the reaction unread: starting fresh on push: a carried kept source is no longer read"]);
  expect(nextWorld.keptReads.size).toBe(0);
  expect(nextWorld.runs).toEqual([]);
  candidate.advanceTo(later(3_000)); candidate.perform(mode.select("working")); await flush();
  candidate.advanceTo(later(4_000)); await flush();
  expect(nextWorld.runs.map(({ request }) => request.payload)).toEqual(["working"]);
  expect(logs).toHaveLength(1);
  original.stop(); candidate.stop();
});

it("ends the revision wait when a failed load leaves its current branch", async () => {
  const source = defineKeptSource({ name: "failedBranch", shape: { n: "integer" }, initial: { n: 0 } });
  const mode = state({ initial: "manual", on: { select: (_value: string, message: { readonly payload: string }) => message.payload } });
  const { mark } = defineActions({ mark: action<string>(() => undefined) });
  const read = (view: View) => view.now.getTime() >= later(3_000).getTime() ? view.state(mode) : String(view.data(source).value?.n);
  const definition = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "failed branch", read, enter: mark })] });
  const original = mountDeck(definition, {  at: MONDAY, world: recordingWorld().world });
  await flush();
  const nextWorld = recordingWorld(); nextWorld.failing.read = "sentinel read failure";
  const logs: string[] = [];
  const candidate = mountDeck(definition, {  at: later(2_000), committed: false, world: nextWorld.world, log: line => { logs.push(line); } });
  candidate.handover.commit(original.handover.retire()); await flush();
  expect(nextWorld.keptReads.get(source.name)).toBe(1);
  expect(logs.filter(line => line.startsWith("the reaction"))).toEqual([]);
  candidate.advanceTo(later(3_000)); await flush();
  expect(logs.filter(line => line.startsWith("the reaction"))).toEqual(["the reaction failed branch: starting fresh on push: a carried kept source is no longer read"]);
  expect(nextWorld.runs).toEqual([]);
  candidate.advanceTo(later(4_000)); candidate.perform(mode.select("working")); await flush();
  candidate.advanceTo(later(5_000)); await flush();
  expect(nextWorld.runs.map(({ request }) => request.payload)).toEqual(["working"]);
  expect(logs.filter(line => line.startsWith("the reaction"))).toHaveLength(1);
  expect(nextWorld.keptReads.get(source.name)).toBe(1);
  original.stop(); candidate.stop();
});

it.each(["unread", "loading", "failed"] as const)("forwards both inherited revisions through a middle build whose source is %s", async middleState => {
  const source = defineKeptSource({ name: "forwardedReport", shape: { n: "integer" }, initial: { n: 0 } });
  const { set } = defineActions({ set: action(() => undefined, { expect: () => source.patch(() => ({ n: 1 })) }) });
  const definition = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "report", read: view => view.data(source).value?.n, enter: [] })] });
  const originalWorld = recordingWorld(); originalWorld.failing.save = "not saved";
  const original = mountDeck(definition, {  at: MONDAY, world: originalWorld.world, log: () => undefined });
  await flush(); original.advanceTo(later(500)); original.perform(set()); await flush();
  const first = original.handover.retire();
  expect(snapshotOf(first).kept[0]?.held?.revision).toBe(1);
  expect(snapshotOf(first).kept[0]?.saved?.revision).toBe(0);
  const middleWorld = recordingWorld();
  const middleDefinition = middleState === "unread" ? defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])] }) : definition;
  const middle = mountDeck(middleDefinition, {  at: later(1_000), committed: false, world: { ...middleWorld.world,
    load: () => middleState === "failed" ? Promise.reject(new Error("unavailable")) : new Promise(() => undefined),
  }, log: () => undefined });
  middle.handover.commit(first); await flush();
  const forwarded = middle.handover.retire();
  expect(snapshotOf(forwarded).kept).toEqual(snapshotOf(first).kept);
  const lastWorld = recordingWorld();
  const last = mountDeck(definition, {  at: later(2_000), committed: false, world: lastWorld.world, log: () => undefined });
  last.handover.commit(forwarded); await flush();
  const final = last.handover.retire();
  expect(snapshotOf(final).kept[0]?.saved).toEqual(snapshotOf(final).kept[0]?.held);
  expect(snapshotOf(final).kept[0]?.held?.revision).toBe(0);
  expect(lastWorld.runs).toEqual([]);
  original.stop(); middle.stop(); last.stop();
});

it("reports an explicit unknown when a carried source has no inherited persistence evidence", async () => {
  const source = defineKeptSource({ name: "missingReport", shape: { n: "integer" }, initial: { n: 0 } });
  const definition = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "missing report", read: view => view.data(source).value?.n, enter: [] })] });
  const original = mountDeck(definition, {  at: MONDAY, world: recordingWorld().world });
  await flush();
  const history = original.handover.retire();
  const middleWorld = recordingWorld();
  const middle = mountDeck(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])] }), {  at: later(1_000), committed: false, world: middleWorld.world });
  middle.handover.commit(historyOf({ ...snapshotOf(history), kept: [] }));
  expect(snapshotOf(middle.handover.retire()).kept).toEqual([{ name: source.name, held: undefined, saved: undefined, saving: false }]);
  expect(middleWorld.keptReads.size).toBe(0);
  original.stop(); middle.stop();
});

it("shares one failed-load retry per later ordinary read without retrying its failure redraw", async () => {
  const source = defineKeptSource({ name: "retryingRead", shape: { n: "integer" }, initial: { n: 0 } });
  /** UI changes invalidate the reads without introducing a clock wake. */
  const wake = state({ initial: 0, on: { pulse: (value: number) => value + 1 } });
  const { set, mark } = defineActions({ set: action(() => undefined, { expect: () => source.patch(() => ({ n: 1 })) }), mark: action<string>(() => undefined) });
  const read = (view: View) => view.state(wake) < 0 ? undefined : view.data(source).value?.n;
  const definition = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [
    reaction({ name: "first reader", read, enter: item => mark(`first:${String(item)}`) }),
    reaction({ name: "second reader", read, enter: item => mark(`second:${String(item)}`) }),
  ] });
  const original = mountDeck(definition, {  at: MONDAY, world: recordingWorld().world });
  await flush();
  const nextWorld = recordingWorld(); const logs: string[] = [];
  let attempts = 0;
  const candidate = mountDeck(definition, {  at: later(1_000), committed: false, world: { ...nextWorld.world, load: () => {
    attempts += 1;
    return attempts < 3 ? Promise.reject(new Error("temporarily unreadable")) : Promise.resolve({ n: 0 });
  } }, log: line => { logs.push(line); } });
  candidate.handover.commit(original.handover.retire()); await flush(); await flush();
  expect(attempts).toBe(1);
  expect(candidate.nextDue()).toBeUndefined();
  candidate.advanceTo(later(2_000)); candidate.frame(); await flush();
  expect(attempts).toBe(1);
  candidate.perform(wake.pulse()); await flush(); await flush();
  expect(attempts).toBe(2);
  candidate.advanceTo(later(2_000)); candidate.frame(); await flush();
  expect(attempts).toBe(2);
  expect(candidate.nextDue()).toBeUndefined();
  candidate.advanceTo(later(3_000)); candidate.perform(wake.pulse()); await flush();
  expect(attempts).toBe(3);
  expect(nextWorld.runs).toEqual([]);
  expect(logs.filter(line => line.startsWith("the reaction"))).toEqual([]);
  candidate.perform(set()); await flush();
  expect(nextWorld.runs.filter(({ request }) => request.action === "mark").map(({ request }) => request.payload)).toEqual(["first:1", "second:1"]);
  original.stop(); candidate.stop();
});

it("binds a successful load to saved evidence forwarded by an unread middle build", async () => {
  const source = defineKeptSource({ name: "forwardedSaved", shape: { n: "integer" }, initial: { n: 0 } });
  const { set } = defineActions({ set: action(() => undefined, { expect: () => source.patch(() => ({ n: 1 })) }) });
  const definition = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "saved", read: view => view.data(source).value?.n, enter: [] })] });
  const aw = recordingWorld(); const a = mountDeck(definition, {  at: MONDAY, world: aw.world }); await flush(); a.perform(set()); await flush();
  const history = a.handover.retire(); const saved = snapshotOf(history).kept[0]?.saved; expect(saved?.revision).toBe(1);
  const bw = recordingWorld(); const b = mountDeck(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])] }), {  at: later(1_000), committed: false, world: bw.world });
  b.handover.commit(history); const forwarded = b.handover.retire(); expect(bw.keptReads.size).toBe(0);
  const cw = recordingWorld(); cw.stored.set(source.name, { n: 1 }); const logs: string[] = [];
  const c = mountDeck(definition, {  at: later(2_000), committed: false, world: cw.world, log: line => { logs.push(line); } }); await flush(); c.handover.commit(forwarded); await flush();
  expect(snapshotOf(c.handover.retire()).kept[0]?.held).toEqual(saved); expect(snapshotOf(c.handover.retire()).kept[0]?.saved).toEqual(saved);
  expect(logs.filter(line => line.includes("starting fresh"))).toEqual(["the reaction saved: starting fresh on push: no matching predecessor reaction"]);
  expect(cw.runs).toEqual([]); a.stop(); b.stop(); c.stop();
});
