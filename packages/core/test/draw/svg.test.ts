/**
 * The serializer writes a tree as the SVG document a key (144 × 144) or a
 * strip slice (200 × 100) shows, on black, with `animate` nodes evaluated
 * at a moment, and the document as the base64 data URL the Stream Deck app
 * renders. It never writes `dominant-baseline`, which the app may ignore
 * (issue #163).
 *
 * @see https://www.w3.org/TR/SVG2/struct.html#SVGElement
 * @see https://developer.mozilla.org/en-US/docs/Web/URI/Schemes/data
 */
import { describe, expect, it } from "vitest";

import { Animate, Breathe, Ring, Words, keySvg, svgDataUrl, type Node } from "../../src/index.js";
import { stripSliceSvg } from "../../src/draw/svg.js";

/** A dial's slice with no strip layer over it. */
const sliceSvg = (tree: Node | null, now?: Date): string => stripSliceSvg({ dial: tree, layer: null, slice: 0, now });

const SHELL_144 = '<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144" viewBox="0 0 144 144"><rect width="144" height="144" fill="#000000"/>';

describe("keySvg", () => {
  it("draws a blank key as black", () => {
    expect(keySvg(null)).toBe(`${SHELL_144}</svg>`);
  });

  it("writes each element as itself, with kebab-case attributes, and gives text the font stack", () => {
    const tree: Node = {
      type: "g",
      opacity: 0.5,
      children: [
        { type: "path", d: "M0 0L10 10", stroke: "#ff453a", strokeWidth: 2.5, strokeLinecap: "round", fill: "none" },
        { type: "text", x: 72, y: 80, fontSize: 20, textAnchor: "middle", fill: "#ffffff", children: ["hi"] },
      ],
    };
    expect(keySvg(tree)).toBe(
      `${SHELL_144}<g opacity="0.5"><path d="M0 0L10 10" stroke="#ff453a" stroke-width="2.5" stroke-linecap="round" fill="none"/>` +
        `<text x="72" y="80" font-size="20" text-anchor="middle" fill="#ffffff" font-family="Helvetica, Arial, sans-serif">hi</text></g></svg>`,
    );
  });

  // Issue #608: the Stream Deck app ignores a tspan's x and dy, so wrapped lines ran together on the device.
  it("writes each positioned line of a wrapped text as a text element of its own", () => {
    const tree: Node = {
      type: "text", x: 72, y: 60, fontSize: 20, fill: "#ffffff",
      children: [
        { type: "tspan", x: 72, children: ["Design"] },
        { type: "tspan", x: 72, dy: 24, children: ["review"] },
      ],
    };
    const font = 'font-family="Helvetica, Arial, sans-serif"';
    expect(keySvg(tree)).toBe(
      `${SHELL_144}<g><text x="72" y="60" font-size="20" fill="#ffffff" ${font}>Design</text>` +
        `<text x="72" y="84" font-size="20" fill="#ffffff" ${font}>review</text></g></svg>`,
    );
  });

  it("draws wrapped Words with no tspan for the app to misplace", () => {
    const svg = keySvg(Words({ text: "Design review" }));
    expect(svg).toContain(">Design</text>");
    expect(svg).toContain(">review</text>");
    expect(svg).not.toContain("<tspan");
  });

  it("keeps a tspan that does not start a line inside its text", () => {
    const svg = keySvg({ type: "text", x: 72, y: 80, children: ["a ", { type: "tspan", fill: "#ff453a", children: ["b"] }] });
    expect(svg).toContain('>a <tspan fill="#ff453a">b</tspan></text>');
  });

  it("applies a wrapped text's opacity once, around its lines", () => {
    const svg = keySvg({ type: "text", x: 72, y: 60, opacity: 0.5, children: [{ type: "tspan", x: 72, children: ["a"] }, { type: "tspan", x: 72, dy: 24, children: ["b"] }] });
    expect(svg).toContain('<g opacity="0.5"><text x="72" y="60"');
    expect(svg.match(/opacity=/g)).toHaveLength(1);
  });

  it("splits a text whose own solid paint overrides an enclosing gradient", () => {
    const svg = keySvg({ type: "g", fill: "url(#l)", children: [Words({ text: "Design review" })] });
    expect(svg).not.toContain("<tspan");
  });

  const first = { type: "tspan", x: 72, children: ["a"] } as const;
  const below = { type: "tspan", x: 72, dy: 24, children: ["c"] } as const;
  it.each<[string, Node]>([
    ["a span with its own opacity", { type: "text", x: 72, y: 60, children: [{ ...first, opacity: 1 }, below] }],
    ["a span with a nested offset", { type: "text", x: 72, y: 60, children: [{ type: "tspan", x: 72, children: [{ type: "tspan", dy: 5, children: ["b"] }] }, below] }],
    ["an empty span", { type: "text", x: 72, y: 60, children: [first, { ...below, children: [""] }] }],
    ["two spans on one line", { type: "text", x: 72, y: 60, children: [first, { ...first, children: ["c"] }] }],
    ["a gradient over the block", { type: "text", x: 72, y: 60, fill: "url(#l)", children: [first, below] }],
    ["a line that begins with a space", { type: "text", x: 72, y: 60, children: [first, { ...below, children: [" c"] }] }],
    ["an inherited gradient", { type: "g", fill: "url(#l)", children: [{ type: "text", x: 72, y: 60, children: [first, below] }] }],
    ["an inherited gradient past an undefined paint", { type: "g", fill: "url(#l)", children: [{ type: "text", x: 72, y: 60, fill: undefined, children: [first, below] } as unknown as Node] }],
    ["a clip path around it", { type: "clipPath", id: "c", children: [{ type: "text", x: 72, y: 60, children: [first, below] }] }],
  ])("draws a text holding %s as written", (_what, tree) => {
    const svg = keySvg(tree);
    expect(svg.match(/<text /g)).toHaveLength(1);
    expect(svg).toContain("<tspan ");
  });

  it("keeps the gradient and clip tags in SVG's camel case", () => {
    const svg = keySvg({
      type: "g",
      clipPath: "url(#c)",
      children: [
        { type: "defs", children: [{ type: "clipPath", id: "c", children: [{ type: "rect", width: 10, height: 10 }] }, { type: "linearGradient", id: "l", children: [{ type: "stop", offset: 0, stopColor: "#ffffff", stopOpacity: 0.5 }] }] },
      ],
    });
    expect(svg).toContain('<g clip-path="url(#c)"><defs><clipPath id="c"><rect width="10" height="10"/></clipPath><linearGradient id="l"><stop offset="0" stop-color="#ffffff" stop-opacity="0.5"/></linearGradient></defs></g>');
  });

  it("escapes text", () => {
    expect(keySvg({ type: "text", x: 0, y: 0, children: ["<a & b>"] })).toContain(">&lt;a &amp; b&gt;</text>");
  });

  it("self-closes ordinary elements and posed animations whose children write no markup", () => {
    const tree: Node = {
      type: "g",
      children: [
        { type: "text", x: 0, y: 0, children: [""] },
        { type: "animate", opacity: [0.25, 1], children: [""] },
      ],
    };
    expect(keySvg(tree)).toBe(
      `${SHELL_144}<g><text x="0" y="0" font-family="Helvetica, Arial, sans-serif"/><g opacity="0.25"/></g></svg>`,
    );
  });

  it("propagates an error reading a nonempty element's closing tag", () => {
    const error = new Error("Cannot read the closing tag.");
    let tagReads = 0;
    const tree: Node = {
      get type(): "g" {
        tagReads += 1;
        if (tagReads === 7) {
          throw error;
        }
        return "g";
      },
      children: ["content"],
    };

    expect(() => keySvg(tree)).toThrow(error);
  });

  it("never writes dominant-baseline for the parts", () => {
    for (const tree of [Ring({ color: "#30d158", text: "3", label: "past due", glow: 1 }), Words({ text: "Renew passport application", label: "x" })]) {
      expect(keySvg(tree)).not.toContain("dominant-baseline");
    }
  });
});

describe("animations, evaluated at a moment", () => {
  const start = new Date("2026-11-02T10:40:03Z");
  const slide = (easing: "linear" | "in") => Animate({ translate: [[0, 0], [0, 100]], start, duration: 400, easing, children: [{ type: "rect", width: 10, height: 10 }] });
  const at = (ms: number) => new Date(start.getTime() + ms);

  it("holds a one-shot animation's first end before its start and its second after it", () => {
    expect(sliceSvg(slide("linear"), at(-125))).toContain('<g transform="translate(0 0)">');
    expect(sliceSvg(slide("linear"), at(400))).toContain('<g transform="translate(0 100)">');
    expect(sliceSvg(slide("linear"), at(10_000))).toContain('<g transform="translate(0 100)">');
  });

  it("moves it over its duration as eased", () => {
    expect(sliceSvg(slide("linear"), at(200))).toContain('<g transform="translate(0 50)">');
    // "in" is cubic: 0.5³ = 0.125.
    expect(sliceSvg(slide("in"), at(200))).toContain('<g transform="translate(0 12.5)">');
  });

  it("draws an animation at its first end when no moment is given", () => {
    expect(sliceSvg(slide("linear"))).toContain('<g transform="translate(0 0)">');
  });

  it("runs a periodic animation there and back from the clock's zero", () => {
    const breathing = Breathe({ period: 1000, children: [{ type: "rect", width: 10, height: 10 }] });
    // Sine easing: a quarter period is halfway up, 0.35 + 0.65 × 0.5 = 0.675.
    expect(keySvg(breathing, new Date(0))).toContain('<g opacity="0.35">');
    expect(keySvg(breathing, new Date(250))).toContain('<g opacity="0.675">');
    expect(keySvg(breathing, new Date(500))).toContain('<g opacity="1">');
    expect(keySvg(breathing, new Date(1000))).toContain('<g opacity="0.35">');
  });

  it("rotates and scales about the centre of the box", () => {
    const turn = Animate({ rotate: [0, 90], scale: [1, 2], start: new Date(0), duration: 1000, children: [] });
    expect(keySvg(turn, new Date(1000))).toContain('<g transform="rotate(90 72 72) translate(72 72) scale(2) translate(-72 -72)"/>');
  });
});

describe("strip slices", () => {
  it("draws a slice 200 × 100", () => {
    expect(sliceSvg(null)).toBe('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" viewBox="0 0 200 100"><rect width="200" height="100" fill="#000000"/></svg>');
  });

  it("draws the layer over the dial, shifted to the slice", () => {
    const dial: Node = { type: "text", x: 100, y: 50, children: ["dial"] };
    const layer: Node = { type: "rect", width: 1200, height: 100, fill: "#3a3a3c" };
    const svg = stripSliceSvg({ dial, layer, slice: 2 });
    expect(svg.indexOf(">dial</text>")).toBeLessThan(svg.indexOf('<g transform="translate(-400 0)"><rect width="1200" height="100" fill="#3a3a3c"/></g>'));
    expect(stripSliceSvg({ dial, layer: null, slice: 2 })).toBe(stripSliceSvg({ dial, layer: null, slice: 0 }));
  });
});

describe("svgDataUrl", () => {
  it("encodes the document's UTF-8 as base64", () => {
    const svg = keySvg({ type: "text", x: 0, y: 0, children: ["Renew…"] });
    const url = svgDataUrl(svg);
    expect(url.startsWith("data:image/svg+xml;base64,")).toBe(true);
    expect(Buffer.from(url.slice("data:image/svg+xml;base64,".length), "base64").toString("utf8")).toBe(svg);
  });
});
