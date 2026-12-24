/**
 * Device facts come from a lookup keyed on the device type the Stream Deck app
 * reports. The values below are hardware facts from the Phase 1 experiments
 * (`findings/02-slot-and-device-discovery.md`, `findings/03-dials-and-touch-strip.md`,
 * `findings/05-generated-profile.md`),
 * written here by hand, not read back from the lookup.
 */
import { describe, expect, it } from "vitest";

import { STREAM_DECK, STREAM_DECK_PLUS_XL, deviceFacts } from "../src/device.js";

describe("deviceFacts", () => {
  it("knows the 15-key Stream Deck as a 5 by 3 keys-only device", () => {
    expect(STREAM_DECK).toBe(0);
    expect(deviceFacts(STREAM_DECK)).toEqual({ type: 0, name: "Stream Deck (15-key)", keys: { columns: 5, rows: 3 }, keyImageSize: 144, dials: 0, strip: undefined });
    expect(deviceFacts(STREAM_DECK).profileModel).toBeUndefined();
  });
  it("knows the Stream Deck + XL as type 13", () => {
    expect(STREAM_DECK_PLUS_XL).toBe(13);
    expect(deviceFacts(STREAM_DECK_PLUS_XL).type).toBe(13);
    expect(deviceFacts(STREAM_DECK_PLUS_XL).name).toBe("Stream Deck + XL");
  });

  it("gives the + XL a 9 by 4 key grid of 144 px key images", () => {
    const facts = deviceFacts(STREAM_DECK_PLUS_XL);
    expect(facts.keys).toEqual({ columns: 9, rows: 4 });
    expect(facts.keyImageSize).toBe(144);
  });

  it("names the + XL's profile model string 20GBX9901, as the app exports it", () => {
    expect(deviceFacts(STREAM_DECK_PLUS_XL).profileModel).toBe("20GBX9901");
  });

  it("gives the + XL six dials and a strip of six 200 by 100 slices", () => {
    const facts = deviceFacts(STREAM_DECK_PLUS_XL);
    expect(facts.dials).toBe(6);
    expect(facts.strip).toEqual({ slices: 6, sliceWidth: 200, sliceHeight: 100 });
  });
});

it("snapshots capabilities and refuses strip drawing on a keys-only device", async () => {
  const { at, defineDeck, key, liveWorld, mountDeck, noSecrets, page, stripLayer } = await import("../src/index.js");
  const { Lines } = await import("../src/draw/index.js");
  const { geometryOf } = await import("../src/draw/parts.js");
  const { sliceDocument } = await import("../src/draw/svg.js");
  const original = { device: STREAM_DECK as typeof STREAM_DECK, pages: [page("home", [])] };
  const snapshotted = defineDeck(original);
  Object.assign(original, { strip: stripLayer({ show: () => null }), dials: {} });
  const running = mountDeck(snapshotted, { at: new Date("2026-01-01"), world: liveWorld({ secrets: noSecrets }), log: () => undefined });
  expect(running.frame().changed.every(frame => frame.control.kind === "key")).toBe(true);
  running.stop();
  const geometry = geometryOf(deviceFacts(STREAM_DECK));
  expect(geometry.slice).toBeUndefined();
  expect(geometry.strip).toBeUndefined();
  expect(() => sliceDocument(geometry, { dial: null, layer: null, slice: 0 })).toThrow(/no touch strip/);
  const bad = defineDeck({ device: STREAM_DECK, pages: [page("home", [at(0, 0, key({ show: () => Lines({ lines: ["Label"] }) }))])] });
  expect(() => mountDeck(bad, { at: new Date("2026-01-01"), world: liveWorld({ secrets: noSecrets }), log: () => undefined })).toThrow(/no touch strip/);
});
