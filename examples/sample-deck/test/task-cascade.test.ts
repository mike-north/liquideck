/**
 * SPIKE: the cascade on the simulator. A key shows the count; pressing it
 * borrows the row below; completing a task fires the sink and shrinks the
 * row; the last task going, or the back key, gives the row back with the
 * keys under it showing the state they had.
 */
import { createSimulator } from "@liquideck/simulator";
import { describe, expect, it } from "vitest";

import layout from "../src/layout.js";
import { completed } from "../src/sources/mock-tasks.js";

const COUNT = { row: 0, column: 4 };
const BACK = { row: 1, column: 4 };
const FIRST_TASK = { row: 1, column: 5 };

/** The deck on a clock the test moves, settled after the first poll of the task list. */
async function deck() {
  const clock = { now: 0 };
  const simulator = createSimulator({ layout, now: () => clock.now });
  const settle = async () => {
    clock.now += 50;
    simulator.tick();
    await simulator.settled();
    clock.now += 50;
    simulator.tick();
  };
  await settle();
  return { simulator, settle };
}

describe("the task cascade", () => {
  it("borrows the row, completes a task through the sink, and gives the row back with the counter's state intact", async () => {
    const { simulator, settle } = await deck();
    expect(simulator.displayed(COUNT)).toEqual({ type: "text", text: "4 tasks" });

    simulator.click(BACK); // the counter under the cascade's back key
    simulator.click(BACK);
    await settle();
    expect(simulator.displayed(BACK)).toEqual({ type: "text", text: "2" });

    simulator.click(COUNT);
    await settle();
    expect(simulator.displayed(BACK)).toEqual({ type: "text", text: "← back" });
    expect(simulator.displayed(FIRST_TASK)).toEqual({ type: "text", text: "Pay rent" });

    simulator.click(FIRST_TASK);
    await settle();
    expect(completed).toEqual(["t1"]);
    expect(simulator.displayed(COUNT)).toEqual({ type: "text", text: "3 tasks" });
    expect(simulator.displayed(FIRST_TASK)).toEqual({ type: "text", text: "Call mum" });
    expect(simulator.displayed({ row: 1, column: 8 })).toBeUndefined();

    simulator.click(BACK);
    await settle();
    expect(simulator.displayed(BACK)).toEqual({ type: "text", text: "2" });
    expect(simulator.displayed(FIRST_TASK)).toEqual({ type: "text", text: "off" });
  });
});
