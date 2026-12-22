/**
 * The focus timer's length before it starts, set on dial 6: 5 to 90
 * minutes in steps of 5. The only part of the timer that is UI state; the
 * running timer is data (../sources/focus.ts).
 */
import { state, type Message } from "@liquideck/core";

export const focusLength = state({
  initial: 25,
  on: {
    lengthen: (minutes, { payload: ticks }: Message<number>) => Math.min(90, Math.max(5, minutes + 5 * ticks)),
  },
});
