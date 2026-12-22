/**
 * The counter: a key that shows a number, and each tap adds one.
 *
 * The count is UI state the key owns: `counter()` makes it with
 * `state(...)`, so each call is a key with a count of its own, starting at
 * zero. The key reads the count and draws it as words fitted to the key,
 * so it reads `0`, then `1` after the first tap, and so on.
 */
import { Words, key, state } from "@liquideck/core";
import type { Key } from "@liquideck/core";

/**
 * A key that counts taps, with its own count.
 */
export function counter(): Key {
  const count = state({ initial: 0, on: { add: (taps: number) => taps + 1 } });
  return key({
    read: (view) => view.state(count),
    show: (taps) => <Words text={String(taps)} />,
    tap: count.add(),
  });
}
