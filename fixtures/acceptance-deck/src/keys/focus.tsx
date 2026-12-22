/**
 * The focus timer's key and dial 6: two views of one timer, which is data
 * (sources/focus.ts), so they cannot disagree. The look is a table
 * by status, one ring, and a ternary for the glow.
 */
import { Lines, Ring, dial, key, type Color, type Press, type View } from "@liquideck/core";
import { PALETTE, mmss } from "./look.js";
import { focus, focusStatus, leftMs, pauseFocus, resetFocus, startFocus, type FocusStatus } from "../sources/focus.js";
import { roles } from "../roles.js";
import { focusLength } from "../state/focus-length.js";

const STATUS: Readonly<Record<FocusStatus, { readonly color: Color; readonly label: string; readonly lit: boolean; readonly breathe: number | undefined }>> = {
  stopped: { color: PALETTE.grey, label: "focus", lit: false, breathe: undefined },
  running: { color: PALETTE.indigo, label: "focus", lit: true, breathe: undefined },
  paused: { color: PALETTE.indigo, label: "paused", lit: false, breathe: undefined },
  done: { color: PALETTE.green, label: "focus", lit: true, breathe: 600 },
};

/** What both views read: the status and the time left, from the record, the length set on dial 6, and the clock. */
const readFocus = (view: View) => {
  const record = view.data(focus).value ?? { endsAt: undefined, pausedLeftMs: undefined };
  return { status: focusStatus(record, view.now), left: leftMs(record, view.state(focusLength), view.now) };
};

type Timer = ReturnType<typeof readFocus>;

/** Start when stopped or done, pause when running, resume when paused. */
const startPause: Press<Timer> = ({ status, left }, view) =>
  status === "running" ? pauseFocus({ leftMs: left }) : startFocus({ endsAt: new Date(view.now.getTime() + left) });

export const focusKey = key({
  read: readFocus,
  role: roles.focus,
  show: ({ status, left }) => {
    const { color, label, lit, breathe } = STATUS[status];
    return <Ring color={color} text={status === "done" ? "done" : mmss(left)} label={label} glow={lit ? 1 : 0} breathe={breathe} />;
  },
  tap: startPause,
  hold: resetFocus(),
});

export const focusDial = dial({
  read: readFocus,
  role: roles.focus,
  show: ({ status, left }) => <Lines lines={status === "done" ? ["done"] : [STATUS[status].label, mmss(left)]} color={status === "done" ? PALETTE.green : undefined} />,
  turn: (ticks, { status }) => (status === "stopped" ? focusLength.lengthen(ticks) : undefined),
  press: startPause,
  hold: resetFocus(),
});
