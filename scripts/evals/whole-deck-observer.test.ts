/** Expected observations are prescribed by this synthetic deck, never captured from a study. */
import { describe, expect, it } from "vitest";

import { WHOLE_DECK_PARTS, validateWholeDeckMapping } from "./whole-deck-observer.ts";

import { source } from "./stand-in-deck.ts";

describe("the whole-deck observation admission", () => {
  it("retains all original 70 parts plus RT23's independent four", () => {
    expect(WHOLE_DECK_PARTS.filter((part) => part.question !== "RT23")).toHaveLength(70);
    expect(WHOLE_DECK_PARTS.filter((part) => part.question === "RT23").map((part) => part.kind)).toEqual(["shows", "shows", "shows", "fires"]);
    expect(WHOLE_DECK_PARTS.filter((part) => part.kind === "fires" && part.worldLimited).map((part) => part.question)).toEqual(["RT14", "RT16", "RT19"]);
  });
  it.each([
    null,
    { version: "untrusted", sources: [] },
    { version: "whole-deck-2026-11-08", sources: [], extra: true },
    { version: "whole-deck-2026-11-08", sources: [{ family: "omnifocus", name: "invented", shape: { count: "integer" }, cadenceMs: 1000, variants: {} }] },
  ])("refuses missing, malformed and unavailable source mappings before any observation or model %#", (mapping) => {
    expect(() => validateWholeDeckMapping(mapping, [source("tasks", { tasks: [{ id: "string", title: "string" }] })])).toThrow();
  });
});
