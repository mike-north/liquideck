/**
 * The Forecast keys, as the design says: each count large in OmniFocus's
 * colour (red past due, orange due today, yellow due soon) with its label
 * under it; zero dimmed as a check mark; "…" before the first answer; the
 * last counts with a stale mark, never a zero, when OmniFocus stops
 * answering; the missing secret named; a press opens Forecast.
 */
import { keySvg } from "@liquideck/core";
import { serving, startDeck } from "@liquideck/testing";
import { describe, expect, it } from "vitest";
import deck from "../src/deck.js";
import { OMNIFOCUS_CADENCE_MS, omnifocus } from "../src/sources/omnifocus.js";

const COUNTS = { pastDue: 3, dueToday: 0, dueSoon: 12 };

/** The deck on a weekday morning, with OmniFocus answering the test counts. */
const started = () => startDeck(deck, { at: "2026-11-02T10:40", data: [serving(omnifocus, COUNTS)] });

/** Whether the picture has the stale mark: the only circle a Forecast key draws. */
const hasStaleMark = (svg: string) => svg.includes("<circle");

describe("the Forecast keys", () => {
  it("show each count large in its colour with its label beneath", async () => {
    const live = await started();
    expect(live.key(0, 0).texts).toEqual(["3", "PAST DUE"]);
    expect(live.key(0, 2).texts).toEqual(["12", "DUE SOON"]);
    const pastDue = keySvg(live.key(0, 0).shows);
    expect(pastDue).toContain("#ff3b30");
    expect(pastDue).not.toContain("#ff9500");
    expect(keySvg(live.key(0, 2).shows)).toContain("#ffcc00");
    expect(hasStaleMark(pastDue)).toBe(false);

    await live.serve(omnifocus, { pastDue: 1, dueToday: 4, dueSoon: 0 });
    await live.advance(OMNIFOCUS_CADENCE_MS);
    expect(live.key(0, 1).texts).toEqual(["4", "DUE TODAY"]);
    expect(keySvg(live.key(0, 1).shows)).toContain("#ff9500");
  });

  it("draw zero as a dimmed check mark with no digit", async () => {
    const live = await started();
    const zero = live.key(0, 1);
    expect(zero.texts).toEqual(["DUE TODAY"]);
    const svg = keySvg(zero.shows);
    expect(svg).toContain("<path");
    expect(svg).toContain("#ff9500");
    expect(svg).toMatch(/opacity="0\.4"/);
  });

  it("wait with … before the first answer", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T10:40" });
    expect(live.key(0, 0).texts).toEqual(["…", "PAST DUE"]);
    expect(hasStaleMark(keySvg(live.key(0, 0).shows))).toBe(false);
  });

  it("keep the last counts, marked stale, when OmniFocus stops answering", async () => {
    const live = await started();
    await live.fail(omnifocus, "OmniFocus is not running");
    // The deck sees the failure at its next fetch, one cadence later.
    await live.advance(OMNIFOCUS_CADENCE_MS);
    expect(live.key(0, 0).texts).toEqual(["3", "PAST DUE"]);
    expect(live.key(0, 2).texts).toEqual(["12", "DUE SOON"]);
    expect(hasStaleMark(keySvg(live.key(0, 0).shows))).toBe(true);
    // A zero that was true stays a check, not a digit, and is marked too.
    expect(live.key(0, 1).texts).toEqual(["DUE TODAY"]);
    expect(hasStaleMark(keySvg(live.key(0, 1).shows))).toBe(true);

    await live.serve(omnifocus, COUNTS);
    await live.advance(OMNIFOCUS_CADENCE_MS);
    expect(hasStaleMark(keySvg(live.key(0, 0).shows))).toBe(false);
  });

  it("name the missing secret where the label would be", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T10:40", missingSecrets: ["mactsApiKey"] });
    for (const column of [0, 1, 2]) {
      expect(live.key(0, column).texts).toEqual(["…", "store mactsApiKey"]);
    }
  });

  it("open Forecast on a press", async () => {
    const live = await started();
    await live.key(0, 1).tap();
    expect(live.fired).toEqual([{ action: "openUrl", payload: "omnifocus:///forecast" }]);
  });
});
