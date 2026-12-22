/**
 * A toast on the strip: the latest notification across all six slices, its
 * title, message and when it happened. An info toast shows for 3 s and
 * slides down; an urgent one stays until tapped. A tap dismisses either.
 * While no toast shows, the dials' slices are the dials' own.
 *
 * Which toasts were dismissed is deck UI state: losing it on an unplug is
 * harmless, since the notifications are gone too.
 */
import { Animate, state, stripLayer, type Color, type Message } from "@liquideck/core";
import { PALETTE, clockText } from "./look.js";
import { notifications } from "../sources/notifications.js";

const SHOW_MS = 3_000;
const SLIDE_MS = 300;

const LEVELS: Readonly<Record<"info" | "urgent", { readonly background: Color; readonly stays: boolean }>> = {
  info: { background: PALETTE.darkGrey, stays: false },
  urgent: { background: PALETTE.red, stays: true },
};

/** Every notification numbered up to this one was dismissed. */
const dismissed = state({ initial: -1, on: { upTo: (_, { payload: seq }: Message<number>) => seq } });

export const toast = stripLayer({
  read: (view) => ({ latest: view.data(notifications).value?.at(-1), dismissedUpTo: view.state(dismissed), now: view.now }),
  show: ({ latest, dismissedUpTo, now }) => {
    if (latest === undefined || latest.seq <= dismissedUpTo) return null;
    const { background, stays } = LEVELS[latest.level];
    const leaves = stays ? undefined : new Date(latest.at.getTime() + SHOW_MS);
    if (leaves !== undefined && now.getTime() >= leaves.getTime() + SLIDE_MS) return null;
    return (
      <Animate translate={[[0, 0], [0, 100]]} start={leaves} duration={SLIDE_MS} easing="in">
        <rect width={1200} height={100} fill={background} />
        <text x={24} y={42} fontSize={30} fontWeight="bold" fill={PALETTE.white}>
          {latest.title}
        </text>
        <text x={24} y={80} fontSize={24} fill={PALETTE.white}>
          {latest.message}
        </text>
        <text x={1176} y={42} fontSize={24} textAnchor="end" fill={PALETTE.white}>
          {clockText(latest.time)}
        </text>
      </Animate>
    );
  },
  tap: ({ latest }) => latest && dismissed.upTo(latest.seq),
});
