/**
 * The OmniFocus counting rules, on tasks the test writes and a stand-in for
 * the client's list call. Nothing touches the real app.
 *
 * @see ../src/sources/omnifocus.ts
 */
import { describe, expect, it } from "vitest";

import { DUE_SOON_DAYS, countsAt, perspectiveUrl, type ListTasks } from "../src/sources/omnifocus.js";

type Tasks = Awaited<ReturnType<ListTasks>>;

/** A task with the fields the counting reads; the rest of the client's type is not the test's business. */
function task(due: string | null | undefined, flags: Partial<Tasks[number]> = {}): Tasks[number] {
  return {
    completed: false,
    dropped: false,
    effectivelyCompleted: false,
    effectivelyDropped: false,
    effectiveDueDate: due,
    ...flags,
  } as unknown as Tasks[number];
}

const NOW = new Date("2026-11-04T10:00:00");
const stand = (...tasks: Tasks): ListTasks => async () => tasks;

describe("the OmniFocus counts", () => {
  it("counts a task due earlier today as past due, and one due later today as due today", async () => {
    const counts = await countsAt(NOW, stand(task("2026-11-04T09:00:00"), task("2026-11-04T17:00:00"), task("2026-11-03T12:00:00")));
    expect(counts).toEqual({ pastDue: 2, dueToday: 1, dueSoon: 0 });
  });

  it("puts a task due exactly now in due today", async () => {
    expect(await countsAt(NOW, stand(task("2026-11-04T10:00:00")))).toEqual({ pastDue: 0, dueToday: 1, dueSoon: 0 });
  });

  it("makes due soon the days after today, through the window and no further", async () => {
    expect(DUE_SOON_DAYS).toBe(2);
    const counts = await countsAt(
      NOW,
      stand(task("2026-11-05T00:00:00"), task("2026-11-06T23:59:00"), task("2026-11-07T00:00:00"), task("2026-11-20T08:00:00")),
    );
    expect(counts).toEqual({ pastDue: 0, dueToday: 0, dueSoon: 2 });
  });

  it("leaves out completed and dropped tasks, whichever flag says so", async () => {
    const counts = await countsAt(
      NOW,
      stand(
        task("2026-11-01T00:00:00", { completed: true }),
        task("2026-11-01T00:00:00", { effectivelyCompleted: true }),
        task("2026-11-04T18:00:00", { dropped: true }),
        task("2026-11-05T18:00:00", { effectivelyDropped: true }),
        task("2026-11-01T00:00:00"),
      ),
    );
    expect(counts).toEqual({ pastDue: 1, dueToday: 0, dueSoon: 0 });
  });

  it("counts a task with no due date nowhere, whether the date is null or absent", async () => {
    expect(await countsAt(NOW, stand(task(null), task(undefined)))).toEqual({ pastDue: 0, dueToday: 0, dueSoon: 0 });
  });

  it("reads a date-only string as local midnight of that day", async () => {
    expect(await countsAt(NOW, stand(task("2026-11-04")))).toEqual({ pastDue: 1, dueToday: 0, dueSoon: 0 });
  });

  it("rejects when the list call does, rather than answering zeros", async () => {
    const down: ListTasks = async () => {
      throw new Error("connect ECONNREFUSED");
    };
    await expect(countsAt(NOW, down)).rejects.toThrow("ECONNREFUSED");
  });

  it("rejects on a date it cannot read, so the deck shows stale", async () => {
    await expect(countsAt(NOW, stand(task("next tuesday")))).rejects.toThrow();
  });
});

describe("the perspective URLs", () => {
  it("writes a space as %20", () => {
    expect(perspectiveUrl("Past Due")).toBe("omnifocus:///perspective/Past%20Due");
  });
});
