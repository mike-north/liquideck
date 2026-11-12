/**
 * The focus timer, as the design says: a tap starts it for the length set
 * on dial 6 and the key counts down at once, because `startFocus` expects
 * the record it writes; the key and the dial read the same record, so they
 * agree. Dial 6's meter is a picture of the deck's own, so its look is
 * asserted through its projection: in the timer's colour, and dim until the
 * timer runs.
 */
import { projectTree } from "@liquideck/core";
import { serving, startDeck } from "@liquideck/testing";
import { describe, expect } from "vitest";
import deck from "../src/deck.js";
import { endFocus, focus } from "../src/sources/focus.js";
import { omnifocus } from "../src/sources/omnifocus.js";
import { LISTS } from "./data.js";
import { test } from "./world.js";


describe("the focus timer", () => {
  test("starts on a tap, and the key and dial 6 count down together", async ({ live }) => {
    await live.dial(6).turn(-1);
    expect(live.key(0, 3).texts).toContain("20:00");

    await live.key(0, 3).tap();
    expect(live.fired).toEqual([{ action: "startFocus", payload: { endsAt: new Date("2026-11-02T11:00") } }]);

    await live.advance(60_000);
    expect(live.key(0, 3).texts).toContain("19:00");
    expect(live.dial(6).texts).toEqual(["focus 19:00"]);
  });

  test("draws dial 6's meter in the timer's colour, dim until the timer runs", async ({ live }) => {
    expect(projectTree(live.dial(6).shows)).toEqual({ texts: ["focus 25:00"], color: "#8e8e93", glow: 0, textOpacity: 0.45, moves: undefined });

    await live.key(0, 3).tap();
    expect(projectTree(live.dial(6).shows)).toMatchObject({ texts: ["focus 25:00"], color: "#5e5ce6", textOpacity: 1 });

    await live.dial(6).press();
    expect(projectTree(live.dial(6).shows)).toMatchObject({ texts: ["paused 25:00"], color: "#5e5ce6", textOpacity: 0.45 });
  });
});

/** A timer kept running until 11:05, as the deck finds it when it starts again. */
const END = new Date("2026-11-02T11:05");
const runningUntilEnd = [serving(omnifocus, LISTS), serving(focus, { endsAt: END, pausedLeftMs: undefined, ended: undefined })];

describe("the focus timer's end", () => {
  test("is performed on time when the deck has been running", async ({ live }) => {
    await live.key(0, 3).tap();
    await live.advance(25 * 60_000);
    expect(live.fired.at(-1)).toEqual({ action: "endFocus", payload: { late: false } });
    expect(live.logged).toEqual([]);
  });

  test("is performed late, without the chime, when the deck starts again after the end", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T11:30", data: runningUntilEnd });
    expect(live.fired).toEqual([{ action: "endFocus", payload: { late: true } }]);
    expect(live.logged).toEqual([`focus: what was due at ${END.toISOString()} was performed late, at ${new Date("2026-11-02T11:30").toISOString()}`]);
  });

  test("is not performed for a timer paused before its end", async ({ live }) => {
    await live.key(0, 3).tap();
    await live.key(0, 3).tap();
    await live.advance(60 * 60_000);
    expect(live.fired.map(({ action }) => action)).toEqual(["startFocus", "pauseFocus"]);
  });

  test("stays owed when the end fails, until the deck starts again", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T11:30", data: runningUntilEnd });
    await live.failRun(endFocus, "afplay failed");
    await live.advance(60 * 60_000);
    expect(live.fired).toHaveLength(1);
    expect((await live.read(focus)).value).toEqual({ endsAt: END });
  });
});
