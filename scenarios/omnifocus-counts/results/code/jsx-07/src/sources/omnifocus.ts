/**
 * OmniFocus: how many tasks are past due, due today and due soon.
 *
 * Route: `@macts/omnifocus` (the integrations guide's route 1). The `macts`
 * server on the user's Mac holds the Automation permission for OmniFocus; this
 * deck only speaks HTTP to localhost with an API key granted
 * `omnifocus:tasks:list` and nothing else. The route has no filter and no
 * count, so each refresh fetches every task and counts here.
 *
 * Opening Forecast is `openUrl` on the app's URL scheme (guide route 3),
 * because no macts operation activates OmniFocus or opens a perspective.
 * `open` goes through Launch Services, so no Automation prompt is expected
 * (unverified).
 */
import { days, defineSource, openUrl, within } from "@liquideck/core";
import { OmniFocusClient, type Task } from "@macts/omnifocus";

/** How often the counts are worth fetching. */
export const OMNIFOCUS_CADENCE_MS = 30_000;

/**
 * "Due soon" reaches this many calendar days from today's start: today and
 * tomorrow, OmniFocus's default. The user's own Due Soon setting is not
 * readable through macts, so the deck states its own.
 */
export const DUE_SOON_WINDOW_DAYS = 2;

/** What the counting reads of a task, taken from the client's own type. */
export type TaskFields = Pick<Task, "effectiveDueDate" | "completed" | "dropped" | "effectivelyCompleted" | "effectivelyDropped">;

/** The client's list call, as far as the counting needs its answer. */
export type ListTasks = () => Promise<readonly TaskFields[]>;

/** A task's due moment, or undefined for a task with none. Throws on a string that is no date. */
function dueOf(task: TaskFields): Date | undefined {
  // The typings promise a Date, but the client returns the server's JSON: an ISO string, or null / nothing.
  const raw: unknown = task.effectiveDueDate;
  if (typeof raw !== "string") return undefined;
  const due = new Date(raw);
  if (Number.isNaN(due.getTime())) throw new Error(`OmniFocus sent a due date that is not a date: "${raw}"`);
  return due;
}

/**
 * The three counts at `now`, over the open tasks (not completed, not dropped,
 * not effectively either). Each task with a due date lands in at most one:
 * past due is before `now` (earlier today included); due today is `now`
 * through the end of today; due soon is the rest of the window after today.
 * The fetch is this function and one call of it.
 */
export async function countsAt(now: Date, list: ListTasks) {
  const today = days(now);
  const soon = days(now, 1, DUE_SOON_WINDOW_DAYS - 1);
  let pastDue = 0;
  let dueToday = 0;
  let dueSoon = 0;
  for (const task of await list()) {
    if (task.completed || task.dropped || task.effectivelyCompleted || task.effectivelyDropped) continue;
    const due = dueOf(task);
    if (due === undefined) continue;
    if (due.getTime() < now.getTime()) pastDue += 1;
    else if (within(due, today)) dueToday += 1;
    else if (within(due, soon)) dueSoon += 1;
  }
  return { pastDue, dueToday, dueSoon };
}

/** The three counts, fetched every {@link OMNIFOCUS_CADENCE_MS}. */
export const omnifocus = defineSource({
  name: "omnifocus",
  cadenceMs: OMNIFOCUS_CADENCE_MS,
  secrets: ["mactsApiKey"],
  shape: { pastDue: "integer", dueToday: "integer", dueSoon: "integer" },
  fetch: ({ secrets }) => {
    const client = new OmniFocusClient({ apiKey: secrets.mactsApiKey });
    return countsAt(new Date(), () => client.tasks.list());
  },
});

/** Forecast shows past due and due today together; the Mac has no URL for one state alone. Expects the counts unchanged. */
export const openForecast = () => openUrl("omnifocus:///forecast");
