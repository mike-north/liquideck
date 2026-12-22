/**
 * The toggle flips between off and on on each tap. Proven on the test deck.
 *
 * @see ../src/keys/toggle.tsx
 */
import { Words } from "@liquideck/core";
import { startDeck } from "@liquideck/testing";
import { describe, expect, it } from "vitest";

import deck from "../src/deck.js";

describe("the toggle", () => {
  it("shows off, then on after a tap, then off after another, and fires nothing", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T10:40" });
    expect(live.key(0, 1).shows).toEqual(<Words text="off" />);
    await live.key(0, 1).tap();
    expect(live.key(0, 1).shows).toEqual(<Words text="on" />);
    await live.key(0, 1).tap();
    expect(live.key(0, 1).texts).toEqual(["off"]);
    expect(live.fired).toEqual([]);
  });
});
