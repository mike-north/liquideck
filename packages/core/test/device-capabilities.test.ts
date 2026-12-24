/** The defined deck keeps its capabilities even if a facts provider changes later. */
import { describeDeck, defineDeck, dial, liveWorld, mountDeck, noSecrets, page, stripLayer, STREAM_DECK } from "../src/index.js";
import { expect, it, vi } from "vitest";

const supplied = vi.hoisted(() => ({
  type: 0 as const,
  name: "Stream Deck (15-key)",
  keys: { columns: 5, rows: 3 },
  keyImageSize: 144,
  dials: 0,
  strip: undefined as { slices: number; sliceWidth: number; sliceHeight: number } | undefined,
}));

vi.mock("../src/device.js", async importOriginal => {
  const original = await importOriginal<typeof import("../src/device.js")>();
  return { ...original, deviceFacts: (type: number) => type === 0 ? supplied : original.deviceFacts(original.STREAM_DECK_PLUS_XL) };
});

it("captures the keys-only capabilities when the deck is defined", () => {
  const authored = { device: STREAM_DECK as typeof STREAM_DECK, pages: [page("home", [])] };
  const deck = defineDeck(authored);
  const options = { at: new Date("2026-01-01"), world: liveWorld({ secrets: noSecrets }), log: () => undefined };
  const mounted = mountDeck(deck, options);
  Object.assign(authored, { dials: { 1: dial({ show: () => null }) }, strip: stripLayer({ show: () => null }) });
  supplied.dials = 6;
  supplied.strip = { slices: 6, sliceWidth: 200, sliceHeight: 100 };
  expect(describeDeck(deck)).toMatchObject({ dials: [], stripLayer: false });
  expect(mounted.frame().changed.every(({ control }) => control.kind === "key")).toBe(true);
  mounted.stop();
  const remounted = mountDeck(deck, options);
  expect(remounted.frame().changed.every(({ control }) => control.kind === "key")).toBe(true);
  remounted.stop();
});
