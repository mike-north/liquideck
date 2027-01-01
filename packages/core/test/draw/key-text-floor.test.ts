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
