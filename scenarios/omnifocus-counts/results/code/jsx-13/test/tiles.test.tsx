/**
 * The OmniFocus number tiles, as the design says: the count large in the
 * list's colour with its label under it; a dimmed check at zero; past due
 * filled red above zero; "…" before the first data; the last count dimmed
 * with an offline mark when OmniFocus stops answering; the secret to store
 * when it is missing; Forecast on a tap. Expectations are written by hand.
 */
import { projectTree } from "@liquideck/core";
import { serving, startDeck } from "@liquideck/testing";
import { describe, expect, it } from "vitest";
import deck from "../src/deck.js";
import { OMNIFOCUS_CADENCE_MS, omnifocus } from "../src/sources/omnifocus.js";

const DUE = new Date("2026-11-01T17:00");

/** Two tasks past due, none due today, one due soon. */
const LISTS = {
  pastDue: [
    { id: "a", title: "Send the invoice", due: DUE },
    { id: "b", title: "Call the bank", due: DUE },
  ],
  dueToday: [],
  dueSoon: [{ id: "c", title: "Book the flight", due: DUE }],
};

/** The deck on a weekday morning, with OmniFocus answering the test lists. */
const started = () => startDeck(deck, { at: "2026-11-02T10:40", data: [serving(omnifocus, LISTS)] });

describe("the OmniFocus tiles", () => {
  it("shows each count in its list's colour with its label, and never a task title", async () => {
    const live = await started();
    expect(projectTree(live.key(0, 2).shows)).toEqual({ texts: ["1", "due soon"], color: "#ffcc00", glow: 0, textOpacity: 1, moves: undefined });
    expect(live.key(0, 0).texts.join(" ")).not.toContain("invoice");
  });

  it("fills past due with red above zero, white on it", async () => {
    const live = await started();
    expect(projectTree(live.key(0, 0).shows)).toEqual({ texts: ["2", "past due"], color: "#ff3b30", glow: 0, textOpacity: 1, moves: undefined });
  });

  it("leaves due today unfilled above zero: orange text, no fill", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T10:40", data: [serving(omnifocus, { ...LISTS, dueToday: [LISTS.pastDue[0]!] })] });
    expect(projectTree(live.key(0, 1).shows)).toEqual({ texts: ["1", "due today"], color: "#ff9500", glow: 0, textOpacity: 1, moves: undefined });
    // Filled past due is a different picture from the same count unfilled.
    expect(live.key(0, 0).shows).not.toEqual(live.key(0, 1).shows);
  });

  it("shows zero as a dimmed check mark with no number", async () => {
    const live = await started();
    expect(projectTree(live.key(0, 1).shows)).toEqual({ texts: ["due today"], color: "#ff9500", glow: 0, textOpacity: 0.45, moves: undefined });
  });

  it("shows … in full brightness before the first data, not a zero", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T10:40" });
    expect(projectTree(live.key(0, 0).shows)).toEqual({ texts: ["…", "past due"], color: "#ff3b30", glow: 0, textOpacity: 1, moves: undefined });
  });

  it("keeps the last count, dimmed, with an offline mark when OmniFocus stops answering", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T10:40" });
    await live.serve(omnifocus, LISTS);
    expect(projectTree(live.key(0, 2).shows).textOpacity).toBe(1);
    await live.fail(omnifocus, "OmniFocus is not running");
    // The deck sees the failure at its next fetch, one cadence later.
    await live.advance(OMNIFOCUS_CADENCE_MS);
    expect(projectTree(live.key(0, 2).shows)).toEqual({ texts: ["1", "due soon"], color: "#ffcc00", glow: 0, textOpacity: 0.45, moves: undefined });
  });

  it("says which secret to store when it is missing", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T10:40", missingSecrets: ["mactsApiKey"] });
    for (const column of [0, 1, 2]) expect(live.key(0, column).texts).toContain("mactsApiKey");
    expect(projectTree(live.key(0, 0).shows)).toMatchObject({ texts: ["past due", "store", "mactsApiKey"], color: "#ff3b30" });
  });

  it("opens Forecast on a tap", async () => {
    const live = await started();
    await live.key(0, 1).tap();
    expect(live.fired).toEqual([{ action: "openUrl", payload: "omnifocus:///forecast" }]);
  });
});
