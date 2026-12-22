/**
 * The OmniFocus source's own logic, run on a stand-in for the client's
 * `tasks.list` and tasks the test writes: which task is on which list, the
 * boundaries between them, and what is left out. The test deck never runs a
 * source's fetch, so this is the one place the call into the client is
 * exercised. Nothing here touches OmniFocus or a `macts` server.
 *
 * @see https://github.com/mike-north/macts (`OmniFocusClient`, `Task`)
 */
import type { OmniFocusClient, Task } from "@macts/omnifocus";
import { describe, expect, it } from "vitest";
import { OMNIFOCUS_DUE_SOON_DAYS, listsAt, perspectiveUrl, openPerspective } from "../src/sources/omnifocus.js";

/** Wednesday 4 November 2026, 15:00 local. */
const NOW = new Date("2026-11-04T15:00");

/** A moment as the server sends it: an ISO string of a local time written here. */
const at = (local: string) => new Date(local).toISOString();

/**
 * A task as the server sends it: JSON, so a due date is a string, or null or
 * missing. The client types it `Date`; only the fields the source reads vary.
 */
const found = (id: string, fields: { due?: string | null; completed?: boolean; dropped?: boolean; deferred?: boolean } = {}): Task => {
  const sent: Record<string, unknown> = {
    id,
    name: `Task ${id}`,
    effectivelyCompleted: fields.completed ?? false,
    effectivelyDropped: fields.dropped ?? false,
    effectiveDeferDate: fields.deferred ? at("2026-11-10T00:00") : null,
  };
  const due = fields.due === undefined ? {} : { effectiveDueDate: fields.due === null ? null : at(fields.due) };
  return { ...sent, ...due } as unknown as Task;
};

/** The client's `tasks.list` answering with these tasks. */
const listing =
  (...tasks: Task[]): OmniFocusClient["tasks"]["list"] =>
  () =>
    Promise.resolve(tasks);

const ids = (tasks: readonly { readonly id: string }[]) => tasks.map((each) => each.id);

describe("the OmniFocus lists", () => {
  it("put a task due earlier today past due, because it is before now", async () => {
    const lists = await listsAt(NOW, listing(found("nine", { due: "2026-11-04T09:00" })));
    expect(ids(lists.pastDue)).toEqual(["nine"]);
    expect(lists.dueToday).toEqual([]);
  });

  it("put a task due at now, and one due late today, due today", async () => {
    const lists = await listsAt(NOW, listing(found("now", { due: "2026-11-04T15:00" }), found("late", { due: "2026-11-04T23:59" })));
    expect(ids(lists.dueToday)).toEqual(["now", "late"]);
    expect(lists.pastDue).toEqual([]);
  });

  it("start due soon at tomorrow's midnight and end it with the last of the three days", async () => {
    expect(OMNIFOCUS_DUE_SOON_DAYS).toBe(3);
    const lists = await listsAt(
      NOW,
      listing(
        found("midnight", { due: "2026-11-05T00:00" }),
        found("last", { due: "2026-11-07T23:59" }),
        found("after", { due: "2026-11-08T00:00" }),
      ),
    );
    expect(ids(lists.dueSoon)).toEqual(["midnight", "last"]);
    expect(lists.dueToday).toEqual([]);
    expect(lists.pastDue).toEqual([]);
  });

  it("put every task on at most one list", async () => {
    const lists = await listsAt(
      NOW,
      listing(found("a", { due: "2026-11-01T08:00" }), found("b", { due: "2026-11-04T16:00" }), found("c", { due: "2026-11-06T12:00" })),
    );
    expect([ids(lists.pastDue), ids(lists.dueToday), ids(lists.dueSoon)]).toEqual([["a"], ["b"], ["c"]]);
  });

  it("leave out completed and dropped tasks, and tasks with no due date, but keep a deferred task that has one", async () => {
    const lists = await listsAt(
      NOW,
      listing(
        found("done", { due: "2026-11-01T08:00", completed: true }),
        found("dropped", { due: "2026-11-04T16:00", dropped: true }),
        found("null", { due: null }),
        found("missing"),
        found("deferred", { due: "2026-11-06T12:00", deferred: true }),
      ),
    );
    expect(ids(lists.pastDue)).toEqual([]);
    expect(ids(lists.dueToday)).toEqual([]);
    expect(ids(lists.dueSoon)).toEqual(["deferred"]);
  });

  it("hand the deck a title and a Date", async () => {
    const lists = await listsAt(NOW, listing(found("a", { due: "2026-11-01T08:00" })));
    expect(lists.pastDue).toEqual([{ id: "a", title: "Task a", due: new Date("2026-11-01T08:00") }]);
  });

  it("reject on a due date that is not a date, so the deck marks the lists stale instead of miscounting", async () => {
    const broken = { ...found("bad"), effectiveDueDate: "soon" } as unknown as Task;
    await expect(listsAt(NOW, listing(broken))).rejects.toThrow("not a date");
  });

  it("reject when the client does, so the deck keeps the last lists and marks them stale", async () => {
    const refusing: OmniFocusClient["tasks"]["list"] = () => Promise.reject(new Error("connect ECONNREFUSED"));
    await expect(listsAt(NOW, refusing)).rejects.toThrow("ECONNREFUSED");
  });
});

describe("the OmniFocus URLs", () => {
  it("open a perspective by its encoded name", () => {
    expect(perspectiveUrl("Due Soon & Mine")).toBe("omnifocus:///perspective/Due%20Soon%20%26%20Mine");
  });

  it("refuse a name the URL would resolve to somewhere else", () => {
    expect(() => perspectiveUrl("..")).toThrow(TypeError);
    expect(() => openPerspective(" ")).toThrow(TypeError);
  });
});
