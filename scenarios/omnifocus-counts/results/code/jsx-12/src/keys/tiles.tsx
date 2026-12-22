/**
 * The OmniFocus tiles: past due, due today and due soon, each a solid tile
 * with its count big and its label under it. A list with nothing in it is
 * dimmed and shows a check mark instead of a number; before the first data
 * the count is "…", and when OmniFocus stops answering the last count stays
 * with "(stale)" in its label. A press opens Forecast.
 */
import { key, type Color } from "@liquideck/core";
import { omnifocus, openForecast } from "../sources/omnifocus.js";

const TILES = {
  pastDue: { color: "#ff3b30", ink: "#ffffff", label: "Past due" },
  dueToday: { color: "#ff9500", ink: "#ffffff", label: "Today" },
  dueSoon: { color: "#ffcc00", ink: "#000000", label: "Soon" },
} as const;

/** How dim a tile with nothing to do is. */
const DIM = 0.4;

/** A solid tile on the key: `count` is what to write big, or a check mark when `done`. */
function Tile({ color, ink, count, label, done }: { readonly color: Color; readonly ink: Color; readonly count: string; readonly label: string; readonly done: boolean }) {
  return (
    <g opacity={done ? DIM : 1}>
      <rect x={6} y={6} width={132} height={132} rx={22} fill={color} />
      {done ? (
        <path d="M44 66 L64 86 L100 44" stroke={ink} strokeWidth={12} strokeLinecap="round" fill="none" />
      ) : (
        <text x={72} y={88} textAnchor="middle" fontSize={64} fontWeight="bold" fill={ink}>
          {count}
        </text>
      )}
      <text x={72} y={122} textAnchor="middle" fontSize={20} fill={ink}>
        {label}
      </text>
    </g>
  );
}

/** One tile for a list; a press opens Forecast. */
export function tile(list: keyof typeof TILES) {
  const { color, ink, label } = TILES[list];
  return key({
    read: (view) => view.data(omnifocus),
    show: ({ value, stale }) => {
      const count = value?.[list].length;
      return <Tile color={color} ink={ink} count={count === undefined ? "…" : String(count)} label={stale ? `${label} (stale)` : label} done={count === 0} />;
    },
    tap: openForecast(),
  });
}
