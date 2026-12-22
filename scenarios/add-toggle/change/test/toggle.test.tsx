/**
 * The toggle flips between off and on on each tap. Proven on the test deck:
 * the deck starts headless, the key beside the counter is tapped, and what
 * it shows is read back, as a tree and as its text.
 *
 * @see ../src/keys/toggle.tsx
 */
import { Words } from "@liquideck/core";
import { startDeck } from "@liquideck/testing";
import { describe, expect, it } from "vitest";

import deck from "../src/deck.js";

describe("the toggle", () => {
  it("shows off before any tap", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T10:40" });
    expect(live.key(0, 1).shows).toEqual(<Words text="off" />);
  });

  it("shows on after one tap and off again after the second, and fires nothing", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T10:40" });
    await live.key(0, 1).tap();
    expect(live.key(0, 1).texts).toEqual(["on"]);
    await live.key(0, 1).tap();
    expect(live.key(0, 1).shows).toEqual(<Words text="off" />);
    expect(live.fired).toEqual([]);
  });

  it("flips on its own, leaving the counter at 0", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T10:40" });
    await live.key(0, 1).tap();
    expect(live.key(0, 0).texts).toEqual(["0"]);
  });
});
