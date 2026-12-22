/**
 * The focus timer, as the ask describes it: the key and dial 6 are one
 * timer; a tap or press starts, pauses and resumes it, a hold resets it;
 * starting turns Do Not Disturb on until the end. The timer is data: the
 * test sees the start and pause as actions with the end time they write.
 *
 * @see whole-deck-ask.md, "Focus timer" and "Dials"
 */
import { Lines, Ring } from "@liquideck/core";
import { serving, startDeck } from "@liquideck/testing";
import { focus } from "../src/sources/focus.js";
import { FOCUS_STOPPED } from "./data.js";
import { describe, expect, it } from "vitest";
import deck from "../src/deck.js";

describe("the focus timer", () => {
  it("runs from the key, shows the same time on dial 6, and pauses from the dial", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T10:40", data: [serving(focus, FOCUS_STOPPED)] });
    expect(live.key(3, 5).shows).toEqual(<Ring color="#8e8e93" text="25:00" label="focus" glow={0} />);

    await live.dial(6).turn(-1);
    await live.key(3, 5).tap();
    expect(live.fired).toEqual([{ action: "startFocus", payload: { endsAt: new Date("2026-11-02T11:00") } }]);
    expect(live.key(3, 5).shows).toEqual(<Ring color="#5e5ce6" text="20:00" label="focus" glow={1} />);

    await live.advance(60_000);
    expect(live.key(3, 5).texts).toEqual(["19:00", "focus"]);
    expect(live.dial(6).shows).toEqual(<Lines lines={["focus", "19:00"]} />);

    await live.dial(6).press();
    expect(live.fired.at(-1)).toEqual({ action: "pauseFocus", payload: { leftMs: 19 * 60_000 } });
    expect(live.key(3, 5).shows).toEqual(<Ring color="#5e5ce6" text="19:00" label="paused" glow={0} />);
  });

  it("shows done, breathing, for 30 s after the end", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T10:40", data: [serving(focus, { endsAt: new Date("2026-11-02T10:41"), pausedLeftMs: undefined })] });
    await live.advance(60_000);
    expect(live.key(3, 5).shows).toEqual(<Ring color="#30d158" text="done" label="focus" glow={1} breathe={600} />);
    expect(live.dial(6).shows).toEqual(<Lines lines={["done"]} color="#30d158" />);

    await live.advance(30_000);
    expect(live.key(3, 5).texts).toEqual(["25:00", "focus"]);
  });
});
