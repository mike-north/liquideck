/**
 * The OmniFocus source's own logic: which bucket a task takes, and what the
 * fetch asks the client for. On rows the test writes and a stand-in for the
 * client's call; nothing here reaches OmniFocus.
 *
 * @see ../src/sources/omnifocus.ts
 */
import { describe, expect, it } from "vitest";

import { COUNT_SCRIPT, OMNIFOCUS_CADENCE_MS, countRows, fetchCounts, type Evaluate } from "../src/sources/omnifocus.js";

const now = new Date(2026, 10, 4, 10, 40);
const at = (day: number, hour: number) => new Date(2026, 10, day, hour).toISOString();

const evaluating =
  (answer: Awaited<ReturnType<Evaluate>>): Evaluate =>
  async () =>
    answer;

describe("countRows", () => {
  it("puts each task in one bucket: overdue first, then today, then due soon", () => {
    const counts = countRows(
      [
        { status: "overdue", due: at(3, 9) }, // yesterday
        { status: "overdue", due: at(4, 8) }, // earlier today: past due, not due today
        { status: "dueSoon", due: at(4, 17) }, // today and due soon: due today
        { status: "other", due: at(4, 18) }, // today, not due soon by OmniFocus: due today
        { status: "dueSoon", due: at(5, 9) },
        { status: "dueSoon", due: at(6, 9) },
        { status: "other", due: at(9, 9) }, // beyond today and not due soon: none
      ],
      now,
    );
    expect(counts).toEqual({ pastDue: 2, dueToday: 2, dueSoon: 2 });
  });

  it("counts nothing for no tasks", () => {
    expect(countRows([], now)).toEqual({ pastDue: 0, dueToday: 0, dueSoon: 0 });
  });
});

describe("fetchCounts", () => {
  it("asks OmniFocus once, for today's bounds, and counts what comes back", async () => {
    const calls: Parameters<Evaluate>[0][] = [];
    const evaluate: Evaluate = async (input) => {
      calls.push(input);
      return { success: true, data: [{ status: "overdue", due: at(1, 9) }], error: null };
    };
    expect(await fetchCounts(evaluate, now)).toEqual({ pastDue: 1, dueToday: 0, dueSoon: 0 });
    expect(calls).toEqual([
      { script: COUNT_SCRIPT, args: { start: new Date(2026, 10, 4).toISOString(), end: new Date(2026, 10, 5).toISOString() } },
    ]);
  });

  it("rejects when the client fails, so the deck keeps the last counts stale", async () => {
    const failed = evaluating({ success: false, data: null, error: { code: "OMNIFOCUS_NOT_RUNNING", message: "OmniFocus is not running" } });
    await expect(fetchCounts(failed, now)).rejects.toThrow("OMNIFOCUS_NOT_RUNNING");
  });

  it("rejects when the script returns something other than a list", async () => {
    await expect(fetchCounts(evaluating({ success: true, data: null, error: null }), now)).rejects.toThrow();
  });
});

describe("cadence", () => {
  it("is a minute", () => {
    expect(OMNIFOCUS_CADENCE_MS).toBe(60_000);
  });
});
