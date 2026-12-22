/** Report fingerprints compare values without transferring source data. */
import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { reportDigest } from "../src/report-digest.js";

it.each([null, "", "☃", { n: 1 }, Array.from({ length: 100 }, (_, i) => i)])("uses SHA-256 for canonical data: %j", value => {
  expect(reportDigest(value)).toBe(createHash("sha256").update(JSON.stringify(value)).digest("hex"));
});
it("ignores property insertion order while preserving list order and date values", () => {
  expect(reportDigest({ b: 2, a: 1 })).toBe(reportDigest({ a: 1, b: 2 }));
  expect(reportDigest([1, 2])).not.toBe(reportDigest([2, 1]));
  expect(reportDigest({ at: new Date(1) })).not.toBe(reportDigest({ at: new Date(2) }));
});

it.each([55,56,64])("matches the independent hash at a %i-byte encoding boundary", length => {
  const value="x".repeat(length-2);
  expect(new TextEncoder().encode(JSON.stringify(value))).toHaveLength(length);
  expect(reportDigest(value)).toBe(createHash("sha256").update(JSON.stringify(value)).digest("hex"));
});
it("canonicalises nested records inside lists without reordering the list", () => {
  const a={outer:[{z:2,a:{y:4,b:3}},{n:1}]};
  const b={outer:[{a:{b:3,y:4},z:2},{n:1}]};
  expect(reportDigest(a)).toBe(reportDigest(b));
  expect(reportDigest(a)).not.toBe(reportDigest({outer:[{n:1},a.outer[0]]}));
});
