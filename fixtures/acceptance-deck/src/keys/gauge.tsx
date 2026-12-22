/**
 * A gauge dial: one of the Mac's loads as a half-circle meter on its strip
 * slice. Turning steps through the gauges; 20 s after the last turn it is
 * back on the first.
 *
 * The dial is a higher-order control: `gaugeDial()` makes its own UI state,
 * so two gauge dials turn on their own. The revert is derived from when it
 * was turned, so nothing has to wake for it.
 */
import { dial, state, type Color, type Message } from "@liquideck/core";
import { PALETTE } from "./look.js";
import { system } from "../sources/system.js";
import { roles } from "../roles.js";

type Load = "cpu" | "memory" | "disk" | "battery";

interface Gauge {
  readonly load: Load;
  readonly label: string;
  readonly color: Color;
}

const GAUGES: readonly [Gauge, ...Gauge[]] = [
  { load: "cpu", label: "CPU", color: PALETTE.green },
  { load: "memory", label: "Memory", color: PALETTE.blue },
  { load: "disk", label: "Disk", color: PALETTE.purple },
  { load: "battery", label: "Battery", color: PALETTE.yellow },
];

const REVERT_MS = 20_000;

interface Turned {
  readonly index: number;
  readonly turnedAt: Date;
}

/** The gauge showing: the one turned to, until 20 s after the turn. */
const shownIndex = ({ index, turnedAt }: Turned, now: Date) => (now.getTime() - turnedAt.getTime() >= REVERT_MS ? 0 : index);

/** A half-circle meter, 200 × 100: the track, the value's arc in its colour, and the reading beneath. */
function Meter({ label, value, color }: { readonly label: string; readonly value: number | undefined; readonly color: Color }) {
  const point = (share: number) => {
    const angle = Math.PI * (1 - share);
    return `${String(100 + 60 * Math.cos(angle))} ${String(76 - 60 * Math.sin(angle))}`;
  };
  const arc = (share: number) => `M 40 76 A 60 60 0 0 1 ${point(share)}`;
  return (
    <g>
      <path d={arc(1)} stroke={PALETTE.darkGrey} strokeWidth={10} strokeLinecap="round" fill="none" />
      {value !== undefined && value > 0 && <path d={arc(Math.min(value, 100) / 100)} stroke={color} strokeWidth={10} strokeLinecap="round" fill="none" />}
      <text x={100} y={96} textAnchor="middle" fontSize={18} fill={PALETTE.white}>
        {`${label} ${value === undefined ? "…" : `${String(value)}%`}`}
      </text>
    </g>
  );
}

export function gaugeDial() {
  const turned = state({
    // The cast types the state itself (its `S`), which the lint rule does not see.
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion
    initial: { index: 0, turnedAt: new Date(0) } as Turned,
    on: {
      turn: (gauge, { now, payload: ticks }: Message<number>) => ({
        index: (((shownIndex(gauge, now) + ticks) % GAUGES.length) + GAUGES.length) % GAUGES.length,
        turnedAt: now,
      }),
    },
  });
  return dial({
    read: (view) => ({ gauge: GAUGES[shownIndex(view.state(turned), view.now)] ?? GAUGES[0], loads: view.data(system).value }),
    role: roles.gauge,
    show: ({ gauge, loads }) => <Meter label={gauge.label} value={loads?.[gauge.load]} color={gauge.color} />,
    turn: (ticks) => turned.turn(ticks),
  });
}
