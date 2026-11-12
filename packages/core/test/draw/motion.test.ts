/**
 * When an animation next starts, read from a finished tree against the deck
 * clock. Moments are hand-written milliseconds; the beat is {@link BEAT_MS} (125 ms) counted from the epoch.
 */
import { describe, expect, it } from "vitest";

import { BEAT_MS, exact, type Node } from "../../src/index.js";
import { nextMotionStart } from "../../src/draw/motion.js";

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

  it("snaps a start between beats to the beat at or after it, and keeps an exact start", () => {
    expect(nextMotionStart(oneShot(3_001, 500), NOW)).toBe(3_125);
    expect(nextMotionStart({ type: "animate", start: exact(new Date(3_001)), duration: 500, children: [text] }, NOW)).toBe(3_001);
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
