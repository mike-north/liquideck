/**
 * A project can preview the finished tree it tests as a portable SVG image.
 * The serializer consumes the test deck's current view after each press.
 */
import { keySvg, svgDataUrl } from "@liquideck/core";
import { startDeck } from "@liquideck/testing";
import { expect, it } from "vitest";
import deck from "../src/deck.js";

it("previews the counter's current value as a key-sized image", async () => {
  const live = await startDeck(deck, { at: "2026-11-02T10:40" });
  expect(keySvg(live.key(0, 0).shows)).toContain(">0</text>");
  await live.key(0, 0).tap();
  const svg = keySvg(live.key(0, 0).shows);
  expect(svg).toContain('width="144" height="144"');
  expect(svg).toContain(">1</text>");
  expect(Buffer.from(svgDataUrl(svg).split(",")[1] ?? "", "base64").toString("utf8")).toBe(svg);
});
