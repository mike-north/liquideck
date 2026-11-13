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
import { focus, startFocus } from "../src/sources/focus.js";
import { omnifocus } from "../src/sources/omnifocus.js";
import { LISTS } from "./data.js";
import { test, MORNING } from "./world.js";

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

  // A kept source survives a replug, a plugin restart, a push and a reinstall
  // (TSDoc on `KeptSource`). The test deck shows the replug, and a restart as
  // the deck sees one: what was kept is read when the deck starts. It cannot
  // restart the plugin, push a build or reinstall, so those stay with the
  // plugin's own tests.
  test("keeps the end time across a replug", async ({ live }) => {
    await live.key(0, 3).tap();
    expect(live.key(0, 3).texts).toContain("25:00");

    await live.replug();
    await live.advance(60_000);
    expect(live.key(0, 3).texts).toContain("24:00");
    expect((await live.read(focus)).value).toEqual({ endsAt: new Date("2026-11-02T11:05"), pausedLeftMs: undefined, ended: undefined });
  });

  test("keeps the end time of a timer that was running before a restart", async () => {
    const endsAt = new Date("2026-11-02T11:00");
    const restarted = await startDeck(deck, { at: MORNING, data: [serving(focus, { endsAt, pausedLeftMs: undefined, ended: undefined })] });

    expect(restarted.key(0, 3).texts).toContain("20:00");
    expect(restarted.dial(6).texts).toEqual(["focus 20:00"]);
  });

  test("keeps a paused timer's time left across a restart", async () => {
    const restarted = await startDeck(deck, { at: MORNING, data: [serving(focus, { endsAt: undefined, pausedLeftMs: 600_000, ended: undefined })] });

    expect(restarted.key(0, 3).texts).toContain("10:00");
  });

  // On a timer kept from before a restart, with no run open: a reset aborts
  // the open runs of its group and the test deck takes their writes back, so
  // after a press of the deck's own, the record would clear without reset's
  // expected change, and the test would not see it.
  test("resets a kept timer on a hold: the record clears and the key reads the set length", async () => {
    const endsAt = new Date("2026-11-02T11:00");
    const restarted = await startDeck(deck, { at: MORNING, data: [serving(focus, { endsAt, pausedLeftMs: undefined, ended: undefined })] });
    expect(restarted.key(0, 3).texts).toContain("20:00");

    await restarted.key(0, 3).hold();
    expect(restarted.fired).toEqual([{ action: "resetFocus" }]);
    expect((await restarted.read(focus)).value).toEqual({ endsAt: undefined, pausedLeftMs: undefined, ended: undefined });
    expect(restarted.key(0, 3).texts).toContain("25:00");
    expect(restarted.dial(6).texts).toEqual(["focus 25:00"]);
  });

  test("starts stopped when nothing has been kept: a stopped timer is where it starts", async () => {
    const fresh = await startDeck(deck, { at: MORNING });

    expect((await fresh.read(focus)).value).toEqual({ endsAt: undefined, pausedLeftMs: undefined, ended: undefined });
    expect(fresh.key(0, 3).texts).toContain("25:00");
    expect(fresh.dial(6).texts).toEqual(["focus 25:00"]);
  });

  test("takes the end time back when the start fails", async ({ live }) => {
    await live.key(0, 3).tap();
    await live.failRun(startFocus, "the timer could not start");

    expect((await live.read(focus)).value).toEqual({ endsAt: undefined, pausedLeftMs: undefined, ended: undefined });
    expect(live.key(0, 3).texts).toContain("25:00");
  });

  test("shows a start stale when its end time could not be kept, so a restart would lose it", async ({ live }) => {
    await live.fail(focus, "the disk is full");
    await live.key(0, 3).tap();

    // The timer counts down from the value the deck holds, and the reading says it is not safely kept.
    expect(live.key(0, 3).texts).toContain("25:00");
    expect(await live.read(focus)).toMatchObject({ value: { endsAt: new Date("2026-11-02T11:05") }, stale: true });
    expect(live.logged).toContainEqual(expect.stringContaining("focus: could not be kept: the disk is full"));
  });
});

/** A timer kept running until 11:05, as the deck finds it when it starts again. */
const END = new Date("2026-11-02T11:05");
const runningUntilEnd = [serving(omnifocus, LISTS), serving(focus, { endsAt: END, pausedLeftMs: undefined, ended: undefined })];

describe("the focus timer's elapsed pictures", () => {
  test("shows done when the on-time end is reached", async ({ live }) => {
    await live.key(0, 3).tap();
    await live.workRun(startFocus);
    await live.advance(25 * 60_000);
    expect(live.key(0, 3).texts).toContain("done");
    expect(live.dial(6).texts).toEqual(["done"]);
  });

  test("shows elapsed time after a stopped end", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T11:30", data: runningUntilEnd });
    expect(live.key(0, 3).texts).toContain("25:00");
    expect(live.dial(6).texts).toEqual(["focus 25:00"]);
  });

  test("shows done then stopped when the end is missed in a busy group", async ({ live }) => {
    await live.key(0, 3).tap();
    // The recorded start stays open to provide the missed-end condition.
    await live.advance(25 * 60_000);
    expect(live.key(0, 3).texts).toContain("done");
    expect(live.dial(6).texts).toEqual(["done"]);
    await live.workRun(startFocus);
    await live.advance(30_000);
    expect(live.key(0, 3).texts).toContain("25:00");
  });
});
