/**
 * The count badges: a big count with its label in capitals under it, one key
 * each for past due, due today and due soon, in OmniFocus's own colours. A
 * count of zero is dimmed; past due above zero is at full red. A tap opens
 * Forecast, which shows past due and today together (the Mac has no URL for
 * one state alone). The three keys are one factory and one table.
 */
import { key, openUrl } from "@liquideck/core";
import type { Color } from "@liquideck/core";

import { OMNIFOCUS_DUE_SOON_DAYS, omnifocus } from "../sources/omnifocus.js";

const BADGES = {
  pastDue: { color: "#ff3b30", label: "PAST DUE" },
  dueToday: { color: "#ff9500", label: "TODAY" },
  dueSoon: { color: "#ffcc00", label: `SOON · ${OMNIFOCUS_DUE_SOON_DAYS}D` },
} as const;

/** How dim a key is at zero, before a first reading, or without a key to read with. */
const DIM = 0.35;

/** Forecast, where OmniFocus shows past due and today together. */
const openForecast = () => openUrl("omnifocus:///forecast");

/** The count in `color`, `label` beneath it, and a small grey note above when there is one. */
function Badge({ color, text, label, note, lit }: { readonly color: Color; readonly text: string; readonly label: string; readonly note: string | undefined; readonly lit: boolean }) {
  return (
    <g opacity={lit ? 1 : DIM}>
      <text x={72} y={92} textAnchor="middle" fontSize={70} fontWeight="bold" fill={color}>
        {text}
      </text>
      <text x={72} y={124} textAnchor="middle" fontSize={20} fontWeight="bold" fill={color}>
        {label}
      </text>
      {note !== undefined && (
        <text x={72} y={26} textAnchor="middle" fontSize={16} fill="#8e8e93">
          {note}
        </text>
      )}
    </g>
  );
}

/** One badge key, for the count it names. */
export function dueBadge(count: keyof typeof BADGES) {
  const { color, label } = BADGES[count];
  return key({
    read: (view) => {
      const { value, stale, missingSecret } = view.data(omnifocus);
      return { n: value?.[count], stale, missing: missingSecret?.name };
    },
    show: ({ n, stale, missing }) => (
      <Badge
        color={color}
        text={n === undefined ? "–" : String(n)}
        label={label}
        note={missing !== undefined ? `store ${missing}` : stale ? "stale" : undefined}
        lit={n !== undefined && n > 0}
      />
    ),
    tap: openForecast(),
  });
}
