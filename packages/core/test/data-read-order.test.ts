/**
 * The order and count of reads on caller-supplied data are observable during
 * list traversal and kept-data validation. Diagnostics and yielded indices
 * can stay the same even when a change introduces another read.
 */
import { describe, expect, it } from "vitest";

import { keptViolations } from "../src/kept-data.js";
import { listSlots } from "../src/list-slots.js";
import { schemaFor } from "../src/schema.js";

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
 * @returns The observed input and its ordered log, initially empty.
 */
function traceReads<T extends object>(target: T, traceLengthCoercion = false): { readonly value: T; readonly reads: string[] } {
  const reads: string[] = [];
  const value = new Proxy(target, {
    get(object, field, receiver): unknown {
      reads.push(`get ${String(field)}`);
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
  return { value, reads };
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
    const items = new Array<string>(4);
    items[0] = "first";
    items[2] = "third";
    items[3] = "fourth";
    Object.defineProperty(items, "02", { value: "attached", enumerable: true });
    const { value, reads } = traceReads(items, true);

    expect([...listSlots(value)]).toEqual([0, 1, 2, 3]);
    expect(reads).toEqual([
      "get length",
      "coerce length", "descriptor 0",
      "coerce length", "descriptor 1",
      "own keys",
      "coerce length", "coerce length", "coerce length",
    ]);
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
