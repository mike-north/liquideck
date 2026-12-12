/** Push continuity preserves entries observed after retirement, on the host's observation clock. */
import { expect, it } from "vitest";
import { STREAM_DECK_PLUS_XL, action, defineActions, defineDeck, defineSource, mountDeck, page, reaction, type View } from "../../src/index.js";
import { snapshotOf } from "../../src/reaction-history.js";
import { MONDAY, flush, recordingWorld } from "./helpers.js";

/** Record automatic entries independently for the two builds. */
const marks = (world: ReturnType<typeof recordingWorld>): readonly unknown[] => world.runs.map(({ request }) => request.payload);

it.each([true, false])("observes the entry lost by taking the first post-commit report as a starting point (history: %s)", async carry => {
  let now = MONDAY.getTime();
  const calendar = defineSource({ name: "gapCalendar", shape: { on: "boolean" }, cadenceMs: 60_000, fetch: () => Promise.resolve({ on: false }) });
  const { mark } = defineActions({ mark: action<string>(() => undefined) });
  const read = (view: View): "meeting" | undefined => view.data(calendar).value?.on === true ? "meeting" : undefined;
  const definition = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "gap lights", read, enter: mark })] });
  const aw = recordingWorld(); const old = mountDeck(definition, {  at: MONDAY, world: aw.world, now: () => now });
  aw.answer(calendar, { on: false }); await flush();
  now += 20_000; const history = old.handover.retire();
  const bw = recordingWorld(); const candidate = mountDeck(definition, {  at: new Date(now), committed: false, world: bw.world, now: () => now, log: () => undefined });
  now += 1_000; candidate.handover.commit(carry ? history : undefined);
  now += 1_000; bw.answer(calendar, { on: true }); await flush();
  try { expect(marks(aw)).toEqual([]); expect(marks(bw)).toEqual(carry ? ["meeting"] : []); }
  finally { old.stop(); candidate.stop(); }
});

it("orders two asynchronous reports while both deck clocks remain at mount time", async () => {
  let observedAt = MONDAY.getTime() + 100;
  const source = defineSource({ name: "betweenFrames", shape: { n: "integer" }, fetch: () => Promise.resolve({ n: 0 }) });
  const { mark } = defineActions({ mark: action<number>(() => undefined) });
  const read = (view: View) => view.data(source).value?.n;
  const definition = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "between frames", read, enter: mark })] });
  const aw = recordingWorld(); const old = mountDeck(definition, {  at: MONDAY, world: aw.world, now: () => observedAt });
  aw.answer(source, { n: 0 }); await flush(); const history = old.handover.retire();
  observedAt += 1; const bw = recordingWorld(); const candidate = mountDeck(definition, {  at: MONDAY, committed: false, world: bw.world, now: () => observedAt });
  bw.answer(source, { n: 1 }); await flush(); candidate.handover.commit(history);
  try {
    expect(old.clock).toEqual(MONDAY); expect(candidate.clock).toEqual(MONDAY);
    expect(snapshotOf(history).readings[0]?.at).toBe(MONDAY.getTime() + 100);
    expect(marks(bw)).toEqual([1]);
  } finally { old.stop(); candidate.stop(); }
});
