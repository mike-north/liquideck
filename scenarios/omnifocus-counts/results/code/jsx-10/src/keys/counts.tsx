/**
 * The three OmniFocus count tiles: OVERDUE, TODAY and SOON. One factory and
 * one table; a tile is a big count under a small label, in its colour while
 * there is something to do and quiet at zero. With no count yet it shows a
 * dash, and a stale count is dimmed with a small offline mark. A press opens
 * Forecast through the tile's own action.
 */
import { key } from "@liquideck/core";
import type { Color } from "@liquideck/core";
import { omnifocus, openDueSoon, openDueToday, openPastDue } from "../sources/omnifocus.js";

const TILES = {
  pastDue: { color: "#ff3b30", label: "OVERDUE", open: openPastDue },
  dueToday: { color: "#ff9500", label: "TODAY", open: openDueToday },
  dueSoon: { color: "#0a84ff", label: "SOON", open: openDueSoon },
} as const;

const QUIET: Color = "#8e8e93";
const ZERO_OPACITY = 0.45;
const STALE_OPACITY = 0.4;

/** A count as big as fits the key's width. */
const sizeOf = (text: string) => (text.length <= 2 ? 72 : text.length === 3 ? 54 : 40);

/** A small word under the count: it is not being refreshed. */
function OfflineMark() {
  return (
    <text x={72} y={134} textAnchor="middle" fontSize={16} fill="#ffffff">
      offline
    </text>
  );
}

function Tile({ color, label, text, opacity, offline }: { readonly color: Color; readonly label: string; readonly text: string; readonly opacity: number; readonly offline: boolean }) {
  return (
    <g>
      <g opacity={opacity}>
        <text x={72} y={106} textAnchor="middle" fontSize={sizeOf(text)} fontWeight="bold" fill={color}>
          {text}
        </text>
        <text x={72} y={40} textAnchor="middle" fontSize={20} fontWeight="bold" fill={color}>
          {label}
        </text>
      </g>
      {offline && <OfflineMark />}
    </g>
  );
}

export function countTile(which: keyof typeof TILES) {
  const { color, label, open } = TILES[which];
  return key({
    read: (view) => {
      const { value, stale } = view.data(omnifocus);
      return { count: value?.[which], stale };
    },
    show: ({ count, stale }) => {
      if (count === undefined) return <Tile color={QUIET} label={label} text="–" opacity={ZERO_OPACITY} offline={stale} />;
      const tint = count > 0 ? color : QUIET;
      const opacity = stale ? STALE_OPACITY : count > 0 ? 1 : ZERO_OPACITY;
      return <Tile color={tint} label={label} text={String(count)} opacity={opacity} offline={stale} />;
    },
    tap: open(),
  });
}
