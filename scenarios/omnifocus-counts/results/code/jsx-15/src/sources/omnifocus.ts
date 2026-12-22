/**
 * OmniFocus: the tasks past due, due today and due soon, and one action that
 * opens Forecast.
 *
 * Route (integrations guide, route 1): `@macts/omnifocus`, an HTTP client to
 * the user's local `macts` server, with an API key scoped to
 * `omnifocus:tasks:list` only. The key is stored once with
 * `pbpaste | pnpm exec liquideck-secrets set mactsApiKey`. The client has no
 * filter, so every refresh lists every task and counts here. The client's
 * default base URL (`http://localhost:8372`) is used. OmniFocus and the macts
 * server must be running; otherwise the refresh rejects and keys show stale.
 *
 * Each open task is on exactly one list, by its effective due date (a
 * deadline inherited from a project or parent counts):
 * - pastDue: due before now, including earlier today;
 * - dueToday: due now or later today;
 * - dueSoon: due in {@link DUE_SOON_DAYS} calendar days after today. That is a
 *   fixed window the deck chose; it does not follow OmniFocus's own Due Soon
 *   setting, which this route cannot read.
 * Tasks effectively completed or dropped, and tasks with no due date, are on
 * no list.
 *
 * Opening Forecast is route 3 (`openUrl`): no package opens a perspective, and
 * Forecast is the one perspective URL that works on the Mac.
 *
 * Unverified: the shape of `effectiveDueDate` against a live server (the
 * typings say `Date`, the code returns JSON, so `parseDate` reads either);
 * the process name macOS shows in its Automation prompt.
 */
import { days, defineSource, openUrl, parseDate, within } from "@liquideck/core";
import { OmniFocusClient } from "@macts/omnifocus";

/** The lists, by the name a key uses. */
export type List = "pastDue" | "dueToday" | "dueSoon";

/** A task as the deck reads it. Every listed task has a due date. */
const task = { id: "string", title: "string", due: "date" } as const;

/** How often the deck fetches the lists. The source and every test that waits for a fetch read it here. */
export const OMNIFOCUS_CADENCE_MS = 30_000;

/** Due soon is this many calendar days after today (tomorrow through the third day). */
export const DUE_SOON_DAYS = 3;

/**
 * The three lists as OmniFocus holds them at `now`. The fetch is one call of
 * this. `list` is the client's call, taken as a parameter so a test hands a
 * stand-in.
 */
export async function listsAt(now: Date, list: OmniFocusClient["tasks"]["list"]) {
  const today = days(now);
  const soon = days(now, 1, DUE_SOON_DAYS);
  type Dated = { id: string; title: string; due: Date };
  const lists: Record<List, Dated[]> = { pastDue: [], dueToday: [], dueSoon: [] };
  for (const each of await list()) {
    if (each.effectivelyCompleted || each.effectivelyDropped) continue;
    // The client's typings say Date but its JSON holds a string (or null).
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
  secrets: ["mactsApiKey"],
  cadenceMs: OMNIFOCUS_CADENCE_MS,
  shape: { pastDue: [task], dueToday: [task], dueSoon: [task] },
  fetch: ({ secrets }) => {
    const client = new OmniFocusClient({ apiKey: secrets.mactsApiKey });
    return listsAt(new Date(), () => client.tasks.list());
  },
});

/**
 * Opens OmniFocus on Forecast, which shows past due and due today together.
 * Route 3, because no package opens a perspective and the Mac has no URL for
 * one state alone. Changes no data, so it expects nothing.
 */
export const openForecast = () => openUrl("omnifocus:///forecast");
