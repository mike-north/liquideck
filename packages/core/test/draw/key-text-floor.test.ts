/**
 * No part draws key text too small to read: long text is cut or scrolled
 * rather than shrunk below 18 device pixels.
 */
import { describe, expect, it } from "vitest";
import { Icon, Ring, Words } from "../../src/draw/parts.js";
import type { Child, Node } from "../../src/draw/tree.js";

const LONG = "Weekly planning with the whole team and then some more words after that";

function textSizes(node: Child): number[] {
  if (typeof node === "string") return [];
  const own = node.type === "text" && node.fontSize !== undefined ? [node.fontSize] : [];
  return [...own, ...(node.children ?? []).flatMap(textSizes)];
}

describe("the key text floor", () => {
  it.each<[string, Node]>([
    ["Words, large", Words({ text: LONG, size: "large", label: LONG })],
    ["Words, normal", Words({ text: LONG, label: LONG })],
    ["Words, small", Words({ text: LONG, size: "small" })],
    ["Words, scrolling", Words({ text: LONG, size: "small", scroll: true })],
    ["Ring", Ring({ color: "#fff", text: LONG, label: `${LONG}\n${LONG}`, glow: 1 })],
    ["Icon", Icon({ name: "bulb", color: "#fff", glow: 1, label: LONG, mark: LONG })],
  ])("holds for %s", (_part, tree) => {
    const sizes = textSizes(tree);
    expect(sizes.length).toBeGreaterThan(0);
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(18);
  });
});

describe("a ring's label", () => {
  it.each(["desk", "xxx\nstale", "liquideck\nneeds you"])("starts below the ring: %j", (label) => {
    const nodes: Node[] = [];
    const walk = (node: Child): void => {
      if (typeof node === "string") return;
      nodes.push(node);
      (node.children ?? []).forEach(walk);
    };
    walk(Ring({ color: "#fff", text: "3", label, glow: 1 }));
    const ring = nodes.find((node) => node.type === "circle" && node.strokeWidth !== undefined);
    const text = nodes.findLast((node) => node.type === "text");
    if (ring?.type !== "circle" || text?.type !== "text") throw new Error("A ring with a label draws both.");
    // A line's block starts half a font size above its centre, which sits 0.35 above its baseline.
    expect(text.y - Number(text.fontSize) * 0.85).toBeGreaterThanOrEqual(ring.cy + ring.r + Number(ring.strokeWidth) / 2 - 0.01);
  });
});
