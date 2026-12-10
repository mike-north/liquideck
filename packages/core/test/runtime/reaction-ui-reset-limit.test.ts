/** A pushed build starts local UI state anew while its reaction item can continue. */
import { expect, it } from "vitest";
import { STREAM_DECK_PLUS_XL, action, at, defineActions, defineDeck, defineSource, key, mountDeck, page, reaction, showPage, state, type View } from "../../src/index.js";
import { MONDAY, flush, recordingWorld } from "./helpers.js";

/** Read the effect history without counting the Done key's UI message. */
const marks = (world: ReturnType<typeof recordingWorld>): readonly unknown[] => world.runs.map(({ request }) => request.payload);

it.each([false, true])("limit: a push can reenter after Done when UI state restarts (delayed report: %s)", async delayed => {
  let now = MONDAY.getTime();
  const calendar = defineSource({ name: "meetingCalendar", shape: { on: "boolean" }, cadenceMs: 60_000, fetch: () => Promise.resolve({ on: false }) });
  const dismissed = state({ initial: false, on: { done: () => true } });
  const done = key({ read: view => view.state(dismissed), show: () => null, tap: dismissed.done() });
  const { mark } = defineActions({ mark: action<string>(() => undefined) });
  const read = (view: View): "meeting" | undefined => view.data(calendar).value?.on === true && !view.state(dismissed) ? "meeting" : undefined;
  const definition = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("work", [at(0, 0, done)])], reactions: [reaction({ name: "meeting lights", read, enter: mark })] });
  const aw = recordingWorld();
  const old = mountDeck(definition, {  at: MONDAY, world: aw.world, now: () => now });
  aw.answer(calendar, { on: false }); await flush();
  now += 60_000; old.advanceTo(new Date(now)); aw.answer(calendar, { on: true }); await flush();
  expect(marks(aw)).toEqual(["meeting"]);
  now += 1_000; old.keyDown(0, 0); old.keyUp(0, 0); await flush();
  expect(marks(aw)).toEqual(["meeting"]);
  now += 1_000;
  const bw = recordingWorld(); const logs: string[] = [];
  const candidate = mountDeck(definition, {  at: new Date(now), committed: false, world: bw.world, now: () => now, log: line => { logs.push(line); } });
  if (!delayed) { bw.answer(calendar, { on: true }); await flush(); }
  now += 1_000; candidate.handover.commit(old.handover.retire()); await flush();
  if (delayed) { now += 1_000; bw.answer(calendar, { on: true }); await flush(); }
  try {
    expect(marks(bw)).toEqual(["meeting"]);
    expect(logs).toEqual([
      ...(delayed ? ["the reaction meeting lights: waiting on push: meetingCalendar has not caught up"] : []),
      "the reaction meeting lights: on push: UI state or page may have restarted",
    ]);
    now += 1_000; candidate.keyDown(0, 0); candidate.keyUp(0, 0); await flush();
    expect(marks(bw)).toEqual(["meeting"]);
    expect(logs.filter(line => line.includes("may have restarted"))).toHaveLength(1);
  }
  finally { old.stop(); candidate.stop(); }
});

it("limit: the initial page can reenter an item the predecessor left", async () => {
  let now = MONDAY.getTime();
  const { mark } = defineActions({ mark: action<string>(() => undefined) });
  const read = (view: View): "meeting" | undefined => view.page === "work" ? "meeting" : undefined;
  const definition = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("work", []), page("home", [])], reactions: [reaction({ name: "page lights", read, enter: mark })] });
  const aw = recordingWorld();
  const old = mountDeck(definition, {  at: MONDAY, world: aw.world, now: () => now });
  now += 1_000; old.perform(showPage("home"));
  const bw = recordingWorld(); const logs: string[] = [];
  now += 1_000;
  const candidate = mountDeck(definition, {  at: new Date(now), committed: false, world: bw.world, now: () => now, log: line => { logs.push(line); } });
  candidate.handover.commit(old.handover.retire()); await flush();
  try {
    expect(marks(aw)).toEqual([]); expect(marks(bw)).toEqual(["meeting"]);
    expect(logs).toEqual(["the reaction page lights: on push: UI state or page may have restarted"]);
  } finally { old.stop(); candidate.stop(); }
});

it("does not warn for an entry that reads only source data", async () => {
  let now = MONDAY.getTime();
  const source = defineSource({ name: "sourceOnly", shape: { on: "boolean" }, fetch: () => Promise.resolve({ on: false }) });
  const { mark } = defineActions({ mark: action<string>(() => undefined) });
  const read = (view: View): "meeting" | undefined => view.data(source).value?.on === true ? "meeting" : undefined;
  const definition = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("work", [])], reactions: [reaction({ name: "data lights", read, enter: mark })] });
  const aw = recordingWorld(); const old = mountDeck(definition, {  at: MONDAY, world: aw.world, now: () => now });
  aw.answer(source, { on: false }); await flush();
  now += 1_000; const bw = recordingWorld(); const logs: string[] = [];
  const candidate = mountDeck(definition, {  at: new Date(now), committed: false, world: bw.world, now: () => now, log: line => { logs.push(line); } });
  bw.answer(source, { on: true }); await flush(); candidate.handover.commit(old.handover.retire()); await flush();
  try { expect(marks(bw)).toEqual(["meeting"]); expect(logs).toEqual([]); }
  finally { old.stop(); candidate.stop(); }
});

it("does not warn for an unchanged UI item or an ordinary entry after its comparison", async () => {
  let now = MONDAY.getTime();
  const mode = state({ initial: false, on: { toggle: (value: boolean) => !value } });
  const { mark } = defineActions({ mark: action<string>(() => undefined) });
  const read = (view: View): "meeting" | undefined => view.state(mode) ? "meeting" : undefined;
  const definition = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("work", [])], reactions: [reaction({ name: "local lights", read, enter: mark })] });
  const old = mountDeck(definition, {  at: MONDAY, world: recordingWorld().world, now: () => now });
  now += 1_000; const bw = recordingWorld(); const logs: string[] = [];
  const candidate = mountDeck(definition, {  at: new Date(now), committed: false, world: bw.world, now: () => now, log: line => { logs.push(line); } });
  candidate.handover.commit(old.handover.retire()); now += 1_000; candidate.perform(mode.toggle()); await flush();
  try { expect(marks(bw)).toEqual(["meeting"]); expect(logs).toEqual([]); }
  finally { old.stop(); candidate.stop(); }
});
