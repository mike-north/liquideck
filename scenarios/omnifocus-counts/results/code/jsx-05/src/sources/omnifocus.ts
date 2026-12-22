/**
 * OmniFocus: how many tasks are past due, due today and due soon, and a way
 * to open each in its own perspective.
 *
 * Route (integrations guide, OmniFocus entry): the counts come through
 * `@macts/omnifocus` (route 1), with a macts API key scoped to
 * `omnifocus:tasks:list` and nothing else. The route has no filter and no
 * count operation, so each refresh fetches every task and counts here.
 * Permissions the user sees: the scope of the key when they create it, and
 * macOS's Automation prompt for the `macts` server process (the deck's own
 * process only speaks HTTP to localhost). Unverified: the name that prompt
 * shows. The client defaults to http://localhost:8372; pass no `baseUrl`
 * unless the server was started with `--port`.
 *
 * Opening is `openUrl` on OmniFocus's URL scheme (route 3), because no
 * `macts` operation and no `@ofocus/sdk` call opens a perspective. The Mac
 * has no URL for past due alone, so each count opens a custom perspective of
 * the user's own by name; custom perspectives need OmniFocus Pro, and the
 * perspectives "Past Due", "Due Today" and "Due Soon" must exist. If one does
 * not, OmniFocus opens without it: the deck cannot tell. The guide has this
 * entry already.
 *
 * Which tasks count is decided here and nowhere else:
 * - past due: due before now;
 * - due today: due within the current calendar day (a task past due earlier
 *   today is in both counts);
 * - due soon: due within the three days after today. OmniFocus's own Due Soon
 *   setting is not exposed by this route, so the window is the deck's.
 * A task completed or dropped (itself or through its container) counts in none.
 */
import { days, defineSource, openUrl, within } from "@liquideck/core";
import { OmniFocusClient } from "@macts/omnifocus";

/** How often the counts are worth fetching. The source and every test that waits for a fetch read it here. */
export const OMNIFOCUS_CADENCE_MS = 30_000;

/** What the counting reads of a task. The client's `Date` typing is not trusted: JSON arrives as a string or nothing. */
export interface TaskFields {
  readonly effectiveDueDate: unknown;
  readonly effectivelyCompleted: boolean;
  readonly effectivelyDropped: boolean;
  readonly completed: boolean;
  readonly dropped: boolean;
}

/** The client's call that lists every task, taken as a parameter so a test hands a stand-in. */
export type ListTasks = () => Promise<readonly TaskFields[]>;

/** The real call: the client of the local `macts` server, under the key's grant. */
export const listTasksWith =
  (apiKey: string): ListTasks =>
  () =>
    new OmniFocusClient({ apiKey }).tasks.list();

/** The three counts at `now`. A due date that is not a date rejects, so the key shows stale rather than a wrong count. */
export async function countsAt(now: Date, list: ListTasks) {
  const today = days(now);
  const soon = days(now, 1, 3);
  let pastDue = 0;
  let dueToday = 0;
  let dueSoon = 0;
  for (const task of await list()) {
    if (task.completed || task.dropped || task.effectivelyCompleted || task.effectivelyDropped) continue;
    const raw: unknown = task.effectiveDueDate;
    if (typeof raw !== "string") continue;
    const due = new Date(raw);
    if (Number.isNaN(due.getTime())) throw new Error(`OmniFocus sent a due date that is not a date: "${raw}"`);
    if (due.getTime() < now.getTime()) pastDue += 1;
    if (within(due, today)) dueToday += 1;
    if (within(due, soon)) dueSoon += 1;
  }
  return { pastDue, dueToday, dueSoon };
}

/** The three counts, fetched every {@link OMNIFOCUS_CADENCE_MS}. */
export const omnifocus = defineSource({
  name: "omnifocus",
  cadenceMs: OMNIFOCUS_CADENCE_MS,
  secrets: ["mactsApiKey"],
  shape: { pastDue: "number", dueToday: "number", dueSoon: "number" },
  fetch: ({ secrets }) => countsAt(new Date(), listTasksWith(secrets.mactsApiKey)),
});

/** The custom perspectives (OmniFocus Pro) the user keeps, one per count. */
export const PERSPECTIVES = { pastDue: "Past Due", dueToday: "Due Today", dueSoon: "Due Soon" } as const;

export type Count = keyof typeof PERSPECTIVES;

/** Opens OmniFocus on that count's perspective. It changes no data, so it expects nothing. */
export const openPerspective = (count: Count) => openUrl(perspectiveUrl(count));

/** The URL that opens that count's perspective, its name URL-encoded. */
export const perspectiveUrl = (count: Count) => `omnifocus:///perspective/${encodeURIComponent(PERSPECTIVES[count])}`;
