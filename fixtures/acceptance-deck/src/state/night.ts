/**
 * Night mode: on from a tap until the next tap or 08:00. It is UI state.
 * Losing it on an unplug is acceptable, and it changes nothing
 * in the world. As data it would be a Focus mode the toggle sets through a
 * Shortcut and a source reads back, so Night would survive a replug and
 * follow the Mac's own schedule.
 */
import { state } from "@liquideck/core";

/** The next 08:00 after a moment, when Night mode turns itself off. */
function nextMorning(after: Date): Date {
  const morning = new Date(after);
  morning.setHours(8, 0, 0, 0);
  if (morning <= after) morning.setDate(morning.getDate() + 1);
  return morning;
}

export const night = state({
  initial: { on: false, until: undefined as Date | undefined },
  on: {
    toggle: (night, { now }) => (night.on ? { on: false, until: undefined } : { on: true, until: nextMorning(now) }),
  },
  expires: (night) => night.until,
});
