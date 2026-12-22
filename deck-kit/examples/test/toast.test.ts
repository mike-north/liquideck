/**
 * The toast keeps each line in the strip's 1152 px between its 24 px margins.
 * In Helvetica Bold, W advances 944 and … 1000 thousandths of the font size.
 * At size 30 a cut title holds 39 W plus … (37816 units ≤ 38400); the next W
 * would make 38760. At size 24 a cut message holds 49 W plus … (47256 units
 * ≤ 48000); the next W would make 48200. These bounds set the expected cuts.
 */
import { describe, expect } from "vitest";
import { notifications } from "../src/sources/notifications.js";
import { test } from "./world.js";

describe("the toast's text", () => {
  test("cuts a long title and message to the strip's width", async ({ live }) => {
    await live.emit(notifications, { title: "W".repeat(60), message: "W".repeat(60), level: "info" });
    expect(live.strip.texts).toEqual([`${"W".repeat(39)}…`, `${"W".repeat(49)}…`]);
    expect(live.strip.shows).toMatchObject({ children: expect.arrayContaining([
      expect.objectContaining({ type: "text", fontSize: 30, fontWeight: "bold" }),
      expect.objectContaining({ type: "text", fontSize: 24, fontWeight: "bold" }),
    ]) });
  });

  test("keeps text that fits, less trailing whitespace", async ({ live }) => {
    await live.emit(notifications, { title: "Build  ", message: "All checks passed  ", level: "info" });
    expect(live.strip.texts).toEqual(["Build", "All checks passed"]);
  });
});
