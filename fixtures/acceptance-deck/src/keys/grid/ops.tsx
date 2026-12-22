/**
 * Four columns of three: one column per OmniFocus list, and in each, three
 * operations on the list's first task (Done, Tomorrow, Open). Done and
 * Tomorrow take two taps: the first arms the key for 3 s, the second
 * performs. A column's colour and label come from a table by list.
 *
 * Which key is armed is UI state, and where it is made decides what is
 * coupled: per key (./per-key.ts), per column (./per-column.ts) or one
 * for the whole grid (./deck-wide.ts). The key is written once, here, and
 * takes the state it uses.
 */
import { Words, key, state, type Color, type Do, type Message } from "@liquideck/core";
import { PALETTE, cut } from "../look.js";
import { completeTask, deferToTomorrow, omnifocus, openTask, type List } from "../../sources/omnifocus.js";
import { roles } from "../../roles.js";

export const LISTS: readonly List[] = ["pastDue", "dueToday", "dueSoon", "flagged"];

/** How each list's column looks. */
const COLUMNS: Readonly<Record<List, { readonly color: Color; readonly label: string }>> = {
  pastDue: { color: "#ff3b30", label: "past due" },
  dueToday: { color: "#ff9500", label: "today" },
  dueSoon: { color: "#ffcc00", label: "soon" },
  flagged: { color: PALETTE.orange, label: "⚑" },
};

export type Op = "done" | "tomorrow" | "open";

export const OPS_IN_ORDER: readonly Op[] = ["done", "tomorrow", "open"];

/** Each operation: its word, what it does to a task, and whether it takes a second tap. */
const OPS: Readonly<Record<Op, { readonly word: string; readonly perform: (id: string) => Do; readonly confirms: boolean }>> = {
  done: { word: "Done", perform: completeTask, confirms: true },
  tomorrow: { word: "Tomorrow", perform: deferToTomorrow, confirms: true },
  open: { word: "Open", perform: openTask, confirms: false },
};

const ARMED_MS = 3_000;

/** Which key is armed, and since when: one value, owned wherever `armedState()` is called. */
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
      const armedNow = view.state(armed);
      return { task: view.data(omnifocus).value?.[list][0], isArmed: armedNow.target === target && view.now.getTime() - armedNow.at.getTime() < ARMED_MS };
    },
    role: roles.omnifocus,
    show: ({ task, isArmed }) =>
      task === undefined ? (
        <Words text={word} color={PALETTE.darkGrey} label={label} glow={0} />
      ) : (
        <Words text={isArmed ? `${word}?` : word} color={color} label={`${label} · ${cut(task.title, 1)}`} glow={isArmed ? 1 : 0.6} />
      ),
    tap: ({ task, isArmed }) => (task === undefined ? undefined : !confirms || isArmed ? [perform(task.id), armed.disarm()] : armed.arm(target)),
  });
}
