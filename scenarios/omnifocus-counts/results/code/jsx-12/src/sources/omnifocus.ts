/**
 * OmniFocus: the tasks that are past due, due today and due soon, and the
 * action that opens OmniFocus on Forecast.
 *
 * Route: `@ofocus/sdk` (MIT), in process, no server and no key. Each call
 * runs `osascript` to evaluate OmniJS inside OmniFocus, so macOS asks once
 * to let the process that runs the deck control OmniFocus (expected to name
 * the Stream Deck app; unverified on a deck). OmniFocus must be running,
 * otherwise the fetch rejects and the deck keeps the last data, stale.
 * `@macts/omnifocus` was not taken: the user chose this route.
 *
 * The three lists are disjoint and counted once, in this order:
 * - pastDue: due before now;
 * - dueToday: due from now to the end of today;
 * - dueSoon: due after today, through the 2 days after today (a fixed
 *   window written here; OmniFocus's own Due Soon setting is not followed,
 *   and OmniFocus's Due Soon includes today, which these lists do not).
 * Completed and dropped tasks are in none. A task with no due date is in none.
 *
 * Counts are never capped: the SDK's default `limit` is 100, so the query
 * asks for `all: true`, and the fetch rejects if the SDK still reports more.
 *
 * Opening Forecast is `openUrl` on `omnifocus:///forecast`, not a package
 * route: neither `@ofocus/sdk` nor `macts` opens a perspective, only an item
 * (`openItem`). Forecast shows past due and today together. `openUrl` goes
 * through Launch Services, so no Automation prompt is expected (unverified).
 */
import { days, defineSource, openUrl, parseDate, within, type Span } from "@liquideck/core";
import { queryTasks } from "@ofocus/sdk";

/** How often the counts are worth fetching, in milliseconds. */
export const OMNIFOCUS_CADENCE_MS = 30_000;

/** How many days after today the Due Soon window reaches. */
export const DUE_SOON_DAYS = 2;

/** The client's own call, as the client types it. */
export type QueryTasks = typeof queryTasks;

/** One task as the deck reads it. */
export interface DueTask {
  readonly id: string;
  readonly title: string;
  readonly due: Date;
}

/** The three disjoint lists, each earliest due first. */
export interface OmniFocusLists {
  readonly pastDue: readonly DueTask[];
  readonly dueToday: readonly DueTask[];
  readonly dueSoon: readonly DueTask[];
}

/** Which list a data field names. */
export type List = keyof OmniFocusLists;

/**
 * Ask OmniFocus for the open tasks that have a due date up to the end of the
 * Due Soon window, and sort them into the three lists.
 *
 * @param now - The moment the lists are counted at.
 * @param query - The client's `queryTasks`, or a stand-in in a test.
 * @throws when the client reports a failure, answers with anything but a
 * list, or has more tasks than it returned.
 */
export async function listDueTasks(now: Date, query: QueryTasks): Promise<OmniFocusLists> {
  const today = days(now);
  const soon = days(now, 1, DUE_SOON_DAYS);
  const output = await query({
    all: true,
    notCompleted: true,
    notDropped: true,
    hasDue: true,
    dueBefore: soon.end.toISOString(),
  });
  if (!output.success || output.data === null) {
    throw new Error(`OmniFocus query failed: ${output.error?.message ?? "no data"}`);
  }
  if (output.data.kind !== "list") throw new Error(`OmniFocus query answered "${output.data.kind}", not a list`);
  if (output.data.hasMore) throw new Error("OmniFocus query returned fewer tasks than match; counts would be capped");

  const untilEndOfToday: Span = { start: now, end: today.end };
  const pastDue: DueTask[] = [];
  const dueToday: DueTask[] = [];
  const dueSoon: DueTask[] = [];
  for (const task of output.data.items) {
    if (task.completed) continue;
    const due = parseDate(task.dueDate);
    if (due === undefined) continue;
    const item = { id: task.id, title: task.name, due };
    if (due.getTime() < now.getTime()) pastDue.push(item);
    else if (within(due, untilEndOfToday)) dueToday.push(item);
    else if (within(due, soon)) dueSoon.push(item);
  }
  const earliest = (a: DueTask, b: DueTask) => a.due.getTime() - b.due.getTime();
  return { pastDue: pastDue.sort(earliest), dueToday: dueToday.sort(earliest), dueSoon: dueSoon.sort(earliest) };
}

const task = { id: "string", title: "string", due: "date" } as const;

export const omnifocus = defineSource({
  name: "omnifocus",
  shape: { pastDue: [task], dueToday: [task], dueSoon: [task] },
  cadenceMs: OMNIFOCUS_CADENCE_MS,
  fetch: () => listDueTasks(new Date(), queryTasks),
});

/** Forecast shows past due and due today together; the Mac has no URL for one state alone. */
export const openForecast = () => openUrl("omnifocus:///forecast");
