/**
 * The focus timer's key and dial 6: two views of one timer. The timer is
 * data (../sources/focus.ts), so the two cannot disagree. The look is a
 * table by status, one ring or one meter, and a ternary for the text.
 */
import { Ring, dial, key, type Press, type View } from "@liquideck/core";
import { focus, focusStatus, leftMs, pauseFocus, resetFocus, startFocus } from "../sources/focus.js";
import { roles } from "../roles.js";
import { focusLength } from "../state/focus-length.js";
import { Meter } from "./meter.js";

const STATUS = {
  // The stopped grey is this example design's own choice.
  stopped: { color: "#8e8e93", label: "focus", lit: false, breathe: undefined },
  running: { color: "#5e5ce6", label: "focus", lit: true, breathe: undefined },
  paused: { color: "#5e5ce6", label: "paused", lit: false, breathe: undefined },
  done: { color: "#34c759", label: "focus", lit: true, breathe: 600 },
} as const;

/** "25:00" for a length in milliseconds, rounded up to the second. */
const mmss = (ms: number) => {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
};

/** What both views read: the status, the time left and the length set, from the record, dial 6 and the clock. */
const readFocus = (view: View) => {
  const record = view.data(focus).value ?? { endsAt: undefined, pausedLeftMs: undefined, ended: undefined };
  const minutes = view.state(focusLength);
  return { status: focusStatus(record, view.now), left: leftMs(record, minutes, view.now), lengthMs: minutes * 60_000 };
};

type Timer = ReturnType<typeof readFocus>;

/** Start when stopped or done, pause when running, resume when paused. */
const startPause: Press<Timer> = ({ status, left }, view) =>
  status === "running" ? pauseFocus(left) : startFocus({ endsAt: new Date(view.now.getTime() + left) });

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
  show: ({ status, left, lengthMs }) => {
    const { color, label, lit } = STATUS[status];
    return <Meter share={status === "stopped" ? 0 : 1 - left / lengthMs} color={color} text={status === "done" ? "done" : `${label} ${mmss(left)}`} lit={lit} />;
  },
  turn: (ticks, { status }) => (status === "stopped" ? focusLength.lengthen(ticks) : undefined),
  press: startPause,
  hold: resetFocus(),
});
