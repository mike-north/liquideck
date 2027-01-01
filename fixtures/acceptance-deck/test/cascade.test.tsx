/**
 * The OmniFocus cascade, as the ask describes it: a ring tap lays its list
 * over Work row 2, oldest due first; a task tap shows the task with Done,
 * Tomorrow, Open and Back; Done completes it and returns to the list
 * without it, at once (what `completeTask` expects); 20 s with no tap gives
 * the launchers back. Every expected look is written from the ask.
 *
 * @see whole-deck-ask.md, "OmniFocus" and "What each app serves in a test"
 */
import { Words } from "@liquideck/core";
import { serving, startDeck } from "@liquideck/testing";
import { completeTask, omnifocus } from "../src/sources/omnifocus.js";
import { OMNIFOCUS_NORMAL } from "./data.js";
import { describe, expect, it } from "vitest";
import deck from "../src/deck.js";

describe("the OmniFocus cascade", () => {
  it("keeps each count and stale status visible after the source fails", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T10:40", data: [serving(omnifocus, OMNIFOCUS_NORMAL)] });
    await live.fail(omnifocus, "unavailable");
    await live.advanceToNextFetch(omnifocus);
    expect(live.key(0, 5).texts).toEqual(["3", "past due stale"]);
    expect(live.key(0, 6).texts).toEqual(["5", "due today stale"]);
    expect(live.key(0, 7).texts).toEqual(["2", "due soon stale"]);
  });
  it("opens past due over the launchers, completes a task on Done, and gives the launchers back after 20 s", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T10:40", data: [serving(omnifocus, OMNIFOCUS_NORMAL)] });

    await live.key(0, 5).tap();
    expect(live.key(1, 0).shows).toEqual(<Words text="⚑ Renew passport appl…" />);
    expect(live.key(1, 1).shows).toEqual(<Words text="Expense October tra…" />);
    expect(live.key(1, 2).shows).toEqual(<Words text="Reply to Priya abou…" />);
    expect(live.key(1, 3).shows).toBeNull();

    await live.key(1, 0).tap();
    expect(live.key(1, 0).shows).toEqual(<Words text="Renew passport application" />);
    expect(live.key(1, 1).shows).toEqual(<Words text="Done" color="#30d158" glow={1} />);

    await live.key(1, 1).tap();
    expect(live.fired).toEqual([{ action: "completeTask", payload: "of-101" }]);
    expect(live.key(1, 0).shows).toEqual(<Words text="Expense October tra…" />);

    await live.advance(20_000);
    expect(live.key(1, 0).shows).toEqual(<Words text="Ghostty" color="#5e5ce6" />);
  });

  it("shows a task finished from the deck again when OmniFocus refuses", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T10:40", data: [serving(omnifocus, OMNIFOCUS_NORMAL)] });
    await live.key(0, 5).tap();
    await live.key(1, 0).tap();
    await live.key(1, 1).tap();

    await live.failRun(completeTask, "OmniFocus is not running");
    expect(live.key(1, 0).shows).toEqual(<Words text="⚑ Renew passport appl…" />);
  });
});
