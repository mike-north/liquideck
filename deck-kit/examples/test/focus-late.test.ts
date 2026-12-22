/** The focus source selects an ending without stale optional feedback for a late load. */
import { serving, startDeck } from "@liquideck/testing";
import { describe, expect, it } from "vitest";
import deck from "../src/deck.js";
import { endFocus, focus } from "../src/sources/focus.js";

describe.each(Array.from({ length: 20 }, (_, index) => index + 1))(
  "late focus selection repetition %i",
  () => {
    it("ends a timer loaded late without selecting an old chime", async () => {
      const live = await startDeck(deck, {
        at: "2026-11-02T11:10",
        data: [
          serving(focus, {
            endsAt: new Date("2026-11-02T11:05"),
            pausedLeftMs: undefined,
            ended: undefined,
          }),
        ],
      });
      expect(live.fired).toEqual([{ action: "endFocus" }]);
      expect(
        live.logged.some((line) => line.includes("endFocus began late")),
      ).toBe(true);
      await live.workRun(endFocus);
      expect(live.fired).toEqual([{ action: "endFocus" }]);
    });
  },
);
