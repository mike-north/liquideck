/**
 * A toast on the strip: the latest notification across all six slices. An
 * info toast shows for 3 s and slides down; an urgent one stays until
 * tapped. A tap dismisses either. While no toast shows, each slice is its
 * dial's own. Each line is cut to the strip's width less a 24 px margin
 * at each side, in the same bold face and size used to draw it.
 *
 * The slide is declared: an `animate` node with its start, length and
 * easing, which the deck draws against its one clock. Which toasts were
 * dismissed is deck UI state: losing it on an unplug is harmless, since the
 * notifications are gone too.
 */
import { Animate, cutLine, state, stripLayer, type Message } from "@liquideck/core";
import { notifications } from "../sources/notifications.js";

const SHOW_MS = 3_000;
const SLIDE_MS = 300;

const LEVELS = {
  // The info background grey is this example design's own choice.
  info: { background: "#3a3a3c", stays: false },
  urgent: { background: "#ff3b30", stays: true },
} as const;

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
        <text x={24} y={42} fontSize={30} fontWeight="bold" fill="#ffffff">
          {cutLine(latest.title, { width: 1200 - 2 * 24, fontSize: 30 })}
        </text>
        <text x={24} y={80} fontSize={24} fontWeight="bold" fill="#ffffff">
          {cutLine(latest.message, { width: 1200 - 2 * 24, fontSize: 24 })}
        </text>
      </Animate>
    );
  },
  tap: ({ latest }) => latest && dismissed.upTo(latest.seq),
});
