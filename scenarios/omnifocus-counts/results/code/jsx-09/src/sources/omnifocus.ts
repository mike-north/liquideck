/**
 * OmniFocus: the tasks past due, due today and due soon, and two ways to open
 * the app. Route 1 of the integrations guide: `@macts/omnifocus`, an HTTP
 * client to the user's local `macts` server, which holds the Automation
 * permission for OmniFocus. The key the user stores as `mactsApiKey` needs the
 * grant `omnifocus:tasks:list` and nothing else.
 *
 * Which tasks count is decided here and nowhere else:
 * - a task counts when it is remaining (not effectively completed, not
 *   effectively dropped); a deferred task with a due date counts;
 * - a task with no due date is left out;
 * - past due: due before now (a 9:00 task at 15:00 is past due);
 * - due today: due from now to the end of today;
 * - due soon: due in the {@link OMNIFOCUS_DUE_SOON_DAYS} calendar days after
 *   today, tomorrow's midnight to the end of the last of them;
 * - the three lists never overlap.
 *
 * The route lists every task on each refresh (no filter, no count), so the
 * counting is here. OmniFocus's own Due Soon setting (default 2 days, ending
 * at midnight) is not readable on this route; the window is the deck's.
 *
 * Opening is route 3 (`openUrl` on OmniFocus's URL scheme), because no
 * `macts` operation activates the app or opens a perspective: `openUrl` goes
 * through Launch Services, not an Apple event, so no Automation prompt is
 * expected for it (unverified). `omnifocus:///perspective/<name>` needs
 * OmniFocus Pro for custom perspectives, and `omnifocus:///past`, `today` and
 * `soon` are iOS only. Neither can open Forecast filtered to one state.
 */
import { days, defineSource, openUrl, within } from "@liquideck/core";
import { OmniFocusClient } from "@macts/omnifocus";

/** The lists, by the name a ring and a cascade use. */
export type List = "pastDue" | "dueToday" | "dueSoon";

/** A task as the deck reads it. A task with no due date is never listed, so `due` is always there. */
const task = { id: "string", title: "string", due: "date" } as const;

/** How often the deck fetches the three lists. The source and every test that waits for a fetch read it here. */
export const OMNIFOCUS_CADENCE_MS = 30_000;

/** How many calendar days after today "due soon" reaches (tomorrow to today + this). */
export const OMNIFOCUS_DUE_SOON_DAYS = 3;

/**
 * The three lists at `now`. The fetch is this function and one call of it.
 * `list` is the client's call, taken as a parameter with no default: the fetch
 * hands the real call, a test hands a stand-in.
 */
export async function listsAt(now: Date, list: OmniFocusClient["tasks"]["list"]) {
  const today = days(now);
  const soon = days(now, 1, OMNIFOCUS_DUE_SOON_DAYS);
  const lists = { pastDue: [] as Entry[], dueToday: [] as Entry[], dueSoon: [] as Entry[] };
  for (const each of await list()) {
    if (each.effectivelyCompleted || each.effectivelyDropped) continue;
    // Typed `Date` by the client, but JSON arrives: an ISO string, or null / nothing (guide, "Due dates, by route").
    const raw: unknown = each.effectiveDueDate;
    if (typeof raw !== "string") continue;
    const due = new Date(raw);
    if (Number.isNaN(due.getTime())) throw new Error(`OmniFocus sent task ${each.id} a due date that is not a date`);
    const entry = { id: each.id, title: each.name, due };
    if (due.getTime() < now.getTime()) lists.pastDue.push(entry);
    else if (within(due, today)) lists.dueToday.push(entry);
    else if (within(due, soon)) lists.dueSoon.push(entry);
  }
  return lists;
}

interface Entry {
  readonly id: string;
  readonly title: string;
  readonly due: Date;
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

/** The URL that opens a custom perspective (OmniFocus Pro), by name. Refuses a name the URL would resolve elsewhere. */
export function perspectiveUrl(name: string): string {
  if (name.trim() === "" || name === "." || name === "..") throw new TypeError(`"${name}" cannot name an OmniFocus perspective`);
  return `omnifocus:///perspective/${encodeURIComponent(name)}`;
}

/** A custom perspective, by the name the user gave it. Opening changes no data, so nothing is expected. */
export const openPerspective = (name: string) => openUrl(perspectiveUrl(name));
