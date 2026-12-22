/**
 * The OmniFocus cascade's deck state: which ring's list is open over Work
 * row 2, and when the cascade was last touched. This is the only part of
 * the cascade that outlives the row (the chosen task is the row's own, in
 * keys/omnifocus.tsx), and tasks finished from the deck are hidden by what
 * `completeTask` and `deferToTomorrow` expect, not by state here.
 */
import { state, type Message } from "@liquideck/core";
import type { List } from "../sources/omnifocus.js";

interface Cascade {
  readonly list: List | undefined;
  readonly touchedAt: Date;
}

const closed: Cascade = { list: undefined, touchedAt: new Date(0) };

/** The open list: open until 20 s pass with no tap in the cascade, derived from when it was last touched. */
export const openList = (cascade: Cascade, now: Date) => (now.getTime() - cascade.touchedAt.getTime() < 20_000 ? cascade.list : undefined);

export const cascade = state({
  initial: closed,
  on: {
    /** A ring tapped: open its list, show another ring's, or close the open one. */
    ring: (cascade, { now, payload: list }: Message<List>) => (openList(cascade, now) === list ? closed : { list, touchedAt: now }),
    touch: (cascade, { now }) => ({ ...cascade, touchedAt: now }),
    close: () => closed,
  },
});
