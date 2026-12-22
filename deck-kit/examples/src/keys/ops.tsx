/**
 * One key of the task grid: an operation (Done, Open, Forecast) on the
 * first task of a list. Done takes two taps: the first arms
 * the key for 3 s, the second completes. The column's colour and label come
 * from a table by list, the word and what it does from a table by
 * operation.
 *
 * Which key is armed is UI state the key is handed, not state it makes, so
 * the caller decides what is coupled (./grid.ts).
 */
import { Words, key, state, type Message } from "@liquideck/core";
import { completeTask, omnifocus, openForecast, openTask, type List } from "../sources/omnifocus.js";
import { roles } from "../roles.js";

export const LISTS: readonly List[] = ["pastDue", "dueToday", "dueSoon"];

const COLUMNS = {
  pastDue: { color: "#ff3b30", label: "past due" },
  dueToday: { color: "#ff9500", label: "today" },
  dueSoon: { color: "#ffcc00", label: "soon" },
} as const;

export type Op = "done" | "open" | "forecast";

export const OPS_IN_ORDER: readonly Op[] = ["done", "open", "forecast"];

const OPS = {
  done: { word: "Done", perform: completeTask, confirms: true },
  open: { word: "Open", perform: openTask, confirms: false },
  forecast: { word: "Forecast", perform: () => openForecast(), confirms: false },
} as const;

const ARMED_MS = 3_000;

/** Which key is armed, and since when: one value, owned wherever this is called. */
export const armedState = () =>
  state({
    initial: { target: "", at: new Date(0) },
    on: {
      arm: (_, { now, payload: target }: Message<string>) => ({ target, at: now }),
      disarm: () => ({ target: "", at: new Date(0) }),
    },
  });

export type Armed = ReturnType<typeof armedState>;

export function opKey(list: List, op: Op, armed: Armed) {
  const target = `${list}/${op}`;
  const { word, perform, confirms } = OPS[op];
  const { color, label } = COLUMNS[list];
  return key({
    read: (view) => {
      const current = view.state(armed);
      return { task: view.data(omnifocus).value?.[list][0], isArmed: current.target === target && view.now.getTime() - current.at.getTime() < ARMED_MS };
    },
    role: roles.omnifocus,
    show: ({ task, isArmed }) =>
      task === undefined ? (
        // The dark grey of an empty key is this example design's own choice.
        <Words text={word} color="#3a3a3c" label={label} glow={0} />
      ) : (
        <Words text={isArmed ? `${word}?` : word} color={color} label={label} glow={isArmed ? 1 : 0.6} />
      ),
    tap: ({ task, isArmed }) => (task === undefined ? undefined : !confirms || isArmed ? [perform(task.id), armed.disarm()] : armed.arm(target)),
  });
}
