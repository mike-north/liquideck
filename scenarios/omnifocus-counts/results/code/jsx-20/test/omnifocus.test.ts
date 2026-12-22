/**
 * The OmniFocus counts, as the design says: each open task on exactly one
 * key by its effective due date; earlier today is past due; due soon is
 * tomorrow and the day after; completed, dropped and undated tasks count
 * nowhere; a malformed date rejects. The fetch is stood in for by the test.
 * The keys and the Forecast press are tested in due.test.tsx.
 *
 * @see ../src/sources/omnifocus.ts
 */
import { describe, expect, it } from "vitest";
import { DUE_SOON_DAYS, countsAt, type TaskInput } from "../src/sources/omnifocus.js";

/** A Wednesday, 10:40 local. */
const NOW = new Date("2026-11-04T10:40");

/** An open task due at `due` (the wire's ISO string, a Date, or none). */
const open = (due: TaskInput["effectiveDueDate"]): TaskInput => ({ effectivelyCompleted: false, effectivelyDropped: false, effectiveDueDate: due });

const counting = (tasks: TaskInput[]) => countsAt(NOW, async () => tasks);

describe("countsAt", () => {
  it("puts each task on exactly one key, at the boundaries", async () => {
    const counts = await counting([
      open("2026-11-03T09:00"), // yesterday
      open("2026-11-04T08:00"), // earlier today: past due
      open(NOW), // exactly now: not yet passed, so due today
      open("2026-11-04T23:59"), // later today
      open("2026-11-05T00:00"), // tomorrow, local midnight: due soon
      open("2026-11-06T23:59"), // the day after tomorrow: due soon
      open("2026-11-07T00:00"), // three days out: nowhere
    ]);
    expect(counts).toEqual({ pastDue: 2, dueToday: 2, dueSoon: 2 });
  });

  it("reads the due-soon window from the exported day count", () => {
    expect(DUE_SOON_DAYS).toBe(2);
  });

  it("counts a deadline inherited from a project, which is all the client gives as the effective date", async () => {
    expect(await counting([open("2026-11-04T08:00")])).toEqual({ pastDue: 1, dueToday: 0, dueSoon: 0 });
  });

  it("skips completed and dropped tasks, effectively so, and undated ones", async () => {
    const counts = await counting([
      { ...open("2026-11-03T09:00"), effectivelyCompleted: true },
      { ...open("2026-11-04T20:00"), effectivelyDropped: true },
      open(null),
      open(undefined),
      { effectivelyCompleted: false, effectivelyDropped: false },
    ]);
    expect(counts).toEqual({ pastDue: 0, dueToday: 0, dueSoon: 0 });
  });

  it("accepts a Date as well as the wire's string", async () => {
    expect(await counting([open(new Date("2026-11-05T12:00"))])).toEqual({ pastDue: 0, dueToday: 0, dueSoon: 1 });
  });

  it("rejects a malformed date rather than counting it as undated", async () => {
    await expect(counting([open("next week")])).rejects.toThrow();
  });

  it("rejects when the client fails, and invents no zero", async () => {
    await expect(countsAt(NOW, async () => Promise.reject(new Error("macts is not running")))).rejects.toThrow("macts is not running");
  });
});
