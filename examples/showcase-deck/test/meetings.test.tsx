/**
 * The day on the strip and the meeting keys, as the design says: a slice is
 * an hour, with now in the second; a turn scrolls and lets go after 20 s; a
 * tap on an hour picks its meeting; and the last minute before a meeting
 * fills the strip.
 */
import { projectTree, type DialNumber, type Node } from "@liquideck/core";
import { startDeck, type TestDeck } from "@liquideck/testing";
import { describe, expect, it } from "vitest";
import deck from "../src/deck.js";
import { calendar, sayLate } from "../src/sources/calendar.js";
import { meeting, NOW, start } from "./world.js";

const SLICES: readonly DialNumber[] = [1, 2, 3, 4, 5, 6];
const hours = (live: TestDeck) => SLICES.map((slice) => live.dial(slice).texts[0]);
const title = (live: TestDeck) => live.key(2, 3).texts.join(" ");

/** The blocks a slice draws, by where they are. */
function blocks(tree: Node | null): { readonly x: number; readonly y: number; readonly width: number; readonly height: number }[] {
  if (tree === null) return [];
  const own = tree.type === "rect" ? [{ x: tree.x ?? 0, y: tree.y ?? 0, width: tree.width, height: tree.height }] : [];
  return [...own, ...(tree.children ?? []).flatMap((child) => (typeof child === "string" ? [] : blocks(child)))];
}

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

  it("gives meetings that touch a row each, and a row back when it is free", async () => {
    const live = await start({ meetings: [meeting("a", "11:00", "12:00"), meeting("b", "11:30", "12:30"), meeting("c", "12:00", "13:00")] });
    const [a, b] = blocks(live.dial(3).shows);
    const [b2, c] = blocks(live.dial(4).shows).sort((one, two) => two.y - one.y);
    expect(a?.y).toBeLessThan(b?.y ?? 0);
    expect((a?.y ?? 0) + (a?.height ?? 0)).toBeLessThanOrEqual(b?.y ?? 0);
    expect([b2?.y, c?.y]).toEqual([b?.y, a?.y]);
  });

  it("puts a meeting at its time, and gives it the whole height unless another touches it", async () => {
    const live = await start({ meetings: [meeting("a", "11:00", "11:30"), meeting("b", "11:30", "12:00"), meeting("none", "11:45", "11:45")] });
    expect(blocks(live.dial(3).shows)).toMatchObject([{ x: 1, width: 98, height: 65 }, { x: 101, width: 98, height: 65 }]);
  });

  it("uses no more rows than the busiest moment, all day or in a clash", async () => {
    const live = await start({ meetings: [meeting("alone", "09:00", "09:30"), meeting("a", "11:00", "12:00"), meeting("b", "11:10", "11:20"), meeting("c", "11:30", "11:40"), meeting("after", "12:00", "12:30")] });
    expect(blocks(live.dial(1).shows).map(({ height }) => height)).toEqual([65]);
    expect(blocks(live.dial(3).shows).map(({ height }) => height)).toEqual([31, 31, 31]);
    expect(blocks(live.dial(4).shows).map(({ height }) => height)).toEqual([65]);
  });

  it("leaves the title off a meeting too short to hold it", async () => {
    const live = await start({ meetings: [meeting("quick", "11:00", "11:05")] });
    expect(live.dial(3).texts).toEqual(["11 AM"]);
  });

  it("draws now across its hour alone", async () => {
    const live = await start();
    const now = (slice: DialNumber) => /"x1":(\d+),"y1":0,"x2":\1,"y2":100,"stroke":"#ffffff"/.exec(JSON.stringify(live.dial(slice).shows))?.[1];
    expect(SLICES.map(now)).toEqual([undefined, "133", undefined, undefined, undefined, undefined]);
  });

  it("says when the calendar stops answering", async () => {
    const live = await start();
    await live.fail(calendar, "offline");
    await live.advanceToNextFetch(calendar);
    expect(hours(live)[0]).toBe("9 AM (stale)");
    expect(live.key(3, 1).texts).toEqual(["stale"]);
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

  it("pick an hour's meetings in turn, one that is over last", async () => {
    const live = await start({ meetings: [meeting("over", "10:00", "10:15"), meeting("soon", "10:45", "10:50"), meeting("later", "10:52", "10:58")] });
    const seen: string[] = [];
    for (let taps = 0; taps < 4; taps += 1) {
      await live.dial(2).tap();
      seen.push(title(live).split(" ")[0] ?? "");
    }
    expect(seen).toEqual(["soon", "later", "over", "soon"]);
  });

  it("move on to the next meeting five minutes before it, though another is under way", async () => {
    const live = await start({ now: "2026-11-02T10:54", meetings: [meeting("now", "10:00", "11:00"), meeting("next", "11:00", "11:30")] });
    expect(title(live)).toBe("now 10:00 AM");
    await live.advance(60_000);
    expect(title(live)).toBe("next 11:00 AM");
  });

  it("are about the later of two meetings under way", async () => {
    const live = await start({ meetings: [meeting("first", "10:00", "11:30"), meeting("second", "10:30", "11:00")] });
    expect(title(live)).toBe("second 10:30 AM");
  });

  it("join the meeting they are about", async () => {
    const live = await start();
    await live.key(2, 4).tap();
    expect(live.fired).toEqual([{ action: "openUrl", payload: "https://meet.example.com/review" }]);
  });

  it("empty the ring as the meeting nears", async () => {
    const live = await start();
    const ring = () => JSON.stringify(live.key(2, 0).shows);
    const before = ring();
    await live.advance(20 * 60_000);
    expect(live.key(2, 0).texts).toEqual(["30"]);
    // Half the hour is gone, so the ring's end is at the bottom, straight below its start.
    expect(ring()).toContain("152.0 274.0");
    expect(before).not.toContain("152.0 274.0");
  });

  it("say free with no meeting left, and … before the calendar has answered", async () => {
    const free = await start({ meetings: [] });
    expect(free.key(2, 0).texts).toEqual(["free"]);
    const waiting = await startDeck(deck, { at: NOW });
    expect(waiting.key(2, 0).texts).toEqual(["…"]);
    expect(projectTree(waiting.key(2, 4).shows).texts).toEqual([]);
  });

  it("count down what is left once the meeting starts", async () => {
    const live = await start({ now: "2026-11-02T11:45" });
    expect([live.key(2, 0).texts, live.key(3, 0).texts]).toEqual([["30"], ["left"]]);
    // 30 of its 45 minutes are left, so the ring ends two thirds of the way round.
    expect(JSON.stringify(live.key(2, 0).shows)).toContain("46.3 213.0");
  });

  it("offer nothing for a meeting that is over, and empty its ring", async () => {
    const live = await start({ meetings: [meeting("past", "10:05", "10:20")] });
    await live.dial(2).tap();
    expect(live.key(2, 1).texts).toEqual(["over"]);
    expect([live.key(2, 4).shows, live.key(2, 5).shows]).toEqual([null, null]);
    expect(JSON.stringify(live.key(2, 0).shows).match(/"type":"path"/g)).toHaveLength(1);
  });

  it("count a meeting far off in hours", async () => {
    const live = await start({ meetings: [meeting("demo", "13:10", "14:00")] });
    expect([live.key(2, 0).texts, live.key(2, 1).texts]).toEqual([["2.5"], ["hours"]]);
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
    expect(blocks(live.strip.shows).map(({ width }) => width)).toEqual([1200, 300]);
    await live.strip.tap();
    expect(live.fired).toEqual([{ action: "openUrl", payload: "https://meet.example.com/review" }]);
    expect(live.strip.shows).toBeNull();
  });

  it("ends too when the user joins with the Join key", async () => {
    const live = await start({ now: "2026-11-02T11:29:30" });
    await live.key(2, 4).tap();
    expect(live.strip.shows).toBeNull();
  });

  it("counts down again for a meeting that moves after the user joined", async () => {
    const live = await start({ now: "2026-11-02T11:28", meetings: [meeting("review", "11:29", "12:00")] });
    await live.strip.tap();
    await live.serve(calendar, { meetings: [meeting("review", "11:31", "12:00")] });
    await live.advance(130_000);
    expect(live.strip.texts[0]).toBe("review in 50 s");
  });
});
