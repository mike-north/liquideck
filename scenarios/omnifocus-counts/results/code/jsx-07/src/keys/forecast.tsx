/**
 * The three Forecast keys: past due, due today and due soon, each the count
 * large in OmniFocus's colour with its label under it. One factory and one
 * table, because the keys differ only in field, colour and label.
 *
 * Zero is dimmed and drawn as a check mark. When OmniFocus stops answering
 * the last count stays, with a small stale mark; before the first answer the
 * number is "…", never a zero. A press opens Forecast.
 */
import { key } from "@liquideck/core";
import type { Color } from "@liquideck/core";
import { omnifocus, openForecast } from "../sources/omnifocus.js";

const LISTS = {
  pastDue: { color: "#ff3b30", label: "PAST DUE" },
  dueToday: { color: "#ff9500", label: "DUE TODAY" },
  dueSoon: { color: "#ffcc00", label: "DUE SOON" },
} as const;

const WAITING: Color = "#8e8e93";

/** The count (or a check for none, or "…" before the first answer), its label beneath, and a mark when stale. */
function Count({ color, count, label, stale }: { readonly color: Color; readonly count: number | undefined; readonly label: string; readonly stale: boolean }) {
  const text = count === undefined ? "…" : String(count);
  return (
    <g>
      {count === 0 ? (
        <path d="M44 80 L64 100 L100 58" stroke={color} strokeWidth={10} strokeLinecap="round" fill="none" opacity={0.4} />
      ) : (
        <text x={72} y={90} textAnchor="middle" fontSize={text.length > 2 ? 52 : 72} fontWeight="bold" fill={count === undefined ? WAITING : color}>
          {text}
        </text>
      )}
      <text x={72} y={124} textAnchor="middle" fontSize={label.length > 11 ? 13 : 17} fill={count === 0 ? WAITING : color} opacity={count === 0 ? 0.6 : 1}>
        {label}
      </text>
      {stale && (
        <g>
          <circle cx={122} cy={22} r={9} stroke={WAITING} strokeWidth={3} fill="none" />
          <line x1={122} y1={22} x2={122} y2={16} stroke={WAITING} strokeWidth={3} strokeLinecap="round" />
          <line x1={122} y1={22} x2={127} y2={25} stroke={WAITING} strokeWidth={3} strokeLinecap="round" />
        </g>
      )}
    </g>
  );
}

export function forecastKey(list: keyof typeof LISTS) {
  const { color, label } = LISTS[list];
  return key({
    read: (view) => {
      const { value, stale, missingSecret } = view.data(omnifocus);
      return { count: value?.[list], stale, missingSecret };
    },
    show: ({ count, stale, missingSecret }) => (
      <Count color={color} count={count} label={missingSecret ? `store ${missingSecret.name}` : label} stale={stale && count !== undefined} />
    ),
    tap: openForecast(),
  });
}
