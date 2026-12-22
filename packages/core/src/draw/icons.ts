/**
 * The icons a key can draw, as shapes on a 24 × 24 canvas.
 *
 * Each icon is built from the tree's own elements, so the deck's style can
 * restyle it like anything else, and the serializer needs nothing special.
 * Filled parts take the icon's colour as `fill`; line parts take it as
 * `stroke`, with no fill. The set is the one the drawing contract names; the
 * shapes are simple placeholders drawn for legibility at key size, except
 * the bell, which follows Material Symbols (Apache 2.0).
 */
import type { Color, Node } from "./tree.js";

/**
 * The name of an icon {@link Icon} can draw.
 *
 * @public
 */
export type IconName = "bell" | "moon" | "bulb" | "bulb-slash" | "sun" | "mic" | "mic-slash" | "cup" | "speaker" | "heart" | "padlock";

/** The side of the canvas the icons are drawn on. */
export const ICON_CANVAS = 24;

/** A filled shape in the icon's colour. */
const filled = (d: string, color: Color): Node => ({ type: "path", d, fill: color });

/** A line in the icon's colour. */
const stroked = (d: string, color: Color): Node => ({ type: "path", d, fill: "none", stroke: color, strokeWidth: 2, strokeLinecap: "round" });

/** The bulb's glass and base, shared by the bulb and the slashed bulb. */
const bulb = (color: Color): readonly Node[] => [
  filled("M12 3a6.5 6.5 0 0 0-3.5 12V17h7v-2A6.5 6.5 0 0 0 12 3z", color),
  filled("M9 18.5h6V20H9z", color),
  filled("M10 21h4v1.5h-4z", color),
];

/** The microphone, shared by the microphone and the slashed microphone. */
const mic = (color: Color): readonly Node[] => [
  filled("M12 2a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z", color),
  stroked("M6 11a6 6 0 0 0 12 0M12 17v4M8.5 21h7", color),
];

/** The slash across a crossed-out icon. */
const slash = (color: Color): Node => stroked("M3.5 3.5l17 17", color);

/** Each icon's shapes, in the colour given. */
const SHAPES: Readonly<Record<IconName, (color: Color) => readonly Node[]>> = {
  bell: (color) => [
    filled(
      "M12 22c1.1 0 2-.9 2-2h-4c0 1.1.9 2 2 2zm6-6v-5c0-3.07-1.63-5.64-4.5-6.32V4c0-.83-.67-1.5-1.5-1.5s-1.5.67-1.5 1.5v.68C7.64 5.36 6 7.92 6 11v5l-2 2v1h16v-1l-2-2z",
      color,
    ),
  ],
  moon: (color) => [filled("M14.5 2.5a9.5 9.5 0 1 0 7 15.5 7.5 7.5 0 0 1-7-15.5z", color)],
  bulb,
  "bulb-slash": (color) => [...bulb(color), slash(color)],
  sun: (color) => [
    { type: "circle", cx: 12, cy: 12, r: 4.5, fill: color },
    stroked("M12 1.5v2.5M12 20v2.5M1.5 12H4M20 12h2.5M4.6 4.6l1.8 1.8M17.6 17.6l1.8 1.8M4.6 19.4l1.8-1.8M17.6 6.4l1.8-1.8", color),
  ],
  mic,
  "mic-slash": (color) => [...mic(color), slash(color)],
  cup: (color) => [filled("M4 8h12v6a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z", color), stroked("M16 10h1.5a2.5 2.5 0 0 1 0 5H16M8 2.5v2.5M12 2.5v2.5", color)],
  speaker: (color) => [{ type: "polygon", points: "3,9 7,9 12,4.5 12,19.5 7,15 3,15", fill: color }, stroked("M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11", color)],
  heart: (color) => [
    filled("M12 21s-7.5-4.6-9.5-9.2C1 8.3 3.2 4.5 6.8 4.5c2.1 0 3.6 1.1 5.2 3 1.6-1.9 3.1-3 5.2-3 3.6 0 5.8 3.8 4.3 7.3C19.5 16.4 12 21 12 21z", color),
  ],
  padlock: (color) => [{ type: "rect", x: 5, y: 10, width: 14, height: 11, rx: 2, fill: color }, stroked("M8 10V7a4 4 0 0 1 8 0v3", color)],
};

/**
 * An icon's shapes on the 24 × 24 canvas, in a colour.
 *
 * @param name - Which icon.
 * @param color - Its colour.
 * @returns The shapes, to place in a group that positions and scales them.
 */
export function iconShapes(name: IconName, color: Color): readonly Node[] {
  return SHAPES[name](color);
}
