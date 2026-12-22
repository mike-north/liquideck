/**
 * The deck's style over finished trees: `recolor` paints every colour but
 * black, `recolorWhite` paints only white, `dim` multiplies the root's
 * opacity, `recolorWhiteText` paints only white text and leaves every shape, and `defineStyle` hands each finished tree, its role and the
 * frame's look to the deck's table, leaving the strip as drawn when it gives
 * no `strip`.
 */
import { describe, expect, it } from "vitest";

import { defineRoles } from "../../src/roles.js";
import { Animate, defineStyle, dim, recolor, recolorWhite, recolorWhiteText, type Node } from "../../src/draw/index.js";
import { styleFunctions } from "../../src/draw/style.js";
import type { View } from "../../src/types.js";

const tree: Node = {
  type: "g",
  children: [
    { type: "defs", children: [{ type: "radialGradient", id: "halo", children: [{ type: "stop", offset: 0, stopColor: "#5e5ce6" }] }] },
    { type: "circle", cx: 72, cy: 72, r: 100, fill: "url(#halo)", opacity: 0.8 },
    { type: "rect", width: 144, height: 144, fill: "#000000" },
    { type: "circle", cx: 72, cy: 60, r: 43, stroke: "#5e5ce6", fill: "none" },
    { type: "text", x: 72, y: 72, fill: "#FFFFFF", children: ["20:00"] },
  ],
};

describe("recolor", () => {
  it("paints every colour fill, stroke and stop, and leaves black, none and gradient references", () => {
    expect(recolor(tree, "#a00000")).toStrictEqual({
      type: "g",
      children: [
        { type: "defs", children: [{ type: "radialGradient", id: "halo", children: [{ type: "stop", offset: 0, stopColor: "#a00000" }] }] },
        { type: "circle", cx: 72, cy: 72, r: 100, fill: "url(#halo)", opacity: 0.8 },
        { type: "rect", width: 144, height: 144, fill: "#000000" },
        { type: "circle", cx: 72, cy: 60, r: 43, stroke: "#a00000", fill: "none" },
        { type: "text", x: 72, y: 72, fill: "#a00000", children: ["20:00"] },
      ],
    });
  });

  it("leaves the tree it was given unchanged", () => {
    const before = structuredClone(tree);
    recolor(tree, "#a00000");
    expect(tree).toStrictEqual(before);
  });
});

describe("recolorWhite", () => {
  it("paints only white, however it is written", () => {
    const warm = recolorWhite(tree, "#ffd9a0");
    expect(warm.children?.[4]).toStrictEqual({ type: "text", x: 72, y: 72, fill: "#ffd9a0", children: ["20:00"] });
    expect(warm.children?.[3]).toStrictEqual(tree.children?.[3]);
    expect(warm.children?.[0]).toStrictEqual(tree.children?.[0]);
  });
});

describe("recolorWhiteText", () => {
  const picture: Node = {
    type: "g",
    children: [
      { type: "circle", cx: 72, cy: 60, r: 43, stroke: "#FFFFFF", fill: "#fff" },
      { type: "text", x: 72, y: 72, fill: "#FFFFFF", children: ["20:00"] },
      { type: "text", x: 72, y: 100, fill: "#5e5ce6", children: ["Mon"] },
      { type: "g", opacity: 0.5, children: [{ type: "text", x: 72, y: 120, fill: "#ffffff", children: [{ type: "tspan", fill: "#fff", children: ["nested"] }] }, { type: "rect", width: 4, height: 4, fill: "#ffffff" }] },
    ],
  };

  it("paints white text, however white is written, and leaves white shapes alone", () => {
    const warm = recolorWhiteText(picture, "#ffd9a0");
    expect(warm.children?.[0]).toStrictEqual(picture.children?.[0]);
    expect(warm.children?.[1]).toStrictEqual({ type: "text", x: 72, y: 72, fill: "#ffd9a0", children: ["20:00"] });
  });

  it("leaves non-white text alone", () => {
    expect(recolorWhiteText(picture, "#ffd9a0").children?.[2]).toStrictEqual(picture.children?.[2]);
  });

  it("reaches text and its tspans inside nested parts, and leaves the shapes there", () => {
    const nested = recolorWhiteText(picture, "#ffd9a0").children?.[3];
    expect(nested).toStrictEqual({
      type: "g",
      opacity: 0.5,
      children: [
        { type: "text", x: 72, y: 120, fill: "#ffd9a0", children: [{ type: "tspan", fill: "#ffd9a0", children: ["nested"] }] },
        { type: "rect", width: 4, height: 4, fill: "#ffffff" },
      ],
    });
  });

  it("composes with recolorWhite: text first, then shapes, gives each its own colour", () => {
    const both = recolorWhite(recolorWhiteText(picture, "#ffd9a0"), "#00ff00");
    expect(both.children?.[0]).toStrictEqual({ type: "circle", cx: 72, cy: 60, r: 43, stroke: "#00ff00", fill: "#00ff00" });
    expect(both.children?.[1]).toStrictEqual({ type: "text", x: 72, y: 72, fill: "#ffd9a0", children: ["20:00"] });
  });

  it("leaves text that takes its white from an enclosing g, and that g, as they were", () => {
    const inherited: Node = { type: "g", fill: "#ffffff", children: [{ type: "text", x: 0, y: 0, children: ["inherited"] }] };
    expect(recolorWhiteText(inherited, "#ffd9a0")).toStrictEqual(inherited);
  });

  it("keeps a translucent white, a near white and gradient-filled text", () => {
    const kept: Node = {
      type: "g",
      children: [
        { type: "text", x: 0, y: 0, fill: "#ffffff80", children: ["a"] },
        { type: "text", x: 0, y: 0, fill: "#fffffe", children: ["b"] },
        { type: "text", x: 0, y: 0, fill: "url(#sheen)", children: ["c"] },
      ],
    };
    expect(recolorWhiteText(kept, "#ffd9a0")).toStrictEqual(kept);
  });

  it("repaints white written with a full alpha, short or long", () => {
    const written: Node = { type: "g", children: [{ type: "text", x: 0, y: 0, fill: "#ffff", children: ["a"] }, { type: "text", x: 0, y: 0, fill: "#FFFFFFFF", children: ["b"] }] };
    expect(recolorWhiteText(written, "#ffd9a0").children).toStrictEqual([
      { type: "text", x: 0, y: 0, fill: "#ffd9a0", children: ["a"] },
      { type: "text", x: 0, y: 0, fill: "#ffd9a0", children: ["b"] },
    ]);
  });

  it("repaints a white stroke on text as it does a white fill", () => {
    const outlined: Node = { type: "text", x: 0, y: 0, fill: "#5e5ce6", stroke: "#fff", children: ["a"] };
    expect(recolorWhiteText(outlined, "#ffd9a0")).toStrictEqual({ type: "text", x: 0, y: 0, fill: "#5e5ce6", stroke: "#ffd9a0", children: ["a"] });
  });

  it("leaves the tree it was given unchanged", () => {
    const before = structuredClone(picture);
    recolorWhiteText(picture, "#ffd9a0");
    expect(picture).toStrictEqual(before);
  });
});

describe("recolorWhite on a picture with white shapes and white text (the problem recolorWhiteText solves)", () => {
  it("repaints the shapes too", () => {
    const picture: Node = { type: "g", children: [{ type: "circle", cx: 1, cy: 1, r: 1, fill: "#fff" }, { type: "text", x: 0, y: 0, fill: "#fff", children: ["a"] }] };
    expect(recolorWhite(picture, "#ffd9a0").children?.[0]).toMatchObject({ fill: "#ffd9a0" });
  });
});

describe("dim", () => {
  it("multiplies the root's opacity, taking a root without one as 1", () => {
    expect(dim(tree, 0.5)).toStrictEqual({ ...tree, opacity: 0.5 });
    expect(dim({ type: "g", opacity: 0.6, children: [] }, 0.5)).toStrictEqual({ type: "g", opacity: 0.3, children: [] });
  });

  it("wraps an animate root, which has no static opacity, in a g", () => {
    const moving = Animate({ period: 1000, opacity: [0.35, 1], children: [] });
    expect(dim(moving, 0.5)).toStrictEqual({ type: "g", opacity: 0.5, children: [moving] });
  });
});

describe("defineStyle", () => {
  const roles = defineRoles("clock", "light");
  const view = { now: new Date("2026-11-02T23:00"), page: "home" } as unknown as View;

  it("computes the look from the view and hands it, with the role's name, to key", () => {
    const style = styleFunctions(
      defineStyle(roles, {
        look: (seen) => (seen.now.getHours() >= 22 ? "night" : "day"),
        key: (drawn, role, look) => (look === "night" && role !== "clock" ? null : drawn),
      }),
    );
    const look = style.look(view);
    expect(look).toBe("night");
    expect(style.key(tree, "clock", look)).toBe(tree);
    expect(style.key(tree, "light", look)).toBeNull();
    expect(style.key(tree, undefined, look)).toBeNull();
  });

  it("hands a role the style does not know to key as undefined", () => {
    const seen: (string | undefined)[] = [];
    const style = styleFunctions(
      defineStyle(roles, {
        look: () => undefined,
        key: (drawn, role) => {
          seen.push(role);
          return drawn;
        },
      }),
    );
    style.key(tree, "misspelt", undefined);
    expect(seen).toEqual([undefined]);
  });

  it("leaves the strip as drawn without a strip rule, and applies one when given", () => {
    const plain = styleFunctions(defineStyle(roles, { look: () => "night", key: (drawn) => drawn }));
    expect(plain.strip(tree, undefined, "night")).toBe(tree);
    const red = styleFunctions(defineStyle(roles, { look: () => "night", key: (drawn) => drawn, strip: (drawn) => recolor(drawn, "#a00000") }));
    expect(red.strip(tree, undefined, "night")).toStrictEqual(recolor(tree, "#a00000"));
  });

  it("returns an opaque style: its kind and nothing a deck could call", () => {
    const style = defineStyle(roles, { look: () => "day", key: (drawn) => drawn });
    expect(Object.keys(style)).toEqual(["kind"]);
    expect(style.kind).toBe("style");
  });

  it("refuses a style that defineStyle did not make", () => {
    expect(() => styleFunctions({ kind: "style" })).toThrow(TypeError);
  });
});
