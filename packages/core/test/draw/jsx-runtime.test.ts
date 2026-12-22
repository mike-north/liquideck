/**
 * The JSX factory builds the drawing nodes the runtime consumes. Each call
 * here is written the way TypeScript's `react-jsx` transform compiles an
 * element: `<text>{s}</text>` as `jsx("text", { children: s })`, several
 * children as `jsxs(tag, { children: [...] })`, a component as
 * `jsx(Component, props)`, and a fragment as `jsx(Fragment, { children })`.
 *
 * @see https://www.typescriptlang.org/tsconfig/#jsxImportSource
 * @see https://github.com/reactjs/rfcs/blob/createlement-rfc/text/0000-create-element-changes.md
 */
import { describe, expect, it } from "vitest";

import { Ring, type Node } from "../../src/draw/index.js";
import { jsxDEV } from "../../src/jsx-dev-runtime.js";
import { Fragment, jsx, jsxs } from "../../src/jsx-runtime.js";

const dot: Node = { type: "circle", cx: 1, cy: 2, r: 3 };
const bar: Node = { type: "rect", width: 4, height: 5 };

describe("jsx with a component that draws nothing", () => {
  // jsx is typed Node | null because a Component may return null.
  it("returns null, as the component did", () => {
    const blank = (): null => null;
    expect(jsx(blank, {})).toBeNull();
  });
});

describe("jsx with an SVG tag", () => {
  it("makes { type, ...props } with no children key when none were written", () => {
    const node = jsx("rect", { width: 10, height: 5, fill: "#ffffff" });
    expect(node).toStrictEqual({ type: "rect", width: 10, height: 5, fill: "#ffffff" });
    expect(node).not.toHaveProperty("children");
  });

  it("holds a single text child as a one-element array", () => {
    expect(jsx("text", { x: 1, y: 2, children: "hi" })).toStrictEqual({ type: "text", x: 1, y: 2, children: ["hi"] });
  });

  it("flattens nested children and drops false, null and undefined", () => {
    const node = jsxs("g", { children: [dot, false, null, [bar, [dot]], undefined] });
    expect(node).toStrictEqual({ type: "g", children: [dot, bar, dot] });
  });

  it("keeps an empty children array when every child was a condition that yielded nothing", () => {
    expect(jsx("g", { children: false })).toStrictEqual({ type: "g", children: [] });
  });
});

describe("jsx with a component", () => {
  it("calls the component with the props, so <Ring .../> is exactly Ring({...})", () => {
    const props = { color: "#5e5ce6", text: "20:00", label: "focus", glow: 1 } as const;
    expect(jsx(Ring, props)).toStrictEqual(Ring(props));
  });
});

describe("Fragment", () => {
  it("is a g holding its children", () => {
    expect(jsx(Fragment, { children: [dot, false, bar] })).toStrictEqual({ type: "g", children: [dot, bar] });
  });
});

describe("jsxDEV", () => {
  it("builds the same node as jsx", () => {
    expect(jsxDEV("text", { x: 0, y: 0, children: ["a", false] })).toStrictEqual(jsx("text", { x: 0, y: 0, children: ["a", false] }));
  });
});
