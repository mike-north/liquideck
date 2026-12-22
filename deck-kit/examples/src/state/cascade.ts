/**
 * Which list the cascade shows over row 1, and when it was last touched.
 * The deck's, because a ring opens it and the cascade's own keys close it.
 * It closes 20 s after the last tap in it: the close is derived from when
 * it was touched, so nothing has to wake for it.
 */
import { state, type Message } from "@liquideck/core";
import type { List } from "../sources/omnifocus.js";

interface Cascade {
  readonly list: List | undefined;
  readonly touchedAt: Date;
}

const closed: Cascade = { list: undefined, touchedAt: new Date(0) };

/** The open list: open until 20 s pass with no tap in the cascade. */
export const openList = (cascade: Cascade, now: Date): List | undefined =>
  now.getTime() - cascade.touchedAt.getTime() < 20_000 ? cascade.list : undefined;

export const cascade = state({
  initial: closed,
  on: {
    /** A ring tapped: open its list, or close it when it is the one open. */
    ring: (current, { now, payload: list }: Message<List>) => (openList(current, now) === list ? closed : { list, touchedAt: now }),
    touch: (current, { now }) => ({ ...current, touchedAt: now }),
    close: () => closed,
  },
});
