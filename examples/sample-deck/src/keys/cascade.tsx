/**
 * The task cascade: a home key that says how many tasks are open, and a
 * container over the keys to its right that lays the tasks out, one key
 * each, while it is open.
 *
 * A tap on the home key opens the row, and another closes it. A tap on a
 * task shows that task alone with `done` beside it; another tap on the task
 * goes back to the list. `done` completes the task and closes the row; the
 * task leaves the list at once, because `completeTask` expects it gone, and
 * comes back if the completion fails. While the row is closed, the keys
 * placed beneath it show as they always do, with whatever they kept.
 *
 * Which task is chosen is the container's own UI state, made in `content`,
 * so it is dropped when the row closes and the row opens on the list again.
 */
import { Words, container, key, state } from "@liquideck/core";
import type { Message, View } from "@liquideck/core";

import { completeTask, tasks } from "../sources/tasks.js";
import { cascade } from "../state/cascade.js";

/** How many keys the row covers, to the right of the home key. */
const ROW = 5;

const openTasks = (view: View) => view.data(tasks).value?.open ?? [];

/** The home key: `4 tasks`, `4 tasks (stale)` when the list stops answering, lit while the row is open. */
export const cascadeHome = key({
  read: (view) => ({ ...view.data(tasks), open: view.state(cascade) }),
  show: ({ value, stale, open }) => {
    const count = value === undefined ? "…" : `${String(value.open.length)} tasks`;
    return <Words text={stale ? `${count} (stale)` : count} glow={open ? 1 : 0} />;
  },
  tap: cascade.toggle(),
});

/** The row of tasks, shown while the cascade is open. */
export const cascadeRow = container({
  area: { rows: 1, columns: ROW },
  shows: (view) => (view.state(cascade) ? "tasks" : undefined),
  content: () => {
    const chosen = state({
      initial: undefined as string | undefined,
      on: { choose: (_, { payload: id }: Message<string>) => id, back: () => undefined },
    });
    return (view) => {
      const task = openTasks(view).find((each) => each.id === view.state(chosen));
      if (task !== undefined) {
        return [
          key({ show: () => <Words text={task.title} glow={1} />, tap: chosen.back() }),
          key({ show: () => <Words text="done" color="#34c759" />, tap: [completeTask(task.id), cascade.close()] }),
        ];
      }
      return openTasks(view)
        .slice(0, ROW)
        .map((each) => key({ show: () => <Words text={each.title} />, tap: chosen.choose(each.id) }));
    };
  },
});
