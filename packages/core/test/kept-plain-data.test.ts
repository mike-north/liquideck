/**
 * Kept values must keep their data meaning after JSON storage. Lists have
 * present record items, records have inert string fields, Dates have their
 * ordinary prototype, and zero has the same meaning in memory and storage.
 */
import { describe, expect, it } from "vitest";

import { keptViolations, readKept } from "../src/kept-data.js";
import { schemaFor, schemaViolations } from "../src/schema.js";

/** One simple list contract makes missing items and skipped checks visible. */
const rowsSchema = schemaFor({ rows: [{ n: "integer" }] });

/** The plain-data refusal identifies the path without dumping the rejected value. */
function expectPlainRefusal(violations: readonly string[], path: string): void {
  expect(violations.some((line) => line.startsWith(`${path}: kept data must be plain data`))).toBe(true);
}

describe("kept lists", () => {
  it.each([false, true])("refuses missing list items with an earlier populated item %s", (populated) => {
    const rows = new Array<{ n: number }>(populated ? 2 : 1);
    if (populated) rows[0] = { n: 1 };
    expectPlainRefusal(keptViolations(rowsSchema, { rows }), `$.rows[${populated ? "1" : "0"}]`);
  });

  it("checks missing items in the general schema walker too", () => {
    const rows = new Array<{ n: number }>(1);
    expect(schemaViolations(rowsSchema, { rows })).toEqual(["$.rows[0]: expected an object, got undefined"]);
  });

  it.each([10_000, 1_000_000_000])("reports a sparse list of length %s once rather than once per missing item", (length) => {
    const rows = new Array<{ n: number }>(length);
    const plain = keptViolations(rowsSchema, { rows });
    expect(plain).toHaveLength(1);
    expectPlainRefusal(plain, "$.rows[0]");
    expect(schemaViolations(rowsSchema, { rows })).toEqual(["$.rows[0]: expected an object, got undefined"]);
  });

  it.each([0, 1])("names a hole at %s even when later items are present", (hole) => {
    const rows = [{ n: 1 }, { n: 2 }, { n: 3 }];
    Reflect.deleteProperty(rows, String(hole));
    expect(schemaViolations(rowsSchema, { rows })).toEqual([`$.rows[${String(hole)}]: expected an object, got undefined`]);
    const plain = keptViolations(rowsSchema, { rows });
    expect(plain).toHaveLength(1);
    expectPlainRefusal(plain, `$.rows[${String(hole)}]`);
    expect(plain[0]).toContain("a list item was missing");
  });

  it.each(["-1", "01"])("ignores %s as an index while refusing it as kept metadata", (field) => {
    const rows = [{ n: 1 }];
    Object.defineProperty(rows, field, { value: { n: 2 }, enumerable: true });
    expect(schemaViolations(rowsSchema, { rows })).toEqual([]);
    const plain = keptViolations(rowsSchema, { rows });
    expect(plain).toHaveLength(1);
    expectPlainRefusal(plain, "$.rows");
    expect(plain[0]).toContain("a list with attached fields was given");
  });

  it("checks a sparse list's later item once even when an attached field spells the same number", () => {
    const rows = new Array<{ n: number }>(3);
    rows[2] = { n: 2.5 };
    Object.defineProperty(rows, "02", { value: { n: 0 }, enumerable: true });

    expect(schemaViolations(rowsSchema, { rows })).toEqual([
      "$.rows[0]: expected an object, got undefined",
      "$.rows[2].n: expected an integer, got 2.5",
    ]);
    const plain = keptViolations(rowsSchema, { rows });
    expect(plain).toHaveLength(2);
    expect(plain[0]).toContain("a list with attached fields was given");
    expectPlainRefusal(plain, "$.rows[0]");
  });

  it.each(["schema", "kept"] as const)("avoids an extra dense-list key enumeration during %s validation", (kind) => {
    let enumerations = 0;
    const items = Array.from({ length: 1_000 }, (_, n) => ({ n }));
    // A transparent trap counts complete key inventories without a timing
    // threshold. Kept data still needs one inventory to reject metadata.
    const rows = new Proxy(items, { ownKeys: (target) => { enumerations += 1; return Reflect.ownKeys(target); } });
    expect(kind === "schema" ? schemaViolations(rowsSchema, { rows }) : keptViolations(rowsSchema, { rows })).toEqual([]);
    expect(enumerations).toBe(kind === "schema" ? 0 : 1);
  });

  it("does not take an inherited list item for a present item", () => {
    const rows = new Array<{ n: number }>(1);
    const inherited = { 0: { n: 1 } };
    Object.setPrototypeOf(inherited, Array.prototype);
    Object.setPrototypeOf(rows, inherited);
    expect(schemaViolations(rowsSchema, { rows })).toEqual(["$.rows[0]: expected an object, got undefined"]);
  });

  it("refuses a non-enumerable list item", () => {
    const rows = [{ n: 1 }];
    Object.defineProperty(rows, "0", { enumerable: false });
    expectPlainRefusal(keptViolations(rowsSchema, { rows }), "$.rows[0]");
  });

  it("refuses string metadata attached to a list", () => {
    const rows = Object.assign([{ n: 1 }], { total: 1 });
    expectPlainRefusal(keptViolations(rowsSchema, { rows }), "$.rows");
  });

  it("refuses an Array subclass even when all items fit", () => {
    class Rows extends Array<{ n: number }> {}
    const rows = new Rows();
    rows.push({ n: 1 });
    expectPlainRefusal(keptViolations(rowsSchema, { rows }), "$.rows");
  });

  it("does not let an overridden forEach hide an invalid item from schema validation", () => {
    /** A caller-provided iterator must not decide what gets validated. */
    class Rows extends Array<{ n: number }> {
      override forEach(): void { /* This iterator deliberately omits every element. */ }
    }
    const rows = new Rows();
    rows.push({ n: 1.5 });
    expect(schemaViolations(rowsSchema, { rows })).toEqual(["$.rows[0].n: expected an integer, got 1.5"]);
  });

  it("refuses an accessor item without calling it", () => {
    let reads = 0;
    const rows = [{ n: 1 }];
    Object.defineProperty(rows, "0", { get: () => { reads += 1; return { n: 1 }; }, enumerable: true });
    expectPlainRefusal(keptViolations(rowsSchema, { rows }), "$.rows[0]");
    expect(reads).toBe(0);
  });

  it("refuses list metadata that JSON would drop", () => {
    const rows = [{ n: 1 }];
    Object.defineProperty(rows, Symbol("metadata"), { value: 2 });
    expectPlainRefusal(keptViolations(rowsSchema, { rows }), "$.rows");
  });
});

describe("kept record fields", () => {
  const schema = schemaFor({ n: "integer" });

  it("refuses getters without evaluating them", () => {
    let reads = 0;
    const data = Object.defineProperty({}, "n", { get: () => { reads += 1; return 1; }, enumerable: true });
    expectPlainRefusal(keptViolations(schema, data), "$.n");
    expect(reads).toBe(0);
  });

  it("refuses symbol-keyed fields", () => {
    const data = { n: 1, [Symbol("metadata")]: 2 };
    expectPlainRefusal(keptViolations(schema, data), "$");
  });

  it("refuses an optional setter field instead of treating it as absent data", () => {
    const data = Object.defineProperty({}, "n", { set: () => undefined, enumerable: true });
    expectPlainRefusal(keptViolations(schemaFor({ "n?": "integer" }), data), "$.n");
  });

  it("checks descriptors before diagnosing an unexpected field kind", () => {
    let reads = 0;
    const wrongKind = Object.defineProperty({}, "value", { get: () => { reads += 1; return 1; }, enumerable: true });
    expectPlainRefusal(keptViolations(schema, { n: wrongKind }), "$.n.value");
    expect(reads).toBe(0);
  });

  it("refuses a non-enumerable field instead of silently dropping it", () => {
    const data = Object.defineProperty({}, "n", { value: 1 });
    expectPlainRefusal(keptViolations(schemaFor({ "n?": "integer" }), data), "$.n");
  });

  it("accepts frozen data fields and null-prototype records", () => {
    const data = { n: 1 };
    Object.setPrototypeOf(data, null);
    Object.freeze(data);
    expect(keptViolations(schema, data)).toEqual([]);
  });

  it("accepts a shared subtree that is not a cycle", () => {
    const item = Object.freeze({ n: 1 });
    const data = { a: item, list: [item, item] };
    expect(keptViolations(schemaFor({ a: { n: "integer" }, list: [{ n: "integer" }] }), data)).toEqual([]);
  });

  it.each(["revoked", "prototype", "keys", "descriptor"] as const)("refuses data whose %s inspection fails at the nested path", (failure) => {
    const target = { n: 1 };
    const revoked = Proxy.revocable(target, {});
    revoked.revoke();
    const trap = (): never => { throw new Error("PRIVATE_TRAP_DETAIL"); };
    const entry = failure === "revoked" ? revoked.proxy : new Proxy(target, failure === "prototype" ? { getPrototypeOf: trap } : failure === "keys" ? { ownKeys: trap } : { getOwnPropertyDescriptor: trap });
    const schema = schemaFor({ entry: { n: "integer" } });
    const plain = keptViolations(schema, { entry });
    expect(plain).toHaveLength(1);
    expectPlainRefusal(plain, "$.entry");
    expect(plain[0]).not.toContain("PRIVATE_TRAP_DETAIL");
    const read = readKept(schema, { entry });
    expect(read).toStrictEqual({ violations: plain });
  });

  it("refuses cycles before walking or encoding the data", () => {
    const data: { n: number; loop?: unknown } = { n: 1 };
    data.loop = data;
    expectPlainRefusal(keptViolations(schema, data), "$.loop");
  });
});

describe("kept Dates and numbers", () => {
  it("refuses a Date subclass instead of losing its identity on reload", () => {
    class Moment extends Date {}
    expectPlainRefusal(keptViolations(schemaFor({ at: "date" }), { at: new Moment("2026-11-02T11:05Z") }), "$.at");
  });

  it("refuses metadata attached to a Date", () => {
    const at = new Date("2026-11-02T11:05Z");
    Object.defineProperty(at, Symbol("metadata"), { value: 1 });
    expectPlainRefusal(keptViolations(schemaFor({ at: "date" }), { at }), "$.at");
  });

  it.each(["integer", "number"] as const)("accepts either zero in a %s field", (kind) => {
    const schema = schemaFor({ n: kind });
    expect(keptViolations(schema, { n: -0 })).toEqual([]);
    expect(keptViolations(schema, { n: 0 })).toEqual([]);
    expect(readKept(schema, { n: -0 })).toStrictEqual({ data: { n: 0 } });
  });

  it.each([
    ["forged", () => Object.create(Date.prototype) as Date],
    ["proxied", () => new Proxy(new Date("2026-11-02T11:05Z"), {})],
  ] as const)("refuses a %s Date as non-plain data", (_kind, makeDate) => {
    const at = makeDate();
    expectPlainRefusal(keptViolations(schemaFor({ at: "date" }), { at }), "$.at");
    expect(schemaViolations(schemaFor({ at: "date" }), { at })).toEqual(["$.at: expected a date, got Date(invalid)"]);
  });

  it("refuses string metadata attached to a Date", () => {
    const at = Object.assign(new Date("2026-11-02T11:05Z"), { tz: "UTC" });
    expectPlainRefusal(keptViolations(schemaFor({ at: "date" }), { at }), "$.at");
  });

  it("accepts an ordinary valid frozen Date", () => {
    const at = Object.freeze(new Date("2026-11-02T11:05Z"));
    expect(keptViolations(schemaFor({ at: "date" }), { at })).toEqual([]);
  });

  it.each(["+010000-01-01T00:00:00.000Z", "-000001-01-01T00:00:00.000Z"])("preserves a native Date's extended ISO year %s", (iso) => {
    const schema = schemaFor({ at: "date" });
    const at = new Date(iso);
    expect(keptViolations(schema, { at })).toEqual([]);
    expect(readKept(schema, { at })).toEqual({ data: { at } });
    expect(readKept(schema, { at: iso })).toEqual({ data: { at } });
  });

  it("checks raw loaded values before conversion can flatten a nested class", () => {
    class Detail {
      readonly n = 1;
    }
    const result = readKept(schemaFor({ detail: { n: "integer" } }), { detail: new Detail() });
    expect(result).toHaveProperty("violations");
    if (!("violations" in result)) throw new Error("A class must not become loaded plain data.");
    expectPlainRefusal(result.violations, "$.detail");
  });

  it("does not turn a Date into an empty record when the shape expects an object", () => {
    const result = readKept(schemaFor({}), new Date("2026-11-02T11:05Z"));
    expect(result).toHaveProperty("violations");
    if (!("violations" in result)) throw new Error("An object-shaped root cannot load a Date.");
    expect(result.violations[0]).toContain("$: expected an object");
  });
});
