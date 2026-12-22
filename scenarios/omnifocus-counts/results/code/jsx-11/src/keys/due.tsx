/**
 * The three due keys: past due, due today and due soon, one factory and one
 * table. Each shows its count big in OmniFocus's colour with its label in
 * capitals beneath. No tasks dims it to grey with a check mark; past due
 * glows while it has tasks; stale counts are marked, never turned into a
 * zero; before the first report the key is a grey placeholder. A tap or a
 * hold opens that key's own perspective.
 */
import { Animate, key } from "@liquideck/core";
import { omnifocus, openDueSoon, openDueToday, openPastDue } from "../sources/omnifocus.js";

const GREY = "#8e8e93";
const DIM = 0.45;

const DUE = {
  pastDue: { color: "#ff3b30", label: "PAST DUE", glowMs: 2400, open: openPastDue },
  dueToday: { color: "#ff9500", label: "DUE TODAY", glowMs: undefined, open: openDueToday },
  dueSoon: { color: "#ffcc00", label: "DUE SOON", glowMs: undefined, open: openDueSoon },
} as const;

export function due(list: keyof typeof DUE) {
  const { color, label, glowMs, open } = DUE[list];
  return key({
    read: (view) => {
      const { value, stale, missingSecret } = view.data(omnifocus);
      return { count: value?.[list], stale, missingSecret };
    },
    show: ({ count, stale, missingSecret }) => {
      const lit = count !== undefined && count > 0;
      const paint = lit ? color : GREY;
      return (
        <g>
          {lit && glowMs !== undefined && (
            <Animate opacity={[0.15, 0.7]} period={glowMs} easing="in-out">
              <circle cx={72} cy={66} r={58} fill="none" stroke={color} strokeWidth={5} />
            </Animate>
          )}
          <g opacity={lit ? 1 : DIM}>
            {count === 0 ? (
              <path d="M50 70 L66 86 L96 48" fill="none" stroke={paint} strokeWidth={9} strokeLinecap="round" />
            ) : (
              <text x={72} y={86} textAnchor="middle" fontSize={count !== undefined && count > 99 ? 40 : 58} fontWeight="bold" fill={paint}>
                {count === undefined ? "…" : String(count)}
              </text>
            )}
            <text x={72} y={124} textAnchor="middle" fontSize={missingSecret ? 12 : 17} fontWeight="bold" fill={paint}>
              {missingSecret ? `store ${missingSecret.name}` : label}
            </text>
          </g>
          {stale && !missingSecret && (
            <text x={72} y={24} textAnchor="middle" fontSize={15} fill={GREY}>
              stale
            </text>
          )}
        </g>
      );
    },
    tap: open(),
    hold: open(),
  });
}
