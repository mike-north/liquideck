/**
 * Warming a tree's white text leaves its shapes alone, as `draw-a-key` shows:
 * `recolorWhiteText(tree, "#ffd9a0")` repaints the text of a `Words` key and
 * not the white of a shape drawn beside it.
 */
import { Icon, Words, recolorWhiteText, type Node } from "@liquideck/core";
import { describe, expect, it } from "vitest";

const WARM = "#ffd9a0";

/** Every `fill` the tree's `text` nodes carry, in drawing order. */
function textFills(node: Node | string): (string | undefined)[] {
  if (typeof node === "string") return [];
  const own = node.type === "text" ? [(node as { fill?: string }).fill] : [];
  return [...own, ...(node.children ?? []).flatMap(textFills)];
}

describe("recolorWhiteText", () => {
  it("warms a key's words and leaves a picture's whites", () => {
    const words = recolorWhiteText(<Words text="Standup" label="10:30" />, WARM);
    expect(textFills(words).every((fill) => fill === WARM || fill !== "#ffffff")).toBe(true);
    expect(textFills(words)).toContain(WARM);

    const picture = <Icon name="bulb" color="#ffffff" glow={1} label="desk" />;
    const warmed = recolorWhiteText(picture, WARM);
    expect(JSON.stringify(warmed)).toContain('"#ffffff"');
    expect(textFills(warmed)).toContain(WARM);
  });
});
