/**
 * The OmniFocus number tiles: past due, due today and due soon, each the
 * count large in the list's colour with its label under it, as OmniFocus's
 * own badges read. One factory and one table; the keys differ only in list,
 * colour and label. A tap opens Forecast.
 *
 * Zero is a dimmed check mark; past due above zero is filled red; before the
 * first answer the count is "…" (never a made-up zero); a stale reading keeps
 * the last count, dimmed, with an offline mark; a missing secret says which
 * to store. No task title is ever drawn.
 */
import { key, type Color } from "@liquideck/core";
import { omnifocus, openForecast } from "../sources/omnifocus.js";

const TILES = {
  pastDue: { color: "#ff3b30", label: "past due", fills: true },
  dueToday: { color: "#ff9500", label: "due today", fills: false },
  dueSoon: { color: "#ffcc00", label: "due soon", fills: false },
} as const;

/** How dim a tile is when it is empty or its count may be old. */
const DIM = 0.45;
const GREY = "#8e8e93";
const WHITE = "#ffffff";

/** A small "no connection" mark: a ring with a slash, top right. */
function OfflineMark() {
  return (
    <g>
      <circle cx={122} cy={22} r={9} fill="none" stroke={WHITE} strokeWidth={2.5} />
      <line x1={115} y1={29} x2={129} y2={15} stroke={WHITE} strokeWidth={2.5} strokeLinecap="round" />
    </g>
  );
}

/** One tile: `count` is `undefined` before the first answer. */
function Tile({ color, label, count, filled, offline }: { readonly color: Color; readonly label: string; readonly count: number | undefined; readonly filled: boolean; readonly offline: boolean }) {
  const zero = count === 0;
  const ink = filled ? WHITE : color;
  return (
    <g opacity={zero || offline ? DIM : 1}>
      {filled && <rect x={6} y={6} width={132} height={132} rx={22} fill={color} />}
      {zero ? (
        <path d="M46 70 L64 88 L98 48" fill="none" stroke={color} strokeWidth={10} strokeLinecap="round" />
      ) : (
        <text x={72} y={86} textAnchor="middle" fontSize={count !== undefined && count > 99 ? 48 : 64} fontWeight="bold" fill={ink}>
          {count === undefined ? "…" : String(count)}
        </text>
      )}
      <text x={72} y={122} textAnchor="middle" fontSize={20} fill={filled ? WHITE : GREY}>
        {label}
      </text>
      {offline && <OfflineMark />}
    </g>
  );
}

/** What to store, drawn where the count would be. */
function MissingSecret({ color, label, name }: { readonly color: Color; readonly label: string; readonly name: string }) {
  return (
    <g>
      <text x={72} y={34} textAnchor="middle" fontSize={20} fill={color}>
        {label}
      </text>
      <text x={72} y={80} textAnchor="middle" fontSize={22} fontWeight="bold" fill={WHITE}>
        store
      </text>
      <text x={72} y={108} textAnchor="middle" fontSize={17} fill={WHITE}>
        {name}
      </text>
    </g>
  );
}

export function tile(list: keyof typeof TILES) {
  const { color, label, fills } = TILES[list];
  return key({
    read: (view) => view.data(omnifocus),
    show: ({ value, stale, missingSecret }) => {
      if (missingSecret) return <MissingSecret color={color} label={label} name={missingSecret.name} />;
      const count = value?.[list].length;
      return <Tile color={color} label={label} count={count} filled={fills && count !== undefined && count > 0} offline={stale} />;
    },
    tap: openForecast(),
  });
}
