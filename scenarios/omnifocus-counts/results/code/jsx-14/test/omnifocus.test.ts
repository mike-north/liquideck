/**
 * The OmniFocus source's own logic, run on a stand-in for the client's
 * `tasks.list` call: what the lists make of its answer. No test touches the
 * real app.
 */
import type { OmniFocusClient } from "@macts/omnifocus";
import { describe, expect, it } from "vitest";
import { byUrgency, listsAt, openTask, taskUrl } from "../src/sources/omnifocus.js";

const NOW = new Date("2026-11-04T10:40");

type Listed = Awaited<ReturnType<OmniFocusClient["tasks"]["list"]>>[number];

/** A task as the client answers it (the date arrives as JSON: a string, or null for none); only what the source reads varies. */
const found = (id: string, effectiveDueDate: string | null, flags: { done?: boolean; dropped?: boolean } = {}): Listed =>
  ({ id, name: `task ${id}`, effectiveDueDate, effectivelyCompleted: flags.done ?? false, effectivelyDropped: flags.dropped ?? false }) as unknown as Listed;

/** The client's call answering with these tasks. */
const answering = (items: Listed[]) => () => Promise.resolve(items);

describe("opening a task", () => {
  it("builds the task URL from the id, encoded, and opens the URL on the scheme", () => {
    expect(taskUrl("mbp0SlWkvqq")).toBe("omnifocus:///task/mbp0SlWkvqq");
    expect(taskUrl("a b/c")).toBe("omnifocus:///task/a%20b%2Fc");
    expect(() => openTask("mbp0SlWkvqq")).not.toThrow();
  });

  it("orders by due date, then title, without changing its input", () => {
    const input = [
      { title: "b", due: new Date("2026-11-04T09:00") },
      { title: "a", due: new Date("2026-11-04T09:00") },
      { title: "z", due: new Date("2026-11-03T09:00") },
    ];
    expect(byUrgency(input).map((each) => each.title)).toEqual(["z", "a", "b"]);
    expect(input.map((each) => each.title)).toEqual(["b", "a", "z"]);
  });
});

describe("the OmniFocus lists", () => {
  it("put each task in exactly one list, earlier today being past due", async () => {
    const lists = await listsAt(
      NOW,
      answering([
        found("yesterday", "2026-11-03T17:00:00"),
        found("earlier", "2026-11-04T08:00:00"),
        found("later", "2026-11-04T17:00:00"),
        found("tomorrow", "2026-11-05T09:00:00"),
        found("last", "2026-11-07T23:00:00"),
        found("beyond", "2026-11-08T00:00:00"),
      ]),
    );
    expect(lists).toEqual({
      pastDue: [
        { id: "yesterday", title: "task yesterday", due: new Date("2026-11-03T17:00:00") },
        { id: "earlier", title: "task earlier", due: new Date("2026-11-04T08:00:00") },
      ],
      dueToday: [{ id: "later", title: "task later", due: new Date("2026-11-04T17:00:00") }],
      dueSoon: [
        { id: "tomorrow", title: "task tomorrow", due: new Date("2026-11-05T09:00:00") },
        { id: "last", title: "task last", due: new Date("2026-11-07T23:00:00") },
      ],
    });
  });

  it("order each list earliest due first, ties by title, whatever order the client answers in", async () => {
    const lists = await listsAt(
      NOW,
      answering([
        found("b", "2026-11-03T17:00:00"),
        found("late", "2026-11-04T09:00:00"),
        found("a", "2026-11-03T17:00:00"),
        found("early", "2026-11-02T09:00:00"),
        found("s2", "2026-11-07T09:00:00"),
        found("s1", "2026-11-05T09:00:00"),
      ]),
    );
    expect(lists.pastDue.map((each) => each.id)).toEqual(["early", "a", "b", "late"]);
    expect(lists.dueSoon.map((each) => each.id)).toEqual(["s1", "s2"]);
  });

  it("skip tasks without a due date and tasks effectively completed or dropped", async () => {
    const lists = await listsAt(
      NOW,
      answering([
        found("none", null),
        found("done", "2026-11-03T17:00:00", { done: true }),
        found("dropped", "2026-11-04T17:00:00", { dropped: true }),
        found("open", "2026-11-03T17:00:00"),
      ]),
    );
    expect(lists.pastDue.map((each) => each.id)).toEqual(["open"]);
    expect(lists.dueToday).toEqual([]);
    expect(lists.dueSoon).toEqual([]);
  });

  it("reject an unreadable due date rather than dropping the task", async () => {
    await expect(listsAt(NOW, answering([found("bad", "not a date")]))).rejects.toThrow(RangeError);
  });

  it("reject when the client fails, so the deck keeps the last lists and marks them stale", async () => {
    const failing = () => Promise.reject(new Error("macts server is not running"));
    await expect(listsAt(NOW, failing)).rejects.toThrow("macts server is not running");
  });
});
