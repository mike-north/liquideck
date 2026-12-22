/**
 * The cascade, as the design says: a tap on a ring lays its list over
 * row 1; a tap on a task offers Done, Open and Back; Done hides the task at
 * once, because `completeTask` expects it gone, and a refusal brings it
 * back. Open closes the row after the launch command succeeds. A failed
 * launch command leaves the selected task visible. Twenty seconds with no
 * tap closes the row.
 */
import { openUrl } from "@liquideck/core";
import { describe, expect } from "vitest";
import { completeTask } from "../src/sources/omnifocus.js";
import { test } from "./world.js";


const words = (texts: readonly string[]) => texts.join(" ");

describe("the cascade", () => {
  test("hides a task at once on Done, and shows it again when OmniFocus refuses", async ({ live }) => {
    await live.key(0, 0).tap();
    expect(words(live.key(1, 0).texts)).toContain("Send the invoice");

    await live.key(1, 0).tap();
    await live.key(1, 1).tap();
    expect(live.fired).toEqual([{ action: "completeTask", payload: "a" }]);
    expect(words(live.key(1, 0).texts)).toContain("Call the bank");
    expect(words(live.key(0, 0).texts)).toContain("1");

    await live.failRun(completeTask, "OmniFocus is not running");
    expect(words(live.key(1, 0).texts)).toContain("Send the invoice");
  });

  test("requests the task URL on Open and closes the row after the launch command succeeds", async ({ live }) => {
    await live.key(0, 0).tap();
    await live.key(1, 0).tap();
    await live.key(1, 2).tap();
    expect(live.fired).toEqual([{ action: "openUrl", payload: "omnifocus:///task/a" }]);
    expect(words(live.key(1, 0).texts)).toContain("Send the invoice");

    await live.workRun(openUrl);
    expect(live.key(1, 0).shows).toBeNull();
  });

  test("keeps the task on the row when the launch command fails", async ({ live }) => {
    await live.key(0, 0).tap();
    await live.key(1, 0).tap();
    await live.key(1, 2).tap();
    await live.failRun(openUrl, "no app handles omnifocus:");
    expect(words(live.key(1, 0).texts)).toContain("Send the invoice");
  });

  test("closes 20 s after the last tap in it", async ({ live }) => {
    await live.key(0, 0).tap();
    await live.advance(20_000);
    expect(live.key(1, 0).shows).toBeNull();
  });
});
