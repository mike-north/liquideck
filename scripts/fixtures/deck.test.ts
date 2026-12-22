/**
 * How a runner writes what a deck did as JSON, so it compares with what a
 * scenario or a reader wrote.
 *
 * A source's data is written as JSON writes it, because its published
 * schema says which fields are dates: a `"date"` field's JSON form is an
 * RFC 3339 date-time string. An action's payload has no schema, so a date
 * in it is written tagged, `{ "$date": "<ISO 8601 in UTC>" }`, after
 * MongoDB's relaxed Extended JSON: a fired `Date` and a fired string are
 * then told apart (#133).
 *
 * @see https://www.rfc-editor.org/rfc/rfc3339#section-5.6 for the date-time form.
 * @see https://www.mongodb.com/docs/manual/reference/mongodb-extended-json/#mongodb-bsontype-Date for the `$date` wrapper.
 * @see https://github.com/mike-north/liquideck/issues/133
 */
import { describe, expect, it } from "vitest";

import { asJson, firedJson } from "./deck.ts";

describe("asJson, a source's data as its published schema writes it", () => {
  it("writes a date as its RFC 3339 string in UTC and leaves out a field that is undefined", () => {
    expect(asJson({ title: "Pay rent", due: new Date("2026-11-02T17:00:00.000Z"), note: undefined })).toEqual({ title: "Pay rent", due: "2026-11-02T17:00:00.000Z" });
  });
});

describe("firedJson, an action the deck fired (#133)", () => {
  it("writes a date in a payload tagged, so it is not the string of the same moment", () => {
    const until = new Date("2026-11-03T17:00:00.000Z");
    expect(firedJson({ action: "snooze", payload: until })).toEqual({ action: "snooze", payload: { $date: "2026-11-03T17:00:00.000Z" } });
    expect(firedJson({ action: "snooze", payload: "2026-11-03T17:00:00.000Z" })).toEqual({ action: "snooze", payload: "2026-11-03T17:00:00.000Z" });
  });

  it("tags a date however deep it sits, in a record or a list", () => {
    const fired = { action: "plan", payload: { id: "a", slots: [new Date("2026-11-03T17:00:00.000Z"), new Date("2026-11-04T17:00:00.000Z")] } };
    expect(firedJson(fired)).toEqual({ action: "plan", payload: { id: "a", slots: [{ $date: "2026-11-03T17:00:00.000Z" }, { $date: "2026-11-04T17:00:00.000Z" }] } });
  });

  it("writes a Date that names no moment as a tagged null, not as the null of a missing value", () => {
    expect(firedJson({ action: "snooze", payload: new Date("soon") })).toEqual({ action: "snooze", payload: { $date: null } });
    expect(firedJson({ action: "snooze", payload: null })).toEqual({ action: "snooze", payload: null });
  });

  it("leaves out a payload field that is undefined, as a reader writing JSON would, and an action with no payload has none", () => {
    expect(firedJson({ action: "snooze", payload: { id: "a", until: undefined } })).toEqual({ action: "snooze", payload: { id: "a" } });
    expect(firedJson({ action: "openForecast" })).toEqual({ action: "openForecast" });
  });

  it("leaves what a scenario wrote in JSON as it is, so a written fired compares with a recorded one", () => {
    const written = { action: "snooze", payload: { id: "a", until: { $date: "2026-11-03T17:00:00.000Z" } } };
    expect(firedJson(written)).toEqual(written);
  });
});
