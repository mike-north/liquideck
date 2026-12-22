/**
 * The due counts, as the design says: each list's count in OmniFocus's
 * colour with a small-caps label; a calm grey check when a list is empty; a
 * dimmed "…" before OmniFocus first answers; the last count dimmed and
 * tagged STALE when it stops answering, never a 0; a tap opens Forecast.
 * Task names never appear.
 */
import { projectTree } from "@liquideck/core";
import { serving, startDeck } from "@liquideck/testing";
import { describe, expect, it } from "vitest";
import deck from "../src/deck.js";
import { DUE_SOON_DAYS, OMNIFOCUS_CADENCE_MS, omnifocus } from "../src/sources/omnifocus.js";

const task = (id: string, title: string, due: string) => ({ id, title, due: new Date(due) });

/** Two past due, none due today, one due soon. */
const LISTS = {
  pastDue: [task("a", "Send the invoice", "2026-11-01T09:00"), task("b", "Call the bank", "2026-11-02T08:00")],
  dueToday: [],
  dueSoon: [task("c", "Book flights", "2026-11-04T09:00")],
};

/** The deck on a weekday morning, with OmniFocus answering the test lists. */
const started = () => startDeck(deck, { at: "2026-11-02T10:40", data: [serving(omnifocus, LISTS)] });

describe("the due counts", () => {
  it("shows each list's count in its colour with its label, and no task names", async () => {
    const live = await started();
    expect(projectTree(live.key(0, 0).shows)).toMatchObject({ texts: ["2", "PAST DUE"], color: "#ff3b30", textOpacity: 1 });
    expect(projectTree(live.key(0, 2).shows)).toMatchObject({ texts: ["1", `DUE SOON · ${DUE_SOON_DAYS}D`], color: "#ffcc00" });
    expect(live.key(0, 0).texts.join(" ")).not.toContain("invoice");
  });

  it("shows a calm grey check and CLEAR for an empty list, never a 0", async () => {
    const live = await started();
    const clear = projectTree(live.key(0, 1).shows);
    expect(clear).toMatchObject({ texts: ["CLEAR", "DUE TODAY"], color: "#8e8e93", textOpacity: 1 });
    expect(clear.texts).not.toContain("0");
  });

  it("waits with a dimmed … before the first data", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T10:40" });
    expect(projectTree(live.key(0, 1).shows)).toMatchObject({ texts: ["…", "DUE TODAY"], color: "#ff9500", textOpacity: 0.45 });
  });

  it("keeps the last count, dimmed and tagged STALE, when OmniFocus stops answering", async () => {
    const live = await started();
    await live.fail(omnifocus, "OmniFocus is not running");
    await live.advance(OMNIFOCUS_CADENCE_MS);
    expect(projectTree(live.key(0, 0).shows)).toMatchObject({ texts: ["2", "STALE", "PAST DUE"], color: "#ff3b30", textOpacity: 0.45 });
    expect(projectTree(live.key(0, 1).shows)).toMatchObject({ texts: ["STALE", "DUE TODAY"], color: "#8e8e93", textOpacity: 0.45 });
  });

  it("shows no count when the first fetch fails", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T10:40" });
    await live.fail(omnifocus, "OmniFocus is not running");
    expect(live.key(0, 0).texts).toEqual(["…", "STALE", "PAST DUE"]);
  });

  it("names the missing secret where it would draw the stale mark", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T10:40", missingSecrets: ["mactsApiKey"] });
    expect(live.key(0, 0).texts).toEqual(["…", "store mactsApiKey", "PAST DUE"]);
  });

  it("opens Forecast on a tap of any of the three", async () => {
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
});
