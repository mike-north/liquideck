/**
 * OmniFocus: the tasks past due, due today and due soon, and what a key can
 * do to one. This example uses `@ofocus/sdk` for its documented
 * `completeTask` operation; route 1's completion target form is unverified
 * in the integrations guide. Counts alone use route 1 when it covers the
 * design. Opening Forecast or a task uses OmniFocus's explicit URLs (route 3).
 * Neither package opens a perspective, and `openItem` can resolve a shared
 * project and backing-task ID to the project.
 *
 * Which tasks count as past due, due today and due soon is decided here and
 * nowhere else. Due soon is a fixed window, the three days after today;
 * it does not claim to follow OmniFocus's own Due Soon setting. Dates are
 * effective dates, including inherited deadlines, and every matching task
 * is requested before counting. These package contracts come from code
 * reading, not a check against a real OmniFocus.
 *
 * Completing a task says what the lists become, so every key that reads
 * them hides the task at once, and shows it again if OmniFocus refuses.
 */
import { action, days, defineActions, defineSource, openUrl, parseDate, within } from "@liquideck/core";
import { completeTask as complete, queryTasks, type CliOutput, type OFTask, type QueryResult } from "@ofocus/sdk";

/** The lists, by the name a ring, a column and the cascade use. A deck whose keys never pick a list by name declares no such type. */
export type List = "pastDue" | "dueToday" | "dueSoon";

/** A task as the deck reads it: its due date is missing when OmniFocus has none. */
const task = { id: "string", title: "string", "due?": "date" } as const;

/** An answer from `@ofocus/sdk`, or the rejection that makes the refresh or the action fail. */
function answer<T>(output: CliOutput<T>): T {
  if (!output.success || output.data === null) throw new Error(output.error?.message ?? "OmniFocus did not answer");
  return output.data;
}

/**
 * Only the task fields this source consumes. The client's id and name stay
 * derived, so changing either contract breaks the source or its fixtures.
 * 0.8.0 omits the projected effective date from OFTask: the wire is an ISO
 * string or null, and parseDate also accepts an already parsed Date. An
 * absent projection is representable here so the source can reject it;
 * a present undefined means no deadline, just like null.
 */
export type TaskInput = Pick<OFTask, "id" | "name"> & { effectiveDueDate?: Date | string | null | undefined };

/**
 * The client's arguments and result envelope, with only its task payload
 * narrowed. The real call must remain assignable at the fetch below; test
 * answers need no unused OFTask fields and cannot hide a changed argument.
 */
type Query = (...args: Parameters<typeof queryTasks>) => Promise<CliOutput<QueryResult<TaskInput>>>;

/**
 * The three lists as OmniFocus holds them at `now`. The fetch is this
 * function and one call of it, so the logic is a function a test can call.
 * `query` is the client's call, taken as a parameter with no default: the
 * fetch hands the real call (built from `secrets` when the client needs a
 * key), and a test hands a stand-in and checks what the lists ask for and
 * what they make of the answer, with no module mocked.
 */
export async function listsAt(now: Date, query: Query) {
  // The SDK's own-date predicates would discard inherited deadlines before
  // projection. Select the effective field and request the complete list.
  const result = answer(await query({ all: true, effectivelyCompleted: false, effectivelyDropped: false, fields: ["id", "name", "effectiveDueDate"] }));
  if (result.kind !== "list") throw new Error(`OmniFocus answered a ${result.kind}, not a list`);
  if (result.hasMore) throw new Error("OmniFocus returned an incomplete task list");
  const today = days(now);
  const soon = days(now, 1, 3);
  /** One dated task, with the client's string converted at the source boundary. */
  type DatedTask = { id: string; title: string; due: Date };
  const lists: Record<List, DatedTask[]> = { pastDue: [], dueToday: [], dueSoon: [] };
  for (const each of result.items) {
    // 0.8.0 projects this field but its OFTask type omits it. Refuse an
    // absent projection rather than treating every task as having no date.
    if (!("effectiveDueDate" in each)) throw new Error("OmniFocus did not return effectiveDueDate");
    const due = parseDate(each.effectiveDueDate);
    if (due === undefined) continue;
    const item = { id: each.id, title: each.name, due };
    if (due < now) lists.pastDue.push(item);
    else if (within(due, today)) lists.dueToday.push(item);
    else if (within(due, soon)) lists.dueSoon.push(item);
  }
  return lists;
}

/** The three lists, fetched at the deck's default cadence: nothing in the design asks for another. */
export const omnifocus = defineSource({
  name: "omnifocus",
  shape: { pastDue: [task], dueToday: [task], dueSoon: [task] },
  fetch: () => listsAt(new Date(), queryTasks),
});

/** The lists without one task: what completing it makes them. */
const expectGone = (id: string) =>
  omnifocus.patch((lists) => ({
    pastDue: lists.pastDue.filter((each) => each.id !== id),
    dueToday: lists.dueToday.filter((each) => each.id !== id),
    dueSoon: lists.dueSoon.filter((each) => each.id !== id),
  }));

export const { completeTask } = defineActions({
  completeTask: action(
    async (id: string) => {
      answer(await complete(id));
    },
    { expect: expectGone },
  ),
});

/** Forecast shows past due and due today together; the Mac has no URL for one state alone. */
export const openForecast = () => openUrl("omnifocus:///forecast");

/**
 * The nonempty ID alphabet accepted by `@ofocus/sdk` 0.8.0's `validateId`,
 * including repeating instances such as `ab7XE6LYJBv.0`. Exclude complete
 * URL dot segments so every match passes unchanged as one task path segment.
 */
const TASK_URL_ID = /^(?!\.{1,2}$)[A-Za-z0-9._-]+$/u;

/** Report an invalid ID through the action log without making a launch request. */
const { openTask: refuseTaskOpen } = defineActions({
  openTask: action((id: string) => {
    throw new Error(`${JSON.stringify(id)} is not a task id.`);
  }),
});

/** Target the selected task or return the failed Open action for an invalid ID. */
export const openTask = (id: string) => (TASK_URL_ID.test(id) ? openUrl(`omnifocus:///task/${id}`) : refuseTaskOpen(id));
