/**
 * The due counts: one key each for past due, due today and due soon, in
 * OmniFocus's colours. The count is big with its label beneath; a count of
 * zero goes quiet in grey. A press opens Forecast, the one Mac view that
 * shows these states.
 *
 * No UI state: everything drawn is the source's data.
 */
import { Words, key } from "@liquideck/core";
import { omnifocus, openForecast } from "../sources/omnifocus.js";

/** Each count's colour (OmniFocus's red, orange and yellow) and label. */
const COUNTS = {
  pastDue: { color: "#ff3b30", label: "Past due" },
  dueToday: { color: "#ff9500", label: "Today" },
  dueSoon: { color: "#ffcc00", label: "Soon" },
} as const;

/** The quiet colour of a zero. */
const QUIET = "#636366";

export function due(count: keyof typeof COUNTS) {
  const { color, label } = COUNTS[count];
  return key({
    read: (view) => view.data(omnifocus),
    show: ({ value, stale, missingSecret }) => {
      const note = missingSecret ? `store ${missingSecret.name}` : stale ? `${label} (stale)` : label;
      const n = value?.[count];
      if (n === undefined) return <Words text="…" color={QUIET} label={note} size="large" />;
      return <Words text={String(n)} color={n > 0 ? color : QUIET} label={note} glow={n > 0 ? 1 : 0} size="large" />;
    },
    tap: openForecast(),
  });
}
