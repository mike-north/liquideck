/**
 * The day on the strip and the meeting keys, as the design says: a slice is
 * an hour, with now in the second; a turn scrolls and lets go after 20 s; a
 * tap on an hour picks its meeting; and the last minute before a meeting
 * fills the strip.
 */
import type { DialNumber } from "@liquideck/core";
import type { TestDeck } from "@liquideck/testing";
import { describe, expect, it } from "vitest";
import { sayLate } from "../src/sources/calendar.js";
import { meeting, start } from "./world.js";

const SLICES: readonly DialNumber[] = [1, 2, 3, 4, 5, 6];
const hours = (live: TestDeck) => SLICES.map((slice) => live.dial(slice).texts[0]);
const title = (live: TestDeck) => live.key(2, 3).texts.join(" ");

describe("the timeline", () => {
  it("shows six hours with now in the second, and a meeting in each hour it touches", async () => {
    const live = await start();
    expect(hours(live)).toEqual(["9 AM", "10 AM", "11 AM", "12 PM", "1 PM", "2 PM"]);
    expect(live.dial(3).texts).toEqual(["11 AM", "Design review"]);
    expect(live.dial(4).texts).toEqual(["12 PM", "Design review"]);
    expect(live.dial(5).texts).toEqual(["1 PM"]);
  });

  it("scrolls by hours on any dial, and returns on a press or after 20 s", async () => {
    const live = await start();
    await live.dial(5).turn(2);
    expect(hours(live)[0]).toBe("11 AM");
    await live.dial(1).press();
    expect(hours(live)[0]).toBe("9 AM");
    await live.dial(2).turn(-1);
    expect(hours(live)[0]).toBe("8 AM");
    await live.advance(20_000);
    expect(hours(live)[0]).toBe("9 AM");
  });

  it("gives two meetings at once a row each", async () => {
    const live = await start({ meetings: [meeting("a", "11:00", "12:00"), meeting("b", "11:30", "12:30")] });
    const tops = JSON.stringify(live.dial(3).shows).match(/"y":(\d+),"width"/g);
    expect(new Set(tops).size).toBe(2);
  });
});

describe("the meeting keys", () => {
  it("are about the next meeting, or the one tapped on the strip for 20 s", async () => {
    const live = await start();
    expect(title(live)).toBe("Design review 11:30 AM");
    expect(live.key(2, 0).texts).toEqual(["50"]);
    await live.dial(6).tap();
    expect(title(live)).toBe("Demo hour 2:00 PM");
    await live.advance(20_000);
    expect(title(live)).toBe("Design review 11:30 AM");
  });

  it("count down what is left once the meeting starts", async () => {
    const live = await start({ now: "2026-11-02T11:45" });
    expect([live.key(2, 0).texts, live.key(3, 0).texts]).toEqual([["30"], ["left"]]);
  });

  it("say once that the user is late, and offer it again if that fails", async () => {
    const live = await start();
    await live.key(2, 5).tap();
    expect(live.key(2, 5).texts.join(" ")).toBe("They know");
    await live.key(2, 5).tap();
    expect(live.fired).toEqual([{ action: "sayLate", payload: "review" }]);
    await live.failRun(sayLate, "offline");
    expect(live.key(2, 5).texts.join(" ")).toBe("Running late");
  });
});

describe("the last minute before a meeting", () => {
  it("fills the strip, and a tap joins and gives the strip back", async () => {
    const live = await start({ now: "2026-11-02T11:28" });
    expect(live.strip.shows).toBeNull();
    await live.advance(75_000);
    expect(live.strip.texts).toEqual(["Design review in 45 s", "Tap to join"]);
    await live.strip.tap();
    expect(live.fired).toEqual([{ action: "openUrl", payload: "https://meet.example.com/review" }]);
    expect(live.strip.shows).toBeNull();
  });
});
