/** The lists the test deck serves: two past due, none due today, one due soon. */
const task = (id: string, due: string) => ({ id, title: `Task ${id}`, due: new Date(due) });

export const LISTS = {
  pastDue: [task("a", "2026-10-30T09:00"), task("b", "2026-11-01T09:00")],
  dueToday: [],
  dueSoon: [task("c", "2026-11-04T09:00")],
};
