/**
 * The three OmniFocus rings: one factory, one table. Each shows its list's
 * count in OmniFocus's colour, dim at zero, with past due breathing slowly
 * while it has a count. A tap opens Forecast.
 */
import { Ring, key, openUrl } from "@liquideck/core";
import { omnifocus } from "../sources/omnifocus.js";

const RINGS = {
  pastDue: { color: "#ff3b30", label: "past due", breathe: 3000 },
  dueToday: { color: "#ff9500", label: "due today", breathe: undefined },
  dueSoon: { color: "#ffcc00", label: "due soon", breathe: undefined },
} as const;

export function ring(list: keyof typeof RINGS) {
  const { color, label, breathe } = RINGS[list];
  return key({
    read: (view) => view.data(omnifocus),
    show: ({ value, stale, missingSecret }) => {
      const count = value?.[list].length;
      const shown = missingSecret ? `store ${missingSecret.name}` : stale && count !== undefined ? `${label} (stale)` : label;
      return (
        <Ring
          color={color}
          text={count === undefined ? "…" : String(count)}
          label={shown}
          glow={count ? 1 : 0}
          breathe={count ? breathe : undefined}
        />
      );
    },
    tap: openUrl("omnifocus:///forecast"),
  });
}
