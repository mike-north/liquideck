/**
 * The OmniFocus source's counting rules, on tasks the test writes and a
 * stand-in for the client's list call. Nothing reaches the real app, and
 * the deck serves the source's data from the test, so the cadence is only
 * checked as the exported number the source reads.
 *
 * @see ../src/sources/omnifocus.ts
 */
import { describe, expect, it } from "vitest";

import { DUE_SOON_DAYS, OMNIFOCUS_CADENCE_MS, countDue, omnifocus, type ListTasks, type ListedTask } from "../src/sources/omnifocus.js";

/** Tuesday 2026-11-03, 10:40 local. */
const NOW = new Date(2026, 10, 3, 10, 40);

/** A task as the client lists it: only what the test varies is written. */
function task(over: { due?: Date | null; completed?: boolean; dropped?: boolean; blocked?: boolean; deferred?: Date }): ListedTask {
  const date = new Date(2026, 0, 1);
  return {
    id: "t",
    name: "task",
    note: "",
    flagged: false,
    completed: false,
    deferDate: date,
    plannedDate: date,
    dueDate: date,
    completionDate: date,
    droppedDate: date,
    creationDate: date,
    modificationDate: date,
    estimatedMinutes: 0,
    sequential: false,
    completedByChildren: false,
    inInbox: false,
    next: false,
    blocked: over.blocked ?? false,
    effectiveDeferDate: over.deferred ?? date,
    effectivePlannedDate: date,
    // The live server sends null (or nothing) for no date; the typings say Date.
    effectiveDueDate: over.due === undefined || over.due === null ? (null as unknown as Date) : over.due,
    effectivelyCompleted: over.completed ?? false,
    effectivelyDropped: over.dropped ?? false,
    dropped: false,
    numberOfTasks: 0,
    numberOfAvailableTasks: 0,
    numberOfCompletedTasks: 0,
  };
}

/** The client's list call, standing in. */
const listing =
  (...tasks: ListedTask[]): ListTasks =>
  async () =>
    tasks;

const at = (day: number, hour: number, minute = 0, second = 0, ms = 0) => new Date(2026, 10, day, hour, minute, second, ms);

describe("the OmniFocus source", () => {
  it("exports its cadence and reads it", () => {
    expect(OMNIFOCUS_CADENCE_MS).toBe(30_000);
    expect(DUE_SOON_DAYS).toBe(2);
    expect(omnifocus.name).toBe("omnifocus");
    expect(omnifocus.secrets).toEqual(["mactsApiKey"]);
  });

  it("counts nothing for no tasks", async () => {
    expect(await countDue(listing(), NOW)).toEqual({ pastDue: 0, dueToday: 0, dueSoon: 0 });
  });

  it("counts a task due just before now as past due and just after as due today", async () => {
    const counts = await countDue(listing(task({ due: new Date(NOW.getTime() - 1) }), task({ due: new Date(NOW.getTime() + 1) })), NOW);
    expect(counts).toEqual({ pastDue: 1, dueToday: 1, dueSoon: 0 });
  });

  it("counts a task due exactly now as due today", async () => {
    expect(await countDue(listing(task({ due: NOW })), NOW)).toEqual({ pastDue: 0, dueToday: 1, dueSoon: 0 });
  });

  it("counts yesterday and earlier as past due", async () => {
    const counts = await countDue(listing(task({ due: at(2, 23, 59) }), task({ due: at(1, 8) }), task({ due: at(3, 0, 0) })), NOW);
    expect(counts).toEqual({ pastDue: 3, dueToday: 0, dueSoon: 0 });
  });

  it("ends today at midnight: the last moment of today is due today, midnight is due soon", async () => {
    const counts = await countDue(listing(task({ due: at(3, 23, 59, 59, 999) }), task({ due: at(4, 0, 0) })), NOW);
    expect(counts).toEqual({ pastDue: 0, dueToday: 1, dueSoon: 1 });
  });

  it("ends the due soon window with the last day of the window", async () => {
    // DUE_SOON_DAYS = 2: today and tomorrow, so tomorrow (the 4th) is the last due soon day.
    expect(DUE_SOON_DAYS).toBe(2);
    const counts = await countDue(listing(task({ due: at(4, 23, 59, 59, 999) }), task({ due: at(5, 0, 0) }), task({ due: at(20, 9) })), NOW);
    expect(counts).toEqual({ pastDue: 0, dueToday: 0, dueSoon: 1 });
  });

  it("counts each task on one key only", async () => {
    const tasks = [task({ due: at(3, 9) }), task({ due: at(3, 18) }), task({ due: at(4, 9) }), task({ due: at(2, 9) })];
    const counts = await countDue(listing(...tasks), NOW);
    expect(counts).toEqual({ pastDue: 2, dueToday: 1, dueSoon: 1 });
    expect(counts.pastDue + counts.dueToday + counts.dueSoon).toBe(tasks.length);
  });

  it("leaves out completed and dropped tasks, including effectively ones", async () => {
    const counts = await countDue(
      listing(
        task({ due: at(2, 9), completed: true }),
        task({ due: at(3, 18), dropped: true }),
        task({ due: at(4, 9), completed: true, dropped: true }),
        task({ due: at(2, 9) }),
      ),
      NOW,
    );
    expect(counts).toEqual({ pastDue: 1, dueToday: 0, dueSoon: 0 });
  });

  it("leaves out tasks without a due date", async () => {
    const counts = await countDue(listing(task({ due: null }), task({})), NOW);
    expect(counts).toEqual({ pastDue: 0, dueToday: 0, dueSoon: 0 });
  });

  it("reads a due date the server sends as an ISO string", async () => {
    const asJson = { ...task({}), effectiveDueDate: new Date(NOW.getTime() - 60_000).toISOString() as unknown as Date };
    expect(await countDue(listing(asJson), NOW)).toEqual({ pastDue: 1, dueToday: 0, dueSoon: 0 });
  });

  it("counts deferred and blocked tasks by their due date", async () => {
    const counts = await countDue(listing(task({ due: at(2, 9), blocked: true }), task({ due: at(3, 18), deferred: at(10, 9) })), NOW);
    expect(counts).toEqual({ pastDue: 1, dueToday: 1, dueSoon: 0 });
  });

  it("rejects when the list call fails, so the deck keeps the last counts as stale", async () => {
    const failing: ListTasks = async () => {
      throw new Error("macts server is not running");
    };
    await expect(countDue(failing, NOW)).rejects.toThrow("macts server is not running");
  });

  it("rejects on an unreadable due date instead of dropping the task", async () => {
    const bad = { ...task({}), effectiveDueDate: "next week" as unknown as Date };
    await expect(countDue(listing(bad), NOW)).rejects.toThrow();
  });
});
