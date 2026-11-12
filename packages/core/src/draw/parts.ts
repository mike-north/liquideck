/**
 * The framework's parts: functions from props to nodes that draw what most
 * keys and strip slices show, laid out for their box.
 *
 * `Ring`, `Icon` and `Words` draw into a key's 144 × 144 box, `Lines` into a
 * strip slice's 200 × 100. `Animate` and `Breathe` wrap other nodes in
 * motion. JSX elements such as `<Ring ... />` call these pure components
 * with drawing props; each returns the tree the runtime styles and draws.
 *
 * The parts follow conventions the deck's style and `projectTree`
 * rely on:
 * - **Paint.** The part's colour is its stroke, fill or gradient stop;
 *   text is white unless a colour is given; the background is the image's,
 *   black, so a part never paints black.
 * - **Glow.** A glow above 0 is a halo: a circle filled with the radial
 *   gradient `halo`, in the part's colour, at the glow as its opacity. A
 *   glow of 0 draws no halo.
 * - **Text.** Text is fitted to its box (./fit.ts) by the widths of Helvetica Bold's
 *   glyphs, and centred on a line
 *   by offsetting its baseline by {@link BASELINE_OFFSET} of the font size,
 *   not by `dominant-baseline`, which the Stream Deck app may ignore.
 * - **Values.** A part is pure and leaves off what was not given, so two
 *   calls with equal props make equal trees.
 */
import { snapToBeat } from "../clock.js";
import { STREAM_DECK_PLUS_XL, deviceFacts } from "../device.js";
import { LINE_HEIGHT, breakLines, cutLine, fitText, lineSize, type FittedText } from "./fit.js";
import { ICON_CANVAS, iconShapes, type IconName } from "./icons.js";
import { flattenChildren, type AnimateNode, type Child, type Children, type Color, type Easing, type Node } from "./tree.js";

/** The device every part is laid out for: the + XL. */
const DEVICE = deviceFacts(STREAM_DECK_PLUS_XL);

/**
 * The side of a key's box, in device pixels: the + XL's key image size,
 * `deviceFacts(STREAM_DECK_PLUS_XL).keyImageSize` (144).
 */
export const KEY_SIZE: number = DEVICE.keyImageSize;

/**
 * A strip slice's box, in device pixels: the + XL's slice from
 * `deviceFacts(STREAM_DECK_PLUS_XL).strip` (200 × 100, the Phase 1 strip
 * finding).
 */
export const SLICE_SIZE: { readonly width: number; readonly height: number } = Object.freeze({ width: DEVICE.strip.sliceWidth, height: DEVICE.strip.sliceHeight });

/**
 * The whole strip's box, in device pixels: the + XL's slices side by side
 * (1200 × 100), what the strip layer draws into.
 */
export const STRIP_SIZE: { readonly width: number; readonly height: number } = Object.freeze({ width: DEVICE.strip.sliceWidth * DEVICE.strip.slices, height: DEVICE.strip.sliceHeight });

/**
 * How far below a line's centre its baseline sits, as a share of the font
 * size: about half a capital's height, so a line looks centred where it was
 * placed.
 */
export const BASELINE_OFFSET = 0.35;

/** The colour text is drawn in unless a part is given one. */
const WHITE: Color = "#ffffff";

/** The track behind a strip slice's bar. */
const TRACK: Color = "#3a3a3c";

/** The widest a line of text may be on a key, leaving a margin so glyphs never touch the bezel. */
const KEY_TEXT_WIDTH = KEY_SIZE * 0.84;

/** How far the halo reaches from its centre, as a share of the key's side: past the edge, so a full glow fills the corners. */
const HALO_RADIUS = 0.7;

/** The ring's radius to the middle of its stroke, as a share of the key's side: larger beside a one-line label, smaller beside two. */
const RING_RADIUS = { oneLine: 0.3, twoLines: 0.26 } as const;

/** The ring's stroke width, as a share of the key's side. */
const RING_STROKE = 0.065;

/** How far above the key's centre the ring's centre sits, as a share of the side, so a label of one or two lines fits beneath. */
const RING_LIFT = { oneLine: 0.09, twoLines: 0.13 } as const;

/**
 * How bright a ring is drawn at a glow of 0, as the opacity of the ring and
 * its text. It rises with the glow to full at 1, so a dim ring reads as dim
 * beside a lit one.
 */
const RING_REST_OPACITY = 0.45;

/** The opacity a breathing part falls to and rises from. */
const BREATHE_LOW = 0.35;

/** The font sizes `Words` may take, by its `size`. */
const WORD_SIZES: Readonly<Record<"large" | "normal" | "small", { readonly max: number; readonly min: number }>> = {
  large: { max: 56, min: 14 },
  normal: { max: 32, min: 12 },
  small: { max: 20, min: 10 },
};

/** A label beneath a part: its largest and smallest font size. */
const LABEL_SIZE = { max: 17, min: 10 } as const;

/** The opacity of a strip slice's tint behind its lines. */
const TINT_OPACITY = 0.4;

/**
 * A number as the tree holds it: rounded to hundredths, so trees stay
 * small and equal props give equal trees.
 *
 * @param value - Any number.
 * @returns It rounded to two decimals.
 */
function round(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * A glow clamped to 0–1.
 *
 * @param glow - A glow as given.
 * @returns It within 0 and 1.
 */
function clampGlow(glow: number): number {
  return Math.min(1, Math.max(0, glow));
}

/**
 * The halo for a glow above 0: the gradient and the circle filled with it.
 *
 * @param color - The halo's colour.
 * @param glow - The glow, 0–1.
 * @param cx - The halo's centre, from the left.
 * @param cy - The halo's centre, from the top.
 * @returns The two nodes, or none for a glow of 0.
 */
function halo(color: Color, glow: number, cx: number, cy: number): readonly Node[] {
  if (glow <= 0) return [];
  return [
    {
      type: "defs",
      children: [
        {
          type: "radialGradient",
          id: "halo",
          children: [
            { type: "stop", offset: 0, stopColor: color },
            { type: "stop", offset: 1, stopColor: color, stopOpacity: 0 },
          ],
        },
      ],
    },
    { type: "circle", cx: round(cx), cy: round(cy), r: round(KEY_SIZE * HALO_RADIUS), fill: "url(#halo)", opacity: round(glow) },
  ];
}

/**
 * A block of fitted lines centred on a point, as one `text` element: a
 * single line as its text, several as `tspan`s one line apart.
 *
 * @param fitted - The lines and their font size.
 * @param x - The block's centre, from the left.
 * @param cy - The block's centre, from the top.
 * @param fill - The text's colour.
 * @returns The `text` node, or nothing when there are no lines.
 */
function textBlock(fitted: FittedText, x: number, cy: number, fill: Color): readonly Node[] {
  const lines = fitted.lines.filter((line) => line !== "");
  if (lines.length === 0) return [];
  const { fontSize } = fitted;
  const gap = fontSize * LINE_HEIGHT;
  const y = cy - ((lines.length - 1) * gap) / 2 + fontSize * BASELINE_OFFSET;
  const children: readonly Child[] =
    lines.length === 1 ? lines : lines.map((line, index) => (index === 0 ? { type: "tspan", x: round(x), children: [line] } : { type: "tspan", x: round(x), dy: round(gap), children: [line] }));
  return [{ type: "text", x: round(x), y: round(y), fontSize, fontWeight: "bold", textAnchor: "middle", fill, children }];
}

/**
 * Lines that are each their own text, as a strip slice draws them: one
 * `text` element per line, one line apart, the block centred on a point.
 * Each reads back as its own string, since each was written as its own.
 *
 * @param fitted - The lines and their font size.
 * @param x - The block's centre, from the left.
 * @param cy - The block's centre, from the top.
 * @param fill - The text's colour.
 * @returns One `text` node per line.
 */
function separateLines(fitted: FittedText, x: number, cy: number, fill: Color): readonly Node[] {
  const { fontSize, lines } = fitted;
  const gap = fontSize * LINE_HEIGHT;
  const top = cy - ((lines.length - 1) * gap) / 2;
  return lines.flatMap((line, index) => textBlock({ lines: [line], fontSize }, x, top + index * gap, fill));
}

/**
 * A label beneath a part: up to two lines, fitted to the key's width, centred on a height.
 *
 * @param label - The label, if any.
 * @param cy - Where the label's block is centred, from the top.
 * @param maxLines - The most lines it may take.
 * @returns The label's `text` node, or nothing.
 */
function labelBlock(label: string | undefined, cy: number, maxLines: number): readonly Node[] {
  if (label === undefined || label === "") return [];
  const fitted = fitText(label, { width: KEY_TEXT_WIDTH, height: LABEL_SIZE.max * (1 + (maxLines - 1) * LINE_HEIGHT), maxLines, maxSize: LABEL_SIZE.max, minSize: LABEL_SIZE.min });
  return textBlock(fitted, KEY_SIZE / 2, cy, WHITE);
}

/**
 * A ring in a colour with text inside and a label beneath. `glow` 0 is dim
 * (the ring at rest, no halo), 1 is lit; `breathe`, a period in
 * milliseconds, makes the whole ring breathe (see {@link Breathe}).
 *
 * @example
 * ```tsx
 * <Ring color="#5e5ce6" text="20:00" label="focus" glow={1} />
 * ```
 *
 * @param props - The ring's colour, text, label, glow and breathing period.
 * @returns The ring, for a key.
 *
 * @public
 */
export function Ring(props: {
  readonly color: Color;
  readonly text: string;
  readonly label?: string | undefined;
  readonly glow: number;
  readonly breathe?: number | undefined;
}): Node {
  const glow = clampGlow(props.glow);
  const cx = KEY_SIZE / 2;
  const labelLines = Math.min(2, props.label === undefined ? 1 : breakLines(props.label));
  const fit = labelLines === 2 ? "twoLines" : "oneLine";
  const cy = KEY_SIZE / 2 - KEY_SIZE * RING_LIFT[fit];
  const radius = KEY_SIZE * RING_RADIUS[fit];
  const stroke = KEY_SIZE * RING_STROKE;
  const innerWidth = (2 * radius - stroke) * 0.8;
  const ringBottom = cy + radius + stroke / 2;
  const labelCentre = Math.min(ringBottom + KEY_SIZE * 0.1, ringBottom + (KEY_SIZE - ringBottom) / 2);
  const ring: Node = {
    type: "g",
    opacity: round(RING_REST_OPACITY + (1 - RING_REST_OPACITY) * glow),
    children: [
      { type: "circle", cx: round(cx), cy: round(cy), r: round(radius), stroke: props.color, strokeWidth: round(stroke), fill: "none" },
      ...textBlock(fitText(props.text, { width: innerWidth, height: innerWidth, maxLines: 1, maxSize: KEY_SIZE * 0.32, minSize: 10 }), cx, cy, WHITE),
      ...labelBlock(props.label, labelCentre, labelLines),
    ],
  };
  const drawn: Node = { type: "g", children: [...halo(props.color, glow, cx, cy), ring] };
  return props.breathe === undefined ? drawn : Breathe({ period: props.breathe, children: drawn });
}

/**
 * An icon in a colour, glowing, with a label beneath and an optional mark
 * above it, such as `◉`.
 *
 * @example
 * ```tsx
 * <Icon name="bulb" color="#ffe4ce" glow={0.8} label="desk" mark="◉" />
 * ```
 *
 * @param props - The icon, its colour, glow, label and mark. `glow` is
 * how lit it is: 0 is unlit, 1 fully lit, and values outside are clamped.
 * `label` and `mark` are left off when not given.
 * @returns The icon, for a key.
 *
 * @public
 */
export function Icon(props: {
  readonly name: IconName;
  readonly color: Color;
  readonly glow: number;
  readonly label?: string | undefined;
  readonly mark?: string | undefined;
}): Node {
  const glow = clampGlow(props.glow);
  const labelled = props.label !== undefined && props.label !== "";
  const side = KEY_SIZE * (labelled ? 0.44 : 0.5);
  const cx = KEY_SIZE / 2;
  const cy = labelled ? KEY_SIZE * 0.43 : KEY_SIZE / 2;
  const scale = side / ICON_CANVAS;
  const mark: readonly Node[] =
    props.mark === undefined || props.mark === ""
      ? []
      : textBlock({ lines: [cutLine(props.mark, { width: KEY_TEXT_WIDTH, fontSize: 16 })], fontSize: 16 }, cx, KEY_SIZE * 0.1, WHITE);
  return {
    type: "g",
    children: [
      ...halo(props.color, glow, cx, cy),
      { type: "g", transform: `translate(${String(round(cx - side / 2))} ${String(round(cy - side / 2))}) scale(${String(round(scale))})`, children: iconShapes(props.name, props.color) },
      ...mark,
      ...labelBlock(props.label, KEY_SIZE * 0.86, 1),
    ],
  };
}

/**
 * Words fitted to the key: wrapped at spaces and at each `\n` onto at most
 * `maxLines` lines (three unless told fewer), sized to the largest font that fits (capped by
 * `size`), and cut with `…` when even the smallest does not, with an
 * optional label beneath. White unless a colour is given; a glow above 0
 * lights a halo in that colour.
 *
 * @example
 * ```tsx
 * <Words text="Renew passport application" />
 * <Words text="10:40" label="Mon 2 Nov" size="large" />
 * <Words text="Weekly planning with the whole team" maxLines={2} />
 * ```
 *
 * @param props - The text, its colour, label, glow, size and line ceiling. `size` caps
 * the font at 56, 32 or 20 device pixels for `"large"`, `"normal"` and
 * `"small"` (the smallest it shrinks to is 14, 12 and 10), and is
 * `"normal"` when left out. `glow` is 0 to 1, clamped, and 0 when left out.
 * `maxLines` is the most lines the text may take: 1, 2 or 3, and 3 when
 * left out. A `\n` in `text` starts a new line, which counts toward
 * `maxLines`; whitespace after the last word starts none, so `"Foo\n"`
 * takes one line. The text shrinks before it is cut: text that needs more lines
 * than `maxLines` even at the smallest size is cut to exactly `maxLines`
 * lines, the last ending in `…`, and text that fits is drawn as written.
 * @returns The words, for a key.
 * @throws RangeError when `maxLines` is not 1, 2 or 3.
 *
 * @public
 */
export function Words(props: {
  readonly text: string;
  readonly color?: Color | undefined;
  readonly label?: string | undefined;
  readonly glow?: number | undefined;
  readonly size?: "large" | "normal" | "small" | undefined;
  readonly maxLines?: 1 | 2 | 3 | undefined;
}): Node {
  const given: unknown = props.maxLines;
  const maxLines = given === undefined ? 3 : given;
  if (maxLines !== 1 && maxLines !== 2 && maxLines !== 3) {
    const shown = typeof maxLines === "string" ? JSON.stringify(maxLines) : typeof maxLines === "number" || typeof maxLines === "boolean" || maxLines === null ? String(maxLines) : `a ${typeof maxLines}`;
    throw new RangeError(`Words takes maxLines of 1, 2 or 3; got ${shown}.`);
  }
  const color = props.color ?? WHITE;
  const glow = clampGlow(props.glow ?? 0);
  const labelled = props.label !== undefined && props.label !== "";
  const sizes = WORD_SIZES[props.size ?? "normal"];
  const height = KEY_SIZE * (labelled ? 0.66 : 0.84);
  const cy = labelled ? KEY_SIZE * 0.42 : KEY_SIZE / 2;
  const fitted = fitText(props.text, { width: KEY_TEXT_WIDTH, height, maxLines, maxSize: sizes.max, minSize: sizes.min });
  return {
    type: "g",
    children: [...halo(color, glow, KEY_SIZE / 2, KEY_SIZE / 2), ...textBlock(fitted, KEY_SIZE / 2, cy, color), ...labelBlock(props.label, KEY_SIZE * 0.86, 1)],
  };
}

/**
 * A strip slice's lines of text, centred and sized to fit, with an optional
 * tint behind them and a bar beneath, 0 to 1. White unless a colour is
 * given; the bar is in the colour, else the tint, else white.
 *
 * @example
 * ```tsx
 * <Lines lines={["desk", "bright 80"]} tint="#ffe4ce" />
 * ```
 *
 * @param props - The lines, their colour, the tint and the bar.
 * @returns The lines, for a strip slice.
 *
 * @public
 */
export function Lines(props: {
  readonly lines: readonly string[];
  readonly color?: Color | undefined;
  readonly tint?: Color | undefined;
  readonly bar?: number | undefined;
}): Node {
  const { width, height } = SLICE_SIZE;
  const color = props.color ?? WHITE;
  const lines = props.lines.filter((line) => line !== "");
  const barred = props.bar !== undefined;
  const textHeight = height * (barred ? 0.64 : 0.8);
  const textWidth = width * 0.88;
  const byHeight = textHeight / (1 + Math.max(0, lines.length - 1) * LINE_HEIGHT);
  const maxSize = Math.min(lines.length <= 1 ? 40 : 30, byHeight);
  const fontSize = Math.min(...lines.map((line) => lineSize(line, textWidth, maxSize, 12)), Math.floor(maxSize));
  const fitted: FittedText = { lines: lines.map((line) => cutLine(line, { width: textWidth, fontSize })), fontSize };
  const tint: readonly Node[] = props.tint === undefined ? [] : [{ type: "rect", width, height, fill: props.tint, opacity: TINT_OPACITY }];
  const bar: readonly Node[] =
    props.bar === undefined
      ? []
      : [
          { type: "rect", x: 16, y: 84, width: 168, height: 6, rx: 3, fill: TRACK },
          { type: "rect", x: 16, y: 84, width: round(168 * Math.min(1, Math.max(0, props.bar))), height: 6, rx: 3, fill: props.color ?? props.tint ?? WHITE },
        ];
  return { type: "g", children: [...tint, ...separateLines(fitted, width / 2, barred ? height * 0.4 : height / 2, color), ...bar] };
}

/**
 * Motion around children: an `animate` node (see {@link AnimateNode}).
 * Its `start` is snapped to the beat here, unless it is `exact(...)`, so the
 * node holds the moment it really starts. What was not given is left off.
 *
 * @example
 * ```tsx
 * <Animate translate={[[0, 0], [0, 100]]} start={leaves} duration={300} easing="in">...</Animate>
 * ```
 *
 * @param props - What moves, when, how, and the children.
 * @returns The `animate` node.
 *
 * @public
 */
export function Animate(props: Omit<AnimateNode, "type" | "children"> & { readonly easing?: Easing | undefined; readonly children?: Children }): Node {
  const { children, start, ...motion } = props;
  const node: Record<string, unknown> = { type: "animate" };
  for (const [name, value] of Object.entries(motion)) {
    if (value !== undefined) node[name] = value;
  }
  if (start !== undefined) node["start"] = snapToBeat(start);
  if (children !== undefined) node["children"] = flattenChildren(children);
  return node as unknown as AnimateNode;
}

/**
 * Children breathing: their opacity from 0.35 up to 1 and back, once a
 * period, eased as a sine, in phase with the deck clock.
 *
 * @example
 * ```tsx
 * <Breathe period={2000}><Words text="‹ Work" /></Breathe>
 * ```
 *
 * @param props - The period in milliseconds, and the children.
 * @returns The `animate` node.
 *
 * @public
 */
export function Breathe(props: { readonly period: number; readonly children?: Children }): Node {
  return Animate({ period: props.period, opacity: [BREATHE_LOW, 1], easing: "sine", children: props.children });
}
