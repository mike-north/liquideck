/** Fresh starts have one diagnostic cause, selected after all required data is usable. */
import { expect, it } from "vitest";
import { STREAM_DECK_PLUS_XL, action, defineActions, defineDeck, defineKeptSource, defineSource, mountDeck, page, reaction, type View } from "../../src/index.js";
import { historyOf, snapshotOf } from "../../src/reaction-history.js";
import { MONDAY, flush, later, recordingWorld } from "./helpers.js";

it.each(["changed", "renamed", "unfinished"] as const)("explains a %s predecessor reading separately", async kind => {
  const polled = defineSource({ name: "unfinished", shape: { n: "integer" }, fetch: () => Promise.resolve({ n: 0 }) });
  const read = (view: View) => kind === "unfinished" ? view.data(polled).value?.n : 1;
  const old = mountDeck(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "mode", read, enter: [] })] }), {  at: MONDAY, world: recordingWorld().world });
  const logs: string[] = [];
  const candidate = mountDeck(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: kind === "renamed" ? "other" : "mode", read: kind === "changed" ? () => 1 : read, enter: [] })] }), {  at: later(1_000), committed: false, world: { ...recordingWorld().world, fetch: () => Promise.resolve({ n: 0 }) }, log: line => { logs.push(line); } });
  candidate.handover.commit(old.handover.retire()); await flush();
  const name = kind === "renamed" ? "other" : "mode";
  const reason = kind === "changed" ? "its reading changed" : kind === "renamed" ? "no matching predecessor reaction" : "no completed predecessor reading";
  expect(logs).toEqual([`the reaction ${name}: starting fresh on push: ${reason}`]);
  old.stop(); candidate.stop();
});

it.each(["failed", "timeout"] as const)("takes a cold provenance root when predecessor history is %s", async unavailable => {
  const source = defineKeptSource({ name: "fallback", shape: { n: "integer" }, initial: { n: 0 } });
  const logs: string[] = [];
  const mounted = mountDeck(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "fallback", read: view => view.data(source).value?.n, enter: [] })] }), {  at: MONDAY, committed: false, world: recordingWorld().world, log: line => { logs.push(line); } });
  mounted.handover.commitWithoutHistory(unavailable); await flush();
  const reason = unavailable === "failed" ? "the predecessor failed" : "the predecessor did not reply within its grace";
  expect(logs).toEqual([`the reaction fallback: starting fresh on push: ${reason}`]);
  expect(snapshotOf(mounted.handover.retire()).kept[0]?.held?.revision).toBe(0);
  mounted.stop();
});

it.each([
  ["reset", false], ["reset", true],
  ["unknown", false], ["unknown", true],
  ["omitted", false], ["omitted", true],
  ["older", false], ["older", true],
] as const)("orders a shape reset with %s evidence (reversed reads: %s)", async (cause, reverse) => {
  const reset = defineKeptSource({ name: "resetSource", shape: { n: "integer" }, initial: { n: 0 } });
  const other = defineKeptSource({ name: "otherSource", shape: { n: "integer" }, initial: { n: 0 } });
  const { update } = defineActions({ update: action(() => undefined, { expect: () => other.patch(() => ({ n: 1 })) }) });
  const read = (view: View) => {
    const omitted = cause === "omitted" && view.now.getTime() >= later(1_000).getTime();
    if (reverse && !omitted) view.data(other);
    const value = view.data(reset).value?.n;
    if (!reverse && !omitted) view.data(other);
    return value;
  };
  const definition = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "shape", read, enter: [] })] });
  const old = mountDeck(definition, {  at: MONDAY, world: recordingWorld().world }); await flush(); old.perform(update()); await flush();
  const snapshot = snapshotOf(old.handover.retire());
  // The older variant is comparator evidence, not a claim about reply-time file contents.
  const history = historyOf({ ...snapshot, kept: snapshot.kept.map(report => report.name !== other.name ? report : cause === "unknown" ? { ...report, saved: undefined } : cause === "older" && report.held !== undefined ? { ...report, held: { ...report.held, revision: 0 }, saved: { ...report.held, revision: 0 } } : report) });
  const logs: string[] = [];
  const candidate = mountDeck(definition, {  at: later(1_000), committed: false, world: { ...recordingWorld().world, load: source => Promise.resolve(source.name === reset.name ? { n: "invalid" } : { n: 0 }) }, log: line => { logs.push(line); } });
  candidate.handover.commit(history); await flush();
  const reason = cause === "unknown" ? "its kept revision could not be established" : "its kept data was reset for a changed shape";
  expect(logs.filter(line => line.startsWith("the reaction"))).toEqual([`the reaction shape: starting fresh on push: ${reason}`]);
  old.stop(); candidate.stop();
});

it.each([
  ["omitted", "older", false], ["omitted", "older", true],
  ["unknown", "older", false], ["unknown", "older", true],
  ["unknown", "omitted", false], ["unknown", "omitted", true],
] as const)("chooses one reason for %s and %s (reversed: %s)", async (left, right, reverse) => {
  const first = defineKeptSource({ name: "firstCause", shape: { n: "integer" }, initial: { n: 0 } });
  const second = defineKeptSource({ name: "secondCause", shape: { n: "integer" }, initial: { n: 0 } });
  const sources = reverse ? [second, first] : [first, second];
  const causeOf = (name: string) => name === first.name ? left : right;
  const { update } = defineActions({ update: action(() => undefined, { expect: () => [first.patch(() => ({ n: 1 })), second.patch(() => ({ n: 1 }))] }) });
  const read = (view: View) => {
    for (const source of sources) if (!(causeOf(source.name) === "omitted" && view.now.getTime() >= later(1_000).getTime())) view.data(source);
    return "mode";
  };
  const definition = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "causes", read, enter: [] })] });
  const a = mountDeck(definition, {  at: MONDAY, world: recordingWorld().world }); await flush(); a.perform(update()); await flush();
  const snapshot = snapshotOf(a.handover.retire());
  const history = historyOf({ ...snapshot, kept: snapshot.kept.map(report => causeOf(report.name) === "unknown" ? { ...report, saved: undefined } : causeOf(report.name) === "older" && report.held !== undefined ? { ...report, held: { ...report.held, revision: 0 }, saved: { ...report.held, revision: 0 } } : report) });
  const logs: string[] = [];
  const b = mountDeck(definition, {  at: later(2_000), committed: false, world: recordingWorld().world, log: line => { logs.push(line); } }); b.handover.commit(history); await flush();
  const why = left === "unknown" ? "its kept revision could not be established" : "a carried kept source is no longer read";
  expect(logs).toEqual([`the reaction causes: starting fresh on push: ${why}`]); a.stop(); b.stop();
});
