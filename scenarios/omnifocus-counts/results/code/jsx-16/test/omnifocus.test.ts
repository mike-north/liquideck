/**
 * The OmniFocus counting rules, on tasks the test writes and a stand-in for
 * the client's list call. No real app, no network, no writes.
 *
 * @see ../src/sources/omnifocus.ts
 */
import { describe, expect, it, vi } from "vitest";

import { OMNIFOCUS_CADENCE_MS, OMNIFOCUS_DUE_SOON_DAYS, countDue, type ListTasks } from "../src/sources/omnifocus.js";

/** Local 2026-11-03 10:40, a Tuesday, away from any daylight saving change. */
const NOW = new Date(2026, 10, 3, 10, 40, 0, 0);
const at = (day: number, hour = 0, minute = 0, ms = 0) => new Date(2026, 10, day, hour, minute, 0, ms);

interface Fake {
  due?: Date | null;
  completed?: boolean;
  dropped?: boolean;
  effectivelyCompleted?: boolean;
  effectivelyDropped?: boolean;
}

/** A stand-in for `tasks.list`: dates go out as ISO strings, as the wire carries them. */
function listing(fakes: readonly Fake[]): ListTasks {
  const tasks = fakes.map((fake) => ({
    completed: fake.completed ?? false,
    dropped: fake.dropped ?? false,
    effectivelyCompleted: fake.effectivelyCompleted ?? false,
    effectivelyDropped: fake.effectivelyDropped ?? false,
    effectiveDueDate: fake.due === undefined || fake.due === null ? fake.due : fake.due.toISOString(),
  }));
  return (async () => tasks) as unknown as ListTasks;
}

const count = (fakes: readonly Fake[]) => countDue(listing(fakes), NOW);

describe("countDue", () => {
  it("states the window and the cadence", () => {
    expect(OMNIFOCUS_DUE_SOON_DAYS).toBe(2);
    expect(OMNIFOCUS_CADENCE_MS).toBe(30_000);
  });

  it("counts nothing for an empty list", async () => {
    expect(await count([])).toEqual({ pastDue: 0, dueToday: 0, dueSoon: 0 });
  });

  it("puts a task due just before now in pastDue", async () => {
    expect(await count([{ due: new Date(NOW.getTime() - 1) }])).toEqual({ pastDue: 1, dueToday: 0, dueSoon: 0 });
  });

  it("puts a task due exactly now in dueToday", async () => {
    expect(await count([{ due: new Date(NOW) }])).toEqual({ pastDue: 0, dueToday: 1, dueSoon: 0 });
  });

  it("puts a task due earlier today in pastDue and later today in dueToday", async () => {
    expect(await count([{ due: at(3, 0, 0) }, { due: at(3, 23, 59, 999) }])).toEqual({ pastDue: 1, dueToday: 1, dueSoon: 0 });
  });

  it("puts the first moment of tomorrow in dueSoon, not dueToday", async () => {
    expect(await count([{ due: at(4, 0, 0) }])).toEqual({ pastDue: 0, dueToday: 0, dueSoon: 1 });
  });

  it("ends dueSoon at the end of the second day after today", async () => {
    const result = await count([
      { due: at(5, 23, 59, 999) }, // last moment of the day after tomorrow: in
      { due: at(6, 0, 0) }, // first moment of the third day after today: out
      { due: at(20) }, // far off: out
    ]);
    expect(result).toEqual({ pastDue: 0, dueToday: 0, dueSoon: 1 });
  });

  it("leaves out completed and dropped tasks, their own or through a container", async () => {
    const past = new Date(NOW.getTime() - 3_600_000);
    const result = await count([
      { due: past, completed: true },
      { due: past, dropped: true },
      { due: past, effectivelyCompleted: true },
      { due: past, effectivelyDropped: true },
      { due: past },
    ]);
    expect(result).toEqual({ pastDue: 1, dueToday: 0, dueSoon: 0 });
  });

  it("leaves out a task with no due date, null or absent", async () => {
    expect(await count([{ due: null }, {}])).toEqual({ pastDue: 0, dueToday: 0, dueSoon: 0 });
  });

  it("counts an inherited deadline: the effective date is the only one read", async () => {
    const inherited = [{ effectiveDueDate: at(4, 9).toISOString(), dueDate: null, completed: false, dropped: false, effectivelyCompleted: false, effectivelyDropped: false }];
    const list = (async () => inherited) as unknown as ListTasks;
    expect(await countDue(list, NOW)).toEqual({ pastDue: 0, dueToday: 0, dueSoon: 1 });
  });

  it("puts each task on one count only, so the counts add up", async () => {
    const result = await count([{ due: at(1) }, { due: at(3, 9) }, { due: at(3, 18) }, { due: at(4, 8) }, { due: at(5, 8) }, { due: at(9) }]);
    expect(result).toEqual({ pastDue: 2, dueToday: 1, dueSoon: 2 });
  });

  it("rejects when the list call does, and when a date is unreadable", async () => {
    const down = vi.fn(async () => {
      throw new Error("connect ECONNREFUSED");
    }) as unknown as ListTasks;
    await expect(countDue(down, NOW)).rejects.toThrow("ECONNREFUSED");
    const bad = (async () => [{ effectiveDueDate: "next tuesday", completed: false, dropped: false }]) as unknown as ListTasks;
    await expect(countDue(bad, NOW)).rejects.toThrow();
  });

  it("asks the client for the task list once", async () => {
    const list = vi.fn(listing([]));
    await countDue(list as unknown as ListTasks, NOW);
    expect(list).toHaveBeenCalledTimes(1);
  });
});
