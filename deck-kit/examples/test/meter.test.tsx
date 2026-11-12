/**
 * The meter's one line has 176 px, leaving 12 px at each side of the slice.
 * At size 18 that is 9777 advance units in Helvetica Bold: nine W (944 each)
 * plus … (1000) are 9496 units, while ten plus … would be 10440.
 */
import { projectTree } from "@liquideck/core";
import { describe, expect, it } from "vitest";
import { Meter } from "../src/keys/meter.js";

describe("the meter's text", () => {
  it("cuts a long line to its width and draws in the bold face used for the cut", () => {
    const meter = <Meter share={0.5} color="#5e5ce6" text={"W".repeat(20)} lit />;
    expect(projectTree(meter).texts).toEqual([`${"W".repeat(9)}…`]);
    expect(meter).toMatchObject({ children: expect.arrayContaining([expect.objectContaining({ type: "text", fontSize: 18, fontWeight: "bold" })]) });
  });

  it("keeps a timer that fits as written", () => {
    expect(projectTree(<Meter share={0.5} color="#5e5ce6" text="25:00" lit />).texts).toEqual(["25:00"]);
  });
});
