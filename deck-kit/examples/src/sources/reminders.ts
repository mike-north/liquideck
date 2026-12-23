/** A kept reminder list sweeps eligible items while preserving this mount's skipped reminders. */
import {
  action,
  defineActions,
  defineKeptSource,
  exact,
  type DueWork,
} from "@liquideck/core";

/** Each reminder has a stable identity and a wall-clock time. The list may arrive in any order. */
export const reminders = defineKeptSource({
  name: "reminders",
  shape: { items: [{ id: "string", at: "date" }] },
  initial: { items: [] },
  due: ({ items }, wasSkipped): DueWork | undefined => {
    // Use the same exact moments for skip lookup, scheduling and the sweep.
    const eligible = items
      .map(({ id, at }) => ({ id, at: exact(at) }))
      .filter(({ at }) => !wasSkipped?.(at))
      .sort((one, other) => one.at.getTime() - other.at.getTime());
    const first = eligible[0];
    if (first === undefined) return undefined;

    return {
      at: first.at,
      perform: (now) => {
        // Admission has reached the selected exact moment even when the beat trails it.
        const through = Math.max(first.at.getTime(), now.getTime());
        return eligible.filter(({ at }) => at.getTime() <= through).map(({ id }) => remind(id));
      },
    };
  },
});

/** Each action consumes its own reminder. A non-exclusive group admits the whole sweep. */
export const { remind } = defineActions({ exclusive: false }, {
  // A deck would deliver its notification in the body.
  remind: action((_id: string) => undefined, {
    expect: (id) => reminders.patch(({ items }) => ({
      items: items.filter((item) => item.id !== id),
    })),
  }),
});
