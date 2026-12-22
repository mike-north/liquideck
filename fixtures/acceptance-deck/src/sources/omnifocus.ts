/**
 * OmniFocus: the four lists the rings count, the cascade lays out and the
 * task grid works on, and what a key can do to a task. Finishing a task
 * says what the lists become, so the deck hides it at once and shows it
 * again if OmniFocus refused.
 */
import { action, defineActions, defineSource } from "@liquideck/core";
import { omnifocusClient } from "./clients.js";

/** The lists, by the name a ring and a column use. */
export type List = "pastDue" | "dueToday" | "dueSoon" | "flagged";

/** Each list's OmniFocus perspective; Mike has perspectives with these names. */
export const PERSPECTIVE: Readonly<Record<List, string>> = { pastDue: "Past Due", dueToday: "Due Today", dueSoon: "Due Soon", flagged: "Flagged" };

const task = { id: "string", title: "string", flagged: "boolean", due: "date" } as const;

/** The four lists, oldest due first. A ring's count is its list's length. */
export const omnifocus = defineSource({
  name: "omnifocus",
  shape: { pastDue: [task], dueToday: [task], dueSoon: [task], flagged: [task] },
  fetch: async () => {
    const [pastDue = [], dueToday = [], dueSoon = [], flagged = []] = await Promise.all(
      (["pastDue", "dueToday", "dueSoon", "flagged"] as const).map((list) => omnifocusClient.tasks(PERSPECTIVE[list])),
    );
    return { pastDue, dueToday, dueSoon, flagged };
  },
});

/** The lists without a task, in the lists it leaves. */
const expectGone = (id: string, from: readonly List[]) =>
  omnifocus.patch((lists) => {
    const drop = (list: List) => (from.includes(list) ? lists[list].filter((each) => each.id !== id) : lists[list]);
    return { pastDue: drop("pastDue"), dueToday: drop("dueToday"), dueSoon: drop("dueSoon"), flagged: drop("flagged") };
  });

export const { openPerspective, completeTask, deferToTomorrow, openTask, quickEntry, openInbox } = defineActions({
  openPerspective: action((list: List) => omnifocusClient.openUrl(`omnifocus:///perspective/${encodeURIComponent(PERSPECTIVE[list])}`)),
  completeTask: action((id: string) => omnifocusClient.complete(id), { expect: (id) => expectGone(id, ["pastDue", "dueToday", "dueSoon", "flagged"]) }),
  /** Defer and due tomorrow at 09:00, counted from when the action runs; it leaves past due and due today. */
  deferToTomorrow: action(
    (id: string, { now }) => {
      const at = new Date(now);
      at.setDate(at.getDate() + 1);
      at.setHours(9, 0, 0, 0);
      return omnifocusClient.deferAndDue(id, at);
    },
    { expect: (id) => expectGone(id, ["pastDue", "dueToday"]) },
  ),
  openTask: action((id: string) => omnifocusClient.openUrl(`omnifocus:///task/${id}`)),
  quickEntry: action(() => omnifocusClient.quickEntry()),
  openInbox: action(() => omnifocusClient.openUrl("omnifocus:///inbox")),
});
