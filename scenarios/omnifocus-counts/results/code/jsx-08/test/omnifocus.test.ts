/**
 * The OmniFocus source's counting, on tasks the test writes and a stand-in
 * for the client's list call. Nothing touches OmniFocus or the macts server.
 *
 * @see ../src/sources/omnifocus.ts
 */
import { describe, expect, it } from "vitest";

import { DUE_SOON_DAYS, OMNIFOCUS_CADENCE_MS, listsAt, type ListTasks } from "../src/sources/omnifocus.js";

type Fields = {
  id: string;
  name?: string;
  due?: Date | null | "not a date";
  completed?: boolean;
  dropped?: boolean;
  effectivelyCompleted?: boolean;
  effectivelyDropped?: boolean;
};

/** A task as macts sends it: dates are ISO strings in JSON. */
function task({ id, name = id, due, completed = false, dropped = false, effectivelyCompleted = false, effectivelyDropped = false }: Fields) {
  const effectiveDueDate = due instanceof Date ? due.toISOString() : due === "not a date" ? "not a date" : due;
  return { id, name, completed, dropped, effectivelyCompleted, effectivelyDropped, effectiveDueDate };
}

const client =
  (...tasks: Fields[]): ListTasks =>
  async () =>
    tasks.map(task) as unknown as Awaited<ReturnType<ListTasks>>;

const at = (day: number, hour: number, minute = 0, ms = 0) => new Date(2026, 10, day, hour, minute, 0, ms);
const ids = (items: readonly { id: string }[]) => items.map((each) => each.id);

describe("the OmniFocus lists", () => {
  it("exports the cadence and the window", () => {
    expect(OMNIFOCUS_CADENCE_MS).toBe(30_000);
    expect(DUE_SOON_DAYS).toBe(2);
  });

  it("puts each open task on exactly one list, with id, title and a Date", async () => {
    const now = at(4, 10);
    const lists = await listsAt(
      now,
      client(
        { id: "late", name: "Late", due: at(4, 9, 59) },
        { id: "later", due: at(4, 10) },
        { id: "tonight", due: at(4, 23, 59, 999) },
        { id: "tomorrow", due: at(5, 0) },
        { id: "edge", due: at(6, 23, 59, 999) },
        { id: "beyond", due: at(7, 0) },
        { id: "none", due: null },
        { id: "missing" },
      ),
    );
    expect(lists.pastDue).toEqual([{ id: "late", title: "Late", due: at(4, 9, 59) }]);
    expect(ids(lists.dueToday)).toEqual(["later", "tonight"]);
    expect(ids(lists.dueSoon)).toEqual(["tomorrow", "edge"]);
    expect(lists.dueToday[0]?.due).toBeInstanceOf(Date);
  });

  it("leaves out completed and dropped tasks, also by their containers", async () => {
    const due = at(3, 12);
    const lists = await listsAt(
      at(4, 10),
      client(
        { id: "a", due, completed: true },
        { id: "b", due, dropped: true },
        { id: "c", due, effectivelyCompleted: true },
        { id: "d", due, effectivelyDropped: true },
        { id: "open", due },
      ),
    );
    expect(ids(lists.pastDue)).toEqual(["open"]);
  });

  it("moves a task across midnight: due 00:30 is today's before it and past due after it", async () => {
    const tasks = [{ id: "x", due: at(5, 0, 30) }];
    const before = await listsAt(at(4, 23, 59), client(...tasks));
    expect(ids(before.dueSoon)).toEqual(["x"]);
    const after = await listsAt(at(5, 0, 1), client(...tasks));
    expect(ids(after.dueToday)).toEqual(["x"]);
    const later = await listsAt(at(5, 1), client(...tasks));
    expect(ids(later.pastDue)).toEqual(["x"]);
  });

  it("moves the window with the day: day 7 is soon from the 5th, not from the 4th", async () => {
    const tasks = [{ id: "x", due: at(7, 8) }];
    expect(ids((await listsAt(at(4, 23, 59), client(...tasks))).dueSoon)).toEqual([]);
    expect(ids((await listsAt(at(5, 0, 1), client(...tasks))).dueSoon)).toEqual(["x"]);
  });

  it("rejects on a due date that is not a date, instead of leaving the task out", async () => {
    await expect(listsAt(at(4, 10), client({ id: "bad", due: "not a date" }))).rejects.toThrow(RangeError);
  });

  it("rejects when the client does", async () => {
    const failing: ListTasks = async () => {
      throw new Error("server down");
    };
    await expect(listsAt(at(4, 10), failing)).rejects.toThrow("server down");
  });
});
