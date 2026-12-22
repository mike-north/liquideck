/**
 * The counter shows one more on each tap. Proven on the test deck: the deck
 * starts headless, the top-left key is tapped, and what it shows is read
 * back, as a tree and as its text.
 *
 * @see ../src/keys/counter.tsx
 */
import { Words } from "@liquideck/core";
import { startDeck } from "@liquideck/testing";
import { describe, expect, it } from "vitest";

import deck from "../src/deck.js";

describe("the counter", () => {
  it("shows 0 before any tap", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T10:40" });
    expect(live.key(0, 0).shows).toEqual(<Words text="0" />);
    expect(live.key(0, 0).texts).toEqual(["0"]);
  });

  it("shows 1 then 2 after two taps, and fires nothing", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T10:40" });
    await live.key(0, 0).tap();
    expect(live.key(0, 0).texts).toEqual(["1"]);
    await live.key(0, 0).tap();
    expect(live.key(0, 0).shows).toEqual(<Words text="2" />);
    expect(live.fired).toEqual([]);
  });
});
