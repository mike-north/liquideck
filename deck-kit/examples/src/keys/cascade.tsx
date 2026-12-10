/**
 * The cascade: a container over row 1 that shows the open list's tasks, one
 * key each, while a ring has it open. Tapping a task chooses it, and the
 * row becomes what can be done to it: Done, Open, Back. Open closes the
 * row after the launch command succeeds. An invalid ID or a failed command
 * leaves the selected task visible. The command gives no item confirmation.
 *
 * The container is keyed by the open list, and the chosen task is its own
 * UI state, made in `content`: opening another list starts afresh, and the
 * choice is dropped when the row closes. A finished task leaves the row at
 * once because `completeTask` expects it gone, and comes back if OmniFocus
 * refuses; nothing here remembers it.
 */
import { Words, container, days, key, state, within, type Color, type Do, type Message, type View } from "@liquideck/core";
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
    return (view) => {
      const tasks = tasksIn(view, list);
      const task = tasks.find((each) => each.id === view.state(chosen));
      if (task !== undefined) {
        return [
          key({ show: () => <Words text={task.title} /> }),
          key({ show: () => word("Done", "#34c759"), tap: touching(completeTask(task.id), chosen.back()) }),
          // Both ID and launch failures leave the selected task available for Back or Done.
          key({ show: () => word("Open", GREY), tap: () => openTask(task.id).whenWorked(cascade.close()) }),
          key({ show: () => word("Back", GREY), tap: touching(chosen.back()) }),
        ];
      }
      return tasks.slice(0, 9).map((each) =>
        key({
          show: () => <Words text={each.title} maxLines={2} label={dueLabel(each.due, view.now)} />,
          tap: touching(chosen.choose(each.id)),
        }),
      );
    };
  },
});
