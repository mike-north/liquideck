/**
 * A client's date crosses the boundary before a fetch counts or
 * filters. The contract in docs/date-parsing.md gives a valid Date or no
 * date, and an unreadable string fails the refresh rather than disappearing.
 */
import assert from "node:assert/strict";

import { afterAll, beforeAll, describe, expect, expectTypeOf, it } from "vitest";

import { days, parseDate, within } from "../src/index.js";

/** The caller's zone is restored so these cases own only their local calendar. */
let zoneBefore: string | undefined;

beforeAll(() => {
  zoneBefore = process.env["TZ"];
  process.env["TZ"] = "America/New_York";
  expect(new Date(2026, 10, 4).getTimezoneOffset()).toBe(300);
});

afterAll(() => {
  if (zoneBefore === undefined) delete process.env["TZ"];
  else process.env["TZ"] = zoneBefore;
});

describe("parseDate at a client's date boundary", () => {
  it("returns a Date for an instant written in UTC or with an offset", () => {
    expect(parseDate("2026-11-04T15:00:00.000Z")).toEqual(new Date("2026-11-04T15:00:00.000Z"));
    expect(parseDate("2026-11-04T10:00:00-05:00")).toEqual(new Date("2026-11-04T15:00:00.000Z"));
    expectTypeOf(parseDate("2026-11-04")).toEqualTypeOf<Date | undefined>();
  });

  it.each([null, undefined])("returns no date only for an absent value: %s", (value) => {
    expect(parseDate(value)).toBeUndefined();
  });

  it("preserves a client's valid Date object as the same moment and object", () => {
    const due = new Date("2026-11-04T15:00:00.000Z");
    expect(parseDate(due)).toBe(due);
  });

  it("refuses an invalid Date instead of silently treating it as absent", () => {
    expect(() => parseDate(new Date(Number.NaN))).toThrow(RangeError);
  });

  it.each([0, 1_700_000_000_000, Number.NaN, false, {}, [], 1n, Symbol("date"), () => "2026-11-04"])("refuses unsupported input types: %s", (value) => {
    expect(() => parseDate(value)).toThrow(TypeError);
  });

  it.each(["", "not a date", "task 12", "11/04/2026", "November 4, 2026", "2026-11-04 trailing", " 2026-11-04", "2026-11-04 "])("refuses a string outside ISO calendar notation: %s", (value) => {
    expect(() => parseDate(value)).toThrow(RangeError);
  });

  it.each(["2026-02-30", "2026-02-29", "2026-11-31T10:00:00Z", "2026-13-04", "2026-11-04T25:00:00Z", "2026-11-04T10:60:00Z"])("refuses impossible calendar dates and times: %s", (value) => {
    expect(() => parseDate(value)).toThrow(RangeError);
  });

  it("reads a date-only string as local midnight, in that calendar day west of UTC", () => {
    const due = parseDate("2026-11-04");
    expect(due).toEqual(new Date("2026-11-04T05:00:00.000Z"));
    expect(within(due, days(new Date("2026-11-03T12:00:00-05:00")))).toBe(false);
    expect(within(due, days(new Date("2026-11-04T12:00:00-05:00")))).toBe(true);
  });

  it("accepts a real leap day and preserves years below 100 in local dates", () => {
    expect(parseDate("2024-02-29")).toEqual(new Date("2024-02-29T05:00:00.000Z"));
    expect(parseDate("0099-11-04")?.getFullYear()).toBe(99);
  });

  it.each([
    { date: "0000-02-29", previous: "0000-02-28", next: "0000-03-01" },
    { date: "0099-12-31", previous: "0099-12-30", next: "0100-01-01" },
    { date: "0100-01-01", previous: "0099-12-31", next: "0100-01-02" },
  ])("keeps $date in its local day and counts offsets in the same calendar", ({ date, previous, next }) => {
    const due = parseDate(date);
    assert(due !== undefined);
    const span = days(due);
    expect(span.start).toEqual(new Date(`${date}T00:00:00`));
    expect(span.end).toEqual(new Date(`${next}T00:00:00`));
    expect(within(due, span)).toBe(true);
    expect(days(due, -1).start).toEqual(new Date(`${previous}T00:00:00`));
    expect(days(due, 1).start).toEqual(span.end);
  });

  it("reads a date-time with no offset in the process's local zone", () => {
    expect(parseDate("2026-11-04T10:00:00")).toEqual(new Date("2026-11-04T15:00:00.000Z"));
  });
});
