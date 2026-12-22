/**
 * When an animation next starts, read from a finished tree against the deck
 * clock. Moments are hand-written milliseconds; the beat is {@link BEAT_MS} (125 ms) counted from the epoch.
 */
import { describe, expect, it } from "vitest";

import { BEAT_MS, exact, type Node } from "../../src/index.js";
import { nextMotionStart, progressAt } from "../../src/draw/motion.js";

/** A clock moment 10 beats (1 250 ms) after the epoch, on a beat. */
const NOW = new Date(10 * BEAT_MS);
const text: Node = { type: "text", x: 0, y: 0, children: ["x"] };
const group = (...children: Node[]): Node => ({ type: "g", children });
const oneShot = (startMs: number, duration: number, children: Node[] = [text]): Node => ({ type: "animate", start: new Date(startMs), duration, rotate: [0, 90], children });

describe("nextMotionStart", () => {
  it("is undefined for no tree and for a tree without animation", () => {
    expect(nextMotionStart(null, NOW)).toBeUndefined();
    expect(nextMotionStart(group(text), NOW)).toBeUndefined();
  });

  it("is the start of a one-shot ahead of the clock", () => {
    expect(nextMotionStart(oneShot(3_000, 500), NOW)).toBe(3_000);
  });

  it("snaps ordinary starts to the beat and keeps an exact one-shot start as declared", () => {
    expect(nextMotionStart(oneShot(3_001, 500), NOW)).toBe(3_125);
    expect(nextMotionStart({ type: "animate", start: exact(new Date(3_001)), duration: 500, children: [text] }, NOW)).toBe(3_001);
  });

  it("preserves exact one-shot wake-ups through groups and moving periodic parents", () => {
    const jump: Node = { type: "animate", start: exact(new Date(3001)), duration: 0, children: [text] };
    expect(nextMotionStart(group(jump), NOW)).toBe(3001);
    expect(nextMotionStart({ type: "animate", period: 1000, children: [jump] }, NOW)).toBe(3001);
    expect(nextMotionStart({ type: "animate", period: 10000, dwell: 5000, children: [jump] }, NOW)).toBe(3001);
  });

  it("keeps an exact periodic start without a dwell while capping a fractional dwell to the frame grid", () => {
    expect(nextMotionStart({ type: "animate", start: exact(new Date(3001)), period: 1000, children: [text] }, NOW)).toBe(3001);
    expect(nextMotionStart({ type: "animate", start: exact(new Date(3001)), period: 1000, dwell: 100, children: [text] }, NOW)).toBe(3125);
    // The remaining 62.3 ms rounds to 63 first; its next frame is 125, not 62.5.
    expect(nextMotionStart({ type: "animate", period: 10000, dwell: 62.3, children: [text] }, new Date(0))).toBe(125);
  });

  it("counts a zero-length one-shot: it jumps to its second end at its start", () => {
    expect(nextMotionStart(oneShot(3_000, 0), NOW)).toBe(3_000);
  });

  it("counts a periodic animation by its start ahead of the clock, whatever its period", () => {
    expect(nextMotionStart({ type: "animate", start: new Date(3_000), period: 1_000, children: [text] }, NOW)).toBe(3_000);
  });

  it("does not count a periodic animation without a start, or a one-shot without one", () => {
    expect(nextMotionStart({ type: "animate", period: 1_000, children: [text] }, NOW)).toBeUndefined();
    expect(nextMotionStart({ type: "animate", duration: 500, children: [text] }, NOW)).toBeUndefined();
    expect(nextMotionStart({ type: "animate", start: new Date(3_000), children: [text] }, NOW)).toBeUndefined();
  });

  it("does not count an animation that has started or starts at the clock", () => {
    expect(nextMotionStart(oneShot(500, 500), NOW)).toBeUndefined();
    expect(nextMotionStart(oneShot(NOW.getTime(), 500), NOW)).toBeUndefined();
    expect(nextMotionStart({ type: "animate", start: new Date(500), period: 1_000, children: [text] }, NOW)).toBeUndefined();
  });

  it("treats a start that snaps to the clock's beat as not ahead", () => {
    // 1 125 ms snaps up to 1 250 ms, the clock.
    expect(nextMotionStart(oneShot(1_125, 500), NOW)).toBeUndefined();
  });

  it("is the earliest start, whichever order its animations come in", () => {
    expect(nextMotionStart(group(oneShot(5_000, 500), oneShot(3_000, 500)), NOW)).toBe(3_000);
    expect(nextMotionStart(group(oneShot(3_000, 500), oneShot(5_000, 500)), NOW)).toBe(3_000);
  });

  it("finds a start inside the children of an animation, and of an element", () => {
    expect(nextMotionStart(oneShot(3_000, 500, [group(oneShot(4_000, 500))]), NOW)).toBe(3_000);
    expect(nextMotionStart({ type: "animate", children: [group(oneShot(4_000, 500))] }, NOW)).toBe(4_000);
  });

  it("looks past a child that is text and past children that start nothing", () => {
    expect(nextMotionStart({ type: "g", children: ["words", group(text), oneShot(3_000, 500)] }, NOW)).toBe(3_000);
  });

  it("reads every child, not only the first", () => {
    expect(nextMotionStart(group(text, oneShot(3_000, 500)), NOW)).toBe(3_000);
  });
});


/** Wake-up precision is a contract of motion itself, independently of the runtime's guard. */
describe("epoch-scale wake-up precision and frame-grid rounding", () => {
  // This epoch is exactly on both the beat and frame grids. A fractional
  // dwell smaller than its double's ULP must still leave a positive wait.
  const epoch = 1800000000000;
  const tiny = { type: "animate", period: 1000, dwell: 0.000001, children: [text] } as const;

  it("rounds the first dwell's remaining wait before adding the epoch", () => {
    expect(nextMotionStart(tiny, new Date(epoch))).toBe(epoch + 62.5);
  });

  it("rounds the second dwell's remaining wait before adding the epoch", () => {
    expect(nextMotionStart(tiny, new Date(epoch + 500))).toBe(epoch + 562.5);
  });

  it("rounds the wait through a future start and fractional dwell before adding the epoch", () => {
    expect(nextMotionStart({ ...tiny, start: new Date(epoch + 1000) }, new Date(epoch))).toBe(epoch + 1062.5);
  });
});

/** Travel occupies only the time left after both periodic dwells. */
describe("progressAt with dwell", () => {
  it.each([
    { ms: 0, at: 0, moving: false, wake: 125 },
    { ms: 125, at: 0, moving: true, wake: undefined },
    { ms: 500, at: 1, moving: false, wake: 625 },
    { ms: 625, at: 1, moving: true, wake: undefined },
  ])("draws and schedules the same dwell boundary at $ms ms", ({ ms, at, moving, wake }) => {
    const node = { type: "animate", period: 1000, dwell: 125 } as const;
    const now = new Date(ms);
    expect(progressAt(node, now)).toEqual({ at, moving });
    expect(nextMotionStart(node, now)).toBe(wake);
  });

  it("preserves the timing reads made by drawing and scheduling a periodic hold", () => {
    const reads: string[] = [];
    const node = {
      type: "animate",
      get period() { reads.push("period"); return 1000; },
      get dwell() { reads.push("dwell"); return 125; },
    } as const;
    const now = new Date(500);
    expect(progressAt(node, now)).toEqual({ at: 1, moving: false });
    expect(reads).toEqual(["period", "period", "period", "period", "dwell", "period"]);
    reads.length = 0;
    expect(nextMotionStart(node, now)).toBe(625);
    expect(reads).toEqual(["period", "period", "dwell", "period", "period", "period"]);
  });

  it("allocates the dwell within the period, leaving five hundred milliseconds of travel each way", () => {
    const node = { type: "animate", period: 2000, dwell: 500 } as const;
    expect(progressAt(node, new Date(250))).toEqual({ at: 0, moving: false });
    expect(progressAt(node, new Date(750))).toEqual({ at: 0.5, moving: true });
    expect(progressAt(node, new Date(1250))).toEqual({ at: 1, moving: false });
    expect(progressAt(node, new Date(1750))).toEqual({ at: 0.5, moving: true });
  });
});
