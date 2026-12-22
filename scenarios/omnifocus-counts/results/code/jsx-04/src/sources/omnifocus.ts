/**
 * OmniFocus: the tasks past due, due today and due soon, as three lists.
 *
 * Route: `macts` (route 1 of the integrations guide, entry omnifocus.md),
 * through `OmniFocusClient` from `@macts/omnifocus`. The `macts` server on
 * the user's Mac holds the macOS Automation permission for OmniFocus; the
 * deck only speaks HTTP to localhost (default port 8372; no `baseUrl` is
 * passed). The key `mactsApiKey` needs the grant `omnifocus:tasks:list` and
 * nothing else; this source never completes or changes a task.
 *
 * What this route cannot do: it has no filter and no count, so every
 * refresh fetches every task and counts here; it cannot open the app, so
 * opening is `openUrl("omnifocus:///forecast")` in the designer's key
 * (route 3, because no `macts` operation activates OmniFocus or opens a
 * perspective); it cannot read OmniFocus's own Due Soon setting, so due soon
 * is the deck's window, the three days after today; it works only while
 * OmniFocus runs; it is polled, never pushed.
 *
 * Counting rules, decided here and nowhere else (open tasks only, meaning
 * not effectively completed or dropped; a task with no due date is in no list):
 * - past due: due before now;
 * - due today: due from now to the end of today;
 * - due soon: due in the three days after today, `days(now, 1, 3)`.
 *
 * Due dates: the client's typings promise a `Date`, but its code returns the
 * server's JSON unconverted, so a due date arrives as an ISO string, or null
 * or absent. The field is read as `unknown` and converted only when it is a
 * string; a string that is not a date throws, so the key shows stale rather
 * than a wrong count.
 *
 * Guide gap: none found; the entry covers these routes.
 */
import { days, defineSource, within } from "@liquideck/core";
import { OmniFocusClient } from "@macts/omnifocus";

/** The lists, by the name a key uses. */
export type List = "pastDue" | "dueToday" | "dueSoon";

/** A task as the deck reads it: its due date is missing when OmniFocus has none. */
const task = { id: "string", title: "string", "due?": "date" } as const;

/** How often the deck fetches the three lists. The source and every test that waits for a fetch read it here. */
export const OMNIFOCUS_CADENCE_MS = 30_000;

/** The fields of the client's task that the counting reads. The client's own `Task` fits it. */
export interface ClientTask {
  readonly id: string;
  readonly name: string;
  readonly effectiveDueDate: unknown;
  readonly effectivelyCompleted: boolean;
  readonly effectivelyDropped: boolean;
}

/** The client's call that lists every task. */
export type ListTasks = () => Promise<readonly ClientTask[]>;

/** The real call, on the stored key. */
export const tasksFor =
  (apiKey: string): ListTasks =>
  () =>
    new OmniFocusClient({ apiKey }).tasks.list();

/** A due date from what the client really sends: a string, or nothing. */
function dueOf(raw: unknown, id: string): Date | undefined {
  if (typeof raw !== "string") return undefined;
  const due = new Date(raw);
  if (Number.isNaN(due.getTime())) throw new Error(`OmniFocus task ${id} has a due date that is not a date`);
  return due;
}

/**
 * The three lists as OmniFocus holds them at `now`. The fetch is one call of
 * this; `list` is the client's call, handed in so a test gives a stand-in.
 */
export async function listsAt(now: Date, list: ListTasks) {
  const today = days(now);
  const soon = days(now, 1, 3);
  const open = (await list())
    .filter((each) => !each.effectivelyCompleted && !each.effectivelyDropped)
    .flatMap((each) => {
      const due = dueOf(each.effectiveDueDate, each.id);
      return due === undefined ? [] : [{ id: each.id, title: each.name, due }];
    })
    .toSorted((a, b) => a.due.getTime() - b.due.getTime());
  return {
    pastDue: open.filter((each) => each.due.getTime() < now.getTime()),
    dueToday: open.filter((each) => each.due.getTime() >= now.getTime() && within(each.due, today)),
    dueSoon: open.filter((each) => within(each.due, soon)),
  };
}

/** The three lists, fetched every {@link OMNIFOCUS_CADENCE_MS}. */
export const omnifocus = defineSource({
  name: "omnifocus",
  cadenceMs: OMNIFOCUS_CADENCE_MS,
  secrets: ["mactsApiKey"],
  shape: { pastDue: [task], dueToday: [task], dueSoon: [task] },
  fetch: ({ secrets }) => listsAt(new Date(), tasksFor(secrets.mactsApiKey)),
});
