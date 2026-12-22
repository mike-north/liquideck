/**
 * Days on the deck's clock: `days(moment, first, last)` is the local
 * calendar days from the start of day `first` to the end of day `last`,
 * counted from the day `moment` falls in, and `within(moment, span)` says
 * whether a moment falls in a span, start included, end not.
 *
 * Every case runs in America/New_York, so a day that is not 24 hours long
 * is on the calendar whatever zone the machine running the tests is in:
 * 8 March 2026 has 23 hours (02:00 does not happen) and 1 November 2026
 * has 25 (01:00 to 02:00 happens twice).
 *
 * @see https://tc39.es/ecma262/#sec-local-time-zone-adjustment for how a
 * `Date` built from local fields resolves a local time that is skipped or
 * repeated.
 * @see https://www.nist.gov/pml/time-and-frequency-division/popular-links/daylight-saving-time-dst
 * for the United States' rule: the second Sunday in March and the first
 * Sunday in November, at 02:00 local time.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { days, within, type Span } from "../src/index.js";

const HOUR_MS = 3_600_000;

let zoneBefore: string | undefined;

beforeAll(() => {
  zoneBefore = process.env["TZ"];
  process.env["TZ"] = "America/New_York";
  // The zone took: Eastern Standard Time is UTC−5 in January.
  expect(new Date(2026, 0, 15).getTimezoneOffset()).toBe(300);
});

afterAll(() => {
  if (zoneBefore === undefined) delete process.env["TZ"];
  else process.env["TZ"] = zoneBefore;
});

/** A span's bounds as UTC instants, so an assertion names exact moments. */
const bounds = (span: Span) => [span.start.toISOString(), span.end.toISOString()];

describe("days", () => {
  it("is the day a moment falls in when given no offsets: local midnight to the next local midnight", () => {
    // 10:40 EST on Monday 2 November 2026 is 15:40 UTC.
    const now = new Date("2026-11-02T15:40:00.000Z");
    // Midnight EST (UTC−5) is 05:00 UTC.
    expect(bounds(days(now))).toEqual(["2026-11-02T05:00:00.000Z", "2026-11-03T05:00:00.000Z"]);
  });

  it("counts days after and before the moment's day, and spans several from the first to the last", () => {
    const now = new Date("2026-11-02T15:40:00.000Z");
    expect(bounds(days(now, 1))).toEqual(["2026-11-03T05:00:00.000Z", "2026-11-04T05:00:00.000Z"]);
    expect(bounds(days(now, -1))).toEqual(["2026-11-01T04:00:00.000Z", "2026-11-02T05:00:00.000Z"]);
    // The three days after today: Tuesday's start to Thursday's end.
    expect(bounds(days(now, 1, 3))).toEqual(["2026-11-03T05:00:00.000Z", "2026-11-06T05:00:00.000Z"]);
  });

  it("goes by the local calendar, not by UTC's: late evening is still today", () => {
    // 23:30 EST on 2 November is 04:30 UTC on 3 November.
    const lateEvening = new Date("2026-11-03T04:30:00.000Z");
    expect(bounds(days(lateEvening))).toEqual(["2026-11-02T05:00:00.000Z", "2026-11-03T05:00:00.000Z"]);
  });

  it("makes the day daylight saving starts 23 hours long", () => {
    // Noon EDT on Sunday 8 March 2026; the clocks went from 02:00 EST to 03:00 EDT.
    const day = days(new Date("2026-03-08T16:00:00.000Z"));
    expect(bounds(day)).toEqual(["2026-03-08T05:00:00.000Z", "2026-03-09T04:00:00.000Z"]);
    expect(day.end.getTime() - day.start.getTime()).toBe(23 * HOUR_MS);
  });

  it("makes the day daylight saving ends 25 hours long", () => {
    // Noon EST on Sunday 1 November 2026; the clocks went from 02:00 EDT back to 01:00 EST.
    const day = days(new Date("2026-11-01T17:00:00.000Z"));
    expect(bounds(day)).toEqual(["2026-11-01T04:00:00.000Z", "2026-11-02T05:00:00.000Z"]);
    expect(day.end.getTime() - day.start.getTime()).toBe(25 * HOUR_MS);
  });

  it("counts a span across a change of the clocks by calendar days, not by 24-hour steps", () => {
    // From Saturday 31 October, three days on is Tuesday 3 November's midnight, 73 hours later.
    const span = days(new Date("2026-10-31T16:00:00.000Z"), 0, 2);
    expect(bounds(span)).toEqual(["2026-10-31T04:00:00.000Z", "2026-11-03T05:00:00.000Z"]);
    expect(span.end.getTime() - span.start.getTime()).toBe(73 * HOUR_MS);
  });

  it("refuses a moment that is not one, offsets that are not whole days, and a last day before the first", () => {
    const now = new Date("2026-11-02T15:40:00.000Z");
    expect(() => days(new Date("soon"))).toThrow(RangeError);
    expect(() => days(now, 0.5)).toThrow("days counts whole days; got 0.5 as the first day.");
    expect(() => days(now, 0, Number.NaN)).toThrow("days counts whole days; got NaN as the last day.");
    expect(() => days(now, 3, 1)).toThrow("days needs the last day at or after the first; got the first 3 and the last 1.");
  });
});

describe("within", () => {
  const today = days(new Date("2026-11-02T15:40:00.000Z"));

  it("holds a moment at the span's start, and one just before its end", () => {
    expect(within(today.start, today)).toBe(true);
    expect(within(new Date(today.end.getTime() - 1), today)).toBe(true);
  });

  it("does not hold the span's end, which is the next span's start, nor a moment before its start", () => {
    expect(within(today.end, today)).toBe(false);
    expect(within(new Date(today.start.getTime() - 1), today)).toBe(false);
  });

  it("holds no missing moment and no invalid one, so a task with no due date is never due today", () => {
    expect(within(undefined, today)).toBe(false);
    expect(within(new Date("soon"), today)).toBe(false);
  });

  it("holds nothing in a span written by hand whose end is not after its start", () => {
    const now = new Date("2026-11-02T15:40:00.000Z");
    expect(within(now, { start: now, end: now })).toBe(false);
    expect(within(now, { start: today.end, end: today.start })).toBe(false);
  });

  it("holds a window that is not whole days, written as a span", () => {
    const now = new Date("2026-11-02T15:40:00.000Z");
    const nextTwoHours: Span = { start: now, end: new Date(now.getTime() + 2 * HOUR_MS) };
    expect(within(new Date("2026-11-02T17:00:00.000Z"), nextTwoHours)).toBe(true);
    expect(within(new Date("2026-11-02T17:40:00.000Z"), nextTwoHours)).toBe(false);
  });
});
