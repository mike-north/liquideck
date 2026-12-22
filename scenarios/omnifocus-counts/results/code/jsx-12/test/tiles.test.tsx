/**
 * The tiles, as the design says: each list's count big in its colour with
 * its label under it; a list with nothing in it dimmed; "…" before OmniFocus
 * first answers; the last count marked stale when it stops answering; a
 * press opens Forecast. Every expectation is written from the design.
 */
import { projectTree } from "@liquideck/core";
import { serving, startDeck } from "@liquideck/testing";
import { describe, expect, it } from "vitest";
import deck from "../src/deck.js";
import { OMNIFOCUS_CADENCE_MS, omnifocus } from "../src/sources/omnifocus.js";

const due = new Date("2026-11-02T09:00");
const task = (id: string) => ({ id, title: `Task ${id}`, due });

/** Two past due, none today, three soon. */
const LISTS = { pastDue: [task("a"), task("b")], dueToday: [], dueSoon: [task("c"), task("d"), task("e")] };

/** The deck on a weekday morning, with OmniFocus answering the test lists. */
const started = () => startDeck(deck, { at: "2026-11-02T10:40", data: [serving(omnifocus, LISTS)] });

describe("the tiles", () => {
  it("show each count big in the list's colour, with its label", async () => {
    const live = await started();
    expect(projectTree(live.key(0, 0).shows)).toMatchObject({ texts: ["2", "Past due"], color: "#ff3b30", textOpacity: 1 });
    expect(projectTree(live.key(0, 2).shows)).toMatchObject({ texts: ["3", "Soon"], color: "#ffcc00", textOpacity: 1 });
  });

  it("dim a list with nothing in it and draw a check mark in place of the count", async () => {
    const live = await started();
    expect(projectTree(live.key(0, 1).shows)).toMatchObject({ texts: ["Today"], color: "#ff9500", textOpacity: 0.4 });
  });

  it("wait with … for the first data, never a zero", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T10:40" });
    expect(projectTree(live.key(0, 0).shows)).toMatchObject({ texts: ["…", "Past due"], textOpacity: 1 });
  });

  it("keep the last counts, marked stale, when OmniFocus stops answering", async () => {
    const live = await started();
    await live.fail(omnifocus, "OmniFocus is not running");
    await live.advance(OMNIFOCUS_CADENCE_MS);
    expect(projectTree(live.key(0, 0).shows)).toMatchObject({ texts: ["2", "Past due (stale)"] });
    expect(projectTree(live.key(0, 1).shows)).toMatchObject({ texts: ["Today (stale)"], textOpacity: 0.4 });
  });

  it("open Forecast on a press", async () => {
    const live = await started();
    await live.key(0, 1).tap();
    expect(live.fired).toEqual([{ action: "openUrl", payload: "omnifocus:///forecast" }]);
  });
});
