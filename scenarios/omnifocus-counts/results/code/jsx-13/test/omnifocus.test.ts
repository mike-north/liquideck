/**
 * The OmniFocus source's own logic, run on a stand-in for the client's call:
 * which list each task lands on, and what a failure does. The test deck never
 * runs a source's fetch, so this is the one place the logic is exercised.
 */
import type { OmniFocusClient } from "@macts/omnifocus";
import { describe, expect, it } from "vitest";
import { listsAt } from "../src/sources/omnifocus.js";

/** A Thursday at 10:40, local time. */
const NOW = new Date("2026-11-05T10:40");

type Listed = Awaited<ReturnType<OmniFocusClient["tasks"]["list"]>>[number];

/**
 * A task as the server sends it: the dates are ISO strings or absent, though
 * the client types them as `Date`. Only the fields the source reads are set.
 */
const found = (id: string, effectiveDueDate: string | null, state: { effectivelyCompleted?: boolean; effectivelyDropped?: boolean } = {}): Listed =>
  ({ id, name: id, effectiveDueDate, effectivelyCompleted: false, effectivelyDropped: false, ...state }) as unknown as Listed;

/** The client's call answering with these tasks. */
const answering = (tasks: Listed[]): OmniFocusClient["tasks"]["list"] => () => Promise.resolve(tasks);

describe("the OmniFocus lists", () => {
  it("puts each task on one list: earlier today is past due, the rest of today is due today, tomorrow is due soon", async () => {
    const lists = await listsAt(
      NOW,
      answering([
        found("yesterday", "2026-11-04T17:00:00"),
        found("this morning", "2026-11-05T09:00:00"),
        found("this evening", "2026-11-05T17:00:00"),
        found("end of today", "2026-11-05T23:59:00"),
        found("tomorrow", "2026-11-06T00:00:00"),
        found("tomorrow evening", "2026-11-06T23:59:00"),
        found("day after tomorrow", "2026-11-07T00:00:00"),
      ]),
    );
    expect(lists.pastDue.map((each) => each.id)).toEqual(["yesterday", "this morning"]);
    expect(lists.dueToday.map((each) => each.id)).toEqual(["this evening", "end of today"]);
    expect(lists.dueSoon.map((each) => each.id)).toEqual(["tomorrow", "tomorrow evening"]);
  });

  it("returns the title and the due date as a Date", async () => {
    const lists = await listsAt(NOW, answering([found("a", "2026-11-04T17:00:00")]));
    expect(lists.pastDue).toEqual([{ id: "a", title: "a", due: new Date("2026-11-04T17:00:00") }]);
  });

  it("leaves out a task with no deadline, and one that is completed or dropped, even inherited", async () => {
    const lists = await listsAt(
      NOW,
      answering([
        found("none", null),
        found("done", "2026-11-04T17:00:00", { effectivelyCompleted: true }),
        found("dropped", "2026-11-06T12:00:00", { effectivelyDropped: true }),
      ]),
    );
    expect(lists).toEqual({ pastDue: [], dueToday: [], dueSoon: [] });
  });

  it.each(["", "not a date"])("rejects an unreadable due date instead of dropping the task: %s", async (value) => {
    await expect(listsAt(NOW, answering([found("odd", value)]))).rejects.toThrow(RangeError);
  });

  it("rejects when OmniFocus or the server does not answer, so the deck keeps the last lists and marks them stale", async () => {
    const refusing: OmniFocusClient["tasks"]["list"] = () => Promise.reject(new Error("connection refused"));
    await expect(listsAt(NOW, refusing)).rejects.toThrow("connection refused");
  });
});
