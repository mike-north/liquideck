/**
 * Dates at a client's boundary. A fetch parses before business
 * logic can discard an unreadable date; shapes validate the data that
 * logic returns. Only nullish values mean no date; calendar dates belong
 * to the same local day that `days` and `within` use.
 */
import { isRealCalendarDay } from "./calendar-day.js";

/**
 * The ISO calendar forms accepted at the boundary: YYYY-MM-DD, optionally
 * followed by THH:mm, seconds and fractional seconds, and Z or a numeric
 * offset. Anchoring excludes legacy date-like prose and surrounding text.
 * Calendar validity is checked separately because Date normalizes overflow.
 */
const ISO_CALENDAR = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])(?:T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?)?$/;

/**
 * Parse a client's date before comparing, counting or returning it in a
 * source's data. Only `null` and `undefined` mean no date. A valid `Date`
 * is returned as is; malformed values throw so the refresh fails rather
 * than silently leaving out an item.
 *
 * Strings must be ISO calendar dates (`YYYY-MM-DD`) or date-times
 * (`YYYY-MM-DDTHH:mm`, optionally with seconds, fractional seconds, and
 * `Z` or an offset written as `+HH:mm` or `-HH:mm`). Impossible calendar
 * dates, times and offsets are refused. Other ISO forms are not accepted.
 * Fractional seconds are truncated to millisecond precision.
 *
 * A date-only string such as `2026-11-04` means local midnight of that
 * calendar day, so it falls in that day's {@link days} span even west of
 * UTC. A date-time without an offset is also local to the process's zone;
 * `Z` or an offset fixes the instant. Local times skipped or repeated by a
 * clock change follow JavaScript's Date rules: advance through a gap and
 * choose the earlier occurrence of a repeated time.
 *
 * @example
 * ```ts
 * import { days, parseDate, within } from "@liquideck/core";
 *
 * const due = parseDate("2026-11-04");
 * const now = new Date("2026-11-04T12:00:00");
 * if (due !== undefined && within(due, days(now))) console.log("Due today");
 * ```
 *
 * @param value - The client's `Date`, ISO calendar string, `null` or
 * `undefined`. Other types are refused without coercion.
 * @returns The same valid `Date` object, a parsed `Date` for an ISO
 * calendar string, or `undefined` only for `null` or `undefined`.
 * @throws TypeError for a value of any other type.
 * @throws RangeError for an invalid `Date`, an empty or non-ISO string,
 * or a string with an impossible calendar date, time or offset.
 *
 * @public
 */
export function parseDate(value: unknown): Date | undefined {
  if (value === null || value === undefined) return undefined;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) throw new RangeError("parseDate needs a valid Date.");
    return value;
  }
  if (typeof value !== "string") throw new TypeError("parseDate needs a Date, an ISO calendar string, null or undefined.");
  if (!ISO_CALENDAR.test(value)) throw new RangeError("parseDate needs an ISO calendar date or date-time.");
  if (!isRealCalendarDay(value.slice(0, 10))) throw new RangeError("parseDate needs a real calendar day.");
  const date = new Date(value.length === 10 ? `${value}T00:00:00` : value);
  if (Number.isNaN(date.getTime())) throw new RangeError("parseDate needs a valid ISO date.");
  return date;
}
