# Dates from a client

A fetch may need a date before it returns data: to count tasks, compare due
moments or sort a list. `parseDate(value)` from `@liquideck/core` owns the
conversion of a client's date at that boundary. Only `null` and
`undefined` return `undefined`, meaning no date. A valid `Date` returns
as the same object; an invalid `Date` throws `RangeError`. Every other
non-string type, including a number, throws `TypeError` without coercion.

A string must use ISO calendar notation before it is parsed: `YYYY-MM-DD`,
optionally followed by `THH:mm`, seconds, fractional seconds, and `Z` or
an offset written as `+HH:mm` or `-HH:mm`. Other ISO forms are not accepted.
An empty string, legacy date-like prose such as `task 12`, surrounding
whitespace, and impossible dates or times throw `RangeError`. Fractional
seconds are truncated to millisecond precision. A fetch calls it before
filtering or counting, so an unreadable date fails the refresh instead of
silently removing a task. The deck keeps the last data and marks it stale,
as for any failed fetch.

An ISO date-time with `Z` or an offset names an instant independent of the
process's time zone. A date-only string (`2026-11-04`) means local midnight
of that calendar day, so it belongs to November 4 even west of UTC;
a date-time without an offset (`2026-11-04T10:00:00`) means local time in
the process's zone too. Local times skipped or repeated by a clock change
follow JavaScript's Date rules: advance through a gap and choose the earlier
occurrence of a repeated time. A client should send an offset when the
value is an instant.

Check `due !== undefined` before comparing the result. It can then be
passed to `within(due, days(now))` on the same local calendar. Tests that
assert local calendar membership fix the process's `TZ` as well as the clock.

The shape still validates what the fetch returns: a `"date"` field holds
a valid `Date`, and a `"due?": "date"` field may hold `undefined`.
Neither the shape nor `within` parses a string. Parsing belongs before
business logic, while shape validation checks its result.
