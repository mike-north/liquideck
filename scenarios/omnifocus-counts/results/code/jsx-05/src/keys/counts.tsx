/**
 * The three OmniFocus count keys: one factory, one table. Each draws its
 * count big on a tinted face under a small-caps label; a zero is dimmed, a
 * stale count keeps its number with a small mark, and a missing secret
 * says which one to store. A tap opens the count's perspective.
 */
import { key, type Color } from "@liquideck/core";
import { omnifocus, openPerspective } from "../sources/omnifocus.js";

const COUNTS = {
  pastDue: { color: "#ff3b30", tint: "#3a1412", label: "PAST DUE" },
  dueToday: { color: "#ff9500", tint: "#3a2408", label: "TODAY" },
  dueSoon: { color: "#ffcc00", tint: "#3a3008", label: "SOON" },
} as const;

/** The face: tint, label, big number and, when there is one, a small note beneath. */
function CountFace(props: { readonly color: Color; readonly tint: Color; readonly label: string; readonly text: string; readonly dimmed: boolean; readonly note: string | undefined }) {
  return (
    <g>
      <rect width={144} height={144} rx={16} fill={props.tint} />
      <g opacity={props.dimmed ? 0.35 : 1}>
        <text x={72} y={32} textAnchor="middle" fontSize={20} fontWeight="bold" fill={props.color}>
          {props.label}
        </text>
        <text x={72} y={100} textAnchor="middle" fontSize={64} fontWeight="bold" fill={props.color}>
          {props.text}
        </text>
      </g>
      {props.note !== undefined && (
        <text x={72} y={130} textAnchor="middle" fontSize={props.note.length > 8 ? 14 : 16} fill="#c7c7cc">
          {props.note}
        </text>
      )}
    </g>
  );
}

export function countKey(count: keyof typeof COUNTS) {
  const { color, tint, label } = COUNTS[count];
  return key({
    read: (view) => view.data(omnifocus),
    show: ({ value, stale, missingSecret }) => {
      const n = value?.[count];
      const note = missingSecret ? `store ${missingSecret.name}` : stale ? "stale" : undefined;
      return <CountFace color={color} tint={tint} label={label} text={n === undefined ? "…" : String(n)} dimmed={n === 0} note={note} />;
    },
    tap: () => openPerspective(count),
  });
}
