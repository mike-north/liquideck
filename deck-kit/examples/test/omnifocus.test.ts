/**
 * The OmniFocus source's own logic, run on a stand-in for the client's
 * call: what the three lists ask OmniFocus for, and what they make of its
 * answer. The test deck never runs a source's fetch (it serves the data),
 * so this is the one place the call into the client is exercised.
 *
 * @see https://github.com/mike-north/ofocus (`queryTasks`, `TaskQueryOptions`)
 */
import type { OFTask, QueryResult, TaskQueryOptions } from "@ofocus/sdk";
import { describe, expect, it } from "vitest";
import { listsAt, type TaskInput } from "../src/sources/omnifocus.js";

/** The fixed local morning whose calendar windows these tests specify. */
const NOW = new Date("2026-11-02T10:40");

/** Only the fields the source reads; a newly consumed field needs an explicit test value. */
const found = (id: string, effectiveDueDate: TaskInput["effectiveDueDate"]): TaskInput => ({ id, name: id, effectiveDueDate });

/** The client answering every query with these tasks, and recording what it was asked. */
const answering = (items: TaskInput[], hasMore = false) => {
  const asked: TaskQueryOptions[] = [];
  const query: Parameters<typeof listsAt>[1] = (options) => {
    asked.push(options ?? {});
    const data: QueryResult<TaskInput> = { kind: "list", items, totalCount: items.length, returnedCount: items.length, hasMore, offset: 0, limit: items.length };
    return Promise.resolve({ success: true, data, error: null });
  };
  return { asked, query };
};

describe("the OmniFocus lists", () => {
  it("request every effectively open task and its effective date, without an own-date filter", async () => {
    const client = answering([]);
    await listsAt(NOW, client.query);
    expect(client.asked).toEqual([
      { all: true, effectivelyCompleted: false, effectivelyDropped: false, fields: ["id", "name", "effectiveDueDate"] },
    ]);
  });

  it("count inherited deadlines in disjoint local windows and exclude tasks without a deadline", async () => {
    // An own-date filter would lose this task before its inherited date is read.
    const inherited: TaskInput & Pick<OFTask, "dueDate"> = { ...found("inherited", "2026-11-01T17:00:00"), dueDate: null };
    const client = answering([
      found("none", null),
      inherited,
      found("now", NOW.toISOString()),
      found("tomorrow", "2026-11-03T00:00"),
      found("beyond", "2026-11-06T00:00"),
    ]);
    const lists = await listsAt(NOW, client.query);
    expect(lists).toEqual({
      pastDue: [{ id: "inherited", title: "inherited", due: new Date("2026-11-01T17:00:00") }],
      dueToday: [{ id: "now", title: "now", due: NOW }],
      dueSoon: [{ id: "tomorrow", title: "tomorrow", due: new Date("2026-11-03T00:00") }],
    });
  });

  it.each([
    ["long overdue", "2020-01-01T00:00", "pastDue"],
    ["today's midnight", "2026-11-02T00:00", "pastDue"],
    ["just before now", "2026-11-02T10:39:59.999", "pastDue"],
    ["exactly now", "2026-11-02T10:40", "dueToday"],
    ["just after now", "2026-11-02T10:40:00.001", "dueToday"],
    ["last instant today", "2026-11-02T23:59:59.999", "dueToday"],
    ["soon starts", "2026-11-03T00:00", "dueSoon"],
    ["second soon day", "2026-11-04T00:00", "dueSoon"],
    ["third soon day", "2026-11-05T00:00", "dueSoon"],
    ["soon's last instant", "2026-11-05T23:59:59.999", "dueSoon"],
    ["soon ends", "2026-11-06T00:00", undefined],
  ])("keeps the three-day window disjoint at %s", async (_label, date, list) => {
    const lists = await listsAt(NOW, answering([found("boundary", date)]).query);
    expect(lists).toEqual({
      pastDue: list === "pastDue" ? [{ id: "boundary", title: "boundary", due: new Date(date) }] : [],
      dueToday: list === "dueToday" ? [{ id: "boundary", title: "boundary", due: new Date(date) }] : [],
      dueSoon: list === "dueSoon" ? [{ id: "boundary", title: "boundary", due: new Date(date) }] : [],
    });
  });

  it("treats exactly local midnight as today, including on a daylight-saving transition", async () => {
    const midnight = new Date("2026-11-01T00:00");
    const lists = await listsAt(midnight, answering([found("midnight", "2026-11-01")]).query);
    expect(lists).toEqual({ pastDue: [], dueToday: [{ id: "midnight", title: "midnight", due: midnight }], dueSoon: [] });
  });

  it("keeps a valid Date's identity and omits only null or explicitly undefined deadlines", async () => {
    const lists = await listsAt(NOW, answering([found("dated", NOW), found("null", null), found("undefined", undefined)]).query);
    expect(lists.dueToday[0]?.due).toBe(NOW);
    expect(lists).toEqual({ pastDue: [], dueToday: [{ id: "dated", title: "dated", due: NOW }], dueSoon: [] });
  });

  it("include more than 100 tasks and reject a list that still has another page", async () => {
    const tasks = Array.from({ length: 101 }, (_, index) => found(String(index), "2026-11-01T17:00:00"));
    expect((await listsAt(NOW, answering(tasks).query)).pastDue).toHaveLength(101);
    await expect(listsAt(NOW, answering(tasks, true).query)).rejects.toThrow(/incomplete/);
  });

  it("reject a projection missing the effective field instead of silently omitting deadlines", async () => {
    const { effectiveDueDate: _date, ...identity } = found("own", "2026-11-01T17:00:00");
    const ownDateOnly = { ...identity, dueDate: "2026-11-01T17:00:00" } satisfies Pick<OFTask, "id" | "name" | "dueDate">;
    await expect(listsAt(NOW, answering([ownDateOnly]).query)).rejects.toThrow(/effectiveDueDate/);
  });

  it.each(["", "not a date", "task 12", "2026-02-30", new Date(NaN)])("reject an unreadable due date before returning lists: %s", async (dueDate) => {
    const client = answering([found("unreadable", dueDate)]);
    await expect(listsAt(NOW, client.query)).rejects.toThrow(RangeError);
  });

  it.each([
    { kind: "count", count: 3 },
    { kind: "ids", ids: ["sentinel"] },
  ] satisfies QueryResult<TaskInput>[])("rejects a non-list answer: $kind", async (data) => {
    await expect(listsAt(NOW, () => Promise.resolve({ success: true, data, error: null }))).rejects.toThrow(/not a list/);
  });

  it("rejects a malformed date's unsupported runtime type", async () => {
    // @ts-expect-error A corrupt transport can violate the declared boundary; parsing must still reject it.
    const malformed: TaskInput = { id: "bad", name: "Malformed", effectiveDueDate: 42 };
    await expect(listsAt(NOW, answering([malformed]).query)).rejects.toThrow(TypeError);
  });

  it("propagates a rejected client call and a missing response", async () => {
    await expect(listsAt(NOW, () => Promise.reject(new Error("transport sentinel")))).rejects.toThrow("transport sentinel");
    await expect(listsAt(NOW, () => Promise.resolve({ success: true, data: null, error: null }))).rejects.toThrow("OmniFocus did not answer");
  });

  it("reject when OmniFocus does not answer, so the deck keeps the last lists and marks them stale", async () => {
    const refusing = () => Promise.resolve({ success: false, data: null, error: { code: "NOT_RUNNING", message: "OmniFocus is not running" } });
    await expect(listsAt(NOW, refusing)).rejects.toThrow("OmniFocus is not running");
  });
});
