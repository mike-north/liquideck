/**
 * The counter shows one more on each tap. Proven on the test deck: the deck
 * starts headless from `test/world.ts`, the top-left key is tapped, and what
 * it shows is read back, as a tree and as its text.
 *
 * @see ../src/keys/counter.tsx
 */
import { Words } from "@liquideck/core";
import { describe, expect } from "vitest";

import { test } from "./world.js";

describe("the counter", () => {
  test("shows 0 before any tap", ({ live }) => {
    expect(live.key(0, 0).shows).toEqual(<Words text="0" />);
    expect(live.key(0, 0).texts).toEqual(["0"]);
  });

  test("shows 1 then 2 after two taps, and fires nothing", async ({ live }) => {
    await live.key(0, 0).tap();
    expect(live.key(0, 0).texts).toEqual(["1"]);
    await live.key(0, 0).tap();
    expect(live.key(0, 0).shows).toEqual(<Words text="2" />);
    expect(live.fired).toEqual([]);
  });
});
