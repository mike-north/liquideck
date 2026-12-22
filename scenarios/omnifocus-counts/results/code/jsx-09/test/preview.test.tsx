/**
 * A project can preview the finished tree it tests as a portable SVG image.
 * The serializer consumes the test deck's current view.
 */
import { keySvg, svgDataUrl } from "@liquideck/core";
import { serving, startDeck } from "@liquideck/testing";
import { expect, it } from "vitest";
import deck from "../src/deck.js";
import { omnifocus } from "../src/sources/omnifocus.js";

it("previews the past due count as a key-sized image", async () => {
  const due = new Date("2026-11-02T09:00");
  const task = { id: "a", title: "Send the invoice", due };
  const live = await startDeck(deck, {
    at: "2026-11-02T10:40",
    data: [serving(omnifocus, { pastDue: [task, task], dueToday: [], dueSoon: [] })],
  });
  const svg = keySvg(live.key(0, 0).shows);
  expect(svg).toContain('width="144" height="144"');
  expect(svg).toContain(">2</text>");
  expect(Buffer.from(svgDataUrl(svg).split(",")[1] ?? "", "base64").toString("utf8")).toBe(svg);
});
