/**
 * The due-date keys, as the design says: each list's count large in its
 * colour with its label; a dimmed check for zero; the last count marked
 * stale when OmniFocus stops answering; a dim "…" before the first answer and
 * a dim "?" marked offline when there never was one, never a 0; a press opens
 * Forecast and runs nothing.
 *
 * @see ../src/keys/due.tsx
 */
import { keySvg, projectTree, svgDataUrl } from "@liquideck/core";
import { serving, startDeck } from "@liquideck/testing";
import { describe, expect, it } from "vitest";

import deck from "../src/deck.js";
import { OMNIFOCUS_CADENCE_MS, omnifocus } from "../src/sources/omnifocus.js";

const RED = "#ff3b30";
const ORANGE = "#ff9500";
const YELLOW = "#ffcc00";

/** The deck on a weekday morning, with OmniFocus answering 3 past due, 0 due today and 12 due soon. */
const started = () => startDeck(deck, { at: "2026-11-02T10:40", data: [serving(omnifocus, { pastDue: 3, dueToday: 0, dueSoon: 12 })] });

describe("the due-date keys", () => {
  it("show each count in its colour with its label", async () => {
    const live = await started();
    expect(projectTree(live.key(0, 0).shows)).toMatchObject({ texts: ["3", "PAST DUE"], color: RED, textOpacity: 1 });
    expect(projectTree(live.key(0, 2).shows)).toMatchObject({ texts: ["12", "DUE SOON"], color: YELLOW, textOpacity: 1 });
  });

  it("show a dimmed check instead of a zero", async () => {
    const live = await started();
    expect(projectTree(live.key(0, 1).shows)).toMatchObject({ texts: ["DUE TODAY"], color: ORANGE, textOpacity: 0.4 });
  });

  it("keep the last count, marked stale, when OmniFocus stops answering", async () => {
    const live = await started();
    await live.fail(omnifocus, "OmniFocus is not running");
    await live.advance(OMNIFOCUS_CADENCE_MS);
    expect(projectTree(live.key(0, 0).shows)).toMatchObject({ texts: ["3", "PAST DUE", "stale"], color: RED, textOpacity: 1 });
    expect(projectTree(live.key(0, 1).shows)).toMatchObject({ texts: ["DUE TODAY", "stale"], textOpacity: 0.4 });
  });

  it("show a dim … before the first answer", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T10:40" });
    expect(projectTree(live.key(0, 0).shows)).toMatchObject({ texts: ["…", "PAST DUE"], color: RED, textOpacity: 0.4 });
  });

  it("show a dim ? marked offline, never 0, when the first answer fails", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T10:40" });
    await live.fail(omnifocus, "OmniFocus is not running");
    await live.advance(OMNIFOCUS_CADENCE_MS);
    expect(projectTree(live.key(0, 2).shows)).toMatchObject({ texts: ["?", "DUE SOON", "offline"], color: YELLOW, textOpacity: 0.4 });
  });

  it("draw a key-sized image", async () => {
    const live = await started();
    const svg = keySvg(live.key(0, 0).shows);
    expect(svg).toContain('width="144" height="144"');
    expect(Buffer.from(svgDataUrl(svg).split(",")[1] ?? "", "base64").toString("utf8")).toBe(svg);
  });

  it("open Forecast on a press of any of them, and run nothing", async () => {
    const live = await started();
    await live.key(0, 0).tap();
    await live.key(0, 1).tap();
    await live.key(0, 2).hold();
    const forecast = { action: "openUrl", payload: "omnifocus:///forecast" };
    expect(live.fired).toEqual([forecast, forecast, forecast]);
  });
});
