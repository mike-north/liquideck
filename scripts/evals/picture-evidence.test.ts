/** Full drawing evidence keeps layers which the count-key summary deliberately discards. */
import { describe, expect, it } from "vitest";

import { pictureEvidence } from "./picture-evidence.ts";

const WORDS = ["label"];
const TREE = { type: "g", opacity: 0.5, children: [
  { type: "text", x: 0, y: 10, fill: "#ffffff", children: WORDS },
  { type: "animate", period: 800, opacity: [0.3, 1], children: [
    { type: "animate", duration: 500, start: new Date("2026-11-02T18:40:00.000Z"), translate: [[0, 0], [-30, 0]], children: [
      { type: "text", x: 0, y: 30, fill: "#ff9f0a", children: ["title"] },
    ] },
  ] },
] };

describe("whole-deck full drawing evidence", () => {
  it("retains every layer, text opacity, paint and nested animation without treating first paint as the whole picture", () => {
    const evidence = pictureEvidence(TREE);
    expect(evidence).toEqual(TREE);
    WORDS.push("later");
    expect(evidence).not.toEqual(TREE);
    WORDS.pop();
  });
  it.each([
    { type: "script", children: ["run"] },
    { type: "text", x: "left", y: 1 },
    { type: "text", children: ["missing required geometry"] },
    { type: "animate", period: "forever" },
    { type: "animate", opacity: [0, 0.5, 1] },
    { type: "animate", translate: [[0, 0], [1]] },
    { type: "animate", start: "2026-11-02T18:40:00.000Z" },
    { type: "g", children: [null] },
    { type: "text", x: 0, y: 1, invented: "yes" },
    { type: "animate", period: Number.NaN },
    { type: "animate", start: new Date("bad") },
    { type: "g", children: [() => 1] },
    { type: "g", opacity: Number.POSITIVE_INFINITY },
  ])("rejects malformed drawing evidence %#", (tree) => {
    expect(() => pictureEvidence(tree)).toThrow();
  });
});
