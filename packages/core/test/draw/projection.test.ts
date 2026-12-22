/**
 * The projection a test asserts a control's look through, and the eval
 * compares (pass section 8, "How scripts/evals would score it"): the texts
 * in order, the main colour (the first paint that is not black), the glow
 * (the halo's opacity under its ancestors'), the text opacity (the first
 * words' opacity under their ancestors'), and whether it moves (the first
 * animate node, by its period or start). Expected values are from the
 * parts' props as an author writes them, and the ring's rest opacity
 * (0.45 at a glow of 0) as its doc states it.
 */
import { describe, expect, it } from "vitest";

import { Animate, Icon, Lines, Ring, Words, dim, projectTree, recolor } from "../../src/draw/index.js";
import { isMoving } from "../../src/draw/motion.js";
import type { Node } from "../../src/draw/tree.js";

describe("projectTree", () => {
  it("projects a lit ring to its texts, its colour and its glow, still", () => {
    expect(projectTree(Ring({ color: "#5e5ce6", text: "20:00", label: "focus", glow: 1 }))).toEqual({
      texts: ["20:00", "focus"],
      color: "#5e5ce6",
      glow: 1,
      textOpacity: 1,
      moves: undefined,
    });
  });

  it("projects a dim ring's glow as 0, and its words at the ring's rest opacity", () => {
    expect(projectTree(Ring({ color: "#8e8e93", text: "25:00", label: "focus", glow: 0 }))).toMatchObject({ color: "#8e8e93", glow: 0, textOpacity: 0.45 });
  });

  it("reports a breathing ring's period", () => {
    expect(projectTree(Ring({ color: "#30d158", text: "done", label: "focus", glow: 1, breathe: 600 })).moves).toEqual({ period: 600 });
  });

  it("reports a one-shot animation's start and duration", () => {
    const start = new Date("2026-11-02T10:40:03");
    expect(projectTree(Animate({ translate: [[0, 0], [0, 100]], start, duration: 300, children: [] })).moves).toEqual({ start, duration: 300 });
  });

  it("sees the style's dimming in the glow and its recolouring in the colour", () => {
    const desk = Icon({ name: "bulb", color: "#ffe4ce", glow: 0.8, label: "desk", mark: "◉" });
    expect(projectTree(desk)).toMatchObject({ texts: ["◉", "desk"], color: "#ffe4ce", glow: 0.8 });
    expect(projectTree(dim(desk, 0.5))).toMatchObject({ glow: 0.4, textOpacity: 0.5 });
    expect(projectTree(recolor(Words({ text: "19:15", label: "Mon 2 Nov", size: "large" }), "#a00000"))).toMatchObject({ color: "#a00000", glow: 0 });
  });

  it("takes plain words' colour as white, and a strip slice's tint as its main colour", () => {
    expect(projectTree(Words({ text: "Tasks" })).color).toBe("#ffffff");
    expect(projectTree(Lines({ lines: ["desk", "bright 80"], tint: "#ffe4ce" })).color).toBe("#ffe4ce");
  });

  it("skips black paint and paint that is none or a reference", () => {
    expect(
      projectTree({
        type: "g",
        children: [
          { type: "rect", width: 144, height: 144, fill: "#000" },
          { type: "path", d: "M0 0", fill: "none", stroke: "#ff453a" },
        ],
      }).color,
    ).toBe("#ff453a");
  });

  it("prefers a shape's fill to its stroke and skips a gradient reference to reach its stroke", () => {
    const shape = { type: "rect", width: 10, height: 10, stroke: "#246", fill: "#abc" } as const;
    expect(projectTree(shape).color).toBe("#abc");
    expect(projectTree({ ...shape, fill: "url(#halo)" }).color).toBe("#246");
  });

  it("reads a face of its own's dimming from its words, under every group above them", () => {
    // A count on a tinted face, its words in a group at 0.35 when the count is zero.
    const face = (count: number): Node => ({
      type: "g",
      children: [
        { type: "rect", width: 144, height: 144, rx: 16, fill: "#3a1412" },
        {
          type: "g",
          opacity: count === 0 ? 0.35 : 1,
          children: [
            { type: "text", x: 72, y: 72, fill: "#ff3b30", children: [String(count)] },
            { type: "text", x: 72, y: 72, fill: "#ff3b30", children: ["past due"] },
          ],
        },
      ],
    });
    expect(projectTree(face(2))).toEqual({ texts: ["2", "past due"], color: "#3a1412", glow: 0, textOpacity: 1, moves: undefined });
    expect(projectTree(face(0)).textOpacity).toBe(0.35);
    // Inside a group at 0.5, 0.35 × 0.5 = 0.175, to hundredths.
    expect(projectTree({ type: "g", opacity: 0.5, children: [face(0)] }).textOpacity).toBe(0.18);
  });

  it("reads the first words' opacity, not a shape's or a later line's", () => {
    const tree: Node = {
      type: "g",
      children: [
        { type: "rect", width: 144, height: 144, fill: "#1c1c1e", opacity: 0.2 },
        { type: "text", x: 72, y: 72, fill: "#ffffff", children: ["3"] },
        { type: "text", x: 72, y: 72, fill: "#8e8e93", opacity: 0.6, children: ["stale"] },
      ],
    };
    expect(projectTree(tree).textOpacity).toBe(1);
  });

  it("skips a text element with no words, and ignores a breathing part's animated opacity", () => {
    const tree: Node = {
      type: "g",
      children: [
        { type: "text", x: 72, y: 72, opacity: 0.2, children: [" "] },
        { type: "text", x: 72, y: 72, children: ["3"] },
      ],
    };
    expect(projectTree(tree).textOpacity).toBe(1);
    expect(projectTree(Ring({ color: "#30d158", text: "done", glow: 1, breathe: 600 })).textOpacity).toBe(1);
  });

  it("reads the text element's opacity, not a tspan's inside it", () => {
    const tree: Node = { type: "text", x: 72, y: 72, children: [{ type: "tspan", opacity: 0.35, children: ["3"] }] };
    expect(projectTree(tree).textOpacity).toBe(1);
  });

  it("reports no text opacity for a picture without words, however dimly it is drawn", () => {
    expect(projectTree({ type: "g", opacity: 0.3, children: [{ type: "circle", cx: 72, cy: 72, r: 10, fill: "#ff3b30" }] }).textOpacity).toBeUndefined();
  });

  it("projects a blank control to nothing", () => {
    expect(projectTree(null)).toStrictEqual({ texts: [], color: undefined, glow: 0, textOpacity: undefined, moves: undefined });
  });
});

describe("isMoving", () => {
  const start = new Date("2026-11-02T10:40:03Z");
  const slide = Animate({ translate: [[0, 0], [0, 100]], start, duration: 300, children: [] });

  it("is true for a one-shot animation only while it runs", () => {
    expect(isMoving(slide, new Date(start.getTime() - 125))).toBe(false);
    expect(isMoving(slide, new Date(start.getTime() + 150))).toBe(true);
    expect(isMoving(slide, new Date(start.getTime() + 300))).toBe(false);
  });

  it("is true for a breathing part nested anywhere, and false for a still tree or none", () => {
    expect(isMoving({ type: "g", children: [Ring({ color: "#ff9f0a", text: "1", glow: 1, breathe: 800 })] }, start)).toBe(true);
    expect(isMoving(Words({ text: "Tasks" }), start)).toBe(false);
    expect(isMoving(null, start)).toBe(false);
  });

  it("never starts a one-shot animation with no start", () => {
    expect(isMoving(Animate({ translate: [[0, 0], [0, 100]], duration: 300, children: [] }), start)).toBe(false);
  });
});
