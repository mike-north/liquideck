/**
 * The OmniFocus source's own logic, on a stand-in for the client's call:
 * which tasks count as past due, due today and due soon, and what the lists
 * make of the client's due dates. The test deck serves the data and never runs
 * a fetch, so this is where the counting is exercised.
 *
 * @see ../src/sources/omnifocus.ts
 */
import { describe, expect, it } from "vitest";
import { listsAt, type ClientTask, type ListTasks } from "../src/sources/omnifocus.js";

const NOW = new Date("2026-11-02T10:40");

/** A task as the client sends it; the due date is JSON: a string, null or absent. */
const found = (id: string, due: unknown, over: Partial<ClientTask> = {}): ClientTask => ({
  id,
  name: `Task ${id}`,
  effectiveDueDate: due,
  effectivelyCompleted: false,
  effectivelyDropped: false,
  ...over,
});

/** The client listing these tasks. */
const listing =
  (...tasks: ClientTask[]): ListTasks =>
  () =>
    Promise.resolve(tasks);

const ids = (tasks: readonly { id: string }[]) => tasks.map((each) => each.id);

describe("the OmniFocus lists", () => {
  it("put each open task in the list its due date falls in, oldest first", async () => {
    const lists = await listsAt(
      NOW,
      listing(
        found("tomorrow", new Date("2026-11-03T09:00").toISOString()),
        found("later-today", new Date("2026-11-02T17:00").toISOString()),
        found("last-month", new Date("2026-10-01T09:00").toISOString()),
        found("this-morning", new Date("2026-11-02T08:00").toISOString()),
        found("day-three", new Date("2026-11-05T23:00").toISOString()),
        found("day-four", new Date("2026-11-06T00:00").toISOString()),
        found("yesterday", new Date("2026-11-01T12:00").toISOString()),
      ),
    );
    expect(ids(lists.pastDue)).toEqual(["last-month", "yesterday", "this-morning"]);
    expect(ids(lists.dueToday)).toEqual(["later-today"]);
    expect(ids(lists.dueSoon)).toEqual(["tomorrow", "day-three"]);
    expect(lists.dueToday[0]).toEqual({ id: "later-today", title: "Task later-today", due: new Date("2026-11-02T17:00") });
  });

  it("leave out completed and dropped tasks and tasks with no due date, whether null or absent", async () => {
    const yesterday = new Date("2026-11-01T12:00").toISOString();
    const lists = await listsAt(
      NOW,
      listing(
        found("done", yesterday, { effectivelyCompleted: true }),
        found("dropped", yesterday, { effectivelyDropped: true }),
        found("null", null),
        found("absent", undefined),
        found("open", yesterday),
      ),
    );
    expect(ids(lists.pastDue)).toEqual(["open"]);
    expect(lists.dueToday).toEqual([]);
    expect(lists.dueSoon).toEqual([]);
  });

  it("reject on a due date that is not a date, so the deck marks the lists stale", async () => {
    await expect(listsAt(NOW, listing(found("bad", "")))).rejects.toThrow("not a date");
  });

  it("reject when the client does", async () => {
    const down: ListTasks = () => Promise.reject(new Error("connect ECONNREFUSED"));
    await expect(listsAt(NOW, down)).rejects.toThrow("ECONNREFUSED");
  });
});
