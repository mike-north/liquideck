/**
 * The OmniFocus source's own logic: which list a task falls in, what the
 * fetch asks the client for, and what it does when the client fails. The
 * client's call is a stand-in the test writes; no test touches OmniFocus.
 *
 * @see ../src/sources/omnifocus.ts
 */
import { describe, expect, it } from "vitest";

import { OMNIFOCUS_CADENCE_MS, listDueTasks, type QueryTasks } from "../src/sources/omnifocus.js";

type Output = Awaited<ReturnType<QueryTasks>>;
type Task = NonNullable<Output["data"]> extends infer D ? (D extends { kind: "list"; items: (infer T)[] } ? T : never) : never;

/** 4 Nov 2026, 10:00 local. Today ends at 5 Nov 00:00; the 2 days after today end at 7 Nov 00:00. */
const now = new Date(2026, 10, 4, 10, 0, 0);

/** A local time in November 2026, as the ISO string the client returns. */
const at = (day: number, hour: number) => new Date(2026, 10, day, hour).toISOString();

function task(id: string, dueDate: string | null, extra: Partial<Task> = {}): Task {
  return {
    id,
    name: `task ${id}`,
    note: null,
    flagged: false,
    completed: false,
    dueDate,
    deferDate: null,
    completionDate: null,
    projectId: null,
    projectName: null,
    tags: [],
    estimatedMinutes: null,
    ...extra,
  };
}

function list(items: Task[], hasMore = false): Output {
  return {
    success: true,
    error: null,
    data: { kind: "list", items, totalCount: items.length, returnedCount: items.length, hasMore, offset: 0, limit: 100 },
  };
}

/** A stand-in client call that records the options it was given. */
function standIn(output: Output) {
  const asked: Parameters<QueryTasks>[] = [];
  const query: QueryTasks = async (...args) => {
    asked.push(args);
    return output;
  };
  return { query, asked };
}

const ids = (tasks: readonly { id: string }[]) => tasks.map((each) => each.id);

describe("the cadence", () => {
  it("is 30 seconds", () => {
    expect(OMNIFOCUS_CADENCE_MS).toBe(30_000);
  });
});

describe("listDueTasks", () => {
  it("puts each task on one list: past due, due today, due soon", async () => {
    const { query } = standIn(
      list([
        task("past", at(3,9)),
        task("today", at(4,17)),
        task("tomorrow", at(5,9)),
        task("later", at(6,9)),
      ]),
    );
    const lists = await listDueTasks(now, query);
    expect(ids(lists.pastDue)).toEqual(["past"]);
    expect(ids(lists.dueToday)).toEqual(["today"]);
    expect(ids(lists.dueSoon)).toEqual(["tomorrow", "later"]);
  });

  it("hands the title, id and due date as a Date", async () => {
    const due = new Date(2026, 10, 4, 17, 30);
    const { query } = standIn(list([task("a", due.toISOString(), { name: "Send invoice" })]));
    const lists = await listDueTasks(now, query);
    expect(lists.dueToday).toEqual([{ id: "a", title: "Send invoice", due }]);
  });

  describe("the edges", () => {
    it("counts a task due exactly now as due today, not past due", async () => {
      const { query } = standIn(list([task("now", now.toISOString())]));
      const lists = await listDueTasks(now, query);
      expect(ids(lists.pastDue)).toEqual([]);
      expect(ids(lists.dueToday)).toEqual(["now"]);
    });

    it("counts a task due a second before now as past due", async () => {
      const { query } = standIn(list([task("before", new Date(now.getTime() - 1000).toISOString())]));
      expect(ids((await listDueTasks(now, query)).pastDue)).toEqual(["before"]);
    });

    it("counts the last moment of today as due today and midnight as due soon", async () => {
      const { query } = standIn(
        list([task("last", new Date(2026, 10, 4, 23, 59, 59).toISOString()), task("midnight", new Date(2026, 10, 5, 0, 0, 0).toISOString())]),
      );
      const lists = await listDueTasks(now, query);
      expect(ids(lists.dueToday)).toEqual(["last"]);
      expect(ids(lists.dueSoon)).toEqual(["midnight"]);
    });

    it("ends due soon with the second day after today, and counts nothing past it", async () => {
      const { query } = standIn(
        list([
          task("in", new Date(2026, 10, 6, 23, 59, 59).toISOString()),
          task("out", new Date(2026, 10, 7, 0, 0, 0).toISOString()),
          task("far", new Date(2026, 11, 25, 9, 0, 0).toISOString()),
        ]),
      );
      const lists = await listDueTasks(now, query);
      expect(ids(lists.dueSoon)).toEqual(["in"]);
      expect([...lists.pastDue, ...lists.dueToday].length).toBe(0);
    });
  });

  it("leaves out a task with no due date", async () => {
    const { query } = standIn(list([task("none", null), task("today", at(4,18))]));
    const lists = await listDueTasks(now, query);
    expect(ids(lists.pastDue)).toEqual([]);
    expect(ids(lists.dueToday)).toEqual(["today"]);
    expect(ids(lists.dueSoon)).toEqual([]);
  });

  it("leaves out a completed task the client let through", async () => {
    const { query } = standIn(list([task("done", at(3,9), { completed: true }), task("open", at(3,10))]));
    expect(ids((await listDueTasks(now, query)).pastDue)).toEqual(["open"]);
  });

  it("asks the client for open tasks only, with a due date, all of them", async () => {
    const { query, asked } = standIn(list([]));
    await listDueTasks(now, query);
    expect(asked).toHaveLength(1);
    const options = asked[0]?.[0];
    expect(options).toMatchObject({ all: true, notCompleted: true, notDropped: true, hasDue: true });
    expect(options?.limit).toBeUndefined();
    // Nothing later than the end of the window is asked for.
    expect(options?.dueBefore).toBe(new Date(2026, 10, 7, 0, 0, 0).toISOString());
  });

  it("sorts each list earliest due first", async () => {
    const { query } = standIn(list([task("b", at(3,12)), task("a", at(2,12)), task("c", at(3,13))]));
    expect(ids((await listDueTasks(now, query)).pastDue)).toEqual(["a", "b", "c"]);
  });

  it("returns empty lists, not an error, when nothing is due", async () => {
    const { query } = standIn(list([]));
    expect(await listDueTasks(now, query)).toEqual({ pastDue: [], dueToday: [], dueSoon: [] });
  });

  describe("failure", () => {
    it("rejects when the client reports a failure", async () => {
      const { query } = standIn({ success: false, data: null, error: { code: "OMNIFOCUS_NOT_RUNNING", message: "OmniFocus is not running" } } as Output);
      await expect(listDueTasks(now, query)).rejects.toThrow("OmniFocus is not running");
    });

    it("rejects when the client rejects", async () => {
      const query: QueryTasks = async () => {
        throw new Error("osascript failed");
      };
      await expect(listDueTasks(now, query)).rejects.toThrow("osascript failed");
    });

    it("rejects rather than count a capped list", async () => {
      const { query } = standIn(list([task("a", at(3,9))], true));
      await expect(listDueTasks(now, query)).rejects.toThrow("capped");
    });

    it("rejects an unreadable due date rather than drop the task", async () => {
      const { query } = standIn(list([task("bad", "next tuesday-ish")]));
      await expect(listDueTasks(now, query)).rejects.toThrow();
    });
  });
});
