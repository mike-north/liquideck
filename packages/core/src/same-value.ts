/** Value comparison for tracked drawing reads and kept-field take-back. */
import { isPlainRecord } from "./plain-record.js";

/**
 * Whether two values are the same by value: primitives by `Object.is`,
 * dates by their time, arrays element by element, plain objects key by key,
 * and anything else (a function, a class instance) by identity. What `read`
 * returns is compared this way, so a key whose read came to the same thing
 * is not shown again. Kept-field take-back uses the same comparison to
 * distinguish the press's value from a later different value.
 */
export function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (a instanceof Date || b instanceof Date) return a instanceof Date && b instanceof Date && a.getTime() === b.getTime();
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((each, index) => sameValue(each, b[index]));
  }
  if (!isPlainRecord(a) || !isPlainRecord(b)) return false;
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  return keysA.every((key) => Object.hasOwn(b, key) && sameValue(a[key], b[key]));
}
