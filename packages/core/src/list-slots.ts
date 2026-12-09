/**
 * Array positions for data validation. Dense lists can be visited without
 * building a key inventory. A sparse list contributes its first missing
 * position once, then only its remaining own items, so a large empty list
 * costs one diagnostic rather than work for its declared length.
 */

/**
 * The list position a property name denotes. Only the index's decimal
 * spelling identifies an item, so names such as `"02"` remain attached fields.
 * @internal
 */
export function listIndex(field: string, length: number): number | undefined {
  const index = Number(field);
  return Number.isInteger(index) && index >= 0 && index < length && String(index) === field ? index : undefined;
}

/**
 * Visit own positions and the first missing position in index order.
 * An inherited item never fills a hole. After the first hole, enumerate
 * present names once instead of walking any further absent positions.
 *
 * @param value - A list being checked, before item validation.
 * @returns Positions to check, including at most one absent position.
 * @internal
 */
export function* listSlots(value: readonly unknown[]): Generator<number, void, undefined> {
  const length = value.length;
  for (let index = 0; index < length; index += 1) {
    const present = Object.hasOwn(value, index);
    yield index;
    if (!present) {
      for (const field of Object.getOwnPropertyNames(value)) {
        const ownIndex = listIndex(field, length);
        if (ownIndex !== undefined && ownIndex > index) yield ownIndex;
      }
      return;
    }
  }
}
