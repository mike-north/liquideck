/**
 * What a control draws: a tree of nodes from a curated subset of SVG, plus
 * one framework node, `animate`, that the root evaluates against the clock.
 *
 * A key draws into a 144 × 144 box, a dial's strip slice into 200 × 100, and
 * the strip layer into 1200 × 100, which the runtime cuts into the six
 * slices. The subset is what a deck needs and the Stream Deck app's
 * rasteriser draws: shapes, text, groups, gradients, transforms, opacity and
 * clip paths. There is no canvas escape hatch.
 *
 * JSX compiles to these plain nodes. A component is a pure function from
 * props to a node. Children, when present, are a flat array; a node without
 * children omits that property. Attributes that were not given are absent,
 * so finished trees can be compared by value without reconciling instances.
 *
 * This module is a leaf: it imports nothing, so every other drawing module may
 * depend on it.
 */

/**
 * A colour as CSS hex: `#rgb` or `#rrggbb`, either with an alpha digit or
 * pair. `recolor`, `recolorWhite` and `recolorWhiteText` recognise black and white only at full
 * alpha (`#000`, `#000f`, `#000000`, `#000000ff`, and the same for white),
 * in any case. The type does not check what follows the `#`: any other
 * string reaches the SVG attribute, XML-escaped, as written.
 *
 * @public
 */
export type Color = `#${string}`;

/**
 * A fill or stroke: a colour, nothing, or a gradient defined in the same tree.
 *
 * @public
 */
export type Paint = Color | "none" | `url(#${string})`;

/**
 * The attributes every drawn element takes: paint, opacity, a static
 * transform and a clip. Lengths are in device pixels, as in the box the
 * element is drawn into.
 *
 * @public
 */
export interface Presentation {
  /** What fills the element's inside: a colour, `"none"`, or a gradient by its `url(#id)`. Left out, SVG's default, black. */
  readonly fill?: Paint;
  /** What draws the element's outline, as `fill` takes it. Left out, no outline. */
  readonly stroke?: Paint;
  /** The outline's width, in device pixels. Left out, 1. */
  readonly strokeWidth?: number;
  /** How the ends of an open outline are drawn. Left out, `"butt"`. */
  readonly strokeLinecap?: "butt" | "round" | "square";
  /** The outline's dashes and gaps, alternating, in device pixels, as SVG writes them: `"4 2"`. Left out, a solid line. */
  readonly strokeDasharray?: string;
  /** How opaque the element and its children are, from 0 (invisible) to 1. Left out, 1. */
  readonly opacity?: number;
  /** An SVG transform list, such as `rotate(30 72 72)`. Motion is not written here: see {@link AnimateNode}. */
  readonly transform?: string;
  /** A `clipPath` element in the same tree, by its `url(#id)`: only what lies inside it is drawn. */
  readonly clipPath?: `url(#${string})`;
}

/**
 * The SVG elements a deck may draw, by tag, with the attributes each takes.
 * Coordinates and lengths are in device pixels from the top-left of the box
 * drawn into (144 × 144 for a key).
 *
 * @public
 */
export interface Intrinsics {
  /** A group: its presentation applies to every child. */
  readonly g: Presentation;
  /** A rectangle from its top-left `x`, `y` (0 when left out), with corners rounded by `rx` when given. */
  readonly rect: Presentation & { readonly x?: number; readonly y?: number; readonly width: number; readonly height: number; readonly rx?: number };
  /** A circle about its centre `cx`, `cy`. */
  readonly circle: Presentation & { readonly cx: number; readonly cy: number; readonly r: number };
  /** An ellipse about its centre `cx`, `cy`, with radii `rx` across and `ry` down. */
  readonly ellipse: Presentation & { readonly cx: number; readonly cy: number; readonly rx: number; readonly ry: number };
  /** A straight line from `x1`, `y1` to `x2`, `y2`; it shows only with a `stroke`. */
  readonly line: Presentation & { readonly x1: number; readonly y1: number; readonly x2: number; readonly y2: number };
  /** A path, by SVG path data: `"M0 0L10 10"`. */
  readonly path: Presentation & { readonly d: string };
  /** A closed shape through points, as SVG writes them: `"0,0 10,0 5,8"`. */
  readonly polygon: Presentation & { readonly points: string };
  /**
   * A line of text. `x`, `y` is where its baseline starts, or centres or
   * ends by `textAnchor`; its children are the words, and `tspan`s.
   * `fontSize` is in device pixels; the deck's font stack is always used.
   */
  readonly text: Presentation & {
    readonly x: number;
    readonly y: number;
    readonly fontSize?: number;
    readonly fontWeight?: "normal" | "bold";
    readonly textAnchor?: "start" | "middle" | "end";
  };
  /** A run of text inside a `text`, moved to `x` or down by `dy` when given. */
  readonly tspan: Presentation & { readonly x?: number; readonly dy?: number; readonly fontSize?: number };
  /**
   * Definitions drawn only where referenced: gradients and clip paths, by
   * their `id`. It takes no attributes; `object` is the type that adds none
   * to the node it is part of.
   */
  readonly defs: object;
  /** A gradient along the line from `x1`, `y1` to `x2`, `y2`, as fractions of the element it paints (left to right when left out). */
  readonly linearGradient: { readonly id: string; readonly x1?: number; readonly y1?: number; readonly x2?: number; readonly y2?: number };
  /** A gradient out from `cx`, `cy` to radius `r`, as fractions of the element it paints (from the centre to the edge when left out). */
  readonly radialGradient: { readonly id: string; readonly cx?: number; readonly cy?: number; readonly r?: number };
  /** One colour of a gradient, at `offset` from 0 (its start) to 1 (its end), with `stopOpacity` from 0 to 1 (1 when left out). */
  readonly stop: { readonly offset: number; readonly stopColor: Color; readonly stopOpacity?: number };
  /** A clip path, by its `id`; its children are the shape an element's `clipPath` keeps. */
  readonly clipPath: { readonly id: string };
}

/**
 * How an animation moves between its two ends. `linear` moves at a
 * constant speed and is the default. `in` starts slow, `out` ends slow, and
 * `in-out` does both, each on a cubic curve. `sine` is a gentler in-out
 * along a half cosine, as `Breathe` uses.
 *
 * @public
 */
export type Easing = "linear" | "in" | "out" | "in-out" | "sine";

/**
 * Motion, declared: what moves (a rotation, translation, scale or opacity
 * between two ends), when it starts and for how long or how often, how long
 * a periodic one holds each end, and how it eases. The root evaluates it each frame with one `now`, so every
 * animation on the deck is in phase with the clock, not with when its key
 * was first drawn.
 *
 * Give `period` for a periodic animation or `duration` for a one-shot;
 * given both, `period` wins; given neither, the node holds its first end.
 *
 * `start` snaps to the beat unless it is `exact(...)`. Left out, a periodic
 * animation runs from the clock's zero, so two keys breathing at one period
 * breathe together; a one-shot animation with no start never starts.
 *
 * @public
 */
export interface AnimateNode {
  /** Tells an animation from an element. */
  readonly type: "animate";
  /**
   * When it starts, snapped to the beat unless made with `exact(...)`. Left
   * out, a periodic animation runs from the clock's zero and a one-shot
   * animation never starts.
   */
  readonly start?: Date | undefined;
  /** A one-shot animation's length, in milliseconds, after which it holds its second end. */
  readonly duration?: number | undefined;
  /** A periodic animation's period, in milliseconds: there and back once a period. */
  readonly period?: number | undefined;
  /**
   * How long a periodic animation holds each end, in milliseconds within
   * its period: first end, travel to the second, second end, travel back.
   * This animation holds each end without moving during its dwell, so a
   * control with no other motion needs no new images then; `easing` shapes
   * each travel, which takes `(period - 2 * dwell) / 2`.
   * Left out, zero, negative or non-finite, it counts as 0. A finite value
   * at least half the period counts as half: it holds the first end for
   * half the period and the second for the other half, jumping between
   * them without travel. Ignored without a positive
   * `period`, including on a one-shot animation.
   */
  readonly dwell?: number | undefined;
  /** How it moves between its ends. Left out, `"linear"`. */
  readonly easing?: Easing | undefined;
  /** From one angle to another, in degrees clockwise, about the centre of the box drawn into. */
  readonly rotate?: readonly [number, number] | undefined;
  /** From one offset to another, each `[x, y]` in device pixels: `[[0, 0], [0, 100]]` slides down 100. */
  readonly translate?: readonly [readonly [number, number], readonly [number, number]] | undefined;
  /** From one size factor to another, 1 as drawn, about the centre of the box drawn into. */
  readonly scale?: readonly [number, number] | undefined;
  /** From one opacity to another, each from 0 (invisible) to 1. */
  readonly opacity?: readonly [number, number] | undefined;
  /** The nodes that move. */
  readonly children?: readonly Child[];
}

/**
 * One SVG element of the subset, as a node: its tag, its attributes and its children.
 *
 * @public
 */
export type ElementNode = { [Tag in keyof Intrinsics]: { readonly type: Tag; readonly children?: readonly Child[] } & Intrinsics[Tag] }[keyof Intrinsics];

/**
 * One drawn node: an SVG element of the subset, or an animation around nodes.
 *
 * @public
 */
export type Node = ElementNode | AnimateNode;

/**
 * What a node holds: nodes, and text inside `text` and `tspan`.
 *
 * @public
 */
export type Child = Node | string;

/**
 * What may be written as children: as {@link Child}, plus the nothing a
 * condition yields, nested freely. The builder flattens it.
 *
 * @public
 */
export type Children = Child | null | undefined | false | readonly Children[];

/**
 * Flatten what was written as children into the array a node holds: nested
 * arrays spread in order, and `null`, `undefined` and `false` dropped.
 *
 * @param children - Children as written.
 * @returns The children in order, flat.
 */
export function flattenChildren(children: Children): readonly Child[] {
  const out: Child[] = [];
  const walk = (each: Children): void => {
    if (each === null || each === undefined || each === false) return;
    if (Array.isArray(each)) {
      for (const inner of each as readonly Children[]) walk(inner);
      return;
    }
    out.push(each as Child);
  };
  walk(children);
  return out;
}
