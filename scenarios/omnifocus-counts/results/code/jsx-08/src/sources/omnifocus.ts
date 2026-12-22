/**
 * OmniFocus: the tasks that are past due, due today and due soon.
 *
 * Route 1 of the integrations guide: `@macts/omnifocus`, an HTTP client to
 * the user's local `macts` server, with an API key granted only
 * `omnifocus:tasks:list`. The route has no filter and no count, so every
 * refresh lists every task and this file counts. macOS's Automation prompt
 * is for the `macts` server process, never for the deck.
 *
 * Each open task is on exactly one list:
 * - pastDue: its due date is before now;
 * - dueToday: its due date is in the rest of today (now included);
 * - dueSoon: its due date is in the {@link DUE_SOON_DAYS} days after today.
 * A task with no due date, a completed or a dropped task is on none.
 *
 * OmniFocus has its own Due Soon setting (Settings > Dates & Times). This
 * route cannot read it, so the deck's window is {@link DUE_SOON_DAYS} days and
 * may differ from the app's.
 *
 * Opening Forecast is not an action of this file: the framework's
 * `openUrl("omnifocus:///forecast")` does it. No `macts` operation opens the
 * app or a perspective.
 */
import { days, defineSource, within } from "@liquideck/core";
import { OmniFocusClient } from "@macts/omnifocus";

/** How often the lists are worth fetching, in milliseconds. */
export const OMNIFOCUS_CADENCE_MS = 30_000;

/** The due-soon window: the days after today, so 2 is tomorrow and the day after. */
export const DUE_SOON_DAYS = 2;

/** The one call the counting needs from the client: every task. */
export type ListTasks = OmniFocusClient["tasks"]["list"];

/**
 * A due date as `macts` really delivers it: JSON, so an ISO string, or null
 * or nothing for a task with none, whatever the client's typings promise.
 * An unreadable string throws, so the key shows stale rather than a wrong
 * count.
 */
function dueOf(raw: unknown): Date | undefined {
  if (typeof raw !== "string") return undefined;
  const due = new Date(raw);
  if (Number.isNaN(due.getTime())) throw new RangeError(`OmniFocus sent a due date that is not a date: "${raw}"`);
  return due;
}

/** The three lists at `now`, from the tasks `listTasks` returns. */
export async function listsAt(now: Date, listTasks: ListTasks) {
  const today = days(now);
  const soon = days(now, 1, DUE_SOON_DAYS);
  const pastDue: { id: string; title: string; due: Date }[] = [];
  const dueToday: { id: string; title: string; due: Date }[] = [];
  const dueSoon: { id: string; title: string; due: Date }[] = [];
  for (const task of await listTasks()) {
    if (task.completed || task.dropped || task.effectivelyCompleted || task.effectivelyDropped) continue;
    const raw: unknown = task.effectiveDueDate;
    const due = dueOf(raw);
    if (due === undefined) continue;
    const item = { id: task.id, title: task.name, due };
    if (due.getTime() < now.getTime()) pastDue.push(item);
    else if (within(due, today)) dueToday.push(item);
    else if (within(due, soon)) dueSoon.push(item);
  }
  return { pastDue, dueToday, dueSoon };
}

const task = { id: "string", title: "string", due: "date" } as const;

/** The three lists, fetched every {@link OMNIFOCUS_CADENCE_MS}. */
export const omnifocus = defineSource({
  name: "omnifocus",
  cadenceMs: OMNIFOCUS_CADENCE_MS,
  secrets: ["mactsApiKey"],
  shape: { pastDue: [task], dueToday: [task], dueSoon: [task] },
  fetch: ({ secrets }) => {
    const client = new OmniFocusClient({ apiKey: secrets.mactsApiKey });
    return listsAt(new Date(), () => client.tasks.list());
  },
});
