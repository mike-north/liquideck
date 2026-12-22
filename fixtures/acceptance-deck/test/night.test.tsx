/**
 * Night mode, as the ask describes it: a tap puts the whole deck in the
 * Night look whatever the time, until the next tap or 08:00. The clock goes
 * dim red, lights go to half, Night mode is lit, all of Claude is black.
 *
 * @see whole-deck-ask.md, "Time of day", "Clock" and "Govee lights"
 */
import { Icon, Words, dim, recolor } from "@liquideck/core";
import { serving, startDeck } from "@liquideck/testing";
import { claude } from "../src/sources/claude.js";
import { govee } from "../src/sources/govee.js";
import { CLAUDE_NORMAL, GOVEE_NORMAL, UNTIL_MORNING_MS } from "./data.js";
import { describe, expect, it } from "vitest";
import deck from "../src/deck.js";

describe("Night mode", () => {
  it("darkens the deck on a tap in the evening and lets go at 08:00", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T19:15", data: [serving(govee, GOVEE_NORMAL), serving(claude, CLAUDE_NORMAL)] });
    await live.key(3, 8).tap();
    expect(live.page).toBe("home");

    await live.key(3, 1).tap();
    expect(live.key(3, 1).shows).toEqual(<Icon name="moon" color="#5e5ce6" glow={1} label="night" />);
    expect(live.key(3, 2).shows).toEqual(recolor(<Words text="19:15" label="Mon 2 Nov" size="large" />, "#a00000"));
    expect(live.key(3, 4).shows).toBeNull();
    expect(live.key(0, 0).shows).toEqual(dim(<Icon name="bulb" color="#ffe4ce" glow={0.8} label="desk" mark="◉" />, 0.5));

    await live.advance(UNTIL_MORNING_MS);
    expect(live.key(3, 1).shows).toEqual(<Icon name="moon" color="#5e5ce6" glow={0} label="night" />);
    expect(live.key(3, 2).shows).toEqual(<Words text="08:00" label="Tue 3 Nov" size="large" />);
  });
});
