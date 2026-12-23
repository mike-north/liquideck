/** How each reason a session stopped looks, wherever the deck shows one. */
import type { Color, Node } from "@liquideck/core";

/** The mark for a letter or sign, drawn in a 48 px box centred on 0,0. */
const sign = (text: string, color: Color): Node => (
  <text x={0} y={20} fontSize={58} fontWeight="bold" textAnchor="middle" fill={color}>
    {text}
  </text>
);

const line = (d: string, color: Color): Node => <path d={d} stroke={color} strokeWidth={9} strokeLinecap="round" fill="none" />;

/** By status: its colour, the word for it, and its mark. */
export const LOOKS = {
  permission: { color: "#ff9f0a", word: "allow?", mark: (color: Color) => line("M -18 -20 L 2 0 L -18 20 M 8 22 L 24 22", color) },
  question: { color: "#64d2ff", word: "asks", mark: (color: Color) => sign("?", color) },
  failed: { color: "#ff453a", word: "failed", mark: (color: Color) => line("M -17 -17 L 17 17 M 17 -17 L -17 17", color) },
  done: { color: "#30d158", word: "done", mark: (color: Color) => line("M -21 1 L -6 16 L 22 -15", color) },
  working: { color: "#8e8e93", word: "working", mark: () => null },
} as const;

/** How long since a moment, in the fewest words: "now", "4 min", "2 h". */
export function ago(since: Date, now: Date): string {
  const minutes = Math.floor((now.getTime() - since.getTime()) / 60_000);
  if (minutes < 1) return "now";
  return minutes < 60 ? `${String(minutes)} min` : `${String(Math.floor(minutes / 60))} h`;
}
