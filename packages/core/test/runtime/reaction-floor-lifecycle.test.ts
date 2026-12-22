/** A source boundary lives with the running deck, not with a fresh installation. */
import { expect, it } from "vitest";
import { STREAM_DECK_PLUS_XL, action, at, defineActions, defineDeck, defineSource, key, mountDeck, page, reaction, type View } from "../../src/index.js";
import { snapshotOf } from "../../src/reaction-history.js";
import { MONDAY, flush, label, recordingWorld } from "./helpers.js";

const T0 = MONDAY.getTime();
/** Set up a candidate whose cached primary report predates the inherited boundary. */
async function retainedFloor() {
  let now = T0;
  const primary = defineSource({ name: "primary", shape: { v: "string" }, cadenceMs: 30_000, fetch: () => Promise.resolve({ v: "V" }) });
  const aux = defineSource({ name: "aux", shape: { ok: "boolean" }, cadenceMs: 10_000, fetch: () => Promise.resolve({ ok: true }) });
  const { mark } = defineActions({ mark: action<string>(() => undefined) });
  const read = (view: View) => { const p = view.data(primary).value; const a = view.data(aux).value; return p === undefined || a === undefined ? undefined : p.v; };
  const definition = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [at(0, 0, key({ read: view => view.data(primary).value?.v ?? "?", show: value => label(value) }))])], reactions: [reaction({ name: "pair", read, enter: value => mark(value) })] });
  const aw = recordingWorld(); const a = mountDeck(definition, {  at: MONDAY, world: aw.world, now: () => now, log: () => undefined });
  aw.answer(primary, { v: "V" }); aw.answer(aux, { ok: true }); await flush();
  now = T0 + 5_000; const bw = recordingWorld(); const b = mountDeck(definition, {  at: new Date(now), committed: false, world: bw.world, now: () => now, log: () => undefined });
  bw.answer(primary, { v: "V" }); bw.answer(aux, { ok: true }); await flush();
  now = T0 + 15_000; b.advanceTo(new Date(now)); await flush();
  now = T0 + 30_000; a.advanceTo(new Date(now)); aw.answer(primary, { v: "X" }); await flush();
  now = T0 + 35_000; b.advanceTo(new Date(now)); await flush(); bw.answer(aux, { ok: "broken" }); bw.answer(primary, { v: "X" }); await flush();
  now = T0 + 60_000; a.advanceTo(new Date(now)); aw.answer(primary, { v: "V" }); await flush();
  now = T0 + 62_000; b.handover.commit(structuredClone(a.handover.retire())); await flush();
  return { a, b, bw, primary, aux, definition, setNow: (time: number) => { now = T0 + time; }, now: () => now };
}
/** Decode the rendered key so the visible source value is checked independently of effects. */
function picture(deck: ReturnType<typeof mountDeck>): string {
  const frame = deck.frame();
  expect(frame.page).toBe("home");
  const image = frame.changed.find(({ control }) => control.kind === "key" && control.row === 0 && control.column === 0)?.image;
  return image === undefined ? "" : Buffer.from(image.split(",")[1] ?? "", "base64").toString();
}
/** Read only automatic entry effects from a recording world. */
const marks = (world: ReturnType<typeof recordingWorld>) => world.runs.filter(({ request }) => request.action === "mark").map(({ request }) => request.payload);

it("keeps the boundary through a replug until a fresh report", async () => {
  const f = await retainedFloor();
  f.setNow(64_000); f.b.replugged(); await flush();
  expect(picture(f.b)).toContain("X");
  f.setNow(70_000); f.b.advanceTo(new Date(f.now())); f.bw.answer(f.aux, { ok: true }); await flush();
  expect(marks(f.bw)).toEqual([]);
  f.setNow(71_000); f.bw.answer(f.primary, { v: "V" }); await flush();
  expect(picture(f.b)).toContain("V"); expect(marks(f.bw)).toEqual([]);
  f.setNow(101_000); f.b.advanceTo(new Date(f.now())); f.bw.answer(f.primary, { v: "Y" }); await flush();
  expect(picture(f.b)).toContain("Y"); expect(marks(f.bw)).toEqual(["Y"]);
  f.a.stop(); f.b.stop();
});

it.each(["restart", "reinstall"])("learns fresh data after %s without carrying the boundary", async () => {
  const f = await retainedFloor();
  const reports = snapshotOf(f.b.handover.retire()).reports;
  expect(reports.find(report => report.name === "primary")?.at).toBe(T0 + 60_000);
  f.b.stop(); f.a.stop();
  f.setNow(70_000); const freshWorld = recordingWorld();
  const fresh = mountDeck(f.definition, {  at: new Date(f.now()), world: freshWorld.world, now: f.now, log: () => undefined });
  freshWorld.answer(f.primary, { v: "X" }); freshWorld.answer(f.aux, { ok: true }); await flush();
  expect(picture(fresh)).toContain("X"); expect(marks(freshWorld)).toEqual([]);
  f.setNow(100_000); fresh.advanceTo(new Date(f.now())); freshWorld.answer(f.primary, { v: "Y" }); await flush();
  expect(picture(fresh)).toContain("Y"); expect(marks(freshWorld)).toEqual(["Y"]);
  fresh.stop();
});
