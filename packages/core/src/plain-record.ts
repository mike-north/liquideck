/**
 * Plain records carry fields as data, without class-specific identity or
 * behaviour. Kept-data admission and read comparison share this boundary;
 * null-prototype dictionaries are plain records too.
 */

/** Whether a value is an ordinary record or a null-prototype dictionary. */
export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
