/**
 * The order and count of reads on caller-supplied data are observable during
 * list traversal and kept-data validation. Diagnostics and yielded indices
 * can stay the same even when a change introduces another read.
 */
import { describe, expect, it } from "vitest";

import { keptViolations } from "../src/kept-data.js";
import { listSlots } from "../src/list-slots.js";
import { schemaFor, schemaViolations } from "../src/schema.js";

/** A valid dense fixture reaches both plain-data inspection and shape checking. */
const rowsSchema = schemaFor({ rows: [{ n: "integer" }] });

/**
 * Observe ordinary arrays and records while forwarding their property reads
 * and reflection. Kept-data fixtures use transparent observation only.
 *
 * @param target - A fresh array or plain record supplied by the test.
 * @param traceLengthCoercion - Also record numeric uses of an array's length.
 * A length read still has the same numeric meaning in comparisons, so the
 * traversal can be checked for both reads and reuse of the captured length.
 * @returns The observed input, its ordered trap log, and the property names
 * read through `get` when a test needs to distinguish reads from reflection.
 */
function traceReads<T extends object>(target: T, traceLengthCoercion = false): {
  readonly value: T;
  readonly reads: string[];
  readonly gets: string[];
} {
  const reads: string[] = [];
  const gets: string[] = [];
  const value = new Proxy(target, {
    get(object, field, receiver): unknown {
      const name = String(field);
      gets.push(name);
      reads.push(`get ${name}`);
      const result: unknown = Reflect.get(object, field, receiver);
      if (traceLengthCoercion && field === "length" && typeof result === "number") {
        return {
          [Symbol.toPrimitive](): number {
            reads.push("coerce length");
            return result;
          },
        };
      }
      return result;
    },
    getOwnPropertyDescriptor(object, field): PropertyDescriptor | undefined {
      reads.push(`descriptor ${String(field)}`);
      return Reflect.getOwnPropertyDescriptor(object, field);
    },
    getPrototypeOf(object): object | null {
      reads.push("get prototype");
      return Reflect.getPrototypeOf(object);
    },
    has(object, field): boolean {
      reads.push(`has ${String(field)}`);
      return Reflect.has(object, field);
    },
    ownKeys(object): (string | symbol)[] {
      reads.push("own keys");
      return Reflect.ownKeys(object);
    },
  });
  return { value, reads, gets };
}

/** A visited prefix, a hole, and two later items, one with a noncanonical alias. */
function sparseItemsWithAlias(): string[] {
  const items = new Array<string>(4);
  items[0] = "first";
  items[2] = "third";
  items[3] = "fourth";
  Object.defineProperty(items, "02", { value: "attached", enumerable: true });
  return items;
}

describe("list slot reads", () => {
  /** A dense list needs one length read and an own-property check for each item. */
  it("walks a dense list without enumerating keys", () => {
    const { value, reads } = traceReads(["first", "second"], true);

    expect([...listSlots(value)]).toEqual([0, 1]);
    expect(reads).toEqual([
      "get length",
      "coerce length", "descriptor 0",
      "coerce length", "descriptor 1",
      "coerce length",
    ]);
  });

  /** The first hole switches traversal to one key inventory, even in an empty sparse list. */
  it("checks only the first hole in a list with no items", () => {
    const { value, reads } = traceReads(new Array<string>(3), true);

    expect([...listSlots(value)]).toEqual([0]);
    expect(reads).toEqual(["get length", "coerce length", "descriptor 0", "own keys"]);
  });

  /** The sparse fallback skips earlier indices and compares later numeric names before checking their spelling. */
  it("compares length for later items and an attached numeric name", () => {
    const { value, reads } = traceReads(sparseItemsWithAlias(), true);

    expect([...listSlots(value)]).toEqual([0, 1, 2, 3]);
    expect(reads).toEqual([
      "get length",
      "coerce length", "descriptor 0",
      "coerce length", "descriptor 1",
      "own keys",
      "coerce length", "coerce length", "coerce length",
    ]);
  });

  /** The length returned by a coercion can change which later item is visited. */
  it("assigns each sparse length coercion to the eligible key in order", () => {
    const lengths: readonly number[] = [4, 4, 2, 4, 4];
    let coercions = 0;
    const length = { [Symbol.toPrimitive]: (): number | undefined => lengths[coercions++] };
    const value = new Proxy(sparseItemsWithAlias(), {
      get: (target, key, receiver): unknown => key === "length" ? length : Reflect.get(target, key, receiver),
    });

    // The first two bounds admit slots 0 and 1. The third applies to key 2,
    // which falls outside length 2. Key 3 and the alias use the final bounds.
    expect([...listSlots(value)]).toEqual([0, 1, 3]);
    expect(coercions).toBe(5);
  });
});

describe("kept data reads", () => {
  /** A dense list's descriptors are inspected before the shape check reads item values. */
  it("inspects a dense list before reading its items for the shape", () => {
    const { value, reads } = traceReads([{ n: 1 }, { n: 2 }]);
    const violations = keptViolations(rowsSchema, { rows: value });

    expect(reads).toEqual([
      "get prototype", "get prototype", "own keys", "get length", "get length",
      "get length", "descriptor 0", "descriptor 0", "descriptor 1", "descriptor 1",
      "get length", "descriptor 0", "descriptor 0", "get 0", "descriptor 1", "descriptor 1", "get 1",
    ]);
    expect(violations).toEqual([]);
  });

  /** A hole prevents shape reads, while plain-data inspection still reaches later item descriptors. */
  it("inspects later sparse items after the first hole", () => {
    const rows = new Array<{ n: number }>(4);
    rows[0] = { n: 1 };
    rows[2] = { n: 2 };
    const { value, reads } = traceReads(rows);
    const violations = keptViolations(rowsSchema, { rows: value });

    expect(reads).toEqual([
      "get prototype", "get prototype", "own keys", "get length", "get length",
      "get length", "descriptor 0", "descriptor 0", "descriptor 1", "descriptor 1", "own keys", "descriptor 2",
    ]);
    expect(violations).toHaveLength(1);
    expect(violations[0]).toContain("a list item was missing");
  });

  /** An attached name that cannot be an index is refused before any length or field-value read for that name. */
  it("reads length only for traversal when an empty list has an attached field", () => {
    const rows: { n: number }[] = [];
    Object.defineProperty(rows, "total", { value: 0, enumerable: true });
    const { value, reads } = traceReads(rows);
    const violations = keptViolations(rowsSchema, { rows: value });

    expect(reads).toEqual(["get prototype", "get prototype", "own keys", "get length"]);
    expect(violations).toHaveLength(1);
    expect(violations[0]).toContain("a list with attached fields was given");
  });

  /** An integer-like name still reaches the list bound before its spelling disqualifies it. */
  it("checks a kept list's numeric alias against length before rejecting its spelling", () => {
    const rows = [{ n: 1 }];
    Object.defineProperty(rows, "00", { value: "attached", enumerable: true });
    const { value, gets } = traceReads(rows);
    const violations = keptViolations(rowsSchema, { rows: value });

    expect(violations).toHaveLength(1);
    expect(violations[0]).toContain("a list with attached fields was given");
    // The inventory checks the bounds for key 0 and alias 00, then traversal reads length once.
    expect(gets).toEqual(["length", "length", "length"]);
  });

  /** The record inventory follows own-key order, and value reads then follow shape order. */
  it("inspects plain record descriptors before reading fields in shape order", () => {
    const schema = schemaFor({ name: "string", count: "integer" });
    const { value, reads } = traceReads({ count: 2, name: "rows" });
    const violations = keptViolations(schema, value);

    expect(reads).toEqual([
      "get prototype", "get prototype", "own keys", "descriptor count", "descriptor name",
      "get prototype", "own keys", "descriptor count", "descriptor name", "get name", "get count",
    ]);
    expect(violations).toEqual([]);
  });
});

describe("schema validation reads", () => {
  /** A hole supplies a missing-item diagnostic without supplying a value to the shape walker. */
  it("does not read the value at a sparse hole during general schema validation", () => {
    const rows = new Array<{ n: number }>(2);
    rows[1] = { n: 1 };
    const { value, gets } = traceReads(rows);

    expect(schemaViolations(rowsSchema, { rows: value })).toEqual([
      "$.rows[0]: expected an object, got undefined",
    ]);
    expect(gets).toEqual(["length", "1"]);
  });
});
