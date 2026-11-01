/**
 * The task cascade: a key shows how many tasks are open. Pressing it borrows
 * the row below and fills it with a back key and one key per task; pressing
 * a task completes it and its key goes; the back key, or the last task
 * going, gives the row back.
 */
import { defineFlow } from "@liquideck/core";

/** A task as the list serves it. Declared here too: a flow may not import a source, even for a type. */
interface Task {
  readonly id: string;
  readonly title: string;
}

export const taskCascade = defineFlow({
  accepts: { tasks: "string" },
  actions: ["complete"],
  initialState: { tasks: [] as readonly Task[], open: false },
  onEvent: (state, event, act) => {
    if (event.type === "data") {
      return { ...state, tasks: JSON.parse(event.data.tasks) as Task[] };
    }
    if (event.type !== "tap") {
      return state;
    }
    if (event.key === "count") {
      return { ...state, open: state.tasks.length > 0 };
    }
    if (event.key === "back") {
      return { ...state, open: false };
    }
    act.complete(event.key);
    const tasks = state.tasks.filter((task) => task.id !== event.key);
    return { tasks, open: tasks.length > 0 };
  },
  surface: ({ tasks, open }) => ({
    keys: [
      { at: { row: 0, column: 0 }, key: "count", show: { type: "text", text: `${String(tasks.length)} tasks` } },
      ...(open
        ? [
            { at: { row: 1, column: 0 }, key: "back", show: { type: "text" as const, text: "← back" } },
            ...tasks.map((task, index) => ({ at: { row: 1, column: index + 1 }, key: task.id, show: { type: "text" as const, text: task.title } })),
          ]
        : []),
    ],
  }),
});
