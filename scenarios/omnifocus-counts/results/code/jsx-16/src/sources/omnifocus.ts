/**
 * OmniFocus: how many incomplete tasks are past due, due today and due soon.
 *
 * Route: `@macts/omnifocus` (MIT) over the local `macts` server, because it
 * is the guide's first route and `tasks.list()` carries `effectiveDueDate`,
 * which includes a deadline inherited from a project or parent task.
 * Permission: an API key scoped to `omnifocus:tasks:list`, stored as the
 * secret `mactsApiKey`; the `macts` server holds the macOS Automation grant
 * for OmniFocus. The deck itself only speaks HTTP to localhost.
 *
 * Limits: the list has no filter, so every refresh carries every task in the
 * database and the counting happens here. Nothing is answered while OmniFocus
 * or the `macts` server is not running: the fetch rejects and the deck keeps
 * the last counts, marked stale. "Due soon" is a window fixed in this file,
 * not OmniFocus's own "Due Soon" Means setting, which this route cannot read.
 *
 * Each task lands on exactly one count:
 * - pastDue: due strictly before now;
 * - dueToday: due at or after now and before the end of today;
 * - dueSoon: due after today, through the end of the
 *   {@link OMNIFOCUS_DUE_SOON_DAYS}th calendar day after today.
 */
import { OmniFocusClient } from "@macts/omnifocus";
import { days, defineSource, parseDate, within } from "@liquideck/core";

/** How often the counts are worth fetching: 30 s. */
export const OMNIFOCUS_CADENCE_MS = 30_000;

/** The Due Soon window: tomorrow and the day after, matching OmniFocus's default of 2 days. */
export const OMNIFOCUS_DUE_SOON_DAYS = 2;

/** The client's own call for the task list, which the counting takes as a parameter. */
export type ListTasks = OmniFocusClient["tasks"]["list"];

/** The three counts. */
export interface DueCounts {
  readonly pastDue: number;
  readonly dueToday: number;
  readonly dueSoon: number;
}

/**
 * Count the incomplete tasks by effective due date at `now`.
 * A task completed or dropped (itself or through a container) is left out, as
 * is a task with no effective due date. Rejects when the list call does, or
 * when a date is unreadable, so a bad date fails the refresh rather than
 * silently vanishing from the counts.
 */
export async function countDue(list: ListTasks, now: Date): Promise<DueCounts> {
  const tasks = await list();
  const today = days(now);
  const soon = days(now, 1, OMNIFOCUS_DUE_SOON_DAYS);
  let pastDue = 0;
  let dueToday = 0;
  let dueSoon = 0;
  for (const task of tasks) {
    // The wire carries an ISO string (or no date), whatever the typings say.
    const due = parseDate(task.effectiveDueDate);
    if (due === undefined) continue;
    if (task.completed || task.dropped || task.effectivelyCompleted || task.effectivelyDropped) continue;
    if (due.getTime() < now.getTime()) pastDue += 1;
    else if (within(due, today)) dueToday += 1;
    else if (within(due, soon)) dueSoon += 1;
  }
  return { pastDue, dueToday, dueSoon };
}

export const omnifocus = defineSource({
  name: "omnifocus",
  shape: { pastDue: "integer", dueToday: "integer", dueSoon: "integer" },
  cadenceMs: OMNIFOCUS_CADENCE_MS,
  secrets: ["mactsApiKey"],
  fetch: ({ secrets }) => {
    const client = new OmniFocusClient({ apiKey: secrets.mactsApiKey });
    return countDue(() => client.tasks.list(), new Date());
  },
});
