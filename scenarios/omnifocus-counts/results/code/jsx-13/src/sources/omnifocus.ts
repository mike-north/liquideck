/**
 * OmniFocus: the tasks past due, due today and due soon, and the way to open
 * Forecast.
 *
 * Route: `@macts/omnifocus` (MIT), an HTTP client to the user's local `macts`
 * server, which holds the macOS Automation permission for OmniFocus. The key
 * `mactsApiKey` is scoped to `omnifocus:tasks:list` and reads nothing else.
 * The deck process only speaks HTTP to localhost, so macOS never asks it
 * anything. Opening Forecast is `openUrl` (route 3), because no package opens
 * a perspective; it goes through Launch Services and needs no Automation grant
 * (not verified on a deck).
 *
 * Which tasks count is decided here and nowhere else. Each task is on exactly
 * one list, by its effective due date (so a deadline inherited from a project
 * counts): before now is past due, which includes a task due earlier today;
 * the rest of today is due today; due soon is tomorrow. That is OmniFocus's
 * default "Due Soon" Means setting of 2 days with today as day one; the deck
 * does not follow the user's own setting. Every refresh fetches every task in
 * the database, so it is not run faster than {@link OMNIFOCUS_CADENCE_MS}.
 *
 * Limits, read from the package, not checked against a real OmniFocus: the
 * client's types say `effectiveDueDate` is a `Date` but the wire carries an
 * ISO string (or no date), so it is read with `parseDate`. OmniFocus and the
 * `macts` server must be running; otherwise the refresh rejects and the deck
 * shows the last counts as stale.
 */
import { days, defineSource, openUrl, parseDate, within } from "@liquideck/core";
import { OmniFocusClient } from "@macts/omnifocus";

/** The lists, by the name a key uses. */
export type List = "pastDue" | "dueToday" | "dueSoon";

/** A task with a due date, as the deck reads it. */
const task = { id: "string", title: "string", due: "date" } as const;

/** How often the deck fetches the lists. The source and every test that waits for a fetch read it here. */
export const OMNIFOCUS_CADENCE_MS = 60_000;

/**
 * The three lists as OmniFocus holds them at `now`. The fetch is this function
 * and one call of it. `list` is the client's call, taken as a parameter so a
 * test hands a stand-in and no module is mocked.
 */
export async function listsAt(now: Date, list: OmniFocusClient["tasks"]["list"]) {
  const tasks = await list();
  const today = days(now);
  // "2 days" counts today as the first, so after today only tomorrow is left.
  const soon = days(now, 1, 1);
  /** One dated task, with the client's string converted at the source boundary. */
  type DatedTask = { id: string; title: string; due: Date };
  const lists: Record<List, DatedTask[]> = { pastDue: [], dueToday: [], dueSoon: [] };
  for (const each of tasks) {
    if (each.effectivelyCompleted || each.effectivelyDropped) continue;
    // The wire holds an ISO string or no date, whatever the client's type says.
    const due = parseDate(each.effectiveDueDate);
    if (due === undefined) continue;
    const item = { id: each.id, title: each.name, due };
    if (due < now) lists.pastDue.push(item);
    else if (within(due, today)) lists.dueToday.push(item);
    else if (within(due, soon)) lists.dueSoon.push(item);
  }
  return lists;
}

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

/** Forecast shows past due and due today together; the Mac has no URL for one state alone. */
export const openForecast = () => openUrl("omnifocus:///forecast");
