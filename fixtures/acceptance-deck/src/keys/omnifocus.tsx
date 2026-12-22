/**
 * The OmniFocus keys: the three rings, the cascade over the launchers, and
 * quick entry.
 *
 * A ring is its list's count in its colour; zero is dim and still, a count
 * lights it, past due with a count breathes. On Work a tap opens its list
 * across row 2 and the open ring stays lit; a hold opens the perspective.
 *
 * The cascade is a container keyed by the open list. It owns the chosen
 * task, so choosing in one list and opening another starts afresh; the
 * open list and when it was touched are the deck's (../state/cascade.ts).
 */
import { Ring, Words, container, key, state, type Color, type Do, type Message, type View } from "@liquideck/core";
import { PALETTE, cut } from "./look.js";
import { completeTask, deferToTomorrow, omnifocus, openInbox, openPerspective, openTask, quickEntry, type List } from "../sources/omnifocus.js";
import { roles } from "../roles.js";
import { cascade, openList } from "../state/cascade.js";

type RingList = Exclude<List, "flagged">;

const RINGS: Readonly<Record<RingList, { readonly color: Color; readonly label: string; readonly breathe: number | undefined }>> = {
  pastDue: { color: "#ff3b30", label: "past due", breathe: 1200 },
  dueToday: { color: "#ff9500", label: "due today", breathe: undefined },
  dueSoon: { color: "#ffcc00", label: "due soon", breathe: undefined },
};

/** The open list's tasks, oldest due first. */
const tasksIn = (view: View, list: List) => (view.data(omnifocus).value?.[list] ?? []).toSorted((a, b) => a.due.getTime() - b.due.getTime());

/** The list the cascade shows: open, and with tasks left. */
const shownList = (view: View) => {
  const list = openList(view.state(cascade), view.now);
  return list !== undefined && tasksIn(view, list).length > 0 ? list : undefined;
};

export function ring(list: RingList) {
  const { color, label, breathe } = RINGS[list];
  return key({
    read: (view) => ({ ...view.data(omnifocus), open: view.page === "work" && shownList(view) === list }),
    role: roles.omnifocus,
    show: ({ value, stale, open }) => {
      const count = value?.[list].length;
      return (
        <Ring
          color={color}
          text={count === undefined ? "…" : String(count)}
          label={stale ? `${label} (stale)` : label}
          glow={count || open ? 1 : 0}
          breathe={count ? breathe : undefined}
        />
      );
    },
    tap: (_, view) => (view.page === "work" ? cascade.ring(list) : undefined),
    hold: openPerspective(list),
  });
}

const word = (text: string, color: Color) => <Words text={text} color={color} glow={1} />;

/** A press in the cascade keeps it open another 20 s. */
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
        const finish = tasks.length === 1 ? cascade.close() : cascade.touch();
        return [
          key({ show: () => <Words text={cut(task.title, 3)} /> }),
          key({ show: () => word("Done", PALETTE.green), tap: [completeTask(task.id), chosen.back(), finish] }),
          key({ show: () => word("Tomorrow", PALETTE.blue), tap: [deferToTomorrow(task.id), chosen.back(), finish] }),
          key({ show: () => word("Open", PALETTE.grey), tap: [openTask(task.id), cascade.close()] }),
          key({ show: () => word("Back", PALETTE.grey), tap: touching(chosen.back()) }),
        ];
      }
      const stale = view.data(omnifocus).stale;
      const overflow = tasks.length > 9;
      return [
        ...(overflow ? tasks.slice(0, 8) : tasks).map((each, index) =>
          key({
            show: () => <Words text={`${each.flagged ? "⚑ " : ""}${cut(each.title)}`} label={index === 0 && stale ? "(stale)" : undefined} />,
            tap: touching(chosen.choose(each.id)),
          }),
        ),
        ...(overflow ? [key({ show: () => word(`+${String(tasks.length - 8)}`, PALETTE.grey), tap: openPerspective(list) })] : []),
      ];
    };
  },
});

export const quickEntryKey = key({
  role: roles.omnifocus,
  show: () => <Words text="+ task" color={PALETTE.purple} label="omnifocus" />,
  tap: quickEntry(),
  hold: openInbox(),
});
