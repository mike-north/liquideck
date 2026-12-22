/**
 * OmniFocus: how many tasks are past due, due today and due soon, and the
 * way to open Forecast.
 *
 * Route: `@macts/omnifocus` (route 1 of the integrations guide). The `macts`
 * server the user runs holds the macOS Automation permission for OmniFocus;
 * the deck only speaks HTTP to localhost, so macOS never asks the deck's own
 * process. The API key is scoped to `omnifocus:tasks:list` and stored as the
 * secret `mactsApiKey`. Limits: OmniFocus and the macts server must be
 * running; every refresh carries every task in the database (no filter on
 * this route); the data is polled, never pushed.
 *
 * Opening Forecast is `openUrl`, because `@macts/omnifocus` has no operation
 * that opens a view. Forecast is the only built-in Mac view for these states.
 */
import { days, defineSource, openUrl, parseDate, within } from "@liquideck/core";
import { OmniFocusClient, type Task } from "@macts/omnifocus";

/** How often the counts are worth fetching: the whole task list comes each time. */
export const OMNIFOCUS_CADENCE_MS = 60_000;

/**
 * Due soon is the calendar days after today: 2 means tomorrow and the day
 * after. This is the deck's own choice. OmniFocus's Due Soon setting (default
 * 2 days) is not readable on this route, so it is not verified to match.
 */
export const DUE_SOON_DAYS = 2;

/**
 * Only the task fields this source consumes. The date is declared apart: the
 * published 0.2.0 typings say `Date`, but the client returns the server's
 * JSON unparsed, so it is an ISO string on the wire, and null or absent when
 * the task has no deadline. `parseDate` converts it before any comparison.
 */
export type TaskInput = Pick<Task, "effectivelyCompleted" | "effectivelyDropped"> & {
  effectiveDueDate?: Date | string | null | undefined;
};

/** The client's call that lists every task, taken as a parameter so a test can stand in for it. */
type ListTasks = () => Promise<TaskInput[]>;

/**
 * The three counts at `now`. Each open task lands on exactly one key, by its
 * effective due date (which includes a deadline inherited from its project
 * or parent): past due is before `now` (earlier today included), due today is
 * later today, due soon is the {@link DUE_SOON_DAYS} days after today.
 * Completed and dropped tasks, effectively so, and undated tasks count nowhere.
 */
export async function countsAt(now: Date, list: ListTasks) {
  const today = days(now);
  const soon = days(now, 1, DUE_SOON_DAYS);
  const counts = { pastDue: 0, dueToday: 0, dueSoon: 0 };
  for (const each of await list()) {
    if (each.effectivelyCompleted || each.effectivelyDropped) continue;
    const due = parseDate(each.effectiveDueDate);
    if (due === undefined) continue;
    if (due < now) counts.pastDue += 1;
    else if (within(due, today)) counts.dueToday += 1;
    else if (within(due, soon)) counts.dueSoon += 1;
  }
  return counts;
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

/**
 * Forecast shows past due and due today together; `@macts/omnifocus` has no
 * operation that opens a view, and the Mac has no URL for one state alone
 * (`omnifocus:///past|today|soon` are iOS only).
 */
export const openForecast = () => openUrl("omnifocus:///forecast");
