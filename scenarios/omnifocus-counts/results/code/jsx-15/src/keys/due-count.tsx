/**
 * The due counts: three keys, one design. Each shows how many OmniFocus
 * tasks are on one list (past due, due today, due soon) in OmniFocus's own
 * colour, the count big and a small-caps label under it. Task names are never
 * drawn. A tap opens Forecast.
 *
 * Faces: a count; a calm check and "clear" when the list is empty; a dimmed
 * "…" before OmniFocus first answers; the last count dimmed and tagged
 * "stale" when a refresh fails (never a 0 the world did not say); and, when
 * the macts key is not stored, the tag names the secret instead.
 */
import { key, type Color } from "@liquideck/core";
import { DUE_SOON_DAYS, omnifocus, openForecast } from "../sources/omnifocus.js";

/** OmniFocus's colours: red overdue, orange due today, yellow due soon. */
const LISTS = {
  pastDue: { color: "#ff3b30", label: "PAST DUE" },
  dueToday: { color: "#ff9500", label: "DUE TODAY" },
  dueSoon: { color: "#ffcc00", label: `DUE SOON · ${DUE_SOON_DAYS}D` },
} as const;

const MUTED = "#8e8e93";
const DIM = 0.45;

/** The count's size: three digits and more shrink to stay inside the key. */
const countSize = (text: string) => (text.length <= 2 ? 72 : text.length === 3 ? 56 : 42);

function Face({ color, label, text, tag, dimmed }: { readonly color: Color; readonly label: string; readonly text: string; readonly tag: string | undefined; readonly dimmed: boolean }) {
  return (
    <g opacity={dimmed ? DIM : 1}>
      {text === "clear" ? (
        <path d="M 48 78 L 66 96 L 98 56" stroke={color} strokeWidth={9} strokeLinecap="round" fill="none" />
      ) : (
        <text x={72} y={96} textAnchor="middle" fontSize={countSize(text)} fontWeight="bold" fill={color}>
          {text}
        </text>
      )}
      {tag !== undefined && (
        <text x={72} y={28} textAnchor="middle" fontSize={13} fill={MUTED}>
          {tag}
        </text>
      )}
      <text x={72} y={128} textAnchor="middle" fontSize={15} fill={text === "clear" ? MUTED : color}>
        {label}
      </text>
    </g>
  );
}

export function dueCount(list: keyof typeof LISTS) {
  const { color, label } = LISTS[list];
  return key({
    read: (view) => view.data(omnifocus),
    show: ({ value, stale, missingSecret }) => {
      const count = value?.[list].length;
      const tag = missingSecret ? `store ${missingSecret.name}` : stale ? "STALE" : count === 0 ? "CLEAR" : undefined;
      if (count === undefined) return <Face color={color} label={label} text="…" tag={tag} dimmed />;
      if (count === 0) return <Face color={MUTED} label={label} text="clear" tag={tag} dimmed={stale} />;
      return <Face color={color} label={label} text={String(count)} tag={tag} dimmed={stale} />;
    },
    tap: openForecast(),
  });
}
