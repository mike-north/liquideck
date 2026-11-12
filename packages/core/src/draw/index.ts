/**
 * The drawing vocabulary: the tree a control draws, the framework's parts,
 * the deck's style, and reading a finished tree back (its projection, and a
 * key's SVG preview). `@liquideck/core` re-exports all of it; the JSX
 * factory is `@liquideck/core/jsx-runtime`. Text fitting (but for `cutLine`), motion evaluation
 * and the strip's serializer stay inside core, where the parts and the
 * runtime use them.
 */
export type { AnimateNode, Child, Children, Color, Easing, ElementNode, Intrinsics, Node, Paint, Presentation } from "./tree.js";
export type { Component } from "../jsx-runtime.js";
export type { IconName } from "./icons.js";
export { Animate, Breathe, Icon, Lines, Ring, Words } from "./parts.js";
export { cutLine } from "./fit.js";
export { dim, recolor, recolorWhite, recolorWhiteText } from "./restyle.js";
export { defineStyle, type Style, type StyleSpec } from "./style.js";
export { projectTree, type TreeMotion, type TreeProjection } from "./projection.js";
export { keySvg, svgDataUrl } from "./svg.js";
