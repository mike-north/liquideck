/**
 * The three OmniFocus counts: past due (red), due today (orange) and due
 * soon (yellow), each a ring with the count large and a small label under it.
 * One factory and one table. A tap opens OmniFocus on the first (most urgent)
 * task of the key's own list, so it can be marked done; with an empty list,
 * no data or stale data it opens Forecast. A hold always opens Forecast.
 *
 * Past due is urgent (lit, red, breathing) only while there is something past
 * due; at zero it rests in grey. The other two light up when they have a count
 * and rest dim at a real 0. A count the source did not deliver is never drawn
 * as 0: before the first answer, or after a first failed fetch, the ring shows
 * "…"; after a failed refresh it keeps the last count and the label says
 * "(stale)". A missing secret replaces the label with the store-key hint.
 */
import { Ring, key } from "@liquideck/core";
import { omnifocus, openForecast, openTask } from "../sources/omnifocus.js";

const COUNTS = {
  pastDue: { color: "#ff3b30", restColor: "#8e8e93", label: "past due", breathe: 1200 },
  dueToday: { color: "#ff9500", restColor: "#ff9500", label: "due today", breathe: undefined },
  dueSoon: { color: "#ffcc00", restColor: "#ffcc00", label: "due soon", breathe: undefined },
} as const;

/** The key for one list: its count, its look from the table, and Forecast on a press. */
export function count(list: keyof typeof COUNTS) {
  const { color, restColor, label, breathe } = COUNTS[list];
  return key({
    read: (view) => {
      const { value, stale, missingSecret } = view.data(omnifocus);
      // Sorted earliest due first by the source; undefined when empty or not delivered.
      return { count: value?.[list].length, first: value?.[list][0]?.id, stale, missingSecret };
    },
    show: ({ count, stale, missingSecret }) => {
      const lit = count !== undefined && count > 0;
      return (
        <Ring
          color={lit ? color : restColor}
          text={count === undefined ? "…" : String(count)}
          label={missingSecret ? `store ${missingSecret.name}` : stale ? `${label} (stale)` : label}
          glow={lit ? 1 : 0}
          breathe={lit ? breathe : undefined}
        />
      );
    },
    // A stale list may name a task already done, so only fresh data opens a task.
    tap: ({ first, stale }) => (first !== undefined && !stale ? openTask(first) : openForecast()),
    // The task link is unverified on the Mac and a failed link cannot be detected: Forecast stays reachable.
    hold: openForecast(),
  });
}
