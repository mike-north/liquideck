/**
 * The three due-date keys: past due, due today, due soon. One factory and one
 * table, because they differ only in list, colour and label. Each draws the
 * list's count large with a small capital label beneath, in OmniFocus's own
 * colours (red overdue, yellow due soon; orange for today is our choice).
 *
 * States, in the order the picture tells them apart:
 * - no data yet: a dim "…";
 * - the first fetch failed: a dim "?" marked "offline", never a 0;
 * - a count: the number, and "stale" in grey when the last refresh failed;
 * - zero: the key dimmed and a check in place of the number.
 *
 * A press opens OmniFocus Forecast. It writes nothing to OmniFocus.
 */
import { key, openUrl, type Color } from "@liquideck/core";
import { omnifocus } from "../sources/omnifocus.js";

const DUE = {
  pastDue: { color: "#ff3b30", label: "PAST DUE" },
  dueToday: { color: "#ff9500", label: "DUE TODAY" },
  dueSoon: { color: "#ffcc00", label: "DUE SOON" },
} as const;

/** How dim a key is when it has nothing to say: no count, or a count of zero. */
const DIM = 0.4;

/** The count's size: three digits and four digits must still fit 144 pixels. */
const sizeOf = (text: string) => (text.length <= 2 ? 72 : text.length === 3 ? 54 : 40);

/** What the key shows: the count (or why there is none), and whether it is stale. */
type Face = { readonly count: number | undefined; readonly stale: boolean };

function Check({ color }: { readonly color: Color }) {
  return <path d="M42 62 L64 84 L102 42" stroke={color} strokeWidth={12} strokeLinecap="round" fill="none" />;
}

function Due({ color, label, count, stale }: { readonly color: Color; readonly label: string } & Face) {
  const text = count === undefined ? (stale ? "?" : "…") : String(count);
  const mark = count === undefined ? (stale ? "offline" : undefined) : stale ? "stale" : undefined;
  return (
    <g>
      <g opacity={count === undefined || count === 0 ? DIM : 1}>
        {count === 0 ? (
          <Check color={color} />
        ) : (
          <text x={72} y={88} textAnchor="middle" fontSize={sizeOf(text)} fontWeight="bold" fill={color}>
            {text}
          </text>
        )}
        <text x={72} y={122} textAnchor="middle" fontSize={17} fill={color}>
          {label}
        </text>
      </g>
      {mark !== undefined && (
        <text x={72} y={26} textAnchor="middle" fontSize={16} fill="#8e8e93">
          {mark}
        </text>
      )}
    </g>
  );
}

/** A due-date key for one list; call it once for each place. */
export function due(list: keyof typeof DUE) {
  const { color, label } = DUE[list];
  return key({
    read: (view): Face => {
      const reading = view.data(omnifocus);
      return { count: reading.value?.[list], stale: reading.stale };
    },
    show: (face) => <Due color={color} label={label} {...face} />,
    tap: openUrl("omnifocus:///forecast"),
  });
}
