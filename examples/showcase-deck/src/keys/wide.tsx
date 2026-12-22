/**
 * One picture over a square of four keys. Each key draws the whole picture
 * moved to its own corner and its image's edge cuts the rest, so a ring
 * drawn once spans the four and moves as one.
 */
import { deviceFacts, key, STREAM_DECK_PLUS_XL, type Key, type Node, type Press, type View } from "@liquideck/core";

/** A key's side, in pixels. */
export const KEY = deviceFacts(STREAM_DECK_PLUS_XL).keyImageSize;

/**
 * The gap between two keys, in the same pixels. The picture carries on
 * behind it, so a circle stays a circle. The simulator's gap; the device's
 * own has not been measured.
 */
const GAP = 16;

/** The middle of the four keys, both across and down. */
export const MIDDLE = KEY + GAP / 2;

/** How far a corner's own drawing sits from the four keys' middle. */
const STEP = KEY + GAP;

/** The widest square a circle leaves free in each corner is centred here on that corner's key. */
export const CENTRE = { topLeft: { x: 94, y: 94 }, topRight: { x: 50, y: 94 }, bottomLeft: { x: 94, y: 50 }, bottomRight: { x: 50, y: 50 } } as const;

/** Words in a corner, inside the circle. */
export const CornerWords = ({ corner, text, fontSize = 24 }: { readonly corner: Corner; readonly text: string; readonly fontSize?: number }) => (
  <text x={CENTRE[corner].x} y={CENTRE[corner].y + fontSize * 0.35} fontSize={fontSize} fontWeight="bold" textAnchor="middle" fill="#ffffff">
    {text}
  </text>
);

/** A corner of the four keys. */
export type Corner = "topLeft" | "topRight" | "bottomLeft" | "bottomRight";

/** What a picture over four keys reads, shows and does. */
interface FourKeys<It> {
  readonly read: (view: View) => It;
  /** Drawn once, across all four. */
  readonly picture: (it: It) => Node;
  /** Drawn on one key alone, so its words are never cut by the gap. */
  readonly corner: (it: It, corner: Corner) => Node | null;
  readonly tap?: Press<It>;
}

/** The four keys, as columns, to place with `columns(...)`. A press on any of them is the same press. */
export function fourKeys<It>({ read, picture, corner, tap }: FourKeys<It>): readonly (readonly Key[])[] {
  const at = (which: Corner, column: 0 | 1, row: 0 | 1) =>
    key({
      read,
      show: (it) => (
        <g>
          <g transform={`translate(${String(-column * STEP)} ${String(-row * STEP)})`}>{picture(it)}</g>
          {corner(it, which)}
        </g>
      ),
      ...(tap === undefined ? {} : { tap }),
    });
  return [
    [at("topLeft", 0, 0), at("bottomLeft", 0, 1)],
    [at("topRight", 1, 0), at("bottomRight", 1, 1)],
  ];
}

/** Part of a circle's outline, clockwise from the top. `share` is how much of it, from 0 to 1. */
export function arc(radius: number, share: number): string {
  const turn = Math.min(share, 0.9999) * 2 * Math.PI;
  const x = MIDDLE + radius * Math.sin(turn);
  const y = MIDDLE - radius * Math.cos(turn);
  return `M ${String(MIDDLE)} ${String(MIDDLE - radius)} A ${String(radius)} ${String(radius)} 0 ${share > 0.5 ? "1" : "0"} 1 ${x.toFixed(1)} ${y.toFixed(1)}`;
}
