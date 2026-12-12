/**
 * Tree transforms for the deck's style: a finished tree in another colour,
 * its white (or only its white text) in another colour, or dimmed.
 *
 * The style applies to the tree a control finished drawing, never to its
 * props, so it needs only the paint conventions the parts follow (./parts.ts):
 * colour lives in `fill`, `stroke` and gradient `stopColor`, black is the
 * background and never a part's colour, and `none` and `url(#...)` paint
 * through other nodes. Each transform is pure and returns a new tree.
 */
import type { Child, Color, Node, Paint } from "./tree.js";

/**
 * The attributes that carry paint, in the order projection looks for a
 * node's main colour. Recolouring visits all three.
 *
 * @internal
 */
export const PAINT_ATTRIBUTES = ["stopColor", "fill", "stroke"] as const;

/**
 * Whether a paint is a colour: not `none`, not a gradient reference.
 *
 * @param paint - A paint attribute's value.
 * @returns True for a hex colour.
 * @internal
 */
export function isColor(paint: unknown): paint is Color {
  return typeof paint === "string" && paint.startsWith("#");
}

/**
 * Whether a colour is black, written short or long, with or without a full alpha.
 *
 * @param color - A hex colour.
 * @returns True for black.
 */
export function isBlack(color: Color): boolean {
  return ["#000", "#000000", "#000f", "#000000ff"].includes(color.toLowerCase());
}

/**
 * Whether a colour is white, written short or long, with or without a full alpha.
 *
 * @param color - A hex colour.
 * @returns True for white.
 */
function isWhite(color: Color): boolean {
  return ["#fff", "#ffffff", "#ffff", "#ffffffff"].includes(color.toLowerCase());
}

/** The tags that carry text: a `text` node and the `tspan`s inside it. */
const TEXT_TAGS: ReadonlySet<Node["type"]> = new Set(["text", "tspan"]);

/**
 * A tree with every colour paint for which `replace` gives a new colour replaced by it.
 *
 * @param tree - The finished tree.
 * @param replace - The new colour for a paint, or `undefined` to keep it.
 * @param where - Which nodes are repainted; every node when omitted. The walk reaches every descendant either way.
 * @returns The new tree.
 */
function repaint(tree: Node, replace: (color: Color) => Color | undefined, where: (node: Node) => boolean = () => true): Node {
  const node: Record<string, unknown> = { ...tree };
  const repainted = where(tree);
  for (const attribute of PAINT_ATTRIBUTES) {
    const paint: unknown = node[attribute];
    if (repainted && isColor(paint)) {
      const next = replace(paint);
      if (next !== undefined) node[attribute] = next satisfies Paint;
    }
  }
  if (tree.children !== undefined) node["children"] = tree.children.map((child: Child) => (typeof child === "string" ? child : repaint(child, replace, where)));
  return node as unknown as Node;
}

/**
 * A finished tree in another colour: every colour paint but black becomes
 * `color`; `none` and gradient references stay, and the gradients' stops
 * are recoloured with the rest.
 *
 * @example
 * ```ts
 * recolor(Words({ text: "19:15", label: "Mon 2 Nov", size: "large" }), "#a00000");
 * ```
 *
 * @param tree - The finished tree.
 * @param color - The colour to paint it in.
 * @returns The recoloured tree.
 *
 * @public
 */
export function recolor(tree: Node, color: Color): Node {
  return repaint(tree, (paint) => (isBlack(paint) ? undefined : color));
}

/**
 * A finished tree with its white paint in another colour: white text and
 * shapes become `color`, every other colour stays.
 *
 * @param tree - The finished tree.
 * @param color - The colour white becomes.
 * @returns The restyled tree.
 *
 * @public
 */
export function recolorWhite(tree: Node, color: Color): Node {
  return repaint(tree, (paint) => (isWhite(paint) ? color : undefined));
}

/**
 * A finished tree with its white text in another colour: white paint set on
 * a `text` or `tspan` itself becomes `color`. Shapes keep their paint, white
 * or not, and so does text in any other colour, so a style can warm a key's
 * text and keep the white of its shapes (an icon, a ring, a bar). Text that
 * takes its white from an enclosing `g` keeps it, and so does the `g`; the
 * parts set their text's colour on the `text` node, so every part's white
 * text changes. White is `#fff`, `#ffffff`, `#ffff` or `#ffffffff` in any
 * case; a translucent or near white keeps its paint, as does gradient-filled
 * text. It is the text-only counterpart of {@link recolorWhite}, which
 * repaints white shapes too; to give shapes their own colour as well, apply
 * this first and `recolorWhite` after, since `recolorWhite` also takes any
 * white text still left.
 *
 * @example
 * ```ts
 * recolorWhiteText(Words({ text: "Standup", label: "10:30" }), "#ffd9a0");
 * ```
 *
 * @param tree - The finished tree.
 * @param color - The colour white text becomes.
 * @returns A new tree with the white text repainted; `tree` itself is left as it was.
 *
 * @public
 */
export function recolorWhiteText(tree: Node, color: Color): Node {
  return repaint(tree, (paint) => (isWhite(paint) ? color : undefined), (node) => TEXT_TAGS.has(node.type));
}

/**
 * A finished tree at a share of its opacity: its root's opacity multiplied
 * by `factor`. An `animate` root, which has no static opacity, is wrapped in
 * a `g` at `factor`.
 *
 * @example
 * ```ts
 * dim(Icon({ name: "bulb", color: "#ffe4ce", glow: 0.8, label: "desk" }), 0.5);
 * ```
 *
 * @param tree - The finished tree.
 * @param factor - The share of its opacity to keep, 0–1.
 * @returns The dimmed tree.
 *
 * @public
 */
export function dim(tree: Node, factor: number): Node {
  if (!OPAQUE_TAGS.has(tree.type)) return { type: "g", opacity: factor, children: [tree] };
  const opacity = Math.round(("opacity" in tree && typeof tree.opacity === "number" ? tree.opacity : 1) * factor * 1000) / 1000;
  return { ...tree, opacity } as Node;
}

/** The tags that take an opacity; an `animate` node and the gradient and clip definitions do not. */
const OPAQUE_TAGS: ReadonlySet<Node["type"]> = new Set(["g", "rect", "circle", "ellipse", "line", "path", "polygon", "text", "tspan"]);
