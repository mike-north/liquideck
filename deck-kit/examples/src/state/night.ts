/**
 * Night mode: on from a tap until the next tap or 08:00. It is UI state:
 * it changes nothing in the world, so losing it on an unplug costs only a
 * tap. It is the deck's, made at module scope, because the style and the
 * Night key both read it.
 */
import { state } from "@liquideck/core";

/** 08:00 on the morning after `now`, or on the same morning before 08:00. */
function nextMorning(now: Date): Date {
  const morning = new Date(now);
  morning.setHours(8, 0, 0, 0);
  if (morning.getTime() <= now.getTime()) morning.setDate(morning.getDate() + 1);
  return morning;
}

export const night = state({
  initial: { on: false, until: undefined as Date | undefined },
  on: {
    toggle: (current, { now }) => (current.on ? { on: false, until: undefined } : { on: true, until: nextMorning(now) }),
  },
  expires: (current) => current.until,
});
