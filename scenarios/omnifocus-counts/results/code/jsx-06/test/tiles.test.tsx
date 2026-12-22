/**
 * The number tiles, as the design says: the count large in white over a
 * small-caps label and a colour bar; a quiet grey zero; dimmed and distinct
 * from zero when stale; a dash, never 0, before the first report; Forecast
 * on a press.
 */
import { keySvg } from "@liquideck/core";
import { serving, startDeck } from "@liquideck/testing";
import { describe, expect, it } from "vitest";
import deck from "../src/deck.js";
import { OMNIFOCUS_CADENCE_MS, OMNIFOCUS_FORECAST_URL, omnifocus } from "../src/sources/omnifocus.js";

const COUNTS = { pastDue: 3, dueToday: 0, dueSoon: 12 };
const at = "2026-11-04T10:40";
const started = () => startDeck(deck, { at, data: [serving(omnifocus, COUNTS)] });
const svg = (live: Awaited<ReturnType<typeof started>>, column: number) => keySvg(live.key(0, column).shows);

describe("the number tiles", () => {
  it("draws a count in white with its label and colour bar", async () => {
    const live = await started();
    expect(live.key(0, 0).texts).toEqual(["3", "PAST DUE"]);
    expect(live.key(0, 2).texts).toEqual(["12", "SOON"]);
    expect(svg(live, 0)).toContain('fill="#ff3b30"');
    expect(svg(live, 0)).toContain('fill="#ffffff"');
    expect(svg(live, 2)).toContain('fill="#ffcc00"');
  });

  it("shows zero quietly: 0 in grey, no colour bar", async () => {
    const live = await started();
    expect(live.key(0, 1).texts).toEqual(["0", "TODAY"]);
    expect(svg(live, 1)).not.toContain("#ff9500");
    expect(svg(live, 1)).not.toContain('fill="#ffffff"');
  });

  it("shows a dim dash, not 0, before the first report", async () => {
    const live = await startDeck(deck, { at });
    expect(live.key(0, 1).texts).toEqual(["–", "TODAY"]);
    expect(svg(live, 1)).toContain('opacity="0.45"');
  });

  it("keeps the last count dimmed when OmniFocus stops answering, apart from zero", async () => {
    const live = await started();
    await live.fail(omnifocus, "OmniFocus is not running");
    await live.advance(OMNIFOCUS_CADENCE_MS);
    expect(live.key(0, 0).texts).toEqual(["3", "PAST DUE"]);
    expect(svg(live, 0)).toContain('opacity="0.45"');
    expect(svg(live, 0)).toContain('fill="#ff3b30"');
    expect(live.key(0, 1).texts[0]).toBe("0");
  });

  it("names the missing secret where a stale mark would go", async () => {
    const live = await startDeck(deck, { at, data: [serving(omnifocus, COUNTS)], missingSecrets: ["mactsApiKey"] });
    await live.advance(OMNIFOCUS_CADENCE_MS);
    expect(live.key(0, 0).texts).toEqual(["–", "store mactsApiKey"]);
  });

  it("opens Forecast on a press of any of the three", async () => {
    const live = await started();
    for (const column of [0, 1, 2]) await live.key(0, column).tap();
    expect(live.fired).toEqual(Array(3).fill({ action: "openUrl", payload: OMNIFOCUS_FORECAST_URL }));
  });
});
