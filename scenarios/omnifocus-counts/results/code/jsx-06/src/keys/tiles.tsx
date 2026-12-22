/**
 * The OmniFocus number tiles: a dark tile with the count large and white, a
 * small-caps label, and a colour bar in OmniFocus's colour. One factory and
 * one table serve past due, today and soon. A zero is quiet (grey count and
 * bar); a count the world has not confirmed is dimmed, and before the first
 * report it is a dash, never a false 0. A press opens Forecast.
 */
import { key } from "@liquideck/core";
import { omnifocus, openForecast } from "../sources/omnifocus.js";

const TILES = {
  pastDue: { color: "#ff3b30", label: "PAST DUE" },
  dueToday: { color: "#ff9500", label: "TODAY" },
  dueSoon: { color: "#ffcc00", label: "SOON" },
} as const;

const QUIET = "#636366";
const STALE_OPACITY = 0.45;

export function tile(list: keyof typeof TILES) {
  const { color, label } = TILES[list];
  return key({
    read: (view) => {
      const { value, stale, missingSecret } = view.data(omnifocus);
      return { count: value?.[list], stale, missingSecret };
    },
    show: ({ count, stale, missingSecret }) => {
      const quiet = count === 0;
      const known = count !== undefined;
      return (
        <g opacity={stale || !known ? STALE_OPACITY : 1}>
          <rect width={144} height={144} rx={16} fill="#1c1c1e" />
          <rect x={16} y={14} width={112} height={8} rx={4} fill={known && !quiet ? color : QUIET} />
          <text x={72} y={90} textAnchor="middle" fontSize={known && count > 99 ? 48 : 64} fontWeight="bold" fill={quiet || !known ? QUIET : "#ffffff"}>
            {known ? String(count) : "–"}
          </text>
          <text x={72} y={124} textAnchor="middle" fontSize={missingSecret ? 14 : 20} fill={quiet || !known ? QUIET : "#d1d1d6"}>
            {missingSecret ? `store ${missingSecret.name}` : label}
          </text>
        </g>
      );
    },
    tap: openForecast(),
  });
}
