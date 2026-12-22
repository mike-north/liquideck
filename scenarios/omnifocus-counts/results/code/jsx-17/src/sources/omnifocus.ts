/**
 * OmniFocus: how many tasks are past due, due today and due soon.
 *
 * Route: route 1 of the integrations guide, `macts`. `@macts/omnifocus` is an
 * HTTP client to the `macts` server the user runs on their Mac (default
 * http://localhost:8372); that server holds the macOS Automation permission
 * for OmniFocus. The user's key is scoped to `omnifocus:tasks:list`, so this
 * source can read tasks and nothing else (read-only). It is stored once with
 * `pbpaste | pnpm exec liquideck-secrets set mactsApiKey`.
 *
 * Limits: `tasks.list()` has no filter, so every refresh moves the whole task
 * database and the counts are made here. Nothing works while OmniFocus or the
 * macts server is not running; the fetch then rejects and the deck keeps the
 * last counts, marked stale. No push: counts are as old as the cadence.
 *
 * Counting rules (each task counts on ONE key), for tasks that are not
 * effectively completed or dropped, by `effectiveDueDate` (which includes a
 * deadline inherited from a project or parent):
 * - pastDue: due before now;
 * - dueToday: due from now to the end of today;
 * - dueSoon: due after today, through the last day of the window,
 *   `days(now, 1, DUE_SOON_DAYS - 1)`;
 * - a task without a due date is not counted.
 * OmniFocus's own "Due Soon" also includes the rest of today; here a task due
 * later today is on dueToday only.
 *
 * Deferred and blocked tasks are counted: their due date still makes them due,
 * as OmniFocus's Overdue does.
 * UNVERIFIED: tasks in On Hold projects. The typings of `tasks.list()` give no
 * project status, so they are counted too; OmniFocus's Forecast hides them.
 * UNVERIFIED: the live server's date form (the typings say `Date`, the
 * published schema says an ISO string; `parseDate` accepts both) and whether a
 * task without a due date arrives as `null` or absent (both read as none).
 *
 * The window is chosen by the deck. OmniFocus's Due Soon setting (default 2
 * days, Settings > Dates & Times) is not read: this route cannot.
 */
import { days, defineSource, parseDate, within } from "@liquideck/core";
import { OmniFocusClient } from "@macts/omnifocus";

/** How often the deck fetches the counts, in milliseconds. */
export const OMNIFOCUS_CADENCE_MS = 30_000;

/**
 * The due-soon window in calendar days counted from today, today included:
 * OmniFocus's default Due Soon setting is 2 days. Today has its own count, so
 * dueSoon is the days after today up to this many days from today.
 */
export const DUE_SOON_DAYS = 2;

/** The client's own call for listing tasks, which a test replaces. */
export type ListTasks = OmniFocusClient["tasks"]["list"];

/** A task as the client lists it. */
export type ListedTask = Awaited<ReturnType<ListTasks>>[number];

/**
 * The counts for tasks as `list` returns them at `now`. Rejects when `list`
 * rejects, and when a task's due date is not a readable date, so a bad date
 * fails the refresh instead of vanishing from the counts.
 */
export async function countDue(list: ListTasks, now: Date) {
  const today = days(now);
  const soon = days(now, 1, DUE_SOON_DAYS - 1);
  const counts = { pastDue: 0, dueToday: 0, dueSoon: 0 };
  for (const task of await list()) {
    if (task.effectivelyCompleted || task.effectivelyDropped) continue;
    const due = parseDate(task.effectiveDueDate);
    if (due === undefined) continue;
    if (due.getTime() < now.getTime()) counts.pastDue += 1;
    else if (within(due, today)) counts.dueToday += 1;
    else if (within(due, soon)) counts.dueSoon += 1;
  }
  return counts;
}

export const omnifocus = defineSource({
  name: "omnifocus",
  shape: { pastDue: "number", dueToday: "number", dueSoon: "number" },
  cadenceMs: OMNIFOCUS_CADENCE_MS,
  secrets: ["mactsApiKey"],
  // The fetch is given no clock, so `now` is read here, once per refresh.
  fetch: ({ secrets }) => {
    const client = new OmniFocusClient({ apiKey: secrets.mactsApiKey });
    return countDue(() => client.tasks.list(), new Date());
  },
});
