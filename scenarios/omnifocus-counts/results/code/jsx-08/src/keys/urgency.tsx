/**
 * The urgency tiles: one key per OmniFocus list, in OmniFocus's own look, a
 * big count with its label in capitals beneath. The tile lights in its
 * colour only while the list has tasks; at zero it is dark grey with a check
 * mark. A list that cannot be read is drawn differently from a zero: the last
 * count dimmed with a dashed edge and "STALE", "…" before the first answer,
 * and `store <secret>` while the API key is missing. A press opens Forecast.
 */
import { key, openUrl, type Color } from "@liquideck/core";
import { DUE_SOON_DAYS, omnifocus } from "../sources/omnifocus.js";

const TILES = {
  pastDue: { color: "#ff3b30", ink: "#ffffff", label: "PAST DUE", note: undefined },
  dueToday: { color: "#ff9500", ink: "#1c1c1e", label: "DUE TODAY", note: undefined },
  dueSoon: { color: "#ffcc00", ink: "#1c1c1e", label: "DUE SOON", note: `NEXT ${DUE_SOON_DAYS} DAYS` },
} as const;

const QUIET = "#2c2c2e";
const GREY = "#8e8e93";

type Look = {
  readonly fill: Color;
  readonly ink: Color;
  readonly big: string | undefined;
  readonly label: string;
  readonly note: string | undefined;
  readonly dim: boolean;
  readonly check: boolean;
};

/** The tile's face: a count, a check, or one of the words for a list nobody can read. */
function Tile({ fill, ink, big, label, note, dim, check }: Look) {
  return (
    <g opacity={dim ? 0.6 : 1}>
      <rect x={4} y={4} width={136} height={136} rx={18} fill={fill} stroke={dim ? ink : "none"} strokeWidth={dim ? 3 : 0} strokeDasharray="8 6" />
      {check && <path d="M50 66 L66 82 L96 48" stroke={ink} strokeWidth={10} strokeLinecap="round" fill="none" />}
      {big !== undefined && (
        <text x={72} y={note === undefined ? 84 : 76} textAnchor="middle" fontSize={big.length > 2 ? 44 : 60} fontWeight="bold" fill={ink}>
          {big}
        </text>
      )}
      <text x={72} y={note === undefined ? 114 : 98} textAnchor="middle" fontSize={16} fontWeight="bold" fill={ink}>
        {label}
      </text>
      {note !== undefined && (
        <text x={72} y={120} textAnchor="middle" fontSize={13} fill={ink}>
          {note}
        </text>
      )}
    </g>
  );
}

/** One urgency tile, by the list it counts. */
export function urgency(list: keyof typeof TILES) {
  const { color, ink, label, note } = TILES[list];
  return key({
    read: (view) => {
      const reading = view.data(omnifocus);
      return { count: reading.value?.[list].length, stale: reading.stale, secret: reading.missingSecret?.name };
    },
    show: ({ count, stale, secret }) => {
      if (secret !== undefined) {
        return (
          <g>
            <rect x={4} y={4} width={136} height={136} rx={18} fill={QUIET} stroke={GREY} strokeWidth={3} strokeDasharray="8 6" />
            <text x={72} y={58} textAnchor="middle" fontSize={22} fontWeight="bold" fill="#ffffff">
              store
            </text>
            <text x={72} y={86} textAnchor="middle" fontSize={17} fill="#ffffff">
              {secret}
            </text>
            <text x={72} y={118} textAnchor="middle" fontSize={14} fill={GREY}>
              {label}
            </text>
          </g>
        );
      }
      if (count === undefined) return <Tile fill={QUIET} ink={GREY} big={stale ? "?" : "…"} label={label} note={note} dim={stale} check={false} />;
      const lit = count > 0;
      return <Tile fill={lit ? color : QUIET} ink={lit ? ink : GREY} big={lit ? String(count) : undefined} label={label} note={note} dim={stale} check={!lit} />;
    },
    tap: openUrl("omnifocus:///forecast"),
  });
}
