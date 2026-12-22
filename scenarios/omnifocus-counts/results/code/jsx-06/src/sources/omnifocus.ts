/**
 * OmniFocus: how many tasks are past due, due today and due soon.
 *
 * Route: `@macts/omnifocus` (route 1 of the integrations guide, MIT), through
 * the user's local `macts` server on its default port (no `baseUrl`), with an
 * API key scoped to `omnifocus:tasks:list` stored as the secret `mactsApiKey`.
 * The macOS Automation prompt is shown for the `macts` server process, not
 * the deck. The route has no filter or count call, so every refresh fetches
 * every task and counts here. Due soon is the three days after today: the
 * route does not expose OmniFocus's own Due Soon setting.
 *
 * Opening Forecast is `openUrl` on OmniFocus's URL scheme (route 3), because
 * no `macts` operation opens a perspective. Forecast shows past due and due
 * today together; the Mac has no URL for one state alone. It goes through
 * Launch Services, so no Automation prompt is expected (unverified).
 *
 * The client's typings promise a `Date` for `effectiveDueDate`, but its code
 * returns the server's JSON: a string, or null/missing. It is read as unknown.
 */
import { days, defineSource, openUrl, within } from "@liquideck/core";
import { OmniFocusClient, type Task } from "@macts/omnifocus";

/** How often the deck fetches the counts. The source and every test that waits for a fetch read it here. */
export const OMNIFOCUS_CADENCE_MS = 30_000;

/** The URL every key opens on a press. */
export const OMNIFOCUS_FORECAST_URL = "omnifocus:///forecast";

/** The client's call, taken as a parameter so a test hands a stand-in. */
export type ListTasks = () => Promise<readonly Task[]>;

/** The three counts of open tasks at `now`. Rejects on a due date that is not a date. */
export async function countsAt(now: Date, list: ListTasks) {
  const today = days(now);
  const soon = days(now, 1, 3);
  let pastDue = 0;
  let dueToday = 0;
  let dueSoon = 0;
  for (const task of await list()) {
    if (task.effectivelyCompleted || task.effectivelyDropped) continue;
    const raw: unknown = task.effectiveDueDate;
    if (typeof raw !== "string") continue;
    const due = new Date(raw);
    if (Number.isNaN(due.getTime())) throw new Error(`OmniFocus sent an invalid due date for task ${task.id}`);
    if (due.getTime() < now.getTime()) pastDue++;
    else if (within(due, today)) dueToday++;
    else if (within(due, soon)) dueSoon++;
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

/** Press on any of the three keys: open Forecast. */
export const openForecast = () => openUrl(OMNIFOCUS_FORECAST_URL);
