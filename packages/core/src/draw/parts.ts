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
 *   glyphs, and either cut with `…` or, where a part takes `scroll`, scrolled.
 *   Text is centred on a line
 *   by offsetting its baseline by {@link BASELINE_OFFSET} of the font size,
 *   not by `dominant-baseline`, which the Stream Deck app may ignore.
 * - **Values.** A part is pure and leaves off what was not given, so two
 *   calls with equal props make equal trees.
 */
import { beatAtOrAfter, snapToBeat } from "../clock.js";
import { STREAM_DECK_PLUS_XL, deviceFacts, type DeviceFacts } from "../device.js";
import { LINE_HEIGHT, breakLines, cutLine, fitText, lineSize, type FittedText } from "./fit.js";
import { advanceUnits } from "./glyph-widths.js";
import { ICON_CANVAS, iconShapes, type IconName } from "./icons.js";
import { flattenChildren, type AnimateNode, type Child, type Children, type Color, type Easing, type Node } from "./tree.js";

/**
 * The sizes parts draw into: a key's box, a strip slice's box and the whole
 * strip's box, in device pixels. A deck's drawing sets them from its device's
 * facts while it draws ({@link withGeometry}); outside a deck they are the
 * + XL's, which keeps a part drawn alone, in a test or a preview, what it was.
 */
export interface Geometry {
  /** The side of a key's box. */
  readonly key: number;
  /** A strip slice's box, or undefined when there is no strip. */
  readonly slice: { readonly width: number; readonly height: number } | undefined;
  /** The whole strip's box, or undefined when there is no strip. */
  readonly strip: { readonly width: number; readonly height: number } | undefined;
}

/**
 * The drawing sizes of a device.
 *
 * @param facts - The device's facts.
 * @returns Its key, slice and strip boxes.
 */
export function geometryOf(facts: DeviceFacts): Geometry {
  const strip = facts.strip;
  return Object.freeze({
    key: facts.keyImageSize,
    slice: strip === undefined ? undefined : Object.freeze({ width: strip.sliceWidth, height: strip.sliceHeight }),
    strip: strip === undefined ? undefined : Object.freeze({ width: strip.sliceWidth * strip.slices, height: strip.sliceHeight }),
  });
}

/**
 * The + XL's sizes: what a part uses outside any deck's drawing. A tree built
 * before a mount (JSX evaluates parts where it is written) is sized by these,
 * so a deck builds its parts inside `show`.
 */
export const DEFAULT_GEOMETRY: Geometry = geometryOf(deviceFacts(STREAM_DECK_PLUS_XL));

let current: Geometry = DEFAULT_GEOMETRY;

/**
 * Run `draw` with parts sized for a device, and put the previous sizes back
 * after, so decks for different devices can draw one after another, or one
 * inside another, in one process.
 *
 * @param geometry - The sizes to draw into.
 * @param draw - What to run.
 * @returns What `draw` returned.
 */
export function withGeometry<T>(geometry: Geometry, draw: () => T): T {
  const previous = current;
  current = geometry;
  try {
    return draw();
  } finally {
    current = previous;
  }
}

/** The side of a key's box, in device pixels (the + XL's 144 outside a deck's drawing). */
export function keySize(): number {
  return current.key;
}

/** A strip slice's box, in device pixels (the + XL's 200 × 100 outside a deck's drawing). */
export function sliceSize(): { readonly width: number; readonly height: number } {
  if (current.slice === undefined) throw new Error("This device has no touch strip; Lines requires a strip slice.");
  return current.slice;
}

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
const keyTextWidth = (): number => keySize() * 0.84;

/** How far the halo reaches from its centre, as a share of the key's side: past the edge, so a full glow fills the corners. */
const HALO_RADIUS = 0.7;

/** The ring's radius to the middle of its stroke, as a share of the key's side: larger beside a one-line label, smaller beside two. */
const RING_RADIUS = { oneLine: 0.3, twoLines: 0.24 } as const;

/** The ring's stroke width, as a share of the key's side. */
const RING_STROKE = 0.065;

/** How far above the key's centre the ring's centre sits, as a share of the side, so a label of one or two lines fits beneath. */
const RING_LIFT = { oneLine: 0.09, twoLines: 0.16 } as const;

/**
 * How bright a ring is drawn at a glow of 0, as the opacity of the ring and
 * its text. It rises with the glow to full at 1, so a dim ring reads as dim
 * beside a lit one.
 */
const RING_REST_OPACITY = 0.45;

/** The opacity a breathing part falls to and rises from. */
const BREATHE_LOW = 0.35;

/**
 * The smallest size a part draws text at on a key. Below it the Stream Deck's
 * key pictures are unreadable at desk distance, so text is cut or scrolled
 * instead of shrunk further.
 */
const KEY_TEXT_MIN = 18;

/** The size a part's short, fixed text takes so it reads comfortably. */
const KEY_TEXT_COMFORTABLE = 20;

/** The font sizes `Words` may take, by its `size`. */
const WORD_SIZES: Readonly<Record<"large" | "normal" | "small", { readonly max: number; readonly min: number }>> = {
  large: { max: 56, min: KEY_TEXT_MIN },
  normal: { max: 32, min: KEY_TEXT_MIN },
  small: { max: KEY_TEXT_COMFORTABLE, min: KEY_TEXT_MIN },
};

/** The smallest moving text readable on a key, by the part's authored size. */
const WORD_SCROLL_SIZES = { large: 32, normal: 20, small: KEY_TEXT_MIN } as const;

/** A slice's lines shrink no further for width before a long line scrolls. */
const SLICE_SCROLL_SIZE = 20;

/** A scrolling line holds each end long enough to read the words there. */
const SCROLL_DWELL_MS = 1500;

/** The reading speed, in font sizes per second, shared by keys and slices. */
const SCROLL_SPEED = 2.5;

/** A label beneath a part: its largest and smallest font size. */
const LABEL_SIZE = { max: KEY_TEXT_COMFORTABLE, min: KEY_TEXT_MIN } as const;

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
    { type: "circle", cx: round(cx), cy: round(cy), r: round(keySize() * HALO_RADIUS), fill: "url(#halo)", opacity: round(glow) },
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
 * The single line drawn from scrolling text: runs of space, tab, line feed,
 * vertical tab, form feed and carriage return become one ordinary space,
 * and those characters are discarded at the edges. The vertical tab and
 * form feed must disappear before SVG serialization because XML forbids
 * them. Other Unicode spaces are kept.
 * Measuring and projecting this same line keeps its motion and words in
 * agreement with the image rather than measuring invisible line breaks.
 *
 * @param text - Authored text that will occupy one scrolling line.
 * @returns Its whitespace-collapsed drawing and projection text.
 */
function scrollingText(text: string): string {
  return text.replace(/[ \t\n\v\f\r]+/gu, " ").replace(/^ | $/gu, "");
}

/**
 * Whole lines, each centred when it fits and start-anchored when it must
 * scroll. The image edge clips a moving line; the part owns no clip path.
 * Each line has its own overflow and therefore its own beat-rounded travel
 * time, but every period is phased from the deck clock's zero.
 *
 * @param fitted - Complete lines and their shared font size.
 * @param width - The readable width inside the image margins.
 * @param x - The block's horizontal centre.
 * @param cy - The block's vertical centre.
 * @param fill - The text's colour.
 * @returns The lines, with motion only around those wider than the box.
 */
function scrollingLines(
  fitted: FittedText,
  width: number,
  x: number,
  cy: number,
  fill: Color,
): readonly Node[] {
  const { fontSize, lines } = fitted;
  const gap = fontSize * LINE_HEIGHT;
  const top = cy - ((lines.length - 1) * gap) / 2;
  return lines.flatMap((text, index): readonly Node[] => {
    const [line] = textBlock(
      { lines: [text], fontSize },
      x,
      top + index * gap,
      fill,
    );
    if (line?.type !== "text") {
      return [];
    }
    const overflow = (advanceUnits(text) * fontSize) / 1000 - width;
    if (overflow <= 1e-9) {
      return [line];
    }
    // Travel is a length: rounding from zero gives a whole number of beats,
    // without assigning the animation a start moment on the clock.
    const travel = beatAtOrAfter((overflow / (SCROLL_SPEED * fontSize)) * 1000);
    return [
      {
        type: "animate",
        translate: [
          [0, 0],
          [-round(overflow), 0],
        ],
        period: 2 * travel + 2 * SCROLL_DWELL_MS,
        dwell: SCROLL_DWELL_MS,
        easing: "linear",
        children: [{ ...line, x: round(x - width / 2), textAnchor: "start" }],
      },
    ];
  });
}

/**
 * A label beneath a part: up to two lines, fitted to the key's width, centred on a height.
 *
 * @param label - The label, if any.
 * @param cy - Where the label's block is centred, from the top.
 * @param maxLines - The most lines it may take.
 * @param below - The height the label's block must start under, so it stays clear of what is above it.
 * @returns The label's `text` node, or nothing.
 */
function labelBlock(label: string | undefined, cy: number, maxLines: number, below = 0): readonly Node[] {
  if (label === undefined || label === "") return [];
  const fitted = fitText(label, { width: keyTextWidth(), height: LABEL_SIZE.max * (1 + (maxLines - 1) * LINE_HEIGHT), maxLines, maxSize: LABEL_SIZE.max, minSize: LABEL_SIZE.min });
  const height = fitted.fontSize * (1 + (fitted.lines.length - 1) * LINE_HEIGHT);
  return textBlock(fitted, keySize() / 2, Math.max(cy, below + height / 2), WHITE);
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
  const cx = keySize() / 2;
  const labelLines = Math.min(2, props.label === undefined ? 1 : breakLines(props.label));
  const fit = labelLines === 2 ? "twoLines" : "oneLine";
  const cy = keySize() / 2 - keySize() * RING_LIFT[fit];
  const radius = keySize() * RING_RADIUS[fit];
  const stroke = keySize() * RING_STROKE;
  const innerWidth = (2 * radius - stroke) * 0.8;
  const ringBottom = cy + radius + stroke / 2;
  const labelCentre = Math.min(ringBottom + keySize() * 0.1, ringBottom + (keySize() - ringBottom) / 2);
  const ring: Node = {
    type: "g",
    opacity: round(RING_REST_OPACITY + (1 - RING_REST_OPACITY) * glow),
    children: [
      { type: "circle", cx: round(cx), cy: round(cy), r: round(radius), stroke: props.color, strokeWidth: round(stroke), fill: "none" },
      ...textBlock(fitText(props.text, { width: innerWidth, height: innerWidth, maxLines: 1, maxSize: keySize() * 0.32, minSize: KEY_TEXT_MIN }), cx, cy, WHITE),
      ...labelBlock(props.label, labelCentre, labelLines, ringBottom),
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
  const side = keySize() * (labelled ? 0.44 : 0.5);
  const cx = keySize() / 2;
  const cy = labelled ? keySize() * 0.43 : keySize() / 2;
  const scale = side / ICON_CANVAS;
  const mark: readonly Node[] =
    props.mark === undefined || props.mark === ""
      ? []
      : textBlock({ lines: [cutLine(props.mark, { width: keyTextWidth(), fontSize: KEY_TEXT_COMFORTABLE })], fontSize: KEY_TEXT_COMFORTABLE }, cx, keySize() * 0.1, WHITE);
  return {
    type: "g",
    children: [
      ...halo(props.color, glow, cx, cy),
      { type: "g", transform: `translate(${String(round(cx - side / 2))} ${String(round(cy - side / 2))}) scale(${String(round(scale))})`, children: iconShapes(props.name, props.color) },
      ...mark,
      ...labelBlock(props.label, keySize() * 0.86, 1),
    ],
  };
}

/**
 * Words fitted to the key, with an optional label beneath. Without `scroll`,
 * wrapped at whitespace and at each `\n` onto at most `maxLines` lines (three
 * unless told fewer), sized to the largest font that fits (capped by
 * `size`), and cut with `…` when even the smallest does not. With `scroll`,
 * kept on one line that slides when it does not fit. White unless a colour
 * is given; a glow above 0 lights a halo in that colour.
 *
 * @example
 * ```tsx
 * <Words text="Renew passport application" />
 * <Words text="10:40" label="Mon 2 Nov" size="large" />
 * <Words text="Weekly planning with the whole team" maxLines={2} />
 * <Words text="Weekly planning with the whole team" scroll />
 * ```
 *
 * @param props - The text, colour, label, glow and size, with `maxLines`
 * and optional `scroll` (see its member documentation). `size` caps the
 * font at 56, 32 or 20 device pixels
 * for `"large"`, `"normal"` and `"small"`, and is `"normal"` when left out.
 * `glow` is clamped to 0 through 1 and defaults to 0.
 * When `scroll` is absent or false, the minimum size is 18 device
 * pixels for each, and `maxLines` limits the text to 1, 2 or 3 lines (default
 * 3). A `\n` begins a line that counts toward this limit; whitespace after
 * the final word adds none, so `"Foo\n"` occupies one line. Wrapping splits
 * authored lines at whitespace, including non-breaking and ideographic
 * spaces, and rejoins words with one ordinary space, dropping surrounding
 * whitespace. Text that still needs more than `maxLines` at the minimum
 * size is cut to that limit, with `…` ending the final line.
 * The label keeps its usual fitting in either mode.
 * @returns The words, for a key.
 * @throws RangeError when `maxLines` is not 1, 2 or 3, or when `scroll` is
 * true with a `maxLines` of 2 or 3.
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
  /**
   * Scroll `text` instead of cutting it: it takes one line, shrinking no
   * smaller than 32, 20 or 18 device pixels for `"large"`, `"normal"` or
   * `"small"`. If it still does not fit, it slides from its start to its end
   * and back at 2.5 font sizes a second, with travel rounded up to the beat
   * and a 1.5-second dwell at each end. `docs/research/text-fit.md` §4.2
   * explains these font floors and timing values. Text that fits stands
   * still. Motion is phased from the deck clock's zero, not from when the text first appears, so new text
   * picks up its cycle where the clock is and may first show mid-travel.
   * The label is fitted as usual. `maxLines` must be 1 or left out; 2 or 3 throws a
   * `RangeError`. Runs of space, tab, line feed (`\n`), vertical tab (`\v`),
   * form feed (`\f`) and carriage return (`\r`) collapse to single spaces;
   * those characters are dropped at the edges. Other Unicode spaces stay
   * in the drawn text. {@link TreeProjection.texts} reports the collapsed
   * line with any whitespace left at its ends, such as a non-breaking
   * space, trimmed. When it slides, {@link TreeProjection.moves} reports its
   * period and 1500 ms dwell. Left out or false, text wraps and is cut with `…`.
   */
  readonly scroll?: boolean | undefined;
}): Node {
  const given: unknown = props.maxLines;
  const maxLines =
    given === undefined ? (props.scroll === true ? 1 : 3) : given;
  if (maxLines !== 1 && maxLines !== 2 && maxLines !== 3) {
    const shown =
      typeof maxLines === "string"
        ? JSON.stringify(maxLines)
        : typeof maxLines === "number" ||
            typeof maxLines === "boolean" ||
            maxLines === null
          ? String(maxLines)
          : `a ${typeof maxLines}`;
    throw new RangeError(`Words takes maxLines of 1, 2 or 3; got ${shown}.`);
  }
  if (props.scroll === true && maxLines !== 1) {
    throw new RangeError("Words with scroll takes at most one line; maxLines must be 1 or left out.");
  }
  const color = props.color ?? WHITE;
  const glow = clampGlow(props.glow ?? 0);
  const labelled = props.label !== undefined && props.label !== "";
  const sizes = WORD_SIZES[props.size ?? "normal"];
  const height = keySize() * (labelled ? 0.66 : 0.84);
  const cy = labelled ? keySize() * 0.42 : keySize() / 2;
  const text = props.scroll === true ? scrollingText(props.text) : props.text;
  const fitted =
    props.scroll === true
      ? {
          lines: [text],
          fontSize: lineSize(
            text,
            keyTextWidth(),
            sizes.max,
            WORD_SCROLL_SIZES[props.size ?? "normal"],
          ),
        }
      : fitText(props.text, {
          width: keyTextWidth(),
          height,
          maxLines,
          maxSize: sizes.max,
          minSize: sizes.min,
        });
  const words =
    props.scroll === true
      ? scrollingLines(fitted, keyTextWidth(), keySize() / 2, cy, color)
      : textBlock(fitted, keySize() / 2, cy, color);
  return {
    type: "g",
    children: [
      ...halo(color, glow, keySize() / 2, keySize() / 2),
      ...words,
      ...labelBlock(props.label, keySize() * 0.86, 1),
    ],
  };
}

/**
 * A strip slice's lines of text, fitted or scrolled, with an optional
 * tint behind them and a bar beneath, 0 to 1. White unless a colour is
 * given; the bar is in the colour, else the tint, else white.
 *
 * @example
 * ```tsx
 * <Lines lines={["desk", "bright 80"]} tint="#ffe4ce" />
 * <Lines lines={["Living Room HomePod Mini"]} scroll />
 * ```
 *
 * @param props - The lines, top to bottom, empty strings dropped. Without
 * `scroll`, they are shrunk together to fit the slice, from at most 40
 * device pixels for one line or 30 for more, down to 12, and then cut with
 * `…`; the block's height can require a smaller size. Their colour, white
 * when left out; a tint drawn faintly behind them, none when left out; a bar beneath, a share
 * from 0 to 1, clamped, and no bar when left out; and whether lines too
 * wide for the slice scroll; left out or false, they are cut with `…`.
 * @returns The lines, for a strip slice.
 *
 * @public
 */
export function Lines(props: {
  readonly lines: readonly string[];
  readonly color?: Color | undefined;
  readonly tint?: Color | undefined;
  readonly bar?: number | undefined;
  /**
   * Scroll lines too wide for the slice instead of cutting them. The lines
   * shrink together no smaller than 20 device pixels for width (the block's
   * height can require a smaller size). Each line still too wide slides
   * from its start to its end and back at 2.5 font sizes a second, with
   * travel rounded up to the beat and a 1.5-second dwell at each end.
   * `docs/research/text-fit.md` §4.2 explains this width floor and timing.
   * Fitting lines stand still. Motion is phased from the deck clock's zero,
   * not from when the line first appears, so a new line picks up its cycle
   * where the clock is and may first show mid-travel. Runs of space, tab,
   * line feed (`\n`), vertical tab (`\v`), form feed (`\f`) and carriage return
   * (`\r`) collapse to single spaces within each line; those characters
   * are dropped at the edges. Other Unicode spaces stay in the drawn text.
   * {@link TreeProjection.texts} reports each collapsed line with any
   * whitespace left at its ends, such as a non-breaking space, trimmed.
   * {@link TreeProjection.moves} reports the period and dwell of the first
   * sliding line only. Left out or false, overlong lines are cut with `…`.
   */
  readonly scroll?: boolean | undefined;
}): Node {
  const { width, height } = sliceSize();
  const color = props.color ?? WHITE;
  const scroll = props.scroll === true;
  // A whitespace-only row still occupies its place after its scrolling text collapses.
  const rows = props.lines.filter((line) => line !== "");
  const lines = scroll ? rows.map(scrollingText) : rows;
  const barred = props.bar !== undefined;
  const textHeight = height * (barred ? 0.64 : 0.8);
  const textWidth = width * 0.88;
  const byHeight =
    textHeight / (1 + Math.max(0, lines.length - 1) * LINE_HEIGHT);
  const maxSize = Math.min(lines.length <= 1 ? 40 : 30, byHeight);
  const minSize = scroll ? SLICE_SCROLL_SIZE : 12;
  const fontSize = Math.min(...lines.map((line) => lineSize(line, textWidth, maxSize, minSize)), Math.floor(maxSize));
  const fitted: FittedText = {
    lines: scroll ? lines : lines.map((line) => cutLine(line, { width: textWidth, fontSize })),
    fontSize,
  };
  const tint: readonly Node[] =
    props.tint === undefined
      ? []
      : [
          {
            type: "rect",
            width,
            height,
            fill: props.tint,
            opacity: TINT_OPACITY,
          },
        ];
  const bar: readonly Node[] =
    props.bar === undefined
      ? []
      : [
          {
            type: "rect",
            x: 16,
            y: 84,
            width: 168,
            height: 6,
            rx: 3,
            fill: TRACK,
          },
          {
            type: "rect",
            x: 16,
            y: 84,
            width: round(168 * Math.min(1, Math.max(0, props.bar))),
            height: 6,
            rx: 3,
            fill: props.color ?? props.tint ?? WHITE,
          },
        ];
  const cy = barred ? height * 0.4 : height / 2;
  const words = scroll ? scrollingLines(fitted, textWidth, width / 2, cy, color) : separateLines(fitted, width / 2, cy, color);
  return { type: "g", children: [...tint, ...words, ...bar] };
}

/**
 * Motion around children: an `animate` node (see {@link AnimateNode}).
 * Its `start` is snapped to the beat here, unless it is `exact(...)`, so the
 * node holds the moment it really starts. What was not given is left off.
 *
 * @example
 * ```tsx
 * <Animate translate={[[0, 0], [0, 100]]} start={leaves} duration={300} easing="in">...</Animate>
 * <Animate translate={[[0, 0], [-80, 0]]} period={8000} dwell={1500}>...</Animate>
 * ```
 *
 * @param props - What moves, when, how, how long a periodic one holds each
 * end, and the children.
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
