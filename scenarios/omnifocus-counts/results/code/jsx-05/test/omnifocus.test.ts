/**
 * The OmniFocus source's own logic, on a stand-in for the client's call: the
 * counting rules and what a bad answer does.
 *
 * @see ../src/sources/omnifocus.ts
 */
import { describe, expect, it } from "vitest";
import { countsAt, perspectiveUrl, type TaskFields } from "../src/sources/omnifocus.js";

const NOW = new Date("2026-11-04T10:40");

const task = (due: unknown, over: Partial<TaskFields> = {}): TaskFields => ({
  effectiveDueDate: due,
  effectivelyCompleted: false,
  effectivelyDropped: false,
  completed: false,
  dropped: false,
  ...over,
});
const at = (local: string) => new Date(local).toISOString();
const listing = (tasks: TaskFields[]) => () => Promise.resolve(tasks);

describe("the OmniFocus counts", () => {
  it("count past due, due today and the three days after today", async () => {
    const counts = await countsAt(
      NOW,
      listing([
        task(at("2026-11-03T09:00")), // past due
        task(at("2026-11-04T08:00")), // earlier today: past due and due today
        task(at("2026-11-04T18:00")), // later today
        task(at("2026-11-05T00:00")), // soon (start of tomorrow)
        task(at("2026-11-07T23:00")), // soon (last day)
        task(at("2026-11-08T00:00")), // too far
      ]),
    );
    expect(counts).toEqual({ pastDue: 2, dueToday: 2, dueSoon: 2 });
  });

  it("leave out tasks with no due date, and completed or dropped ones", async () => {
    const counts = await countsAt(
      NOW,
      listing([
        task(null),
        task(undefined),
        task(at("2026-11-03T09:00"), { completed: true }),
        task(at("2026-11-03T09:00"), { effectivelyCompleted: true }),
        task(at("2026-11-03T09:00"), { dropped: true }),
        task(at("2026-11-03T09:00"), { effectivelyDropped: true }),
      ]),
    );
    expect(counts).toEqual({ pastDue: 0, dueToday: 0, dueSoon: 0 });
  });

  it("reject on a due date that is not a date, and when the client fails", async () => {
    await expect(countsAt(NOW, listing([task("")]))).rejects.toThrow("not a date");
    await expect(countsAt(NOW, () => Promise.reject(new Error("server down")))).rejects.toThrow("server down");
  });
});

describe("opening a perspective", () => {
  it("opens the perspective by its URL-encoded name", () => {
    expect(perspectiveUrl("dueToday")).toBe("omnifocus:///perspective/Due%20Today");
    expect(perspectiveUrl("pastDue")).toBe("omnifocus:///perspective/Past%20Due");
    expect(perspectiveUrl("dueSoon")).toBe("omnifocus:///perspective/Due%20Soon");
  });
});
