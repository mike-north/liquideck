/**
 * OmniFocus: how many tasks are past due, due today and due soon, and the
 * action that opens OmniFocus on one of those states.
 *
 * The source says what its data is and how to get it; the action says what
 * it does to the world. Neither knows anything about keys: the rings read
 * the counts and fire the action. Both are stand-ins until a client for the
 * real OmniFocus replaces them: the fetch answers with fixed counts, and
 * the open logs the state it was asked for. What a run writes to the
 * console goes to the deck's log: the plugin's log on the device, the
 * browser's console in the simulator.
 */
import { action, defineActions, defineSource } from "@liquideck/core";

/** The states the deck counts, as the rings name them. */
export type Due = "pastDue" | "dueToday" | "dueSoon";

/** How many tasks are in each state, fetched every 30 s. */
export const omnifocus = defineSource({
  name: "omnifocus",
  cadenceMs: 30_000,
  shape: { pastDue: "integer", dueToday: "integer", dueSoon: "integer" },
  fetch: () => Promise.resolve({ pastDue: 3, dueToday: 0, dueSoon: 7 }),
});

export const { openOmniFocus } = defineActions({
  /** Open OmniFocus on the tasks in a state. */
  openOmniFocus: action((due: Due) => {
    console.log(`omnifocus: open ${due}`);
  }),
});
