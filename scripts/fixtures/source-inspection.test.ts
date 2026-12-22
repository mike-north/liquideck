/** Source-kind admission consumes only closed, ordered public Reading evidence. */
import { expect, it } from "vitest";

import { parseSourceInspection } from "./source-inspection.ts";

/** Minimal polled evidence keeps the first unanswered fetch distinct from an empty feed. */
function polled() {
  return { purpose: "whole-deck-source-admission", at: "2026-11-02T10:40", clock: new Date("2026-11-01T20:40:00.000Z"), kind: "polled", retained: null, delivered: 0, before: undefined, after: undefined };
}
it("accepts an unanswered polled Reading and ordered saturated feed stamps", () => {
  expect(parseSourceInspection(polled()).kind).toBe("polled");
  const feed = { ...polled(), kind: "feed", retained: 1, delivered: 2, before: [], after: [{ value: 7, at: polled().clock, seq: 2 }] };
  expect(parseSourceInspection(feed).retained).toBe(1);
});
it.each([
  { extra: true }, { clock: new Date(Number.NaN) }, { at: "2026-11-03T10:40" }, { delivered: Number.POSITIVE_INFINITY }, { delivered: -1 }, { kind: "invented" }, { retained: 1 }, { before: [] }, { after: {} },
])("rejects malformed public source evidence %#", (fields) => { expect(() => parseSourceInspection({ ...polled(), ...fields })).toThrow(); });
it.each([
  { retained: -1 }, { retained: 0.5 }, { delivered: 0 }, { before: [{}] }, { after: [{ at: new Date(0), seq: 2 }] }, { after: [{ at: polled().clock, seq: 1 }] },
])("rejects malformed feed saturation/stamps %#", (fields) => {
  expect(() => parseSourceInspection({ ...polled(), kind: "feed", retained: 1, delivered: 2, before: [], after: [{ at: polled().clock, seq: 2 }], ...fields })).toThrow();
});
