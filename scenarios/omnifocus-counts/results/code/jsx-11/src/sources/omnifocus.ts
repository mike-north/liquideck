/**
 * OmniFocus: how many tasks are past due, due today and due soon, and the
 * ways to open OmniFocus on each.
 *
 * Route (integrations guide, OmniFocus, route 1): `@macts/omnifocus`, an HTTP
 * client to the user's local `macts` server, with an API key granted only
 * `omnifocus:tasks:list`. It has no filter and no count, so one request per
 * refresh lists every task and the counting is here. Opening the app on a
 * state is route 3 (`openUrl` on OmniFocus's URL scheme), because neither
 * `macts` nor `@ofocus/sdk` opens a perspective. This is a read-only source:
 * nothing here changes a task.
 *
 * The counts follow OmniFocus's own rules and each task falls on exactly one:
 * - open tasks only: effectively completed or dropped ones are not counted;
 * - past due: due before `now`, including earlier today;
 * - due today: due from `now` to the end of today;
 * - due soon: after today through {@link DUE_SOON_DAYS} days after today.
 * A task due exactly at `now` is due today, not past due.
 *
 * OmniFocus's own Due Soon setting is not readable on this route, so the
 * window is fixed at its default and changed in one place, here.
 *
 * When the server is down or the key is missing the fetch rejects. The deck
 * keeps the last counts and marks them stale (`view.data(omnifocus).stale`);
 * the source never invents a zero.
 */
import { days, defineSource, openUrl, parseDate, within } from "@liquideck/core";
import { OmniFocusClient } from "@macts/omnifocus";

/** How often the deck fetches the counts. The source and every test that waits for a fetch read it here. */
export const OMNIFOCUS_CADENCE_MS = 30_000;

/** Due soon reaches this many days after today (OmniFocus's default is 2). The one place the window lives. */
export const DUE_SOON_DAYS = 2;

/** The custom perspectives (OmniFocus Pro) a hold opens, by the name the user gives them. */
export const PAST_DUE_PERSPECTIVE = "Past Due";
export const DUE_TODAY_PERSPECTIVE = "Due Today";
export const DUE_SOON_PERSPECTIVE = "Due Soon";

/** The client's own call that lists tasks. The counting takes it as a parameter, so a test hands a stand-in. */
export type ListTasks = OmniFocusClient["tasks"]["list"];

/**
 * The three counts at `now`. The fetch is this function and one call of it.
 * `dueDate` is read through `parseDate` because the package types it `Date`
 * but delivers JSON, an ISO string; a task with none has no due date and is
 * in no count.
 */
export async function countsAt(now: Date, listTasks: ListTasks) {
  const today = days(now);
  const soon = days(now, 1, DUE_SOON_DAYS);
  let pastDue = 0;
  let dueToday = 0;
  let dueSoon = 0;
  for (const task of await listTasks()) {
    if (task.effectivelyCompleted || task.effectivelyDropped || task.completed || task.dropped) continue;
    const due = parseDate(task.effectiveDueDate);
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

/** Forecast shows past due and due today together; the Mac has no URL for one state alone. */
export const openForecast = () => openUrl("omnifocus:///forecast");

/** A custom perspective by name, spaces as %20. Needs OmniFocus Pro and a perspective of that name. */
export const perspectiveUrl = (name: string) => `omnifocus:///perspective/${encodeURIComponent(name)}`;

export const openPastDue = () => openUrl(perspectiveUrl(PAST_DUE_PERSPECTIVE));
export const openDueToday = () => openUrl(perspectiveUrl(DUE_TODAY_PERSPECTIVE));
export const openDueSoon = () => openUrl(perspectiveUrl(DUE_SOON_PERSPECTIVE));
