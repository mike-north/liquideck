/**
 * The OmniFocus source's own logic, on a stand-in for the client's call: each
 * open task lands on exactly one list by its effective due date, at the
 * boundaries the design names. No test touches the real app.
 *
 * @see ../src/sources/omnifocus.ts
 */
import type { Task } from "@macts/omnifocus";
import { describe, expect, it } from "vitest";
import { DUE_SOON_DAYS, OMNIFOCUS_CADENCE_MS, listsAt } from "../src/sources/omnifocus.js";

/** A Wednesday, 10:40 local. */
const NOW = new Date("2026-11-04T10:40");

/** A task as the client answers it; the server's JSON carries dates as strings or null. */
const found = (id: string, due: string | null, over: Partial<Task> = {}): Task => ({
  id,
  name: `Task ${id}`,
  note: "",
  flagged: false,
  completed: false,
  deferDate: null as unknown as Date,
  plannedDate: null as unknown as Date,
  dueDate: null as unknown as Date,
  completionDate: null as unknown as Date,
  droppedDate: null as unknown as Date,
  creationDate: new Date(0),
  modificationDate: new Date(0),
  estimatedMinutes: 0,
  sequential: false,
  completedByChildren: false,
  inInbox: false,
  next: false,
  blocked: false,
  effectiveDeferDate: null as unknown as Date,
  effectivePlannedDate: null as unknown as Date,
  effectiveDueDate: due as unknown as Date,
  effectivelyCompleted: false,
  effectivelyDropped: false,
  dropped: false,
  numberOfTasks: 0,
  numberOfAvailableTasks: 0,
  numberOfCompletedTasks: 0,
  ...over,
});

/** The client answering with these tasks. */
const answering = (tasks: Task[]) => () => Promise.resolve(tasks);

const idsOf = (lists: Awaited<ReturnType<typeof listsAt>>) => ({
  pastDue: lists.pastDue.map((each) => each.id),
  dueToday: lists.dueToday.map((each) => each.id),
  dueSoon: lists.dueSoon.map((each) => each.id),
});

describe("the OmniFocus lists", () => {
  it("exports a 30 s cadence and a three-day window", () => {
    expect(OMNIFOCUS_CADENCE_MS).toBe(30_000);
    expect(DUE_SOON_DAYS).toBe(3);
  });

  it("puts each task on exactly one list at the boundaries", async () => {
    const lists = await listsAt(
      NOW,
      answering([
        found("earlier-today", "2026-11-04T08:00"),
        found("just-past", "2026-11-04T10:39:59"),
        found("last-day", "2026-11-03T23:59:59"),
        found("right-now", "2026-11-04T10:40"),
        found("later-today", "2026-11-04T10:41"),
        found("end-of-today", "2026-11-04T23:59:59"),
        found("tomorrow-start", "2026-11-05T00:00"),
        found("day-3-end", "2026-11-07T23:59:59"),
        found("day-4-start", "2026-11-08T00:00"),
        found("far", "2026-12-25T09:00"),
      ]),
    );
    expect(idsOf(lists)).toEqual({
      pastDue: ["earlier-today", "just-past", "last-day"],
      dueToday: ["right-now", "later-today", "end-of-today"],
      dueSoon: ["tomorrow-start", "day-3-end"],
    });
  });

  it("keeps id, title and due as a Date", async () => {
    const lists = await listsAt(NOW, answering([found("a", "2026-11-05T09:00")]));
    expect(lists.dueSoon).toEqual([{ id: "a", title: "Task a", due: new Date("2026-11-05T09:00") }]);
  });

  it("reads a due date the client already made a Date", async () => {
    const lists = await listsAt(NOW, answering([found("d", null, { effectiveDueDate: new Date("2026-11-04T12:00") })]));
    expect(idsOf(lists).dueToday).toEqual(["d"]);
  });

  it("skips tasks effectively completed or dropped, and tasks with no due date", async () => {
    const lists = await listsAt(
      NOW,
      answering([
        found("done", "2026-11-01T09:00", { completed: true, effectivelyCompleted: true }),
        found("dropped", "2026-11-04T12:00", { dropped: true, effectivelyDropped: true }),
        found("parent-done", "2026-11-05T12:00", { effectivelyCompleted: true }),
        found("parent-dropped", "2026-11-06T12:00", { effectivelyDropped: true }),
        found("undated", null),
        found("open", "2026-11-01T09:00"),
      ]),
    );
    expect(idsOf(lists)).toEqual({ pastDue: ["open"], dueToday: [], dueSoon: [] });
  });

  it("counts an inherited deadline, which is the effective date and not the task's own", async () => {
    const lists = await listsAt(NOW, answering([found("inherited", "2026-11-04T17:00", { dueDate: null as unknown as Date })]));
    expect(idsOf(lists).dueToday).toEqual(["inherited"]);
  });

  it("gives three empty lists for no tasks", async () => {
    expect(await listsAt(NOW, answering([]))).toEqual({ pastDue: [], dueToday: [], dueSoon: [] });
  });

  it("moves the window with the day: Friday's day 3 is Monday", async () => {
    const friday = new Date("2026-11-06T09:00");
    const lists = await listsAt(friday, answering([found("mon", "2026-11-09T12:00"), found("tue", "2026-11-10T00:00")]));
    expect(idsOf(lists)).toEqual({ pastDue: [], dueToday: [], dueSoon: ["mon"] });
  });

  it.each(["", "not a date"])("rejects an unreadable due date rather than dropping the task: %j", async (bad) => {
    await expect(listsAt(NOW, answering([found("bad", bad)]))).rejects.toThrow(RangeError);
  });

  it("rejects when the client fails, so the deck keeps the last lists and marks them stale", async () => {
    const refusing = () => Promise.reject(new Error("macts server is not running"));
    await expect(listsAt(NOW, refusing)).rejects.toThrow("macts server is not running");
  });
});
