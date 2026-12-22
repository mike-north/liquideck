/**
 * The overdue key: how many tasks are overdue, as a number on the key.
 *
 * The key reads the task counts and draws the overdue one as words fitted
 * to the key. Before the first count arrives it shows `…`. Each count
 * replaces the last. When the source stops answering, the deck keeps the
 * last count it had and marks it stale, and the key shows it as
 * `3 (stale)`, never a zero the source never delivered. A tap does nothing.
 */
import { Words, key } from "@liquideck/core";
import type { Key } from "@liquideck/core";

import { taskCounts } from "../sources/task-counts.js";

/**
 * A key that shows the last overdue count, marked stale while it is no
 * longer current.
 */
export function overdueCount(): Key {
  return key({
    read: (view) => view.data(taskCounts),
    show: ({ value, stale }) => {
      if (value === undefined) {
        return <Words text="…" />;
      }
      const count = String(value.overdue);
      return <Words text={stale ? `${count} (stale)` : count} />;
    },
  });
}
