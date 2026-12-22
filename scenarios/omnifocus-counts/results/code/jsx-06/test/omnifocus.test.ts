/**
 * The OmniFocus source's own logic on a stand-in for the client's call.
 *
 * @see ../src/sources/omnifocus.ts
 */
import { describe, expect, it } from "vitest";
import { OMNIFOCUS_CADENCE_MS, OMNIFOCUS_FORECAST_URL, countsAt, openForecast, type ListTasks } from "../src/sources/omnifocus.js";

const NOW = new Date("2026-11-04T10:40");

/** Tasks as the server sends them: the due date is JSON, whatever the typings say. */
const tasks =
  (...items: [unknown, Record<string, unknown>?][]): ListTasks =>
  () =>
    Promise.resolve(
      items.map(([due, over], index) => ({ id: `t${index}`, effectivelyCompleted: false, effectivelyDropped: false, effectiveDueDate: due, ...over })) as never,
    );

const iso = (local: string) => new Date(local).toISOString();

describe("the OmniFocus counts", () => {
  it("sorts open tasks into past due, due today and the three days after today", async () => {
    const list = tasks(
      [iso("2026-11-04T09:00")],
      [iso("2026-11-04T10:41")],
      [iso("2026-11-04T23:59")],
      [iso("2026-11-05T00:00")],
      [iso("2026-11-07T23:59")],
      [iso("2026-11-08T00:00")],
      [null],
      [undefined],
    );
    expect(await countsAt(NOW, list)).toEqual({ pastDue: 1, dueToday: 2, dueSoon: 2 });
  });

  it("leaves out completed and dropped tasks, effectively", async () => {
    const due = iso("2026-11-01T09:00");
    const list = tasks([due, { effectivelyCompleted: true }], [due, { effectivelyDropped: true }], [due]);
    expect((await countsAt(NOW, list)).pastDue).toBe(1);
  });

  it("rejects on a due date that is not a date, so the keys go stale", async () => {
    await expect(countsAt(NOW, tasks(["soon"]))).rejects.toThrow("invalid due date");
    await expect(countsAt(NOW, tasks([""]))).rejects.toThrow("invalid due date");
  });

  it("rejects when the client does", async () => {
    await expect(countsAt(NOW, () => Promise.reject(new Error("down")))).rejects.toThrow("down");
  });

  it("exports its cadence and the Forecast press", () => {
    expect(OMNIFOCUS_CADENCE_MS).toBe(30_000);
    expect(OMNIFOCUS_FORECAST_URL).toBe("omnifocus:///forecast");
    expect(openForecast()).toBeDefined();
  });
});
