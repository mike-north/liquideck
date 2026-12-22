/**
 * OmniFocus: how many tasks are past due, due today and due soon, and the
 * actions that open OmniFocus on them.
 *
 * Route: `@ofocus/sdk`, in-process, one `evaluateScript` call per refresh
 * (integrations guide, OmniFocus, route 2). It is not `@macts/omnifocus`
 * because that route cannot read OmniFocus's Due Soon setting, and not
 * `queryTasks` because that filters on a task's own `dueDate` (not the
 * effective one it inherits from its project) and its status "active"
 * includes blocked and deferred tasks, so counts through it miscount.
 *
 * The three counts are separate: a task is in exactly one. The order of the
 * buckets decides a boundary task: overdue first, then due today, then the
 * remaining due-soon. A task due today that is also "due soon" counts as due
 * today; one past due earlier today counts as past due.
 *
 * Permission: macOS Automation, "<the process running the deck> wants to
 * control OmniFocus". Whole-app grant. The process name is unverified; the
 * Stream Deck app is expected on the device.
 */
import { evaluateScript } from "@ofocus/sdk";
import { days, defineSource, openUrl, parseDate, within } from "@liquideck/core";

/** How often the counts are worth fetching: a count a person reads at a glance. */
export const OMNIFOCUS_CADENCE_MS = 60_000;

/** The client's call, typed by the client. */
export type Evaluate = typeof evaluateScript;

/** What the script returns for one task: OmniFocus's own status, and the effective due date. */
type Row = { readonly status: "overdue" | "dueSoon" | "other"; readonly due: string };

/**
 * OmniJS, run inside OmniFocus. `args.start` and `args.end` are today's
 * bounds (ISO), end exclusive. Status is OmniFocus's own `Task.Status`, so
 * "due soon" follows the user's Due Soon setting (UNVERIFIED: that
 * `Task.Status.DueSoon` follows the setting; Omni's page does not say).
 * Dates are effective due dates (inherited from the project). Only tasks that
 * can land in a bucket are returned, not the whole database. Completed and
 * dropped tasks have those statuses and are skipped. UNVERIFIED: that a
 * blocked or deferred task that is overdue reports Overdue rather than Blocked
 * (OmniFocus's own rule decides; this deck follows it either way).
 */
export const COUNT_SCRIPT = `
const start = new Date(args.start);
const end = new Date(args.end);
const rows = [];
for (const task of flattenedTasks) {
  const due = task.effectiveDueDate;
  if (!due) continue;
  const s = task.taskStatus;
  if (s === Task.Status.Completed || s === Task.Status.Dropped) continue;
  const status = s === Task.Status.Overdue ? "overdue" : s === Task.Status.DueSoon ? "dueSoon" : "other";
  if (status === "other" && !(due >= start && due < end)) continue;
  rows.push({ status: status, due: due.toISOString() });
}
return rows;
`;

/** Put each row in one bucket: overdue, else today, else due soon; anything else is in none. */
export function countRows(rows: readonly Row[], now: Date) {
  const today = days(now);
  const counts = { pastDue: 0, dueToday: 0, dueSoon: 0 };
  for (const row of rows) {
    if (row.status === "overdue") counts.pastDue += 1;
    else if (within(parseDate(row.due), today)) counts.dueToday += 1;
    else if (row.status === "dueSoon") counts.dueSoon += 1;
  }
  return counts;
}

/** One call to OmniFocus, counted. Rejects when the call fails, e.g. OmniFocus is not running. */
export async function fetchCounts(evaluate: Evaluate, now: Date) {
  const today = days(now);
  const result = await evaluate({
    script: COUNT_SCRIPT,
    args: { start: today.start.toISOString(), end: today.end.toISOString() },
  });
  if (!result.success || !Array.isArray(result.data)) {
    throw new Error(`OmniFocus: ${result.error?.code ?? "UNKNOWN"}: ${result.error?.message ?? "no list of tasks came back"}`);
  }
  return countRows(result.data as readonly Row[], now);
}

export const omnifocus = defineSource({
  name: "omnifocus",
  shape: { pastDue: "integer", dueToday: "integer", dueSoon: "integer" },
  cadenceMs: OMNIFOCUS_CADENCE_MS,
  fetch: () => fetchCounts(evaluateScript, new Date()),
});

/**
 * Last-resort route (integrations guide, route 3): neither `@macts/omnifocus`
 * nor `@ofocus/sdk` has a call that opens a perspective, so these open
 * `omnifocus:///forecast` through the app's URL scheme with `openUrl`.
 * Forecast shows past due and due today together, and the Mac has no URL for
 * one state alone without OmniFocus Pro perspectives; the user accepted
 * Forecast for all three keys. UNVERIFIED: whether macOS prompts for it (it
 * goes through Launch Services, not an Apple event, so none is expected).
 * They change nothing the source reads, so they expect nothing.
 */
const FORECAST = "omnifocus:///forecast";
export const openPastDue = () => openUrl(FORECAST);
export const openDueToday = () => openUrl(FORECAST);
export const openDueSoon = () => openUrl(FORECAST);
