/**
 * Array positions for data validation. Dense lists can be visited without
 * building a key inventory. A sparse list contributes its first missing
 * position once, then only its remaining own items, so a large empty list
 * costs one diagnostic rather than work for its declared length.
 */

/**
 * The list position a property name denotes, above the caller's lower bound.
 * Exclude impossible or already visited positions before the length check.
 * Check decimal spelling after that comparison so a numeric alias such as
 * `"02"` still gives a Proxy's length check the same chance to run.
 *
 * @param field - An own list property name.
 * @param after - The last visited position, or `-1` to allow every position.
 * @param withinLength - The caller's length comparison, which may read or coerce a Proxy's length.
 * @returns The canonical index that passes both bounds, if any.
 * @internal
 */
export function listIndex(field: string, after: number, withinLength: (index: number) => boolean): number | undefined {
  const index = Number(field);
  return Number.isInteger(index) && index > after && withinLength(index) && String(index) === field ? index : undefined;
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
      // Reuse the captured length, which a Proxy can make observable on each comparison.
      const withinLength = (ownIndex: number): boolean => ownIndex < length;
      for (const field of Object.getOwnPropertyNames(value)) {
        const ownIndex = listIndex(field, index, withinLength);
        if (ownIndex !== undefined) yield ownIndex;
      }
      return;
    }
  }
}
