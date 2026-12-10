/**
 * Specific due-work outcomes across replug and successive holds on the
 * mounted deck's timeline. The broader comparisons are registered in the
 * due-latency batch files so each batch can occupy its own worker.
 */
import { describe, expect, it } from "vitest";

import { OUTLASTS } from "./due-latency-cases.js";
import { momentsOf, notPerformed, run, type Item, type Outcome, type Schedule } from "./due-timeline.js";

/** Four reminders a second apart whose bodies take 0.2 s each. */
const FOUR: Schedule = { items: { a: 1000, b: 2000, c: 3000, d: 4000 }, consume: "expect", remind: { a: 200, b: 200, c: 200, d: 200 } };
const lateItems = (schedule: Schedule, outcome: Outcome): readonly Item[] => momentsOf(schedule).flatMap(([id, moment]) => { const work = outcome.work.get(id); return work !== undefined && work.began > moment ? [id] : []; });

it("continues after an external consumer removes a skipped reminder", async () => {
  const schedule: Schedule = { ...FOUR, items: { a: 1000, b: 2000, c: 3000, d: 5000 }, consumeSkipped: true };
  const outcome = await run(schedule, [{ kind: "touch", at: 900, takes: 3500 }]);
  expect(outcome.decisions).toEqual({ performed: ["a", "b", "d"], lines: [notPerformed(3000, "it elapsed while the work before it was catching up")] });
});

it.each([
  ["short", 1500, ["a", "b", "c", "d"], []],
  ["long", 3500, ["a", "b"], [notPerformed(3000, "it elapsed while the work before it was catching up")]],
] as const)("a %s hold on a follow-on survives a replug", async (_, takes, performed, lines) => {
  const schedule: Schedule = { ...FOUR, replugAt: 1500, continuation: { item: "a", kind: "chime", takes: 200 } };
  const outcome = await run(schedule, [{ kind: "edit", at: 1100, takes }]);
  expect(outcome.decisions).toEqual({ performed, lines });
});

describe.each(Array.from({ length: 20 }, (_, index) => index + 1))("holds repetition %i", () => {
  // The first touch holds A until +2.9 s, before C, A's next-but-one moment,
  // and B runs late as the one moment that elapsed during it. The second
  // holds B from +3.1 s, after C elapsed while A ran; it ends before D, B's
  // next-but-one. Neither hold covers more than one moment, so C runs.
  it.each([
    ["no touch", []],
    ["the first touch", [{ kind: "touch", at: 900, takes: 2000 }]],
    ["the second touch", [{ kind: "touch", at: 3050, takes: 600 }]],
    ["both touches", [{ kind: "touch", at: 900, takes: 2000 }, { kind: "touch", at: 3050, takes: 600 }]],
    ["both touches, the second until +3.95 s", [{ kind: "touch", at: 900, takes: 2000 }, { kind: "touch", at: 3050, takes: 900 }]],
  ] as const)("a moment that elapses between two short holds still runs (%s)", async (_, activities) => {
    const outcome = await run(FOUR, activities);
    expect(outcome.decisions).toEqual({ performed: ["a", "b", "c", "d"], lines: [] });
  });

  // B runs late for the first touch's hold and is then held again, from
  // +3.1 s to +4.125 s, past D. C elapsed while A ran, during neither hold,
  // and runs; D elapsed during the second hold and runs late as its one
  // missed moment.
  it("a piece run late for one hold and then held again lets one moment of the new hold run", async () => {
    const outcome = await run(FOUR, [{ kind: "touch", at: 900, takes: 2000 }, { kind: "touch", at: 3050, takes: 1075 }]);
    expect(outcome.decisions).toEqual({ performed: ["a", "b", "c", "d"], lines: [] });
  });

  // A is held from +1 s to +3.05 s and its body runs until +4.55 s. B
  // elapsed during the hold and A's own timeline reaches it, so it runs late
  // as catching up and uses the hold's one late run. C elapsed during the
  // same hold and is skipped. Held only until +2.5 s, before C, the hold
  // changes nothing.
  it.each([
    ["no hold", [], ["a", "b", "c"], []],
    ["a hold until +2.5 s", [{ kind: "touch", at: 900, takes: 1600 }], ["a", "b", "c"], []],
    ["a touch until +3.05 s", [{ kind: "touch", at: 900, takes: 2150 }], ["a", "b"], [notPerformed(3000, "it elapsed while the work before it was catching up")]],
    ["an edit until +3.05 s", [{ kind: "edit", at: 900, takes: 2150 }], ["a", "b"], [notPerformed(3000, "it elapsed while the work before it was catching up")]],
  ] as const)("a held piece that outlasts its next moment runs one moment of its hold late (%s)", async (_, activities, performed, lines) => {
    const outcome = await run(OUTLASTS, activities);
    expect(outcome.decisions).toEqual({ performed, lines });
  });

  // A's follow-on is held behind an edit from +1.2 s to +4.6 s, past B, C
  // and D. A ran on time, so only B, the first moment that elapsed during the
  // hold, runs late; C, which elapsed during the same hold, is skipped.
  it("a continuation held across several moments lets exactly one of them run late", async () => {
    const schedule: Schedule = { ...FOUR, continuation: { item: "a", kind: "chime", takes: 200 } };
    const outcome = await run(schedule, [{ kind: "edit", at: 1100, takes: 3500 }]);
    expect(lateItems(schedule, outcome)).toEqual(["b"]);
    expect(outcome.decisions).toEqual({ performed: ["a", "b"], lines: [notPerformed(3000, "it elapsed while the work before it was catching up")] });
  });
});
