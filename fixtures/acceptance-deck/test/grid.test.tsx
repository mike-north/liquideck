/**
 * Four columns of three, written three ways (src/keys/grid/): the same
 * keys, with the armed state made per key, per column, or once for the
 * deck. The expected looks are from the case as Mike gave it; what differs
 * between the three is only which keys disarm which.
 *
 * @see ../../../../brief-simplification.md, "Four columns of three"
 */
import { STREAM_DECK_PLUS_XL, Words, defineDeck, page, type Placement } from "@liquideck/core";
import { serving, startDeck } from "@liquideck/testing";
import { omnifocus } from "../src/sources/omnifocus.js";
import { OMNIFOCUS_NORMAL } from "./data.js";
import { describe, expect, it } from "vitest";
import { deckWide } from "../src/keys/grid/deck-wide.js";
import { perColumn } from "../src/keys/grid/per-column.js";
import { perKey } from "../src/keys/grid/per-key.js";

const start = (grid: Placement) =>
  startDeck(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("tasks", [grid])] }), { at: "2026-11-02T10:40", data: [serving(omnifocus, OMNIFOCUS_NORMAL)] });

const pastDueDone = (armed: boolean, title = "Renew pas…") => (
  <Words text={armed ? "Done?" : "Done"} color="#ff3b30" label={`past due · ${title}`} glow={armed ? 1 : 0.6} />
);

describe("four columns of three", () => {
  it("styles each column by its list and works on the list's first task", async () => {
    const live = await start(perColumn);
    expect(live.key(0, 0).shows).toEqual(pastDueDone(false));
    expect(live.key(1, 1).shows).toEqual(<Words text="Tomorrow" color="#ff9500" label="today · Write the…" glow={0.6} />);
    expect(live.key(2, 3).shows).toEqual(<Words text="Open" color="#ff9f0a" label="⚑ · Renew pas…" glow={0.6} />);

    await live.key(2, 3).tap();
    expect(live.fired).toEqual([{ action: "openTask", payload: "of-101" }]);
  });

  it("performs Done on the second tap within 3 s, and hides the task at once", async () => {
    const live = await start(perColumn);
    await live.key(0, 0).tap();
    expect(live.key(0, 0).shows).toEqual(pastDueDone(true));
    expect(live.fired).toEqual([]);

    await live.key(0, 0).tap();
    expect(live.fired).toEqual([{ action: "completeTask", payload: "of-101" }]);
    expect(live.key(0, 0).shows).toEqual(pastDueDone(false, "Reply to …"));
  });

  it("disarms after 3 s", async () => {
    const live = await start(perColumn);
    await live.key(0, 0).tap();
    await live.advance(3_000);
    expect(live.key(0, 0).shows).toEqual(pastDueDone(false));
  });

  it("per key: any number of keys are armed at once", async () => {
    const live = await start(perKey);
    await live.key(0, 0).tap();
    await live.key(1, 0).tap();
    await live.key(0, 1).tap();
    expect([live.key(0, 0), live.key(1, 0), live.key(0, 1)].map((each) => each.texts[0])).toEqual(["Done?", "Tomorrow?", "Done?"]);
  });

  it("per column: arming a key disarms the others in its column only", async () => {
    const live = await start(perColumn);
    await live.key(0, 0).tap();
    await live.key(0, 1).tap();
    await live.key(1, 0).tap();
    expect([live.key(0, 0), live.key(1, 0), live.key(0, 1)].map((each) => each.texts[0])).toEqual(["Done", "Tomorrow?", "Done?"]);
  });

  it("deck-wide: arming a key disarms every other", async () => {
    const live = await start(deckWide);
    await live.key(0, 0).tap();
    await live.key(0, 1).tap();
    expect([live.key(0, 0), live.key(0, 1)].map((each) => each.texts[0])).toEqual(["Done", "Done?"]);
  });
});
