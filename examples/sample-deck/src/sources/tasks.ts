/**
 * The task list: the open tasks, and the action that completes one.
 *
 * The source says what its data is (a list of tasks, each an id and a
 * title) and how to get it; the action completes a task by id and says what
 * it expects the list to become, so every key that reads the list drops the
 * task at once and brings it back if the completion fails. Both are
 * stand-ins over a list kept here, until a client for a real task app
 * replaces them; completing a task removes it from the list, so the next
 * fetch agrees with what the deck expected.
 */
import { action, defineActions, defineSource } from "@liquideck/core";

/** The open tasks, oldest first. */
const open = [
  { id: "t1", title: "Pay rent" },
  { id: "t2", title: "Call mum" },
  { id: "t3", title: "Review PR" },
  { id: "t4", title: "Water plants" },
];

/** The open tasks, as a list of id and title. */
export const tasks = defineSource({
  name: "tasks",
  shape: { open: [{ id: "string", title: "string" }] },
  fetch: () => Promise.resolve({ open: [...open] }),
});

export const { completeTask } = defineActions({
  /** Complete a task: it leaves the open list. */
  completeTask: action(
    (id: string) => {
      const index = open.findIndex((task) => task.id === id);
      if (index >= 0) open.splice(index, 1);
      console.log(`tasks: completed ${id}`);
    },
    { expect: (id) => tasks.patch((list) => ({ open: list.open.filter((task) => task.id !== id) })) },
  ),
});
