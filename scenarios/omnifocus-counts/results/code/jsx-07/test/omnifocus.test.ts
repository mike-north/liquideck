/**
 * The OmniFocus counts, as the rules say: open tasks only; past due is before
 * now (earlier today included); due today runs from now to the end of today;
 * due soon is tomorrow; no task is in two counts. The client is a stand-in the
 * test writes; nothing touches OmniFocus.
 */
import { describe, expect, it } from "vitest";
import { DUE_SOON_WINDOW_DAYS, countsAt, type ListTasks, type TaskFields } from "../src/sources/omnifocus.js";

const NOW = new Date(2026, 10, 4, 10, 40); // Wed 4 Nov 2026, 10:40 local

/** A local moment on the given day offset from NOW's day. */
const at = (dayOffset: number, hour: number, minute = 0, second = 0, ms = 0) => new Date(2026, 10, 4 + dayOffset, hour, minute, second, ms);

/** An open task due at `due` (as the server sends it: an ISO string), or with none. */
const task = (due: Date | null, over: Partial<TaskFields> = {}): TaskFields =>
  ({ effectiveDueDate: due === null ? null : due.toISOString(), completed: false, dropped: false, effectivelyCompleted: false, effectivelyDropped: false, ...over }) as unknown as TaskFields;

/** A stand-in for the client's list call. */
const answering = (tasks: readonly TaskFields[]): ListTasks => () => Promise.resolve(tasks);

describe("countsAt", () => {
  it("spans today and tomorrow", () => {
    expect(DUE_SOON_WINDOW_DAYS).toBe(2);
  });

  it("counts earlier today as past due, and now through the end of today as due today", async () => {
    const counts = await countsAt(
      NOW,
      answering([
        task(at(0, 8)), // earlier today
        task(at(0, 10, 39, 59, 999)), // just before now
        task(NOW), // exactly now: not yet due
        task(at(0, 23, 59, 59, 999)), // last moment of today
      ]),
    );
    expect(counts).toEqual({ pastDue: 2, dueToday: 2, dueSoon: 0 });
  });

  it("puts midnight on the side of the new day", async () => {
    const counts = await countsAt(
      NOW,
      answering([
        task(at(0, 0)), // start of today: before now
        task(at(1, 0)), // start of tomorrow: due soon
        task(at(1, 23, 59, 59, 999)), // last moment of tomorrow
        task(at(2, 0)), // day after tomorrow: outside the window
      ]),
    );
    expect(counts).toEqual({ pastDue: 1, dueToday: 0, dueSoon: 2 });
  });

  it("counts yesterday and older as past due and far-off tasks as nothing", async () => {
    const counts = await countsAt(NOW, answering([task(at(-1, 23, 59)), task(at(-30, 9)), task(at(10, 9)), task(null)]));
    expect(counts).toEqual({ pastDue: 2, dueToday: 0, dueSoon: 0 });
  });

  it("ignores completed and dropped tasks, direct or inherited", async () => {
    const due = at(-1, 9);
    const counts = await countsAt(
      NOW,
      answering([
        task(due, { completed: true }),
        task(due, { dropped: true }),
        task(due, { effectivelyCompleted: true }),
        task(due, { effectivelyDropped: true }),
        task(at(0, 15), { completed: true }),
        task(at(1, 9), { dropped: true }),
        task(due),
      ]),
    );
    expect(counts).toEqual({ pastDue: 1, dueToday: 0, dueSoon: 0 });
  });

  it("puts every task in at most one count", async () => {
    const tasks = [task(at(-2, 9)), task(at(0, 9)), task(at(0, 12)), task(at(1, 9)), task(at(3, 9)), task(null)];
    const counts = await countsAt(NOW, answering(tasks));
    expect(counts).toEqual({ pastDue: 2, dueToday: 1, dueSoon: 1 });
    expect(counts.pastDue + counts.dueToday + counts.dueSoon).toBeLessThanOrEqual(tasks.length);
  });

  it("treats a missing due date, null or absent, as no due date", async () => {
    const absent = { completed: false, dropped: false, effectivelyCompleted: false, effectivelyDropped: false } as unknown as TaskFields;
    expect(await countsAt(NOW, answering([task(null), absent]))).toEqual({ pastDue: 0, dueToday: 0, dueSoon: 0 });
  });

  it("rejects on a due date that is not a date, rather than miscount", async () => {
    const bad = { ...task(null), effectiveDueDate: "soon" } as unknown as TaskFields;
    await expect(countsAt(NOW, answering([bad]))).rejects.toThrow("not a date");
  });

  it("rejects when the client does, never answering zero", async () => {
    await expect(countsAt(NOW, () => Promise.reject(new Error("connect ECONNREFUSED")))).rejects.toThrow("ECONNREFUSED");
  });
});
