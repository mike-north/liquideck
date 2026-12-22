/**
 * The sources and their actions, as the design says, tested through the
 * mounted deck with no key pressed: `read` gives a source's reading as a key
 * would get it, and `perform` runs what a press would give. Completing a
 * task hides it from the lists at once and puts it back when OmniFocus
 * refuses; a new notification is kept with its stamp; the focus timer's
 * record changes as its actions expect.
 */
import type { Do } from "@liquideck/core";
import { startDeck } from "@liquideck/testing";
import { describe, expect } from "vitest";
import deck from "../src/deck.js";
import { notifications } from "../src/sources/notifications.js";
import { completeTask, omnifocus, openTask } from "../src/sources/omnifocus.js";
import { focus, pauseFocus, startFocus } from "../src/sources/focus.js";
import { LISTS } from "./data.js";
import { MORNING, test } from "./world.js";


describe("the sources, read through the deck", () => {
  test("reads the lists served, not stale and with no change expected", async ({ live }) => {
    const reading = await live.read(omnifocus);
    expect(reading.value).toEqual(LISTS);
    expect(reading.stale).toBe(false);
    expect(reading.expected).toBe(false);
  });

  test("reads nothing, not stale, before OmniFocus first answers", async () => {
    const live = await startDeck(deck, { at: MORNING });
    expect(await live.read(omnifocus)).toMatchObject({ value: undefined, stale: false });
  });

  test("keeps a notification with its number when one arrives", async ({ live }) => {
    await live.emit(notifications, { title: "Build", message: "passed", level: "info" });
    const reading = await live.read(notifications);
    expect(reading.value).toHaveLength(1);
    expect(reading.value?.[0]).toMatchObject({ title: "Build", message: "passed", level: "info", seq: 1 });
  });
});

describe("the actions, performed through the deck", () => {
  test("completing a task fires the action and hides the task from the lists at once", async ({ live }) => {
    await live.perform(completeTask("a"));
    expect(live.fired).toEqual([{ action: "completeTask", payload: "a" }]);

    const reading = await live.read(omnifocus);
    expect(reading.expected).toBe(true);
    expect(reading.value?.pastDue.map((each) => each.id)).toEqual(["b"]);
  });

  test("puts the task back when OmniFocus refuses", async ({ live }) => {
    await live.perform(completeTask("a"));
    await live.failRun(completeTask, "OmniFocus is not running");

    const reading = await live.read(omnifocus);
    expect(reading.expected).toBe(false);
    expect(reading.value?.pastDue.map((each) => each.id)).toEqual(["a", "b"]);
  });

  test("performs a list of effects in order, and an empty press as nothing", async ({ live }) => {
    await live.perform([openTask("a"), completeTask("b")]);
    await live.perform(undefined);
    expect(live.fired).toEqual([
      { action: "openUrl", payload: "omnifocus:///task/a" },
      { action: "completeTask", payload: "b" },
    ]);
  });

  test("starts the focus timer: the record reads as the start expects, and a pause replaces it", async ({ live }) => {
    const endsAt = new Date("2026-11-02T11:05");
    await live.perform(startFocus({ endsAt }));
    expect((await live.read(focus)).value).toEqual({ endsAt, pausedLeftMs: undefined, ended: undefined });

    await live.perform(pauseFocus(60_000));
    expect((await live.read(focus)).value).toEqual({ endsAt: undefined, pausedLeftMs: 60_000, ended: undefined });
  });

  test("refuses a value that is not an effect, and performs none of the list before it", async ({ live }) => {
    await expect(live.perform([completeTask("a"), "not an effect" as unknown as Do])).rejects.toThrow();
    expect(live.fired).toEqual([]);
  });
});
