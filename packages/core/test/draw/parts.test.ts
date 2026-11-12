/**
 * The parts, held to the conventions the style and the eval rely on: the
 * part's colour is its paint and text is white unless given a colour; a
 * glow above 0 is a halo (a circle filled with the `halo` radial gradient
 * at the glow's opacity) and a glow of 0 draws none; text is fitted to
 * the key by the widths of Helvetica Bold's glyphs and centred on its line by a baseline 0.35 × the font size below
 * the line's centre; motion starts on the beat; and a part leaves off what
 * was not given.
 *
 * @see https://github.com/foliojs/pdfkit/blob/master/lib/font/data/Helvetica-Bold.afm (AFM `WX`, the advance width)
 * @see https://www.w3.org/TR/SVG2/text.html#TextAnchoringProperties
 */
import { describe, expect, it } from "vitest";

import { exact } from "../../src/clock.js";
import { Animate, Breathe, Icon, Lines, Ring, Words, cutLine, type Child, type Node } from "../../src/draw/index.js";
import { BASELINE_OFFSET } from "../../src/draw/parts.js";
import { textsOf } from "../../src/draw/texts.js";

/** Every node of a tree, depth first. */
function nodes(tree: Node): readonly Node[] {
  return [tree, ...(tree.children ?? []).flatMap((child: Child) => (typeof child === "string" ? [] : nodes(child)))];
}

/** The circles filled with the halo gradient. */
const halos = (tree: Node) => nodes(tree).filter((node) => node.type === "circle" && node.fill === "url(#halo)");

/** The `text` elements. */
const texts = (tree: Node) => nodes(tree).filter((node) => node.type === "text");

describe("Ring", () => {
  it("shows its text then its label, the ring stroked in its colour", () => {
    const ring = Ring({ color: "#5e5ce6", text: "20:00", label: "focus", glow: 1 });
    expect(textsOf(ring)).toEqual(["20:00", "focus"]);
    expect(nodes(ring).some((node) => node.type === "circle" && node.stroke === "#5e5ce6" && node.fill === "none")).toBe(true);
    expect(texts(ring).map((node) => ("fill" in node ? node.fill : undefined))).toEqual(["#ffffff", "#ffffff"]);
  });

  it("lights a halo at its glow, and draws none at a glow of 0", () => {
    expect(halos(Ring({ color: "#30d158", text: "3", glow: 1 }))).toEqual([expect.objectContaining({ opacity: 1 })]);
    expect(halos(Ring({ color: "#30d158", text: "3", glow: 0.3 }))).toEqual([expect.objectContaining({ opacity: 0.3 })]);
    expect(halos(Ring({ color: "#30d158", text: "0", glow: 0 }))).toEqual([]);
  });

  it("breathes as a whole when given a period, and is still without one", () => {
    const breathing = Ring({ color: "#ff9f0a", text: "4m", glow: 1, breathe: 800 });
    expect(breathing).toMatchObject({ type: "animate", period: 800, opacity: [0.35, 1] });
    expect(nodes(Ring({ color: "#ff9f0a", text: "4m", glow: 1 })).some((node) => node.type === "animate")).toBe(false);
  });

  it("draws a label written over two lines as two lines of one text", () => {
    const ring = Ring({ color: "#0a84ff", text: "4m", label: "liquideck\nasks", glow: 1 });
    expect(textsOf(ring)).toEqual(["4m", "liquideck asks"]);
    expect(nodes(ring).filter((node) => node.type === "tspan")).toHaveLength(2);
  });

  it("draws a label ending in a newline at the size of the same label without it (#306)", () => {
    // fitText drops whitespace after the last word, so "Foo\n" is one line and the ring needs no room for a second.
    const plain = Ring({ color: "#0a84ff", text: "4m", label: "Foo", glow: 1 });
    const trailing = Ring({ color: "#0a84ff", text: "4m", label: "Foo\n", glow: 1 });
    expect(trailing).toStrictEqual(plain);
  });

  it("still makes room for two lines when the newline is between words", () => {
    const one = Ring({ color: "#0a84ff", text: "4m", label: "Foo Bar", glow: 1 });
    const two = Ring({ color: "#0a84ff", text: "4m", label: "Foo\nBar", glow: 1 });
    const circle = (tree: Node) => nodes(tree).find((node) => node.type === "circle" && node.fill === "none");
    expect(circle(two)).not.toEqual(circle(one));
  });

  it("makes equal trees from equal props", () => {
    expect(Ring({ color: "#8e8e93", text: "25:00", label: "focus", glow: 0 })).toStrictEqual(Ring({ color: "#8e8e93", text: "25:00", label: "focus", glow: 0, breathe: undefined }));
  });
});

describe("Words", () => {
  it("wraps a label at spaces before marking the omitted lines, unlike a cut single line", () => {
    // At size 10 a 120.96 px label holds 12096 units; space is 278 and … 1000.
    // Polish = 667 + 611 + 278 + 278 + 556 + 611 = 3001;
    // copper = 556 + 611 + 611 + 611 + 556 + 389 = 3334;
    // lamps = 278 + 556 + 889 + 611 + 556 = 2890;
    // tonight = 333 + 611 + 611 + 278 + 611 + 611 + 333 = 3388.
    // The first line is "Polish copper lamps": 3001 + 278 + 3334 + 278 + 2890 = 9781.
    // Adding " tonight" makes 13447, so the label wraps it away, keeping 9781 + 1000 = 10781.
    // A single line also keeps " to": 9781 + 278 + 333 + 611 + 1000 = 12003 ≤ 12096;
    // the next n (611) would make 12614, so it stops before it.
    const words = Words({ text: "Title", label: "Polish copper lamps tonight" });
    expect(textsOf(words)).toEqual(["Title", "Polish copper lamps…"]);
    expect(texts(words).at(-1)).toMatchObject({ fontSize: 10 });
    expect(cutLine("Polish copper lamps tonight", { width: 120.96, fontSize: 10 })).toBe("Polish copper lamps to…");
  });

  it("is white unless given a colour, and in its colour when given one", () => {
    expect(texts(Words({ text: "Tasks" }))).toEqual([expect.objectContaining({ fill: "#ffffff" })]);
    expect(texts(Words({ text: "Ghostty", color: "#5e5ce6" }))).toEqual([expect.objectContaining({ fill: "#5e5ce6" })]);
  });

  it("centres a line by its baseline, not dominant-baseline", () => {
    const [line] = texts(Words({ text: "Done" }));
    if (line?.type !== "text" || line.fontSize === undefined) throw new Error("Words drew no sized text");
    expect(line.y).toBeCloseTo(72 + BASELINE_OFFSET * line.fontSize, 1);
    expect(line).toMatchObject({ x: 72, textAnchor: "middle" });
    expect("dominantBaseline" in line).toBe(false);
  });

  it("wraps long text onto lines of one text element, read back as the text as written", () => {
    const words = Words({ text: "Renew passport application" });
    expect(textsOf(words)).toEqual(["Renew passport application"]);
    expect(nodes(words).filter((node) => node.type === "tspan").length).toBeGreaterThan(1);
  });

  it("cuts text that cannot fit on three lines with …", () => {
    const [shown] = textsOf(Words({ text: "This task title is far too long to fit on a single key at any size at all" }));
    expect(shown?.endsWith("…")).toBe(true);
    expect("This task title is far too long to fit on a single key at any size at all".startsWith(shown?.slice(0, -1).trim() ?? "?")).toBe(true);
  });

  describe("maxLines", () => {
    const LONG = "This task title is far too long to fit on a single key at any size at all";

    /** The lines the words are drawn on: one per `tspan`, or one when there are none. */
    const linesOf = (tree: Node): readonly string[] => {
      const spans = nodes(tree).filter((node) => node.type === "tspan");
      if (spans.length > 0) return spans.map((span) => (span.children ?? []).filter((child): child is string => typeof child === "string").join(""));
      return textsOf(tree);
    };

    // At the smallest size (12) a line is 120.96 px = 10080 thousandths. In
    // Helvetica Bold's widths the words are This 2056, task 2001, title 1778,
    // is 834, far 1278, too 1555, long 2111, to 944, fit 944, on 1222, a 556,
    // single 2890, key 1668, at 889, any 1723, size 1890, and a space is 278:
    // "This task title is far" = 9059, "too long to fit on a" = 8722 and
    // "single key at any" = 8004 (adding "size" would make 10172). The text is cut
    // after `maxLines` lines, the last one ending in `…` (9059 + 1000 = 10059 still
    // fits a line; 8722 + 1000 and 8004 + 1000 do).
    it.each([
      [1, ["This task title is far…"]],
      [2, ["This task title is far", "too long to fit on a…"]],
      [3, ["This task title is far", "too long to fit on a", "single key at any…"]],
    ] as const)("cuts text that needs more than %i lines to exactly those lines, the last ending in …", (maxLines, expected) => {
      expect(linesOf(Words({ text: LONG, maxLines }))).toEqual(expected);
    });

    it.each([1, 2, 3] as const)("leaves text that fits on %i lines as it was written", (maxLines) => {
      expect(linesOf(Words({ text: "Renew passport", maxLines })).join(" ")).toBe("Renew passport");
    });

    it("allows three lines when left out", () => {
      expect(linesOf(Words({ text: LONG }))).toEqual(linesOf(Words({ text: LONG, maxLines: 3 })));
    });

    // Each "reminders" is 4835 (r 389, e 556, m 889, i 278, n 611, d 611, e 556,
    // r 389, s 556). Two of them and a space are 9948: a line holds that at 12
    // (10080) but not at 13 (9304), where the three words need three lines.
    // Cutting it would put a `…` on text that fits.
    it("shrinks text to the smallest size before cutting it, and does not cut text that fits there", () => {
      expect(linesOf(Words({ text: "reminders reminders reminders", maxLines: 2 }))).toEqual(["reminders reminders", "reminders"]);
    });

    // A trailing newline starts no further line, so under one line "Foo" is whole.
    it("does not count a trailing newline as a line (a trailing newline cut Foo to Foo…)", () => {
      expect(linesOf(Words({ text: "Foo\n", maxLines: 1 }))).toEqual(["Foo"]);
    });

    it.each([0, 4, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, "2", null, true])("refuses %s, which is not 1, 2 or 3", (maxLines) => {
      expect(() => Words({ text: "Tasks", maxLines: maxLines as 1 })).toThrow(RangeError);
    });

    it("shows the refused value so a string and a number differ", () => {
      expect(() => Words({ text: "Tasks", maxLines: "2" as unknown as 1 })).toThrow('got "2".');
      expect(() => Words({ text: "Tasks", maxLines: null as unknown as 1 })).toThrow("got null.");
      expect(() => Words({ text: "Tasks", maxLines: 4 as unknown as 1 })).toThrow("got 4.");
    });
  });

  it("puts its label beneath its text", () => {
    const words = Words({ text: "10:40", label: "Mon 2 Nov", size: "large" });
    expect(textsOf(words)).toEqual(["10:40", "Mon 2 Nov"]);
    const [text, label] = texts(words);
    expect(text?.type === "text" && label?.type === "text" && label.y > text.y).toBe(true);
  });

  it("draws larger at size large than at size small", () => {
    const sizeOf = (size: "large" | "small") => {
      const [line] = texts(Words({ text: "19:15", size }));
      return line?.type === "text" ? line.fontSize : undefined;
    };
    expect(sizeOf("large")).toBeGreaterThan(sizeOf("small") ?? Infinity);
  });

  it("lights a halo in its colour only when given a glow above 0", () => {
    expect(halos(Words({ text: "Done", color: "#30d158", glow: 1 }))).toHaveLength(1);
    expect(halos(Words({ text: "Done", color: "#30d158" }))).toEqual([]);
  });
});

describe("Icon", () => {
  it("draws its shapes in its colour, its mark above and its label beneath", () => {
    const icon = Icon({ name: "bulb", color: "#ffe4ce", glow: 0.8, label: "desk", mark: "◉" });
    expect(textsOf(icon)).toEqual(["◉", "desk"]);
    expect(halos(icon)).toEqual([expect.objectContaining({ opacity: 0.8 })]);
    expect(nodes(icon).some((node) => "fill" in node && node.fill === "#ffe4ce")).toBe(true);
  });

  it("draws every icon the contract names", () => {
    for (const name of ["bell", "moon", "bulb", "bulb-slash", "sun", "mic", "mic-slash", "cup", "speaker", "heart", "padlock"] as const) {
      expect(nodes(Icon({ name, color: "#5e5ce6", glow: 0 })).length).toBeGreaterThan(2);
    }
  });
});

describe("Lines", () => {
  it("shows each line as its own text, in order", () => {
    expect(textsOf(Lines({ lines: ["desk", "bright 80"] }))).toEqual(["desk", "bright 80"]);
  });

  it("draws a tint behind and no tint without one", () => {
    const tinted = Lines({ lines: ["desk"], tint: "#ffe4ce" });
    expect(tinted.children?.[0]).toMatchObject({ type: "rect", width: 200, height: 100, fill: "#ffe4ce" });
    expect(nodes(Lines({ lines: ["desk"] })).some((node) => node.type === "rect")).toBe(false);
  });

  it("draws a bar beneath at its share of the track", () => {
    const bars = nodes(Lines({ lines: ["volume"], bar: 0.5, color: "#30d158" })).filter((node) => node.type === "rect");
    expect(bars).toHaveLength(2);
    const [track, fill] = bars;
    expect(track?.type === "rect" && fill?.type === "rect" && fill.width === track.width / 2).toBe(true);
  });

  it("leaves an empty line undrawn", () => {
    expect(textsOf(Lines({ lines: ["desk", ""] }))).toEqual(["desk"]);
  });
});

describe("Animate and Breathe", () => {
  it("snaps a start to the beat at or after it", () => {
    expect(Animate({ start: new Date("2026-11-02T10:40:00.010Z"), duration: 300 })).toStrictEqual({
      type: "animate",
      start: new Date("2026-11-02T10:40:00.125Z"),
      duration: 300,
    });
  });

  it("keeps an exact start as it is", () => {
    const start = exact(new Date("2026-11-02T10:40:00.010Z"));
    const node = Animate({ start, duration: 300 });
    expect(node.type === "animate" && node.start).toBe(start);
  });

  it("breathes between 0.35 and 1, eased as a sine, once a period", () => {
    const words = Words({ text: "‹ Work" });
    expect(Breathe({ period: 2000, children: words })).toStrictEqual({ type: "animate", period: 2000, opacity: [0.35, 1], easing: "sine", children: [words] });
  });
});

describe("text placement is independent of dominant-baseline (#163)", () => {
  /** A single-line `text`: where it was centred is its `y` less the baseline offset. */
  const centreOf = (line: Node): number => {
    if (line.type !== "text" || line.fontSize === undefined) throw new Error("expected sized text");
    return line.y - BASELINE_OFFSET * line.fontSize;
  };

  it("puts a ring's number at the ring's centre", () => {
    for (const text of ["7", "42", "25:00"]) {
      const ring = Ring({ color: "#30d158", text, glow: 1 });
      const circle = nodes(ring).find((node) => node.type === "circle" && node.fill === "none");
      const [number] = texts(ring);
      if (circle?.type !== "circle" || number === undefined) throw new Error("Ring drew no circle or number");
      expect(centreOf(number)).toBeCloseTo(circle.cy, 1);
    }
  });

  it("puts an icon's label on its line, 0.86 of the key down", () => {
    const [label] = texts(Icon({ name: "bulb", color: "#ffe4ce", glow: 1, label: "desk" }));
    if (label === undefined) throw new Error("Icon drew no label");
    expect(centreOf(label)).toBeCloseTo(0.86 * 144, 1);
  });

  it("centres a lone strip line in the slice's 100 px height", () => {
    const [line] = texts(Lines({ lines: ["desk"] }));
    if (line === undefined) throw new Error("Lines drew no text");
    expect(centreOf(line)).toBeCloseTo(50, 1);
  });

  it("emits no dominantBaseline attribute on any part's text", () => {
    const trees = [Ring({ color: "#30d158", text: "3", label: "past due", glow: 1 }), Icon({ name: "bulb", color: "#fff", glow: 0, label: "x", mark: "◉" }), Words({ text: "Done", label: "x" }), Lines({ lines: ["a", "b"] })];
    for (const tree of trees) {
      for (const node of nodes(tree)) expect("dominantBaseline" in node).toBe(false);
    }
  });
});

describe("line breaks follow the Helvetica Bold width rule", () => {
  // Widths in thousandths of the font size, from the published metrics:
  // W 944, M 833, digits 556, colon 333, S 667, T 611, A 722, N 722, D 722,
  // U 722, P 667, O 778, space 278 (see glyph-widths.test.ts).
  // A key's line is 144 × 0.84 = 120.96 px; a slice's is 200 × 0.88 = 176 px.

  /** The `text` element's font size and the lines it is drawn on. */
  const drawn = (tree: Node): { readonly fontSize: number | undefined; readonly lines: readonly string[] } => {
    const [line] = texts(tree);
    const spans = nodes(tree).filter((node) => node.type === "tspan");
    const lines = spans.length > 0 ? spans.map((span) => (span.children ?? []).filter((child): child is string => typeof child === "string").join("")) : textsOf(tree);
    return { fontSize: line?.type === "text" ? line.fontSize : undefined, lines };
  };

  it("Words: breaks at the first size where its longest word fits", () => {
    // application = 5279: 5279 × 22 = 116.1 px fits 120.96, × 23 = 121.4 px does not.
    expect(drawn(Words({ text: "Renew passport application" }))).toEqual({ fontSize: 22, lines: ["Renew", "passport", "application"] });
  });

  it("Ring: sizes its text to the ring's inner width", () => {
    // Inner width (2 × 43.2 − 9.36) × 0.8 = 61.632 px. 25:00 = 556 × 4 + 333 = 2557: × 24 = 61.4 fits, × 25 = 63.9 does not.
    expect(drawn(Ring({ color: "#30d158", text: "25:00", glow: 1 })).fontSize).toBe(24);
  });

  it("labels: shrink a label to the key's width", () => {
    // STANDUP NOW = 667 + 611 + 722 + 722 + 722 + 722 + 667 + 278 + 722 + 778 + 944 = 7555:
    // × 16 = 120.88 px fits 120.96, × 17 = 128.4 px does not.
    const [label] = texts(Icon({ name: "bulb", color: "#ffe4ce", glow: 1, label: "STANDUP NOW" }));
    expect(label?.type === "text" ? label.fontSize : undefined).toBe(16);
  });

  it("Lines: sizes the slice's lines to the widest, at most the size its height allows", () => {
    // WMWMWM = 5331: × 33 = 175.9 px fits 176, × 34 = 181.3 px does not.
    expect(drawn(Lines({ lines: ["WMWMWM"] })).fontSize).toBe(33);
  });

  it("Lines: cuts a line still too wide at the smallest size, 12", () => {
    // 176 px at 12 is 14666 units. Two copies of "a very long strip line indeed" (13227) and a space are 26732.
    // The first copy and … are 14227 ≤ 14666; adding the space and the next a (13227 + 278 + 556 = 14061, + 1000) is not.
    const twice = "a very long strip line indeed a very long strip line indeed";
    expect(drawn(Lines({ lines: [twice] }))).toEqual({ fontSize: 12, lines: ["a very long strip line indeed…"] });
  });
});
