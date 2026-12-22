/**
 * The count tiles, as the design says: OVERDUE red, TODAY amber, SOON blue
 * while their count is above zero; grey and quiet at zero; a dash before the
 * first answer and never a zero; the last count dimmed with an "offline"
 * mark when OmniFocus stops answering; a press opens Forecast.
 */
import { keySvg, projectTree } from "@liquideck/core";
import { serving, startDeck } from "@liquideck/testing";
import { describe, expect, it } from "vitest";
import deck from "../src/deck.js";
import { OMNIFOCUS_CADENCE_MS, omnifocus } from "../src/sources/omnifocus.js";

const COUNTS = { pastDue: 3, dueToday: 0, dueSoon: 12 };

/** The deck on a weekday morning, with OmniFocus answering the test counts. */
const started = () => startDeck(deck, { at: "2026-11-02T10:40", data: [serving(omnifocus, COUNTS)] });

describe("the count tiles", () => {
  it("shows each count big, in its colour, under a small label", async () => {
    const live = await started();
    expect(projectTree(live.key(0, 0).shows)).toMatchObject({ texts: ["3", "OVERDUE"], color: "#ff3b30", textOpacity: 1 });
    expect(projectTree(live.key(0, 2).shows)).toMatchObject({ texts: ["12", "SOON"], color: "#0a84ff", textOpacity: 1 });
  });

  it("uses amber for TODAY when it has a count", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T10:40", data: [serving(omnifocus, { ...COUNTS, dueToday: 5 })] });
    expect(projectTree(live.key(0, 1).shows)).toMatchObject({ texts: ["5", "TODAY"], color: "#ff9500", textOpacity: 1 });
  });

  it("shows zero quietly: grey and dim, the number still there", async () => {
    const live = await started();
    expect(projectTree(live.key(0, 1).shows)).toMatchObject({ texts: ["0", "TODAY"], color: "#8e8e93", textOpacity: 0.45 });
  });

  it("shows a dash, never 0, before the first answer", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T10:40" });
    for (const [column, label] of [[0, "OVERDUE"], [1, "TODAY"], [2, "SOON"]] as const) {
      expect(projectTree(live.key(0, column).shows)).toMatchObject({ texts: ["–", label], color: "#8e8e93" });
    }
  });

  it("keeps the last count, dimmed and marked offline, when OmniFocus stops answering", async () => {
    const live = await started();
    await live.fail(omnifocus, "OmniFocus is not running");
    await live.advance(OMNIFOCUS_CADENCE_MS);
    expect(projectTree(live.key(0, 0).shows)).toMatchObject({ texts: ["3", "OVERDUE", "offline"], color: "#ff3b30", textOpacity: 0.4 });
    expect(projectTree(live.key(0, 1).shows)).toMatchObject({ texts: ["0", "TODAY", "offline"], textOpacity: 0.4 });
  });

  it("shows a dash with the offline mark when OmniFocus never answered", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T10:40" });
    await live.fail(omnifocus, "OmniFocus is not running");
    await live.advance(OMNIFOCUS_CADENCE_MS);
    expect(projectTree(live.key(0, 0).shows)).toMatchObject({ texts: ["–", "OVERDUE", "offline"] });
  });

  it("clears the mark when OmniFocus answers again", async () => {
    const live = await started();
    await live.fail(omnifocus, "OmniFocus is not running");
    await live.advance(OMNIFOCUS_CADENCE_MS);
    await live.serve(omnifocus, { pastDue: 4, dueToday: 0, dueSoon: 12 });
    await live.advance(OMNIFOCUS_CADENCE_MS);
    expect(projectTree(live.key(0, 0).shows)).toMatchObject({ texts: ["4", "OVERDUE"], textOpacity: 1 });
  });

  it("is a key-sized picture", async () => {
    const live = await started();
    expect(keySvg(live.key(0, 0).shows)).toContain('width="144" height="144"');
  });
});

describe("pressing a tile", () => {
  it("records each key's own action, which opens Forecast", async () => {
    const live = await started();
    await live.key(0, 0).tap();
    await live.key(0, 1).tap();
    await live.key(0, 2).tap();
    expect(live.fired).toEqual([
      { action: "openUrl", payload: "omnifocus:///forecast" },
      { action: "openUrl", payload: "omnifocus:///forecast" },
      { action: "openUrl", payload: "omnifocus:///forecast" },
    ]);
  });

  it("opens Forecast even with no count yet", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T10:40" });
    await live.key(0, 0).tap();
    expect(live.fired).toEqual([{ action: "openUrl", payload: "omnifocus:///forecast" }]);
  });
});
