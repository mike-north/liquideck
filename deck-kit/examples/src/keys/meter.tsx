/**
 * A half-circle meter for a strip slice, 200 × 100: a faint track and the
 * share done as an arc over it, both in the meter's colour, and a line of
 * text beneath, all drawn dim while the meter is not lit. A component:
 * props in, a tree out, so the focus dial and any other slice can draw one.
 * Its text is one bold 18 px line, cut to leave 12 px at each side of the slice.
 *
 * It draws on the slice's black, with no background of its own, so its
 * colour is the first paint in its tree: the deck style's `recolor`
 * repaints every paint but black, and a test reads the meter's colour from
 * its projection.
 */
import { cutLine, type Color } from "@liquideck/core";

/** How bright an unlit meter is drawn, as the opacity of all of it: a ring's at a glow of 0. */
const DIM = 0.45;

/** How faint the track is beside the arc, as its opacity. */
const TRACK = 0.25;

/** The point on the meter's arc a share of the way round, from the left. */
const point = (share: number) => {
  const angle = Math.PI * (1 - share);
  return `${String(100 + 60 * Math.cos(angle))} ${String(76 - 60 * Math.sin(angle))}`;
};

const arc = (share: number) => `M 40 76 A 60 60 0 0 1 ${point(share)}`;

export function Meter({ share, color, text, lit }: { readonly share: number; readonly color: Color; readonly text: string; readonly lit: boolean }) {
  return (
    <g opacity={lit ? 1 : DIM}>
      <path d={arc(1)} stroke={color} opacity={TRACK} strokeWidth={10} strokeLinecap="round" fill="none" />
      {share > 0 && <path d={arc(Math.min(share, 1))} stroke={color} strokeWidth={10} strokeLinecap="round" fill="none" />}
      <text x={100} y={96} textAnchor="middle" fontSize={18} fontWeight="bold" fill="#ffffff">
        {cutLine(text, { width: 200 - 2 * 12, fontSize: 18 })}
      </text>
    </g>
  );
}
