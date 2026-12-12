/**
 * The projection of a tree: what a reader can predict from a deck's code
 * without predicting every coordinate, so a test can compare what controls
 * show without comparing coordinates. A deck's test asserts a picture of its
 * own through it, and the eval's runner compares keys through it.
 *
 * A tree is too detailed to predict field by field, so a control's finished
 * tree is reduced to five things:
 *
 * - **texts**: the words shown, in order (./texts.ts);
 * - **color**: the main colour, the first colour paint in document order
 *   that is not black (the background), looking at each node's
 *   `stopColor`, then `fill`, then `stroke`;
 * - **glow**: the halo's opacity, times the opacity of each element above
 *   it, so a dimmed key glows less; 0 when nothing is filled with a radial
 *   gradient. This is how the parts draw `glow`, so `glow={0.8}` reads 0.8;
 * - **textOpacity**: the opacity the picture's first words are drawn at: the
 *   first `text` element with words, at its own opacity times each
 *   element's above it, so `dim(tree, 0.5)` and a group at 0.5 around the
 *   words both read 0.5; `undefined` when there are no words;
 * - **moves**: the first `animate` node in document order, outermost
 *   first, by its timing as declared, or `undefined` when nothing animates.
 */
import { isBlack, isColor, PAINT_ATTRIBUTES } from "./restyle.js";
import { textsOf } from "./texts.js";
import type { Color, Node } from "./tree.js";

/**
 * How a tree's first animation is timed, as declared.
 *
 * @public
 */
export interface TreeMotion {
  /** A periodic animation's period, in milliseconds. */
  readonly period?: number;
  /**
   * How long a periodic animation dwells at each end, in milliseconds,
   * exactly as declared: a negative or overlong value reads as written,
   * and {@link AnimateNode.dwell} says how the animation counts it. Also
   * reported for a one-shot, where the animation ignores it. Absent when
   * the animation declares none.
   */
  readonly dwell?: number;
  /** When it starts, on the beat. */
  readonly start?: Date;
  /** A one-shot animation's length, in milliseconds. */
  readonly duration?: number;
}

/**
 * A control's finished tree reduced to its words, main colour, glow, the
 * opacity its first words are drawn at, and motion: what a deck's test can
 * state from the deck's code, so it compares what controls show without
 * comparing coordinates.
 *
 * @public
 */
export interface TreeProjection {
  /** The words shown, in drawing order; empty for a blank control. */
  readonly texts: readonly string[];
  /** The first colour paint that is not black, or `undefined` for a tree with none. */
  readonly color: Color | undefined;
  /** The halo's opacity under its ancestors' opacities, rounded to hundredths; 0 without a halo. */
  readonly glow: number;
  /**
   * The opacity the picture's first words are drawn at, from 0 (invisible)
   * to 1 (full strength), rounded to hundredths: the first `text` element in
   * drawing order with words, at its own opacity times that of every
   * element above it; a `tspan`'s opacity inside it is not counted. So
   * {@link dim | dim(tree, 0.35)} and a group at 0.35 around the words both
   * read 0.35, and a `Ring` at a `glow` of 0 reads 0.45, since the ring and
   * its text are drawn at that opacity when dim. `undefined` for a picture with no words, however dimly it is
   * drawn, and for a blank control. Only static opacity is counted: an
   * animated opacity, such as a breathing part's, is left out, and the
   * timing of the tree's first animation is in {@link TreeProjection.moves}.
   */
  readonly textOpacity: number | undefined;
  /** How the first animation in drawing order is timed, outermost first, or `undefined` when nothing animates. */
  readonly moves: TreeMotion | undefined;
}

/**
 * Every node of a tree in document order, each with the product of its
 * ancestors' and its own static opacity.
 *
 * @param tree - The tree.
 * @returns The nodes, depth first.
 */
function nodesOf(tree: Node): readonly { readonly node: Node; readonly opacity: number }[] {
  const out: { node: Node; opacity: number }[] = [];
  const walk = (node: Node, above: number): void => {
    const own = node.type !== "animate" && "opacity" in node && typeof node.opacity === "number" ? node.opacity : 1;
    out.push({ node, opacity: above * own });
    for (const child of node.children ?? []) if (typeof child !== "string") walk(child, above * own);
  };
  walk(tree, 1);
  return out;
}

/**
 * Reduce a control's finished tree to its words, main colour, glow, the
 * opacity its first words are drawn at, and motion, so two trees can be
 * compared without comparing coordinates. A deck's test passes it a
 * control's {@link ShownControl.shows | shows} to assert a picture the parts
 * do not draw.
 *
 * @example
 * ```ts
 * projectTree(Ring({ color: "#5e5ce6", text: "20:00", label: "focus", glow: 1 }));
 * // { texts: ["20:00", "focus"], color: "#5e5ce6", glow: 1, textOpacity: 1, moves: undefined }
 *
 * // In a deck's test, started with `startDeck` from `@liquideck/testing`:
 * const live = await startDeck(deck, { at: "2026-11-02T10:40" });
 * expect(projectTree(live.key(0, 1).shows)).toMatchObject({ texts: ["0", "today"], textOpacity: 0.35 });
 * ```
 *
 * @param tree - The finished tree, or `null` for a blank control.
 * @returns Its texts, main colour, glow, the opacity its first words are
 * drawn at (`undefined` when it has no words), and motion.
 *
 * @public
 */
export function projectTree(tree: Node | null): TreeProjection {
  if (tree === null) return { texts: [], color: undefined, glow: 0, textOpacity: undefined, moves: undefined };
  const nodes = nodesOf(tree);
  let color: Color | undefined;
  for (const { node } of nodes) {
    for (const attribute of PAINT_ATTRIBUTES) {
      const paint = (node as Readonly<Record<string, unknown>>)[attribute];
      if (color === undefined && isColor(paint) && !isBlack(paint)) color = paint;
    }
  }
  const radial = new Set(nodes.flatMap(({ node }) => (node.type === "radialGradient" ? [`url(#${node.id})`] : [])));
  const lit = nodes.find(({ node }) => node.type !== "animate" && "fill" in node && typeof node.fill === "string" && radial.has(node.fill));
  const words = nodes.find(({ node }) => node.type === "text" && textsOf(node).length > 0);
  const animation = nodes.find(({ node }) => node.type === "animate")?.node;
  let moves: TreeMotion | undefined;
  if (animation?.type === "animate") {
    moves = {
      ...(animation.period === undefined ? {} : { period: animation.period }),
      ...(animation.dwell === undefined ? {} : { dwell: animation.dwell }),
      ...(animation.start === undefined ? {} : { start: animation.start }),
      ...(animation.duration === undefined ? {} : { duration: animation.duration }),
    };
  }
  return {
    texts: textsOf(tree),
    color,
    glow: lit === undefined ? 0 : Math.round(lit.opacity * 100) / 100,
    textOpacity: words === undefined ? undefined : Math.round(words.opacity * 100) / 100,
    moves,
  };
}
