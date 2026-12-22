/**
 * Days on the deck's clock: the start and end of a local calendar day, and
 * whether a moment falls in a stretch of time.
 *
 * Both are pure functions of the moments they are given and read no clock
 * of their own, so a key passes `view.now`, a handler its message's `now`
 * and a run its context's `now`, and a test that fixes the deck's clock
 * fixes what they answer. A day is a day of the calendar in the local time
 * zone of the process running the deck (the user's Mac on the device, the
 * machine's for the test deck, which reads `@liquideck/testing`'s
 * `StartDeckOptions.at` as local time too), so a day that daylight saving
 * starts or ends is 23 or 25 hours long, never 24.
 *
 * This module is a leaf: it imports nothing.
 */

/**
 * A stretch of time: every moment at or after `start` and before `end`. The
 * end is the first moment after the span, so a day's end is the next day's
 * start and two spans that meet share no moment. {@link days} makes a span
 * with `end` after `start`. A span written by hand whose `end` is at or
 * before its `start`, or whose bounds are invalid `Date`s, holds no moment;
 * nothing checks it.
 *
 * @public
 */
export interface Span {
  /** The first moment in the span, when its end is after it. */
  readonly start: Date;
  /** The first moment after the span. */
  readonly end: Date;
}

/**
 * Local calendar days, counted from the day a moment falls in: from the
 * start of day `first` to the end of day `last`, where 0 is that day, 1 the
 * day after and -1 the day before. Each day runs from one local midnight
 * to the next (or from the first moment of the day, where midnight is
 * skipped by a change of the clocks), so the span holds whole calendar
 * days whatever their length: 23 or 25 hours on a day daylight saving
 * starts or ends.
 *
 * A day is a day of the calendar in the time zone of the process running
 * the deck. On the device that is the zone the user's Mac is set to, the
 * one its clock shows: the Stream Deck app starts the plugin with no `TZ`
 * in its environment (`findings/04-install-path.md`, "Runtime environment
 * is minimal"), so Node takes the system's zone. On the test deck it is the
 * zone of the machine running the tests, the one `@liquideck/testing`
 * reads `StartDeckOptions.at` in as local time. A test that compares a date
 * written as an instant (`new Date("…Z")`) with `days(view.now)`, and must
 * give the same answer on every machine, fixes the zone (`TZ`) as well as
 * the deck's clock.
 *
 * @example
 * ```ts
 * days(view.now);       // today
 * days(view.now, 1);    // tomorrow
 * days(view.now, 1, 3); // the three days after today
 * within(task.due, days(view.now)); // due today
 * ```
 *
 * @param moment - A moment in the day counted from, usually the deck's
 * `now`.
 * @param first - The first day of the span, in days from the moment's day;
 * 0 when left out.
 * @param last - The last day of the span, in days from the moment's day,
 * at or after `first`; `first` when left out, so the span is one day.
 * @returns The span from the first day's start to the last day's end.
 * @throws RangeError when `moment` is an invalid `Date`, when `first` or
 * `last` is not a whole number, or when `last` is before `first`.
 *
 * @public
 */
export function days(moment: Date, first = 0, last: number = first): Span {
  if (Number.isNaN(moment.getTime())) throw new RangeError("days needs a moment; got an invalid Date.");
  if (!Number.isInteger(first)) throw new RangeError(`days counts whole days; got ${String(first)} as the first day.`);
  if (!Number.isInteger(last)) throw new RangeError(`days counts whole days; got ${String(last)} as the last day.`);
  if (last < first) throw new RangeError(`days needs the last day at or after the first; got the first ${String(first)} and the last ${String(last)}.`);
  return { start: dayStart(moment, first), end: dayStart(moment, last + 1) };
}

/**
 * Whether a moment falls in a span: at or after its start and before its
 * end.
 *
 * @example
 * ```ts
 * within(task.due, days(view.now)); // due today
 * ```
 *
 * @param moment - The moment, such as a task's due date; `undefined` (a
 * task with none) and an invalid `Date` fall in no span.
 * @param span - The span, such as {@link days}`(view.now)`.
 * @returns True when the moment is at or after `span.start` and before
 * `span.end`; false for a missing or invalid moment.
 *
 * @public
 */
export function within(moment: Date | undefined, span: Span): boolean {
  const at = moment?.getTime() ?? Number.NaN;
  return at >= span.start.getTime() && at < span.end.getTime();
}

/**
 * The first moment of the local calendar day `offset` days after the one
 * `moment` falls in. Built from the day's local fields, so a midnight that a
 * change of the clocks skips resolves to the first moment that day has.
 * `setFullYear` starts at local midnight on an invalid Date and uses the
 * full year as given. The numeric Date constructor maps years 0–99 to 1900–1999.
 */
function dayStart(moment: Date, offset: number): Date {
  const day = new Date(Number.NaN);
  day.setFullYear(moment.getFullYear(), moment.getMonth(), moment.getDate() + offset);
  return day;
}
