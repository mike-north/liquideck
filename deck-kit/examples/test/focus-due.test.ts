/** Owed timer work is selected by the deck clock; the test deck records bodies without executing them. */
import {
  defineDeck,
  page,
  reaction,
  STREAM_DECK_PLUS_XL,
} from "@liquideck/core";
import { serving, startDeck } from "@liquideck/testing";
import { describe, expect, it } from "vitest";
import deck from "../src/deck.js";
import { chime, endFocus, focus, startFocus } from "../src/sources/focus.js";

/** A completed marker is an entry even when the source's due plan omitted old feedback. */
const unconditionalEndedChime = reaction({
  name: "ended chime",
  read: (view) =>
    view.data(focus).value?.ended === true ? "ended" : undefined,
  enter: chime(),
});

/** Optional feedback guards its own entry with the same clock used by due selection. */
const timelyEndedChime = reaction({
  name: "timely ended chime",
  read: (view) => {
    const timer = view.data(focus).value;
    return timer?.ended === true &&
      timer.endsAt !== undefined &&
      view.now.getTime() - timer.endsAt.getTime() <= 1000
      ? "ended"
      : undefined;
  },
  enter: chime(),
});

// Clock and restart boundaries are repeated without wall-clock delays in the test.
describe.each(Array.from({ length: 20 }, (_, index) => index + 1))(
  "focus obligation repetition %i",
  () => {
    it("a restart from the acknowledged record owes no end", async () => {
      const live = await startDeck(deck, {
        at: "2026-11-02T11:25",
        data: [
          serving(focus, {
            endsAt: new Date("2026-11-02T11:05"),
            pausedLeftMs: undefined,
            ended: true,
          }),
        ],
      });
      expect(live.fired).toEqual([]);
    });
    it("registers the source and selects a still-owed record on restart", async () => {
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
      expect(live.fired.map((fired) => fired.action)).toEqual(["endFocus"]);
    });
    it("records the end after a settled start and selects a chime only after the end works", async () => {
      const live = await startDeck(deck, { at: "2026-11-02T10:40" });
      await live.key(0, 3).tap();
      await live.workRun(startFocus);
      await live.advance(25 * 60_000);
      expect(live.fired.map((fired) => fired.action)).toEqual([
        "startFocus",
        "endFocus",
      ]);
      await live.workRun(endFocus);
      expect(live.fired.map((fired) => fired.action)).toEqual([
        "startFocus",
        "endFocus",
        "chime",
      ]);
    });
    it("waits for the start to settle, then selects its end at the moment", async () => {
      const live = await startDeck(deck, { at: "2026-11-02T10:40" });
      await live.key(0, 3).tap();
      await live.advance(25 * 60_000);
      expect(live.fired.map((fired) => fired.action)).toEqual(["startFocus"]);
      await live.workRun(startFocus);
      expect(live.fired.map((fired) => fired.action)).toEqual([
        "startFocus",
        "endFocus",
      ]);
      await live.workRun(endFocus);
      expect(live.fired.map((fired) => fired.action)).toEqual([
        "startFocus",
        "endFocus",
        "chime",
      ]);
    });
    it("waits beyond the end for the start's outcome and then ends once without old feedback", async () => {
      const live = await startDeck(deck, { at: "2026-11-02T10:40" });
      await live.key(0, 3).tap();
      await live.advance(45 * 60_000);
      expect(live.fired.map((fired) => fired.action)).toEqual(["startFocus"]);
      // Waiting for the timer's exclusive group must leave an unrelated page press usable.
      await live.key(3, 8).tap();
      expect(live.page).toBe("tasks");
      expect(live.fired.map((fired) => fired.action)).toEqual(["startFocus"]);
      await live.workRun(startFocus);
      expect(live.fired.map((fired) => fired.action)).toEqual([
        "startFocus",
        "endFocus",
      ]);
      expect(live.logged).toContain(
        `focus: what was due at ${new Date("2026-11-02T11:05").toISOString()}: endFocus began late, at ${new Date("2026-11-02T11:25").toISOString()}`,
      );
      await live.workRun(endFocus);
      await live.advance(60_000);
      expect(live.fired.map((fired) => fired.action)).toEqual([
        "startFocus",
        "endFocus",
      ]);
    });

    it.each([false, true])(
      "a feedback reaction makes its own late choice (clock guard: %s)",
      async (guarded) => {
        const definition = defineDeck({
          device: STREAM_DECK_PLUS_XL,
          dueSources: [focus],
          pages: [page("home", [])],
          reactions: [guarded ? timelyEndedChime : unconditionalEndedChime],
        });
        const live = await startDeck(definition, {
          at: "2026-11-02T11:25",
          data: [
            serving(focus, {
              endsAt: new Date("2026-11-02T11:05"),
              pausedLeftMs: undefined,
              ended: undefined,
            }),
          ],
        });
        expect(live.fired.map((fired) => fired.action)).toEqual(
          guarded ? ["endFocus"] : ["endFocus", "chime"],
        );
        await live.workRun(endFocus);
        expect(live.fired.map((fired) => fired.action)).toEqual(
          guarded ? ["endFocus"] : ["endFocus", "chime"],
        );
      },
    );
  },
);
