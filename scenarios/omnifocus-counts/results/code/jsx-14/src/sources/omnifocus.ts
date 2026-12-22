/**
 * OmniFocus: the tasks past due, due today and due soon, and the one thing a
 * key can do about them, open Forecast.
 *
 * Route (integrations guide, route 1): `@macts/omnifocus`, the HTTP client of
 * the user's local `macts` server. The server holds the macOS Automation
 * permission for OmniFocus; the deck only speaks HTTP to localhost with a
 * macts API key scoped to `omnifocus:tasks:list`, stored as `mactsApiKey`.
 * Limits: OmniFocus must be running and the macts server started; there is no
 * filter, so every refresh fetches every task and counts here; nothing is
 * pushed. Opening Forecast is `openUrl` on OmniFocus's URL scheme (route 3),
 * because `macts` has no operation that opens a perspective.
 *
 * A task is in exactly one list, by its effective due date (which includes a
 * deadline inherited from a project or parent), and only while it is not
 * effectively completed or dropped:
 * - past due: due before now, so a task due earlier today and not done is here;
 * - due today: due later today;
 * - due soon: due in the three days after today. A fixed window; it does not
 *   follow OmniFocus's own Due Soon setting, which `macts` cannot read.
 */
import { days, defineSource, openUrl, parseDate, within } from "@liquideck/core";
import { OmniFocusClient } from "@macts/omnifocus";

/** The lists, by the name a ring or a column uses. */
export type List = "pastDue" | "dueToday" | "dueSoon";

/** A task as the deck reads it: its due date is missing only if it has none (never in these lists). */
const task = { id: "string", title: "string", "due?": "date" } as const;

/** How often the deck fetches the three lists. The source and every test that waits for a fetch read it here. */
export const OMNIFOCUS_CADENCE_MS = 30_000;

/**
 * The three lists as OmniFocus holds them at `now`. The fetch is this
 * function and one call of it. `list` is the client's call, taken as a
 * parameter with no default: the fetch hands the real call, and a test hands
 * a stand-in, with no module mocked.
 */
export async function listsAt(now: Date, list: OmniFocusClient["tasks"]["list"]) {
  const today = days(now);
  const soon = days(now, 1, 3);
  type Listed = { id: string; title: string; due: Date };
  const lists: Record<List, Listed[]> = { pastDue: [], dueToday: [], dueSoon: [] };
  for (const each of await list()) {
    if (each.effectivelyCompleted || each.effectivelyDropped) continue;
    // The 0.2.0 client types this field as Date but returns the JSON string, or null/absent for none.
    const due = parseDate(each.effectiveDueDate);
    if (due === undefined) continue;
    const item = { id: each.id, title: each.name, due };
    if (due < now) lists.pastDue.push(item);
    else if (within(due, today)) lists.dueToday.push(item);
    else if (within(due, soon)) lists.dueSoon.push(item);
  }
  return { pastDue: byUrgency(lists.pastDue), dueToday: byUrgency(lists.dueToday), dueSoon: byUrgency(lists.dueSoon) };
}

/**
 * A list most urgent first: earliest due date, ties by title (code-unit order,
 * so the order does not depend on the machine's locale). The first task of a
 * list is the one a key opens. Returns a new array; the input is untouched.
 */
export function byUrgency<T extends { title: string; due: Date }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => a.due.getTime() - b.due.getTime() || (a.title < b.title ? -1 : a.title > b.title ? 1 : 0));
}

/** The three lists, fetched every {@link OMNIFOCUS_CADENCE_MS}. A failed fetch rejects; the deck keeps the last lists, stale. */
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

/** The URL that opens one task by the id macts gave it. UNVERIFIED on the Mac: see notes/integrations.md. */
export const taskUrl = (id: string) => `omnifocus:///task/${encodeURIComponent(id)}`;

/**
 * Open one task, by the id `tasks.list` returned. Whether OmniFocus accepts
 * that id form is unverified (nothing here touches the real app), so a key
 * that cannot rely on it fires {@link openForecast} as well or instead.
 */
export const openTask = (id: string) => openUrl(taskUrl(id));
