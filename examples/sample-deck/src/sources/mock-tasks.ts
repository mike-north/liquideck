/**
 * SPIKE: a mock task app. An in-memory list of open tasks, a source that
 * serves it, and an action that completes one and records the ask.
 *
 * The source base serves flat records of scalars, so the list travels as a
 * JSON string in one field; the flow parses it. That is a spike fake and is
 * recorded as such.
 */
import { defineSource } from "@liquideck/core";

export interface Task {
  readonly id: string;
  readonly title: string;
}

let open: Task[] = [
  { id: "t1", title: "Pay rent" },
  { id: "t2", title: "Call mum" },
  { id: "t3", title: "Review PR" },
  { id: "t4", title: "Water plants" },
];

/** Every task id the sink was asked to complete, oldest first. */
export const completed: string[] = [];

export function completeTask(id: string): void {
  completed.push(id);
  open = open.filter((task) => task.id !== id);
  console.log(`[mock] complete ${id}; ${String(open.length)} left`);
}

export const taskList = defineSource({
  name: "task-list",
  shape: { tasks: "string" },
  cadenceMs: 1000,
  fetch: () => Promise.resolve({ tasks: JSON.stringify(open) }),
});
