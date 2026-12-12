/**
 * Kept data read back by a kept source's shape: what a world keeps is plain
 * JSON, with dates as ISO 8601 strings, and the deck reads it back by the
 * shape. Expectations come from `docs/research/kept-sources.md` §3 (dates
 * are ISO 8601 strings in UTC) and §6 (data that no longer fits starts
 * from `initial`).
 *
 * @see https://www.rfc-editor.org/rfc/rfc3339
 */
import { describe, expect, it } from "vitest";

import { keptViolations, readKept } from "../src/kept-data.js";
import { schemaFor } from "../src/schema.js";

describe("the kept plain-data contract", () => {
  it("names the nested path, supported data and refused class instance", () => {
    /** This record-shaped instance has identity that JSON cannot retain. */
    class Detail {
      readonly count = 1;
    }
    const schema = schemaFor({ detail: { count: "integer" } });
    expect(keptViolations(schema, { detail: new Detail() })).toEqual([
      "$.detail: kept data must be plain data matching its shape (plain objects with enumerable string data fields, dense ordinary lists of plain objects, strings, finite numbers, booleans and valid ordinary Dates without attached fields; optional fields may be absent or undefined); a non-plain object such as a class instance was given",
    ]);
  });

  it("accepts the stated values, including Dates and absent or undefined optional fields", () => {
    const schema = schemaFor({ record: { count: "integer" }, rows: [{ label: "string" }], text: "string", ratio: "number", on: "boolean", at: "date", "optional?": "string" });
    const record = { count: 1 };
    Object.setPrototypeOf(record, null);
    const data = { record, rows: [{ label: "one" }], text: "plain", ratio: 1.5, on: true, at: new Date("2026-11-02T11:05:00Z") };
    expect(keptViolations(schema, data)).toEqual([]);
    expect(keptViolations(schema, { ...data, optional: undefined })).toEqual([]);
  });

  it("reports an attached negative key before trying to read an unreadable list length", () => {
    const schema = schemaFor({ rows: [{ n: "integer" }] });
    const items: { n: number }[] = [];
    Object.defineProperty(items, "-1", { value: { n: 1 }, enumerable: true });
    const rows = new Proxy(items, {
      get(target, field, receiver): unknown {
        if (field === "length") {
          throw new Error("length unavailable");
        }
        return Reflect.get(target, field, receiver);
      },
    });

    expect(keptViolations(schema, { rows }).map(violation => violation.split("; ").at(-1))).toEqual([
      "a list with attached fields was given",
      "the value could not be inspected",
    ]);
  });
});

describe("readKept", () => {
  it("turns a date nested in an object into a Date", () => {
    const schema = schemaFor({ timer: { endsAt: "date" } });
    expect(readKept(schema, { timer: { endsAt: "2026-11-02T11:05:00.000Z" } })).toEqual({ data: { timer: { endsAt: new Date("2026-11-02T11:05:00.000Z") } } });
  });

  it("turns the date in each item of a list into a Date", () => {
    const schema = schemaFor({ ticks: [{ at: "date" }] });
    expect(readKept(schema, { ticks: [{ at: "2026-11-02T11:05:00.000Z" }, { at: "2026-11-02T11:06:00Z" }] })).toEqual({
      data: { ticks: [{ at: new Date("2026-11-02T11:05:00.000Z") }, { at: new Date("2026-11-02T11:06:00.000Z") }] },
    });
  });

  it("accepts a hand-edited date with an offset, and with no seconds", () => {
    const schema = schemaFor({ endsAt: "date" });
    expect(readKept(schema, { endsAt: "2026-11-02T12:05:00+01:00" })).toEqual({ data: { endsAt: new Date("2026-11-02T11:05:00.000Z") } });
    expect(readKept(schema, { endsAt: "2026-11-02T11:05Z" })).toEqual({ data: { endsAt: new Date("2026-11-02T11:05:00.000Z") } });
  });

  it.each([
    ["2024-02-29T23:30:00-02:00", "2024-03-01T01:30:00.000Z"],
    ["2026-04-30T24:00:00Z", "2026-05-01T00:00:00.000Z"],
    ["+000000-02-29T00:00:00Z", "0000-02-29T00:00:00.000Z"],
    ["+010000-02-29T00:00:00+01:00", "+010000-02-28T23:00:00.000Z"],
    ["-000004-02-29T00:00:00Z", "-000004-02-29T00:00:00.000Z"],
    ["-271821-04-19T23:30:00-01:00", "-271821-04-20T00:30:00.000Z"],
  ])("keeps the instant of the real written day %s", (written, instant) => {
    const schema = schemaFor({ endsAt: "date" });
    expect(readKept(schema, { endsAt: written })).toEqual({ data: { endsAt: new Date(instant) } });
  });

  it.each([
    "2026-02-29T23:30:00-02:00",
    "2026-04-31T24:00:00Z",
    "+010000-02-30T00:00:00+01:00",
    "-000100-02-29T00:00:00Z",
  ])("reports an impossible written day as a date violation: %s", (written) => {
    const schema = schemaFor({ endsAt: "date" });
    expect(readKept(schema, { endsAt: written })).toEqual({ violations: [`$.endsAt: expected a date, got "${written}"`] });
  });

  it("does not take a date with no time for a date", () => {
    const schema = schemaFor({ endsAt: "date" });
    const read = readKept(schema, { endsAt: "2026-11-02" });
    expect(read).toHaveProperty("violations");
    expect("violations" in read ? read.violations.join("; ") : "").toMatch(/\$\.endsAt: expected a date/);
  });
});
