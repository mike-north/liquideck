/**
 * The three due counts: past due, due today and due soon, one key each, made
 * by one factory from one table. The count is large and centred, the label
 * sits under it, and the background deepens in the list's OmniFocus colour as
 * the count grows. Zero is a dim key with a green check. Before the first
 * answer the key shows "…", never 0; when OmniFocus stops answering, the last
 * count stays, dimmed, with "offline" (or the missing secret) on top.
 *
 * A press opens the list's custom perspective when PERSPECTIVES names one,
 * and Forecast otherwise. None of the keys holds UI state.
 */
import { key } from "@liquideck/core";
import {
  OMNIFOCUS_DUE_SOON_DAYS,
  openForecast,
  openPerspective,
  omnifocus,
  type List,
} from "../sources/omnifocus.js";

/**
 * The name of the custom perspective each key opens (OmniFocus Pro). Fill a
 * name in, such as "Past Due", to open that perspective; leave it empty and
 * the key opens Forecast, which shows past due and due today together.
 */
export const PERSPECTIVES: Readonly<Record<List, string>> = {
  pastDue: "",
  dueToday: "",
  dueSoon: "",
};

/** Per list: its label, the ink on its backgrounds and the background for each level of count (0 is the neutral one). */
const LISTS = {
  pastDue: { label: "Past due", ink: "#ffffff", fills: ["#2c2c2e", "#6b2724", "#a42f29", "#dd362d"] },
  dueToday: { label: "Due today", ink: "#ffffff", fills: ["#2c2c2e", "#6b4613", "#a4650c", "#dd8304"] },
  dueSoon: { label: `Due soon · ${OMNIFOCUS_DUE_SOON_DAYS}d`, ink: "#1c1c1e", fills: ["#2c2c2e", "#6b5a13", "#a4860c", "#ddb204"] },
} as const;

/** How deep the background is for a count: 0 for none, then 1-2, 3-5 and 6 or more. */
const levelOf = (count: number) => (count === 0 ? 0 : count <= 2 ? 1 : count <= 5 ? 2 : 3);

export function dueKey(list: List, perspectives: Readonly<Record<List, string>> = PERSPECTIVES) {
  const { label, ink, fills } = LISTS[list];
  const perspective = perspectives[list].trim();
  return key({
    read: (view) => {
      const { value, stale, missingSecret } = view.data(omnifocus);
      return { count: value?.[list].length, stale, missingSecret };
    },
    show: ({ count, stale, missingSecret }) => {
      const level = count === undefined ? 0 : levelOf(count);
      // Light text on the neutral background even for dark-ink lists.
      const text = level === 0 ? "#ffffff" : ink;
      const mark = missingSecret ? `store ${missingSecret.name}` : stale ? "offline" : undefined;
      const digits = String(count);
      return (
        <g>
          <rect width={144} height={144} fill={fills[level]} />
          <g opacity={stale ? 0.5 : 1}>
            {count === undefined ? (
              <text x={72} y={86} textAnchor="middle" fontSize={56} fill="#8e8e93">
                …
              </text>
            ) : count === 0 ? (
              <path d="M44 74 L64 94 L100 52" stroke="#34c759" strokeWidth={10} strokeLinecap="round" fill="none" />
            ) : (
              <text x={72} y={90} textAnchor="middle" fontSize={digits.length > 2 ? 44 : 64} fontWeight="bold" fill={text}>
                {digits}
              </text>
            )}
            <text x={72} y={126} textAnchor="middle" fontSize={label.length > 11 ? 16 : 20} fill={text}>
              {label}
            </text>
          </g>
          {mark !== undefined && (
            <text x={72} y={26} textAnchor="middle" fontSize={mark.length > 12 ? 14 : 16} fontWeight="bold" fill={text}>
              {mark}
            </text>
          )}
        </g>
      );
    },
    tap: () => (perspective === "" ? openForecast() : openPerspective(perspective)),
  });
}
