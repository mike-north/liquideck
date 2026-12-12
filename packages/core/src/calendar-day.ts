/** Calendar validation shared by client dates and dates read from kept data. */

/**
 * Check a written ISO day whose year, month and day syntax has already been
 * checked. Validate the day independently of the time and offset, which may
 * place the instant on a different day or bring it into native Date's range.
 *
 * @internal
 */
export function isRealCalendarDay(day: string): boolean {
  // Gregorian leap years repeat every 400 years. A representative year
  // keeps the round trip within native Date's range, even for signed years.
  const year = 2000 + (Number(day.slice(0, -6)) % 400);
  const calendarDay = `${String(year)}${day.slice(-6)}`;
  const calendar = new Date(`${calendarDay}T00:00:00Z`);
  return Number.isFinite(calendar.getTime()) && calendar.toISOString().slice(0, 10) === calendarDay;
}
