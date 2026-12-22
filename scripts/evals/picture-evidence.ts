/**
 * Retain the complete declared picture rather than predicting a multi-layer
 * key or strip from its first paint/animation. Drawing nodes are data only;
 * no renderer, callback or world operation is invoked by this copy.
 */
import { isRecord } from "../fixtures/scenario.ts";

/** Closed attribute vocabulary of the installed public drawing contract. */
const PRESENTATION = ["fill", "stroke", "strokeWidth", "strokeLinecap", "strokeDasharray", "opacity", "transform", "clipPath"];
/** Attributes belong to their node kind; an unknown node/field is broken evidence. */
const ATTRIBUTES: Readonly<Record<string, readonly string[]>> = {
  g: PRESENTATION,
  rect: [...PRESENTATION, "x", "y", "width", "height", "rx"],
  circle: [...PRESENTATION, "cx", "cy", "r"],
  ellipse: [...PRESENTATION, "cx", "cy", "rx", "ry"],
  line: [...PRESENTATION, "x1", "y1", "x2", "y2"],
  path: [...PRESENTATION, "d"], polygon: [...PRESENTATION, "points"],
  text: [...PRESENTATION, "x", "y", "fontSize", "fontWeight", "textAnchor"],
  tspan: [...PRESENTATION, "x", "dy", "fontSize"], defs: [],
  linearGradient: ["id", "x1", "y1", "x2", "y2"], radialGradient: ["id", "cx", "cy", "r"],
  stop: ["offset", "stopColor", "stopOpacity"], clipPath: ["id"],
  animate: ["start", "duration", "period", "easing", "rotate", "translate", "scale", "opacity"],
};
/** Geometry is mandatory where the public node type requires it; optional values remain literal. */
const REQUIRED: Readonly<Record<string, readonly string[]>> = {
  rect: ["width", "height"], circle: ["cx", "cy", "r"], ellipse: ["cx", "cy", "rx", "ry"], line: ["x1", "y1", "x2", "y2"], path: ["d"], polygon: ["points"], text: ["x", "y"], linearGradient: ["id"], radialGradient: ["id"], stop: ["offset", "stopColor"], clipPath: ["id"],
};
/** Only these attributes carry numeric scalar geometry/presentation values. */
const NUMBERS = ["x", "y", "width", "height", "rx", "cx", "cy", "r", "ry", "x1", "y1", "x2", "y2", "dy", "fontSize", "strokeWidth", "opacity", "offset", "stopOpacity", "duration", "period"];
/** A motion endpoint pair is literal finite data, never executable interpolation. */
function pair(value: unknown): value is readonly [number, number] {
  return Array.isArray(value) && value.length === 2 && value.every((each: unknown) => typeof each === "number" && Number.isFinite(each));
}
/** Copy a typed inert attribute, preserving public dates/tuples and rejecting malformed transport values. */
function attribute(kind: string, name: string, value: unknown): unknown {
  if (value === undefined) return undefined;
  if (kind === "animate" && name === "start") {
    if (value instanceof Date && Number.isFinite(value.getTime())) return new Date(value);
    throw new Error("Malformed picture animation date.");
  }
  if (kind === "animate" && ["rotate", "scale", "opacity"].includes(name)) {
    if (pair(value)) return [...value];
    throw new Error("Malformed picture motion endpoints.");
  }
  if (kind === "animate" && name === "translate") {
    if (Array.isArray(value) && value.length === 2 && value.every(pair)) return value.map((each: readonly [number, number]) => [...each]);
    throw new Error("Malformed picture translation endpoints.");
  }
  if (NUMBERS.includes(name)) {
    if (typeof value === "number" && Number.isFinite(value)) return value;
    throw new Error("Malformed numeric picture attribute.");
  }
  const choices: Readonly<Record<string, readonly string[]>> = { strokeLinecap: ["butt", "round", "square"], fontWeight: ["normal", "bold"], textAnchor: ["start", "middle", "end"], easing: ["linear", "in", "out", "in-out", "sine"] };
  if (typeof value === "string" && (!Object.hasOwn(choices, name) || choices[name]?.includes(value) === true)) return value;
  throw new Error("Malformed string picture attribute.");
}

/** Validate and detach a complete drawing tree, including every nested motion and slice coordinate. */
export function pictureEvidence(tree: unknown, depth = 0): unknown {
  if (tree === null) return null;
  if (depth > 256 || !isRecord(tree) || typeof tree["type"] !== "string" || !Object.hasOwn(ATTRIBUTES, tree["type"])) throw new Error("Malformed picture node.");
  if (Object.getOwnPropertySymbols(tree).length > 0 || (REQUIRED[tree["type"]] ?? []).some((field) => tree[field] === undefined)) throw new Error("Picture node lacks required geometry or carries unknown symbol fields.");
  const allowed = ATTRIBUTES[tree["type"]] ?? [];
  const result: Record<string, unknown> = { type: tree["type"] };
  for (const [key, value] of Object.entries(tree)) {
    if (key === "type") continue;
    if (key === "children") {
      if (!Array.isArray(value)) throw new Error("Picture children must be an array.");
      result[key] = value.map((child: unknown) => {
        if (child === null) throw new Error("A picture child must be a node or text.");
        return typeof child === "string" ? child : pictureEvidence(child, depth + 1);
      });
    } else {
      if (!allowed.includes(key)) throw new Error(`Unknown picture attribute ${key}.`);
      result[key] = attribute(tree["type"], key, value);
    }
  }
  return result;
}
