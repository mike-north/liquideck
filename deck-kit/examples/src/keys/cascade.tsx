/**
 * The cascade: a container over row 1 that shows the open list's tasks, one
 * key each, while a ring has it open. Tapping a task chooses it, and the
 * row becomes what can be done to it: Done, Open, Back. Open closes the
 * row once the task has opened in OmniFocus, and keeps it if it cannot.
 *
 * The container is keyed by the open list, and the chosen task is its own
 * UI state, made in `content`: opening another list starts afresh, and the
 * choice is dropped when the row closes. A finished task leaves the row at
 * once because `completeTask` expects it gone, and comes back if OmniFocus
 * refuses. Keys keep their identities across redraws of the same task;
 * the source still owns which tasks appear and what they say.
 */
import { Words, container, days, key, state, within, type Color, type Do, type Key, type Message, type View } from "@liquideck/core";
import { completeTask, omnifocus, openTask, type List } from "../sources/omnifocus.js";
import { cascade, openList } from "../state/cascade.js";

const tasksIn = (view: View, list: List) => view.data(omnifocus).value?.[list] ?? [];

/** The list the cascade shows: open, and with tasks left in it. */
const shownList = (view: View) => {
  const list = openList(view.state(cascade), view.now);
  return list !== undefined && tasksIn(view, list).length > 0 ? list : undefined;
};

const word = (text: string, color: Color) => <Words text={text} color={color} glow={1} />;

/** The deck's words are English, so its dates are too: the locale is named, never the default. */
const WEEKDAY = new Intl.DateTimeFormat("en-US", { weekday: "short" });
const MONTH_DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });

/** When a task is due, in a label's width, against the deck's clock: today, tomorrow, a weekday this week, else the date. */
const dueLabel = (due: Date | undefined, now: Date): string => {
  if (due === undefined) return "no date";
  if (within(due, days(now))) return "today";
  if (within(due, days(now, 1))) return "tomorrow";
  if (within(due, days(now, 2, 6))) return WEEKDAY.format(due);
  return MONTH_DAY.format(due);
};

/** A press in the cascade keeps it open another 20 s. */
/** The grey of Open and Back: this example design's own choice, not its palette's text colour. */
const GREY: Color = "#8e8e93";

const touching = (...effects: readonly Do[]) => [...effects, cascade.touch()];

export const cascadeRow = container({
  area: { rows: 1, columns: 9 },
  shows: shownList,
  content: (list) => {
    const chosen = state({
      initial: undefined as string | undefined,
      on: { choose: (_, { payload: id }: Message<string>) => id, back: () => undefined },
    });
    /** One identity per task and gesture for a showing, while the task stays in the list. */
    const keys = new Map<string, { readonly choice: Key; readonly details: readonly Key[] }>();
    const forTask = (id: string) => {
      const existing = keys.get(id);
      if (existing !== undefined) return existing;
      const readTask = (view: View) => tasksIn(view, list).find((task) => task.id === id);
      const made = {
        choice: key({
          read: (view) => ({ task: readTask(view), now: view.now }),
          show: ({ task, now }) => task === undefined ? null : <Words text={task.title} maxLines={2} label={dueLabel(task.due, now)} />,
          tap: touching(chosen.choose(id)),
        }),
        details: [
          key({ read: readTask, show: (task) => task === undefined ? null : <Words text={task.title} /> }),
          key({ show: () => word("Done", "#34c759"), tap: touching(completeTask(id), chosen.back()) }),
          key({ show: () => word("Open", GREY), tap: openTask(id).whenWorked(cascade.close()) }),
          key({ show: () => word("Back", GREY), tap: touching(chosen.back()) }),
        ],
      };
      keys.set(id, made);
      return made;
    };
    return (view) => {
      const tasks = tasksIn(view, list);
      const ids = new Set(tasks.map((task) => task.id));
      for (const id of keys.keys()) if (!ids.has(id)) keys.delete(id);
      const selected = view.state(chosen);
      if (selected !== undefined && ids.has(selected)) return forTask(selected).details;
      return tasks.slice(0, 9).map((task) => forTask(task.id).choice);
    };
  },
});
