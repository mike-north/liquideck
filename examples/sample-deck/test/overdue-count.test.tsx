/**
 * The overdue key shows the count the task counts give it. Proven on the
 * test deck, which serves data only when told to: `…` before any data, the
 * overdue count once served, the same count marked stale once the source
 * fails, and the new count once it answers again.
 *
 * @see ../src/keys/overdue-count.tsx
 */
import { Words } from "@liquideck/core";
import { serving, startDeck } from "@liquideck/testing";
import { describe, expect, it } from "vitest";

import deck from "../src/deck.js";
import { taskCounts } from "../src/sources/task-counts.js";

/** The deck on a weekday morning, with the task counts answering 3 overdue and 5 due today. */
const started = () => startDeck(deck, { at: "2026-11-02T10:40", data: [serving(taskCounts, { overdue: 3, dueToday: 5 })] });

describe("the overdue key", () => {
  it("shows … until the first count arrives", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T10:40" });
    expect(live.key(0, 3).shows).toEqual(<Words text="…" />);
  });

  it("shows the overdue count it was served, not the due-today one", async () => {
    const live = await started();
    expect(live.key(0, 3).shows).toEqual(<Words text="3" />);
  });

  it("keeps the last count, marked stale, when the source fails, and shows the next count once it answers", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T10:40" });
    await live.serve(taskCounts, { overdue: 3, dueToday: 5 });
    await live.fail(taskCounts, "OmniFocus is not running");
    // The deck sees the failure at its next fetch, one 30 s cadence later.
    await live.advance(30_000);
    expect(live.key(0, 3).texts).toEqual(["3 (stale)"]);
    await live.serve(taskCounts, { overdue: 2, dueToday: 5 });
    await live.advance(30_000);
    expect(live.key(0, 3).texts).toEqual(["2"]);
  });

  it("does nothing on a tap", async () => {
    const live = await started();
    await live.key(0, 3).tap();
    expect(live.key(0, 3).texts).toEqual(["3"]);
    expect(live.fired).toEqual([]);
  });
});
