/**
 * Scrolling text follows the same Helvetica Bold advances as fitting. The
 * fixed reading speed is 2.5 font sizes per second and each end rests for
 * 1,500 ms. Expected widths below are sums of published advances, never
 * inferred from a rendered tree.
 */
import { describe, expect, it } from "vitest";

import {
  Animate,
  Lines,
  Words,
  keySvg,
  projectTree,
  type Node,
} from "../../src/index.js";
import {
  isMoving,
  nextMotionStart,
  progressAt,
} from "../../src/draw/motion.js";

/** Every node in drawing order, including motion wrappers. */
function nodes(tree: Node): readonly Node[] {
  return [
    tree,
    ...(tree.children ?? []).flatMap((child) =>
      typeof child === "string" ? [] : nodes(child),
    ),
  ];
}

/** A clock moment measured from the periodic motion's epoch origin. */
const moment = (ms: number): Date => new Date(ms);

// W is 944 thousandths of the font size; ten Ws are 9.44 font sizes wide.
const TITLE = "WWWWWWWWWW";

describe("scrolling Words", () => {
  it("keeps fitting text still, on one line, shrinking before it scrolls", () => {
    // Six Ws at 21 are 118.944 px, within 144 × .84 = 120.96; at 22 they are 124.608.
    const tree = Words({ text: "WWWWWW", scroll: true });
    expect(projectTree(tree)).toMatchObject({
      texts: ["WWWWWW"],
      moves: undefined,
    });
    expect(nodes(tree).find((node) => node.type === "text")).toMatchObject({
      fontSize: 21,
      textAnchor: "middle",
    });
    expect(
      projectTree(Words({ text: "iiiiiiiiii", scroll: true })).moves,
    ).toBeUndefined();
  });

  it.each([
    ["large", 32, -181.12, 7750],
    ["normal", 20, -67.84, 5750],
    ["small", 14, -11.2, 3750],
  ] as const)(
    "scrolls at the %s floor, preserving the complete text and the fitted label",
    (size, fontSize, end, period) => {
      // Overflow = 9.44 × fontSize − 120.96. Travel = ceil(overflow / (2.5 × fontSize) × 1000 / 125) × 125.
      const tree = Words({
        text: TITLE,
        label: "desk",
        scroll: true,
        size,
        color: "#30d158",
        glow: 0.8,
      });
      expect(projectTree(tree)).toMatchObject({
        texts: [TITLE, "desk"],
        color: "#30d158",
        glow: 0.8,
        moves: { period, dwell: 1500 },
      });
      expect(nodes(tree).find((node) => node.type === "animate")).toMatchObject(
        {
          translate: [
            [0, 0],
            [end, 0],
          ],
          period,
          dwell: 1500,
          easing: "linear",
        },
      );
      expect(
        nodes(tree).find((node) => node.type === "text"),
      ).toMatchObject({
        x: 11.52,
        textAnchor: "start",
        fontSize,
        fill: "#30d158",
      });
      expect(
        nodes(tree).filter((node) => node.type === "animate"),
      ).toHaveLength(1);
      expect(nodes(tree).some((node) => node.type === "clipPath")).toBe(false);
      expect(
        nodes(tree).some(
          (node) => node.type === "animate" && node.start !== undefined,
        ),
      ).toBe(false);
    },
  );

  it("rests at both ends for 1.5 seconds without an authored dwell", () => {
    const tree = Words({ text: TITLE, scroll: true });
    // Normal size 20 gives overflow 67.84, 1,375 ms travel, 5,750 ms period.
    for (const ms of [0, 750, 1499]) {
      expect(keySvg(tree, moment(ms))).toContain('transform="translate(0 0)"');
      expect(isMoving(tree, moment(ms))).toBe(false);
    }
    expect(isMoving(tree, moment(1500))).toBe(true);
    for (const ms of [2875, 3500, 4374]) {
      expect(keySvg(tree, moment(ms))).toContain(
        'transform="translate(-67.84 0)"',
      );
      expect(isMoving(tree, moment(ms))).toBe(false);
    }
    expect(isMoving(tree, moment(4375))).toBe(true);
    expect(keySvg(tree, moment(5750))).toContain('transform="translate(0 0)"');
  });

  it("allows an explicit single line and refuses two or three only when scrolling", () => {
    expect(Words({ text: TITLE, scroll: true, maxLines: 1 })).toEqual(
      Words({ text: TITLE, scroll: true }),
    );
    for (const maxLines of [2, 3] as const) {
      expect(() => Words({ text: TITLE, scroll: true, maxLines })).toThrow(
        RangeError,
      );
      expect(Words({ text: TITLE, scroll: false, maxLines })).toEqual(
        Words({ text: TITLE, maxLines }),
      );
    }
  });

  it("keeps a long label fitted identically with and without scrolling", () => {
    const label = "Polish copper lamps tonight";
    const plain = Words({ text: TITLE, label });
    const scrolling = Words({ text: TITLE, label, scroll: true });
    expect(nodes(scrolling).filter((node) => node.type === "text").at(-1)).toEqual(nodes(plain).filter((node) => node.type === "text").at(-1));
    expect(projectTree(scrolling).texts.at(-1)).toBe("Polish copper lamps…");
  });

  it("collapses scrolling whitespace before fitting and reports that one line", () => {
    // W is 944 and space 278: "WW WW" is 4,054 units. Size 29 fits
    // 120.96 px (117.566); size 30 would need 121.62 px.
    const tree = Words({ text: "WW\n \tWW", scroll: true });
    expect(projectTree(tree)).toMatchObject({ texts: ["WW WW"], moves: undefined });
    expect(nodes(tree).find((node) => node.type === "text")).toMatchObject({ fontSize: 29, children: ["WW WW"] });
  });

  it.each([
    ["U+00A0", "\u00a0"], ["U+202F", "\u202f"], ["U+2009", "\u2009"],
    ["U+3000", "\u3000"], ["U+FEFF", "\ufeff"],
  ] as const)("keeps the %s character instead of replacing it with an SVG-collapsible space", (_name, space) => {
    const text = `9:41${space}AM`;
    expect(projectTree(Words({ text, scroll: true })).texts).toEqual([text]);
    expect(projectTree(Lines({ lines: [text], scroll: true })).texts).toEqual([text]);
  });

  it.each(["\u00a0", "\u202f", "\u2009", "\u3000", "\ufeff"])("keeps Unicode space %j at both edges", (space) => {
    const text = `${space}9:41 AM${space}`;
    expect(nodes(Words({ text, scroll: true })).find((node) => node.type === "text")?.children).toEqual([text]);
    expect(nodes(Lines({ lines: [text], scroll: true })).find((node) => node.type === "text")?.children).toEqual([text]);
  });

  it("collapses vertical tabs and form feeds before producing XML text", () => {
    const tree = Words({ text: "\vWW\v \fWW\f", scroll: true });
    expect(tree).toEqual(Words({ text: "WW WW", scroll: true }));
    expect(projectTree(tree).texts).toEqual(["WW WW"]);
    // XML 1.0 cannot contain either control character, even inside text.
    expect(keySvg(tree)).not.toContain("\v");
    expect(keySvg(tree)).not.toContain("\f");
    expect(Lines({ lines: ["\vWW\fWW\v"], scroll: true })).toEqual(Lines({ lines: ["WW WW"], scroll: true }));
  });

  it("keeps whitespace-only scrolling text empty and still", () => {
    const text = " \t\r\n\v\f ";
    expect(Words({ text, scroll: true })).toEqual(Words({ text: "", scroll: true }));
    expect(projectTree(Words({ text, scroll: true }))).toMatchObject({ texts: [], moves: undefined });
    expect(projectTree(Lines({ lines: [text], scroll: true }))).toMatchObject({ texts: [], moves: undefined });
  });

  it("drops leading SVG whitespace as well as trailing whitespace before measuring scrolling text", () => {
    const authored = " \t\r\nWW\n \tWW \r\n";
    const words = Words({ text: authored, scroll: true });
    expect(words).toEqual(Words({ text: "WW WW", scroll: true }));
    expect(nodes(words).find((node) => node.type === "text")).toMatchObject({ fontSize: 29, children: ["WW WW"] });
    expect(Lines({ lines: [authored], scroll: true })).toEqual(Lines({ lines: ["WW WW"], scroll: true }));
  });

  it("drops trailing whitespace without changing the scroll's geometry or projection", () => {
    const plain = Words({ text: TITLE, scroll: true });
    const trailing = Words({ text: `${TITLE} \n\t`, scroll: true });
    expect(trailing).toEqual(plain);
    expect(projectTree(trailing).texts).toEqual([TITLE]);
  });

  it("leaves empty scrolling text still", () => {
    expect(projectTree(Words({ text: "", scroll: true }))).toMatchObject({
      texts: [],
      moves: undefined,
    });
  });
});

describe("scrolling Lines", () => {
  it("keeps a whitespace-only row between visible lines and drops authored empty strings", () => {
    const tree = Lines({ lines: ["", "top", " \t\n", "bottom", ""], scroll: true });
    // Three rows share 80 px at size 23. Their centres are 27.6 px apart, with the middle row blank.
    expect(nodes(tree).filter(node => node.type === "text")).toMatchObject([
      { children: ["top"], fontSize: 23, y: 30.45 },
      { children: ["bottom"], fontSize: 23, y: 85.65 },
    ]);
  });

  it("moves only a line too wide at the shared size, preserving every complete line", () => {
    // Width 176; ten Ws at 20 are 188.8, overflow 12.8. Travel rounds 256 ms up to 375.
    const tree = Lines({
      lines: [TITLE, "desk", "1:35 / 5:30"],
      scroll: true,
      tint: "#ffe4ce",
    });
    expect(projectTree(tree)).toMatchObject({
      texts: [TITLE, "desk", "1:35 / 5:30"],
      moves: { period: 3750, dwell: 1500 },
    });
    expect(nodes(tree).filter((node) => node.type === "animate")).toHaveLength(
      1,
    );
    expect(nodes(tree).find((node) => node.type === "animate")).toMatchObject({
      translate: [
        [0, 0],
        [-12.8, 0],
      ],
      period: 3750,
      dwell: 1500,
    });
    expect(nodes(tree).filter((node) => node.type === "text")).toMatchObject([
      { x: 12, textAnchor: "start", fontSize: 20 },
      { x: 100, textAnchor: "middle", fontSize: 20 },
      { x: 100, textAnchor: "middle", fontSize: 20 },
    ]);
    expect(nodes(tree).filter((node) => node.type === "rect")).toHaveLength(1);
  });

  it("scrolls both overflowing lines independently while desk stays centred", () => {
    // Ten Ws overflow by 12.8 px at 20: 375 ms travel, period 3,750.
    // Twelve Ws overflow by 50.56 px: 1,125 ms travel, period 5,250.
    const tree = Lines({ lines: ["desk", TITLE, `${TITLE}WW`], scroll: true });
    expect(nodes(tree).filter((node) => node.type === "animate")).toMatchObject([
      { period: 3750, dwell: 1500, translate: [[0, 0], [-12.8, 0]] },
      { period: 5250, dwell: 1500, translate: [[0, 0], [-50.56, 0]] },
    ]);
    expect(nodes(tree).find((node) => node.type === "text")).toMatchObject({ x: 100, textAnchor: "middle", children: ["desk"] });
    expect(projectTree(tree).texts).toEqual(["desk", TITLE, `${TITLE}WW`]);
  });

  it("collapses whitespace in each scrolling line before measuring and reporting it", () => {
    // Six Ws and a space are 5,942 units: size 29 fits 176 px,
    // while size 30 would need 178.26 px.
    const tree = Lines({ lines: ["WWW\n \tWWW \n"], scroll: true });
    expect(projectTree(tree)).toMatchObject({ texts: ["WWW WWW"], moves: undefined });
    expect(nodes(tree).find((node) => node.type === "text")).toMatchObject({ fontSize: 29, children: ["WWW WWW"] });
    expect(tree).toEqual(Lines({ lines: ["WWW WWW"], scroll: true }));
  });

  it("rests at both ends for 1.5 seconds without an authored dwell", () => {
    const tree = Lines({ lines: [TITLE], scroll: true });
    for (const ms of [0, 750, 1499]) {
      expect(keySvg(tree, moment(ms))).toContain('transform="translate(0 0)"');
      expect(isMoving(tree, moment(ms))).toBe(false);
    }
    expect(isMoving(tree, moment(1500))).toBe(true);
    for (const ms of [1875, 2500, 3374]) {
      expect(keySvg(tree, moment(ms))).toContain(
        'transform="translate(-12.8 0)"',
      );
      expect(isMoving(tree, moment(ms))).toBe(false);
    }
    expect(isMoving(tree, moment(3375))).toBe(true);
  });

  it("keeps fitting lines still and leaves the existing cut behavior when scroll is false", () => {
    expect(
      projectTree(Lines({ lines: ["desk", "bright 80"], scroll: true })).moves,
    ).toBeUndefined();
    expect(Lines({ lines: [TITLE], scroll: false })).toEqual(
      Lines({ lines: [TITLE] }),
    );
    expect(projectTree(Lines({ lines: [], scroll: true }))).toMatchObject({
      texts: [],
      moves: undefined,
    });
  });
});

describe("periodic dwell", () => {
  const held = {
    type: "animate",
    period: 8000,
    dwell: 1500,
    translate: [
      [0, 0],
      [-100, 0],
    ],
  } as const;

  it.each([
    [0, 0, false],
    [1499, 0, false],
    [1500, 0, true],
    [2750, 0.5, true],
    [4000, 1, false],
    [5499, 1, false],
    [5500, 1, true],
    [6750, 0.5, true],
    [8000, 0, false],
  ])("has the specified pose and activity at %i ms", (ms, at, moving) => {
    expect(progressAt(held, moment(ms))).toEqual({ at, moving });
  });

  it.each([
    undefined,
    -100,
    0,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
  ])("counts dwell %s as zero", (dwell) => {
    expect(progressAt({ ...held, dwell }, moment(1000))).toEqual({
      at: 0.25,
      moving: true,
    });
    expect(progressAt({ ...held, dwell }, moment(5000))).toEqual({
      at: 0.75,
      moving: true,
    });
  });

  it.each([4000, 5000])(
    "clamps dwell %i to half the period with no travel",
    (dwell) => {
      const tree = { ...held, dwell };
      expect(progressAt(tree, moment(3999))).toEqual({ at: 0, moving: false });
      expect(progressAt(tree, moment(4000))).toEqual({ at: 1, moving: false });
      expect(progressAt(tree, moment(7999))).toEqual({ at: 1, moving: false });
      expect(progressAt(tree, moment(8000))).toEqual({ at: 0, moving: false });
      // Even a motion with no travel must wake the surface for the discontinuous pose changes.
      expect(nextMotionStart(tree, moment(1000))).toBe(4000);
      expect(nextMotionStart(tree, moment(4000))).toBe(8000);
    },
  );

  it("ignores dwell without a positive period and eases only travel", () => {
    expect(
      progressAt(
        { ...held, period: 0, start: moment(0), duration: 1000 },
        moment(500),
      ),
    ).toEqual({ at: 0.5, moving: true });
    expect(
      progressAt(
        { ...held, period: undefined, start: moment(0), duration: 1000 },
        moment(1000),
      ),
    ).toEqual({ at: 1, moving: false });
    expect(progressAt({ ...held, easing: "in" }, moment(2750))).toEqual({
      at: 0.125,
      moving: true,
    });
  });

  it("reports dwell exactly as declared, including values normalized only during motion", () => {
    expect(projectTree(Animate({ period: 8000, dwell: -100 })).moves).toEqual({
      period: 8000,
      dwell: -100,
    });
  });

  it("reports a one-shot's declared dwell even though posing ignores it", () => {
    const node = Animate({ start: moment(0), duration: 1000, dwell: 1500 });
    expect(projectTree(node).moves).toEqual({ start: moment(0), duration: 1000, dwell: 1500 });
    expect(isMoving(node, moment(500))).toBe(true);
  });

  it("wakes from either rest, honors a snapped start, and recurses to the earliest child", () => {
    expect(nextMotionStart(held, moment(1000))).toBe(1500);
    expect(nextMotionStart(held, moment(4500))).toBe(5500);
    expect(nextMotionStart(held, moment(8500))).toBe(9500);
    expect(nextMotionStart(held, moment(2000))).toBeUndefined();
    expect(nextMotionStart(held, moment(1500))).toBeUndefined();
    expect(nextMotionStart(held, moment(5500))).toBeUndefined();
    // Origin 125 means these rests end at 1,625 and 5,625, not at epoch-phase ends.
    const started = { ...held, start: moment(125) };
    expect(nextMotionStart(started, moment(1100))).toBe(1625);
    expect(nextMotionStart(started, moment(4600))).toBe(5625);
    const future = { ...held, start: moment(8001) };
    expect(nextMotionStart(future, moment(7000))).toBe(9625);
    const nested: Node = {
      type: "g",
      children: [held, { ...held, dwell: 1250 }],
    };
    expect(nextMotionStart(nested, moment(1000))).toBe(1250);
  });
});
