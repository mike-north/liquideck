/**
 * The task cascade, as the design says: the home key counts the open
 * tasks; a tap lays them over the row to its right, covering the keys
 * placed there; a task tapped shows alone with `done` beside it; `done`
 * completes it and closes the row, and the task leaves the count at once,
 * coming back if the completion fails; and once the row closes the keys
 * beneath show what they kept.
 *
 * @see ../src/keys/cascade.tsx
 */
import { Words } from "@liquideck/core";
import { serving, startDeck } from "@liquideck/testing";
import { describe, expect, it } from "vitest";

import deck from "../src/deck.js";
import { completeTask, tasks } from "../src/sources/tasks.js";

const OPEN = {
  open: [
    { id: "t1", title: "Pay rent" },
    { id: "t2", title: "Call mum" },
    { id: "t3", title: "Review PR" },
    { id: "t4", title: "Water plants" },
  ],
};

/** The deck with the four tasks served. */
const started = () => startDeck(deck, { at: "2026-11-02T10:40", data: [serving(tasks, OPEN)] });

/** The texts of the five keys the row covers, row 1, columns 4 to 8. */
const row = (live: Awaited<ReturnType<typeof started>>) => [4, 5, 6, 7, 8].map((column) => live.key(1, column).texts);

describe("the task cascade", () => {
  it("counts the open tasks on its home key, with the keys beneath the row showing themselves", async () => {
    const live = await started();
    expect(live.key(1, 3).shows).toEqual(<Words text="4 tasks" glow={0} />);
    expect(row(live)).toEqual([["0"], ["off"], [], [], []]);
  });

  it("marks the count stale when the task list stops answering, and waits with … before it first answers", async () => {
    const live = await started();
    await live.fail(tasks, "the task app is not running");
    // The deck sees the failure at its next fetch, one 30 s cadence later.
    await live.advance(30_000);
    expect(live.key(1, 3).texts).toEqual(["4 tasks (stale)"]);
    expect((await startDeck(deck, { at: "2026-11-02T10:40" })).key(1, 3).texts).toEqual(["…"]);
  });

  it("lays the tasks over the row on a home tap, the fifth key blank, and lights the home key", async () => {
    const live = await started();
    await live.key(1, 3).tap();
    expect(row(live)).toEqual([["Pay rent"], ["Call mum"], ["Review PR"], ["Water plants"], []]);
    expect(live.key(1, 3).shows).toEqual(<Words text="4 tasks" glow={1} />);
  });

  it("shows a tapped task alone with done beside it, and goes back to the list on a second tap", async () => {
    const live = await started();
    await live.key(1, 3).tap();
    await live.key(1, 5).tap();
    expect(row(live)).toEqual([["Call mum"], ["done"], [], [], []]);
    expect(live.key(1, 5).shows).toEqual(<Words text="done" color="#34c759" />);
    await live.key(1, 4).tap();
    expect(row(live)).toEqual([["Pay rent"], ["Call mum"], ["Review PR"], ["Water plants"], []]);
  });

  it("completes the task on done, closes the row, and drops the task from the count at once", async () => {
    const live = await started();
    await live.key(1, 3).tap();
    await live.key(1, 5).tap();
    await live.key(1, 5).tap();
    expect(live.fired).toEqual([{ action: "completeTask", payload: "t2" }]);
    expect(row(live)).toEqual([["0"], ["off"], [], [], []]);
    expect(live.key(1, 3).texts).toEqual(["3 tasks"]);
  });

  it("brings the task back when the completion fails", async () => {
    const live = await started();
    await live.key(1, 3).tap();
    await live.key(1, 5).tap();
    await live.key(1, 5).tap();
    await live.failRun(completeTask, "the task app refused");
    expect(live.key(1, 3).texts).toEqual(["4 tasks"]);
  });

  it("opens on the list again, and leaves the keys beneath as they were, after a home tap closes it", async () => {
    const live = await started();
    await live.key(1, 4).tap();
    await live.key(1, 5).tap();
    await live.key(1, 3).tap();
    await live.key(1, 5).tap();
    await live.key(1, 3).tap();
    expect(row(live)).toEqual([["1"], ["on"], [], [], []]);
    await live.key(1, 3).tap();
    expect(row(live)).toEqual([["Pay rent"], ["Call mum"], ["Review PR"], ["Water plants"], []]);
  });
});
