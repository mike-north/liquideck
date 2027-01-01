/**
 * The serializer: a finished tree written as the SVG document a key or a
 * strip slice shows, and that document as the data URL the Stream Deck app
 * takes.
 *
 * Each element of the subset is written as itself, its camel-cased
 * attributes in SVG's kebab case (`strokeWidth` as `stroke-width`). Every
 * `text` is given the deck's font stack. Nothing is written with
 * `dominant-baseline`, which the Stream Deck app may ignore: parts centre
 * text by offsetting its baseline instead (./parts.ts). An `animate` node is
 * evaluated at the moment asked for (./motion.ts) and written as a `g` with
 * the transform and opacity it has then; without a moment, at its first end.
 *
 * The image is black behind the tree. The serializer is pure: the same tree,
 * size and moment always give the same string.
 */
import { progressAt } from "./motion.js";
import { DEFAULT_GEOMETRY, type Geometry } from "./parts.js";
import type { AnimateNode, Child, Node } from "./tree.js";

/** The image's background. */
const BACKGROUND = "#000000";

/** Typefaces for text, in order of preference, ending in a generic family the app always has. */
const FONT_FAMILY = "Helvetica, Arial, sans-serif";

/** A box drawn into, in pixels: what an animation rotates and scales about the centre of. */
interface Box {
  readonly width: number;
  readonly height: number;
}

/**
 * Escape text for SVG character data and attribute values.
 *
 * @param text - Any text.
 * @returns The text with every XML-significant character escaped.
 */
function escapeXml(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&apos;");
}

/**
 * A number as an attribute writes it: at most three decimals.
 *
 * @param value - Any number.
 * @returns Its text.
 */
function num(value: number): string {
  return String(Math.round(value * 1000) / 1000);
}

/** Attribute names in SVG's spelling and their values in serialization order. */
type SvgAttributes = readonly (readonly [name: string, value: unknown])[];

/**
 * Write attributes, skipping any not given.
 *
 * @param attributes - Attribute names in SVG's spelling, and their values.
 * @returns The attributes, each preceded by a space.
 */
function attributesOf(attributes: SvgAttributes): string {
  let out = "";
  for (const [name, value] of attributes) {
    if (typeof value === "number") out += ` ${name}="${num(value)}"`;
    else if (typeof value === "string") out += ` ${name}="${escapeXml(value)}"`;
  }
  return out;
}

/**
 * An animation as the `g` it is at a moment: its translation, rotation and
 * scale (about the box's centre) as a transform, and its opacity.
 *
 * @param node - The `animate` node.
 * @param box - The box drawn into.
 * @param now - The moment, or `undefined` for its first end.
 * @returns The `g`'s attribute values, before SVG formatting.
 */
function poseOf(node: AnimateNode, box: Box, now: Date | undefined): SvgAttributes {
  const t = now === undefined ? 0 : progressAt(node, now).at;
  const between = (from: number, to: number) => from + (to - from) * t;
  const cx = box.width / 2;
  const cy = box.height / 2;
  const transforms: string[] = [];
  if (node.translate !== undefined) {
    const [[x0, y0], [x1, y1]] = node.translate;
    transforms.push(`translate(${num(between(x0, x1))} ${num(between(y0, y1))})`);
  }
  if (node.rotate !== undefined) transforms.push(`rotate(${num(between(node.rotate[0], node.rotate[1]))} ${num(cx)} ${num(cy)})`);
  if (node.scale !== undefined) {
    transforms.push(`translate(${num(cx)} ${num(cy)}) scale(${num(between(node.scale[0], node.scale[1]))}) translate(${num(-cx)} ${num(-cy)})`);
  }
  const opacity = node.opacity === undefined ? undefined : between(node.opacity[0], node.opacity[1]);
  return [
    ["transform", transforms.length === 0 ? undefined : transforms.join(" ")],
    ["opacity", opacity],
  ];
}

/**
 * An SVG element self-closes when its children write no markup. The tag is
 * read where it is written, so a closing tag reads it after attribute formatting.
 */
function elementMarkup(element: { readonly type: string }, attributes: SvgAttributes, inner: string): string {
  const opening = `<${element.type}${attributesOf(attributes)}`;
  return inner === "" ? `${opening}/>` : `${opening}>${inner}</${element.type}>`;
}

/**
 * Why wrapped text would have to stay one element: it is in a `clipPath`,
 * which takes no `g`, or painted with a gradient, which spans the block.
 */
interface Surroundings {
  readonly clipped: boolean;
  readonly gradientFill: boolean;
  readonly gradientStroke: boolean;
}

/** An element with nothing around it. */
const PLAIN: Surroundings = { clipped: false, gradientFill: false, gradientStroke: false };

/** A node's surroundings: its own paint, where it writes one, over what it inherits. */
function surroundingsIn(node: Node, around: Surroundings): Surroundings {
  // A paint passed as undefined is not written, so the inherited one still applies.
  const fill: string | undefined = "fill" in node ? node.fill : undefined;
  const stroke: string | undefined = "stroke" in node ? node.stroke : undefined;
  return {
    clipped: around.clipped || node.type === "clipPath",
    gradientFill: fill === undefined ? around.gradientFill : isBoxPaint(fill),
    gradientStroke: stroke === undefined ? around.gradientStroke : isBoxPaint(stroke),
  };
}

/** What a line's `tspan` may carry and still be split out on its own. */
const LINE_ATTRIBUTES: ReadonlySet<string> = new Set(["type", "x", "dy", "children"]);

/**
 * Whether a `tspan` is one whole line: placed by `x`, holding some words and,
 * after the first, set below the line before it.
 */
function isLine(span: Child, index: number): span is Extract<Node, { type: "tspan" }> & { readonly x: number } {
  if (typeof span === "string" || span.type !== "tspan" || span.x === undefined) return false;
  const words = span.children ?? [];
  return (
    (index === 0 || (span.dy ?? 0) > 0) &&
    Object.keys(span).every((name) => LINE_ATTRIBUTES.has(name)) &&
    words.every((each) => typeof each === "string") &&
    // Space at a line's edge is interior to the block, and a text of its own would drop it.
    /^[^ \t\n\r](?:[^]*[^ \t\n\r])?$/.test(words.join(""))
  );
}

/** Whether a paint is drawn across the box of what it paints, as a gradient is. */
function isBoxPaint(paint: string | undefined): boolean {
  return paint?.startsWith("url(") === true;
}

/**
 * A wrapped `text` as one `text` per line, for the renderer: the Stream Deck
 * app ignores a `tspan`'s `x` and `dy`, which runs the lines together. The
 * tree keeps its `tspan`s, so what it reads as is unchanged.
 *
 * Only the flat shape the parts write is split: every child a line of plain
 * words with `x` and `dy`. Anything else is undefined and drawn as written.
 * The block's opacity goes on a `g` around the lines, so it still applies once.
 */
function positionedLines(text: Extract<Node, { type: "text" }>): Node | undefined {
  const { children = [], opacity, ...shared } = text;
  if (children.length === 0) return undefined;
  const lines: Node[] = [];
  let y = shared.y;
  for (const [index, span] of children.entries()) {
    if (!isLine(span, index)) return undefined;
    y += span.dy ?? 0;
    lines.push({ ...shared, x: span.x, y: Number(num(y)), children: span.children ?? [] });
  }
  return { type: "g", ...(opacity === undefined ? {} : { opacity }), children: lines };
}

/**
 * The SVG for a tree's nodes.
 *
 * @param child - A node, or text inside `text` or `tspan`.
 * @param box - The box drawn into.
 * @param now - The moment animations are evaluated at.
 * @param around - What the enclosing elements mean for splitting wrapped text.
 * @returns The SVG markup.
 */
function markup(child: Child, box: Box, now: Date | undefined, around: Surroundings = PLAIN): string {
  if (typeof child === "string") return escapeXml(child);
  const within = surroundingsIn(child, around);
  if (child.type === "text" && !within.clipped && !within.gradientFill && !within.gradientStroke) {
    const lines = positionedLines(child);
    if (lines !== undefined) return markup(lines, box, now);
  }
  const inner = (child.children ?? []).map((each) => markup(each, box, now, within)).join("");
  if (child.type === "animate") {
    return elementMarkup({ type: "g" }, poseOf(child, box, now), inner);
  }
  const attributes: [string, unknown][] = Object.entries(child)
    .filter(([name]) => name !== "type" && name !== "children")
    .map(([name, value]) => [name.replace(/[A-Z]/gu, (letter) => `-${letter.toLowerCase()}`), value]);
  if (child.type === "text") attributes.push(["font-family", FONT_FAMILY]);
  return elementMarkup(child, attributes, inner);
}

/**
 * A whole SVG document: the background, then the drawn layers.
 *
 * @param box - The image's size.
 * @param body - The drawn markup.
 * @returns The document.
 */
function documentOf(box: Box, body: string): string {
  const { width, height } = box;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${num(width)}" height="${num(height)}" viewBox="0 0 ${num(width)} ${num(height)}">` +
    `<rect width="${num(width)}" height="${num(height)}" fill="${BACKGROUND}"/>${body}</svg>`
  );
}

/**
 * A key's tree as the SVG document its 144 × 144 image is.
 * Use a test key's `shows` to preview its finished, styled picture. The
 * document is portable SVG that can be saved as an image or displayed in
 * a browser; no device or live source is needed.
 *
 * @example
 * ```tsx
 * import { keySvg, Words } from "@liquideck/core";
 * const image = keySvg(<Words text="Ghostty" color="#5e5ce6" />);
 * ```
 *
 * @param tree - The finished tree, or `null` for a blank key.
 * @param now - When to evaluate its animations; left out, each is drawn at its first end.
 * @returns The SVG document.
 *
 * @public
 */
export function keySvg(tree: Node | null, now?: Date): string {
  return keyDocument(DEFAULT_GEOMETRY, tree, now);
}

/**
 * A key's image on a given device's canvas, for a mounted deck.
 *
 * @param geometry - The device's drawing sizes.
 * @param tree - The finished tree, or `null` for a blank key.
 * @param now - When to evaluate its animations.
 * @returns The SVG document.
 */
export function keyDocument(geometry: Geometry, tree: Node | null, now?: Date): string {
  const box = { width: geometry.key, height: geometry.key };
  return documentOf(box, tree === null ? "" : markup(tree, box, now));
}

/**
 * One slice of the strip as the SVG document its 200 × 100 image is: the
 * dial's own tree, with the strip layer's 1200 × 100 tree over it, cut to
 * the slice. Where the layer draws nothing, the dial shows through.
 *
 * @param slice - What the slice shows: the dial's tree, the layer's tree,
 * which slice (0 to 5, left to right), and when to evaluate animations.
 * @returns The SVG document.
 */
export function stripSliceSvg(slice: StripSlice): string {
  return sliceDocument(DEFAULT_GEOMETRY, slice);
}

/**
 * A strip slice's image on a given device's canvas, for a mounted deck.
 *
 * @param geometry - The device's drawing sizes.
 * @param slice - What the slice shows.
 * @returns The SVG document.
 */
export function sliceDocument(geometry: Geometry, slice: StripSlice): string {
  const { dial, layer, now } = slice;
  if (geometry.slice === undefined || geometry.strip === undefined) throw new Error("This device has no touch strip.");
  const below = dial === null ? "" : markup(dial, geometry.slice, now);
  const above = layer === null ? "" : `<g transform="translate(${num(-slice.slice * geometry.slice.width)} 0)">${markup(layer, geometry.strip, now)}</g>`;
  return documentOf(geometry.slice, below + above);
}

/** What one slice of the strip shows: the dial's tree, the layer's, which slice, and when. */
interface StripSlice {
  readonly dial: Node | null;
  readonly layer: Node | null;
  readonly slice: number;
  readonly now?: Date | undefined;
}

/**
 * An SVG document as the base64 data URL the Stream Deck app takes as an
 * image; it renders base64 SVG, not inline SVG strings.
 *
 * @param svg - The SVG document.
 * @returns `data:image/svg+xml;base64,...`.
 *
 * @public
 */
export function svgDataUrl(svg: string): string {
  let binary = "";
  for (const byte of new TextEncoder().encode(svg)) binary += String.fromCharCode(byte);
  return `data:image/svg+xml;base64,${btoa(binary)}`;
}
