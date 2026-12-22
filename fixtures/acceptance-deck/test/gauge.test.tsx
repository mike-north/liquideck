/**
 * The gauge dial: turning steps through CPU, memory, disk and battery;
 * 20 s after the last turn it is back on CPU.
 *
 * @see ../../../../brief-simplification.md, "A gauge dial"
 */
import { serving, startDeck } from "@liquideck/testing";
import { system } from "../src/sources/system.js";
import { SYSTEM_NORMAL } from "./data.js";
import { describe, expect, it } from "vitest";
import deck from "../src/deck.js";

describe("the gauge dial", () => {
  it("steps through the gauges and reverts 20 s after the last turn", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T10:40", data: [serving(system, SYSTEM_NORMAL)] });
    expect(live.dial(1).texts).toEqual(["CPU 42%"]);

    await live.dial(1).turn(1);
    expect(live.dial(1).texts).toEqual(["Memory 63%"]);
    await live.advance(10_000);
    await live.dial(1).turn(1);
    expect(live.dial(1).texts).toEqual(["Disk 71%"]);

    await live.advance(19_875);
    expect(live.dial(1).texts).toEqual(["Disk 71%"]);
    await live.advance(125);
    expect(live.dial(1).texts).toEqual(["CPU 42%"]);

    await live.dial(1).turn(-1);
    expect(live.dial(1).texts).toEqual(["Battery 88%"]);
  });
});
