/** Public mount proofs for data-owned obligations; all time is the controlled deck clock. */
import { describe, expect, it, vi } from "vitest";
import { action, at, defineActions, container, defineDeck, defineKeptSource, defineSource, dial, exact, key, stripLayer, mountDeck, page, reaction, showPage, STREAM_DECK_PLUS_XL, type DueWork, type Effects, type KeptSource, type View, type World } from "../../src/index.js";
import { MONDAY, label, later, recordingWorld } from "./helpers.js";

/** Promise delivery without a wall-clock sleep or executing a recorded action body. */
async function deliver(): Promise<void> { for (let turn = 0; turn < 30; turn += 1) await Promise.resolve(); }
/** A page need not read a source for its registered obligation to be loaded. */
const deckOf = (sources: readonly KeptSource<unknown>[]) => defineDeck({ device: STREAM_DECK_PLUS_XL, dueSources: sources, pages: [page("home", []), page("other", [])] });
/** Every fixture owns its action names and obligation identity. */
function fixture(perform?: (now: Date) => Effects, exclusive = true) {
  const { end, chime, press, unrelated } = defineActions({ exclusive }, {
    end: action(() => undefined), chime: action(() => undefined), press: action(() => undefined), unrelated: action(() => undefined),
  });
  const clock = defineKeptSource({ name: "clock", shape: { "at?": "date", note: "integer" }, initial: { at: later(1000), note: 0 },
    due: (data): DueWork | undefined => data.at === undefined ? undefined : { at: data.at, perform: perform ?? (() => end()) } });
  const recording = recordingWorld();
  const logs: string[] = [];
  return { clock, end, chime, press, unrelated, recording, logs, mount: (world: World = recording.world, committed = true) => mountDeck(deckOf([clock]), {  at: MONDAY, world, committed, log: line => { logs.push(line); } }) };
}

// Repeating these clock/settlement cases also exposes accidental dependence on microtask ordering.
describe.each(Array.from({ length: 20 }, (_, index) => index + 1))("due dispatch repetition %i", () => {
  it("loads invisible registered data and wakes exactly at its future moment", async () => {
    const f = fixture(); const running = f.mount(); await deliver();
    expect(f.recording.keptReads.get("clock")).toBe(1);
    expect(running.nextDue()).toEqual(later(1000));
    running.frame(); running.nextDue(); expect(f.recording.runs).toHaveLength(0);
    running.advanceTo(later(900)); expect(f.recording.runs).toHaveLength(0);
    running.advanceTo(later(1000)); expect(f.recording.runs.map(run => run.request.action)).toEqual(["end"]);
    running.advanceTo(later(2000)); running.advanceTo(MONDAY); running.replugged(); await deliver();
    expect(f.recording.runs).toHaveLength(1); running.stop();
  });
  it("chooses at the jump endpoint and gives dispatch that same clock", async () => {
    const seen: Date[] = []; const { late } = defineActions({ late: action<Date>(() => undefined) });
    const f = fixture(now => { seen.push(now); return late(now); }); const running = f.mount(); await deliver();
    running.advanceTo(later(5000));
    expect(seen).toEqual([later(5000)]); expect(f.recording.runs[0]?.request.context.now).toEqual(later(5000));
    expect(f.recording.runs[0]?.request.payload).toEqual(later(5000));
    expect(f.logs).toContain(`clock: what was due at ${later(1000).toISOString()}: late began late, at ${later(5000).toISOString()}`); running.stop();
  });
  it("admits a past loaded record and a read that spans its moment", async () => {
    const f = fixture(); const load = Promise.withResolvers<unknown>();
    const running = f.mount({ ...f.recording.world, load: () => load.promise });
    running.advanceTo(later(5000)); load.resolve({ at: later(1000).toISOString(), note: 0 }); await deliver();
    expect(f.recording.runs).toHaveLength(1); expect(f.recording.runs[0]?.request.context.now).toEqual(later(5000)); running.stop();
  });
  it("does not reserve input order while an external exclusive execution remains unsettled", async () => {
    const f = fixture(); const running = f.mount(); await deliver(); running.perform(f.press());
    running.advanceTo(later(1000)); expect(f.recording.runs.map(run => run.request.action)).toEqual(["press"]);
    running.perform(f.unrelated()); expect(f.recording.runs.map(run => run.request.action)).toEqual(["press", "unrelated"]);
    // Supersession aborts press, but its unsettled execution still delays due work.
    f.recording.runs[1]?.work(); await deliver(); expect(f.recording.runs).toHaveLength(2);
    running.advanceTo(later(5000)); f.recording.runs[0]?.work(); await deliver();
    expect(f.recording.runs.map(run => run.request.action)).toEqual(["press", "unrelated", "end"]); running.stop();
  });
  it("replans a blocked choice at admission rather than replaying old effects", async () => {
    const { feedback, finish } = defineActions({ feedback: action(() => undefined), finish: action(() => undefined) });
    const f = fixture(now => now.getTime() < later(3000).getTime() ? [feedback(), f.end()] : [finish(), f.end()]);
    const running = f.mount(); await deliver(); running.perform(f.press()); running.advanceTo(later(1000));
    running.advanceTo(later(5000)); f.recording.runs[0]?.work(); await deliver();
    expect(f.recording.runs.map(run => run.request.action)).toEqual(["press", "finish", "end"]); running.stop();
  });
  it("uses ordinary same-set exclusive supersession and drops only that sibling's follow-on", async () => {
    const f = fixture(() => [f.chime().whenWorked(showPage("other")), f.end()]); const running = f.mount(); await deliver();
    running.advanceTo(later(1000)); expect(f.recording.runs.map(run => run.request.action)).toEqual(["chime", "end"]);
    expect(f.recording.runs[0]?.request.context.signal.aborted).toBe(true);
    f.recording.runs[0]?.work(); f.recording.runs[1]?.work(); await deliver(); expect(running.page).toBe("home");
    expect(f.logs).toContain(`clock: what was due at ${later(1000).toISOString()}: chime was superseded by end in the same set`); running.stop();
  });
  it("waits for a whole ordinary change and observes the final restored moment", async () => {
    const f = fixture(); const { edit } = defineActions({ edit: action(() => undefined) }); const running = f.mount(); await deliver();
    running.perform(edit()); const context = f.recording.runs[0]?.request.context; if (context === undefined) throw new Error("missing edit");
    await context.write(f.clock, data => ({ ...data, at: undefined })); running.advanceTo(later(1000));
    await context.write(f.clock, data => ({ ...data, at: later(1000) }));
    expect(f.recording.runs).toHaveLength(1); f.recording.runs[0]?.work(); await deliver();
    expect(f.recording.runs.map(run => run.request.action)).toEqual(["edit", "end"]);
    expect(f.logs.some(line => line.includes("moved or removed"))).toBe(false); running.stop();
  });
  it("cancels a stale waiting plan after an external writer settles and never dispatches its cached load callback", async () => {
    const f = fixture(() => f.end()); const history = defineKeptSource({ name: "history", shape: { n: "integer" }, initial: { n: 0 } });
    const { finish } = defineActions({ finish: action(() => undefined, { expect: () => history.patch(() => ({ n: 1 })) }) });
    const f2 = fixture(() => finish()); const load = Promise.withResolvers<unknown>();
    const running = f2.mount({ ...f2.recording.world, load: source => source === history ? load.promise : f2.recording.world.load(source) }); await deliver();
    running.advanceTo(later(1000)); const { snooze } = defineActions({ snooze: action(() => undefined, { expect: () => f2.clock.patch(data => ({ ...data, at: later(4000) })) }) });
    running.perform(snooze()); f2.recording.runs[0]?.work(); await deliver(); load.resolve(undefined); await deliver();
    expect(f2.recording.runs.map(run => run.request.action)).toEqual(["snooze"]);
    expect(f2.logs.filter(line => line.includes("moved or removed"))).toHaveLength(1);
    running.advanceTo(later(4000)); expect(f2.recording.runs.map(run => run.request.action)).toEqual(["snooze", "finish"]); running.stop();
  });
  it("accepts an own-source write from a dispatched due body", async () => {
    const f = fixture(); const running = f.mount(); await deliver(); running.advanceTo(later(1000));
    let changed = false; const context = f.recording.runs[0]?.request.context; if (context === undefined) throw new Error("missing due run");
    await context.write(f.clock, data => { changed = true; return { ...data, at: undefined }; });
    expect(changed).toBe(true); expect(f.recording.saves).toHaveLength(1); running.stop();
  });
  it("processed detach cancels never-begun work and disables late load admission", async () => {
    const f = fixture(); const load = Promise.withResolvers<unknown>(); const running = f.mount({ ...f.recording.world, load: () => load.promise });
    running.handover.retire(); load.resolve(undefined); running.advanceTo(later(5000)); await deliver(); expect(f.recording.runs).toHaveLength(0); running.stop();
    const waiting = fixture(); const mounted = waiting.mount(); await deliver(); mounted.perform(waiting.press()); mounted.advanceTo(later(1000)); mounted.handover.retire();
    waiting.recording.runs[0]?.work(); await deliver(); expect(waiting.recording.runs).toHaveLength(1);
    expect(waiting.logs).toContain(`clock: what was due at ${later(1000).toISOString()} was not performed: this build detached before it began`); mounted.stop();
  });
  it("drops returned and declared continuations after processed detach", async () => {
    const f = fixture(() => f.end().whenWorked(showPage("other"))); const running = f.mount(); await deliver(); running.advanceTo(later(1000)); running.handover.retire();
    f.recording.runs[0]?.work(f.chime()); await deliver(); expect(f.recording.runs).toHaveLength(1); expect(running.page).toBe("home");
    expect(f.logs.some(line => line.includes("chime was not performed: this build detached before the continuation began"))).toBe(true); running.stop();
  });
  it("commits ordinary deferred work before checking the loaded obligation", async () => {
    const f = fixture(); const running = f.mount(f.recording.world, false); await deliver(); running.advanceTo(later(1000)); expect(f.recording.runs).toHaveLength(0);
    const { snooze } = defineActions({ snooze: action(() => undefined, { expect: () => f.clock.patch(data => ({ ...data, at: later(4000) })) }) });
    running.perform(snooze()); f.recording.runs[0]?.work(); await deliver(); running.handover.commit(); await deliver();
    expect(f.recording.runs.map(run => run.request.action)).toEqual(["snooze"]); running.advanceTo(later(4000)); expect(f.recording.runs).toHaveLength(2); running.stop();
  });
});

describe.each(Array.from({ length: 20 }, (_, index) => index + 1))("due validation repetition %i", () => {
it.each([undefined, []] as const)("consumes a valid empty plan once per mount and again after restart (%j)", async plan => {
  let plans = 0; const f = fixture(() => { plans += 1; return plan; }); f.recording.stored.set("clock", { at: MONDAY.toISOString(), note: 0 });
  for (let mount = 0; mount < 2; mount += 1) { const running = f.mount(); await deliver(); running.advanceTo(later(2000)); await deliver(); running.stop(); }
  expect(plans).toBe(2); expect(f.recording.runs).toHaveLength(0); expect(f.logs.filter(line => line.includes("selected no effects"))).toHaveLength(2);
});
it("validates the whole initial set before any page or expected data changes", async () => {
  const f = fixture(() => [showPage("other"), bad()]);
  const { bad } = defineActions({ bad: action(() => undefined, { expect: () => f.clock.patch(() => { throw new Error("bad plan"); }) }) });
  const running = f.mount(); await deliver(); running.advanceTo(later(1000)); running.advanceTo(later(2000));
  expect(running.page).toBe("home"); expect(f.recording.runs).toHaveLength(0); expect(f.recording.saves).toHaveLength(0);
  expect(f.logs.filter(line => line.includes("bad plan"))).toHaveLength(1); running.stop();
});
it("a throwing perform consumes its attempt but an invalid due description heals on new data", async () => {
  let calls = 0; const f = fixture(() => { calls += 1; throw new Error("cannot choose"); }); const running = f.mount(); await deliver(); running.advanceTo(later(1000)); running.advanceTo(later(2000));
  expect(calls).toBe(1); expect(f.logs.filter(line => line.includes("perform failed: cannot choose"))).toHaveLength(1); running.stop();
});
it("refuses invalid registration before issuing any loads, and rejects encountered omissions", () => {
  const f = fixture(); const ordinary = defineKeptSource({ name: "ordinary", shape: { n: "integer" }, initial: { n: 0 } });
  for (const sources of [[f.clock, f.clock], [f.clock, ordinary]]) expect(() => mountDeck(deckOf(sources), {  at: MONDAY, world: f.recording.world })).toThrow();
  expect(f.recording.keptReads.size).toBe(0);
  const running = mountDeck(deckOf([]), {  at: MONDAY, world: f.recording.world }); expect(() => running.read(f.clock)).toThrow("dueSources"); running.stop();
});
it("ordinary kept sources stay lazy and loaded dates snap to the beat", async () => {
  const f = fixture(); const lazy = defineKeptSource({ name: "lazy", shape: { n: "integer" }, initial: { n: 0 } });
  f.recording.stored.set("clock", { at: exact(later(1001)).toISOString(), note: 0 }); // Loaded Dates are ordinary and therefore snap.
  const running = f.mount(); await deliver(); expect(f.recording.keptReads.has(lazy.name)).toBe(false); expect(running.nextDue()).toEqual(later(1125)); running.stop();
});

});

describe.each(Array.from({ length: 20 }, (_, index) => index + 1))("due boundaries repetition %i", () => {
  it("equal-clock input dispatches at event end, and immediate final stop beats mount delivery", async () => {
    const f = fixture(); const running = f.mount(); await deliver();
    const { change } = defineActions({ change: action(() => undefined, { expect: () => f.clock.patch(data => ({ ...data, at: MONDAY })) }) });
    running.perform(change()); expect(f.recording.runs.map(run => run.request.action)).toEqual(["change"]);
    f.recording.runs[0]?.work(); await deliver(); expect(f.recording.runs.map(run => run.request.action)).toEqual(["change", "end"]); running.stop();
    const stopped = fixture(); stopped.recording.stored.set("clock", { at: MONDAY.toISOString(), note: 0 }); const mounted = stopped.mount(); mounted.stop(); await deliver(); expect(stopped.recording.runs).toHaveLength(0);
  });
  it("a waiting press counts on its group even when its expected data is another source", async () => {
    const slow = defineKeptSource({ name: "slow", shape: { n: "integer" }, initial: { n: 0 } });
    const { press, finish } = defineActions({ exclusive: true }, { press: action(() => undefined, { expect: () => slow.patch(() => ({ n: 1 })) }), finish: action(() => undefined) });
    const f = fixture(() => finish()); const load = Promise.withResolvers<unknown>();
    const running = f.mount({ ...f.recording.world, load: source => source === slow ? load.promise : f.recording.world.load(source) }); await deliver();
    running.perform(press()); running.advanceTo(later(1000)); expect(f.recording.runs).toHaveLength(0);
    const { edit } = defineActions({ edit: action(() => undefined, { expect: () => f.clock.patch(data => ({ ...data, note: 7 })) }) });
    running.perform(edit()); expect(running.read(f.clock).value).toMatchObject({ note: 7 });
    f.recording.runs[0]?.work(); await deliver(); expect(f.recording.runs.map(run => run.request.action)).toEqual(["edit"]);
    load.resolve(undefined); await deliver(); expect(f.recording.runs.map(run => run.request.action)).toEqual(["edit", "press"]);
    f.recording.runs[1]?.work(); await deliver(); expect(f.recording.runs.map(run => run.request.action)).toEqual(["edit", "press", "finish"]); running.stop();
  });
  it("a loading initial set applies no page prefix and selects fresh effects when data arrives", async () => {
    const slow = defineKeptSource({ name: "slow", shape: { n: "integer" }, initial: { n: 0 } });
    const { finish, late } = defineActions({ finish: action(() => undefined, { expect: () => slow.patch(() => ({ n: 1 })) }), late: action(() => undefined) });
    const f = fixture(now => now.getTime() < later(3000).getTime() ? [showPage("other"), finish()] : late());
    const load = Promise.withResolvers<unknown>(); const running = f.mount({ ...f.recording.world, load: source => source === slow ? load.promise : f.recording.world.load(source) }); await deliver();
    running.advanceTo(later(1000)); expect(running.page).toBe("home"); expect(f.recording.runs).toHaveLength(0);
    running.advanceTo(later(5000)); load.resolve(undefined); await deliver(); expect(running.page).toBe("home"); expect(f.recording.runs.map(run => run.request.action)).toEqual(["late"]); running.stop();
  });
  it("due follow-ons wait without holding a press or an ordinary body's write", async () => {
    const slow = defineKeptSource({ name: "slow", shape: { n: "integer" }, initial: { n: 0 } });
    const { next, press } = defineActions({ exclusive: true }, { next: action(() => undefined), press: action(() => undefined, { expect: () => slow.patch(() => ({ n: 1 })) }) });
    const f = fixture(() => f.end().whenWorked(next())); const load = Promise.withResolvers<unknown>();
    const running = f.mount({ ...f.recording.world, load: source => source === slow ? load.promise : f.recording.world.load(source) }); await deliver(); running.advanceTo(later(1000));
    running.perform(press()); f.recording.runs[0]?.work(); await deliver(); expect(f.recording.runs.map(run => run.request.action)).toEqual(["end"]);
    const { edit } = defineActions({ edit: action(() => undefined) }); running.perform(edit()); const context = f.recording.runs[1]?.request.context;
    if (context === undefined) throw new Error("missing edit"); await context.write(f.clock, data => ({ ...data, note: 9 }));
    expect(running.read(f.clock).value).toMatchObject({ note: 9 }); f.recording.runs[1]?.work(); await deliver();
    load.resolve(undefined); await deliver(); expect(f.recording.runs.map(run => run.request.action)).toEqual(["end", "edit", "press"]);
    f.recording.runs[2]?.work(); await deliver(); expect(f.recording.runs.map(run => run.request.action)).toEqual(["end", "edit", "press", "next"]); running.stop();
  });
  it("the selected initial prefix is never replayed when a continuation waits", async () => {
    let plans = 0; const slow = defineKeptSource({ name: "slow", shape: { n: "integer" }, initial: { n: 0 } });
    const { next } = defineActions({ next: action(() => undefined, { expect: () => slow.patch(() => ({ n: 1 })) }) });
    const f = fixture(() => { plans += 1; return f.end().whenWorked(next()); }); const load = Promise.withResolvers<unknown>();
    const running = f.mount({ ...f.recording.world, load: source => source === slow ? load.promise : f.recording.world.load(source) }); await deliver(); running.advanceTo(later(1000)); f.recording.runs[0]?.work(); await deliver();
    running.advanceTo(later(3000)); expect(plans).toBe(1); expect(f.recording.runs).toHaveLength(1);
    load.resolve(undefined); await deliver(); expect(f.recording.runs.map(run => run.request.action)).toEqual(["end", "next"]); expect(plans).toBe(1); running.stop();
  });
  it("a synchronous world throw is a failed due action with no same-mount retry", async () => {
    const f = fixture(); let calls = 0; const running = f.mount({ ...f.recording.world, perform: () => { calls += 1; throw new Error("dispatch failed"); } }); await deliver();
    running.advanceTo(later(1000)); await deliver(); expect(running.handover.openRuns).toBe(0); running.advanceTo(later(3000)); expect(calls).toBe(1);
    expect(f.logs).toContain("end failed: dispatch failed"); running.stop();
  });
  it("failure reports actual field restoration in memory and the failed covering save", async () => {
    const f = fixture(() => finish()); const { finish } = defineActions({ finish: action(() => undefined, { expect: () => f.clock.patch(data => ({ ...data, at: undefined, note: 1 })) }) });
    const running = f.mount(); await deliver(); running.advanceTo(later(1000)); await deliver(); f.recording.failing.save = "disk full";
    f.recording.runs[0]?.fail("offline"); await deliver(); expect(running.read(f.clock).value).toEqual({ at: later(1000), note: 0 });
    expect(f.logs).toContain(`clock: what was due at ${later(1000).toISOString()}: finish failed: offline; take-back of clock: all changed fields restored in memory`);
    expect(f.logs).toContain(`clock: what was due at ${later(1000).toISOString()}: take-back of clock was not kept: disk full`);
    running.advanceTo(later(4000)); expect(f.recording.runs).toHaveLength(1); running.stop();
  });
  it("restoring a never-begun moment remains eligible; restoring an attempted moment is suppressed", async () => {
    const f = fixture(); const { move } = defineActions({ move: action<Date>(() => undefined, { expect: at => f.clock.patch(data => ({ ...data, at })) }) });
    const running = f.mount(); await deliver(); running.perform(f.press()); running.advanceTo(later(1000));
    running.perform(move(later(4000))); f.recording.runs[1]?.work(); await deliver();
    running.perform(move(later(1000))); f.recording.runs[2]?.work(); await deliver();
    f.recording.runs[0]?.work(); await deliver(); expect(f.recording.runs.map(run => run.request.action)).toEqual(["press", "move", "move", "end"]);
    f.recording.runs[3]?.work(); await deliver(); running.perform(move(later(6000))); f.recording.runs[4]?.work(); await deliver();
    running.perform(move(later(1000))); f.recording.runs[5]?.work(); await deliver();
    expect(f.recording.runs.filter(run => run.request.action === "end")).toHaveLength(1);
    expect(f.logs.filter(line => line.includes("this moment was already attempted"))).toHaveLength(1); running.stop();
  });
  it("a distinct earlier unattempted moment is not lost to a high-water mark", async () => {
    const f = fixture(); const running = f.mount(); await deliver(); running.advanceTo(later(1000)); f.recording.runs[0]?.work(); await deliver();
    const { move } = defineActions({ move: action(() => undefined, { expect: () => f.clock.patch(data => ({ ...data, at: MONDAY })) }) });
    running.perform(move()); f.recording.runs[1]?.work(); await deliver(); expect(f.recording.runs.map(run => run.request.action)).toEqual(["end", "move", "end"]); running.stop();
  });
  it("unreadable obligation data can recover on replug and then admit late", async () => {
    const f = fixture(); f.recording.failing.read = "unreadable"; const running = f.mount(); await deliver(); running.advanceTo(later(3000)); expect(f.recording.runs).toHaveLength(0);
    expect(f.logs).toEqual(["clock: could not be read: unreadable"]); f.recording.failing.read = undefined; running.replugged(); await deliver(); expect(f.recording.runs).toHaveLength(1); running.stop();
  });
  it("nonexclusive external executions do not impose a group wait", async () => {
    const f = fixture(undefined, false); const running = f.mount(); await deliver(); running.perform(f.press()); running.advanceTo(later(1000));
    expect(f.recording.runs.map(run => run.request.action)).toEqual(["press", "end"]); expect(f.recording.runs[0]?.request.context.signal.aborted).toBe(false); running.stop();
  });
});

describe.each(Array.from({ length: 20 }, (_, index) => index + 1))("due discovery repetition %i", () => {
it.each([null, { at: "tomorrow", perform: (): Effects => undefined }, { at: new Date(NaN), perform: (): Effects => undefined }, { at: MONDAY, perform: 1 }])("invalid descriptions deduplicate and heal on later data (%j)", async invalid => {
  const { finish } = defineActions({ finish: action(() => undefined) });
  const owed = defineKeptSource({ name: "owed", shape: { valid: "boolean" }, initial: { valid: false }, due: (data): DueWork | undefined => data.valid ? { at: MONDAY, perform: () => finish() } : invalid as unknown as DueWork });
  const recording = recordingWorld(); const logs: string[] = []; const running = mountDeck(deckOf([owed]), {  at: MONDAY, world: recording.world, log: line => { logs.push(line); } }); await deliver();
  running.advanceTo(later(1000)); running.frame(); expect(logs.filter(line => line.includes("could not be worked out"))).toHaveLength(1);
  const { heal } = defineActions({ heal: action(() => undefined, { expect: () => owed.patch(() => ({ valid: true })) }) }); running.perform(heal()); recording.runs[0]?.work(); await deliver();
  expect(recording.runs.map(run => run.request.action)).toEqual(["heal", "finish"]); running.stop();
});
it("preserves a description's receiver and respects exact dates", async () => {
  const f = fixture(); const receivers: unknown[] = []; const description = { at: exact(later(1001)), perform(this: unknown) { receivers.push(this); return f.end(); } };
  const owed = defineKeptSource({ name: "owed", shape: { n: "integer" }, initial: { n: 0 }, due: () => description });
  const running = mountDeck(deckOf([owed]), {  at: MONDAY, world: f.recording.world }); await deliver(); expect(running.nextDue()).toEqual(later(1001)); running.advanceTo(later(1001)); expect(receivers[0]).toBe(description); running.stop();
});
it("refuses non-kept and duplicate-name registrations before loads", () => {
  const f = fixture(); const duplicate = defineKeptSource({ name: "clock", shape: { n: "integer" }, initial: { n: 0 }, due: () => undefined });
  const polled = defineSource({ name: "polled", shape: { n: "integer" }, fetch: () => Promise.resolve({ n: 0 }) });
  expect(() => mountDeck(deckOf([f.clock, duplicate]), {  at: MONDAY, world: f.recording.world })).toThrow();
  expect(() => mountDeck(deckOf([polled as KeptSource<unknown>]), {  at: MONDAY, world: f.recording.world })).toThrow(); expect(f.recording.keptReads.size).toBe(0);
});
it("rejects omitted due sources through conditional control reads and expected changes before data is changed", async () => {
  const f = fixture(); const flag = defineKeptSource({ name: "flag", shape: { on: "boolean" }, initial: { on: false } });
  const { reveal } = defineActions({ reveal: action(() => undefined, { expect: () => flag.patch(() => ({ on: true })) }) });
  const control = key({ read: view => view.data(flag).value?.on === true ? view.data(f.clock).value : undefined, show: () => label("clock") });
  const definition = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [at(0, 0, control)])] });
  const running = mountDeck(definition, {  at: MONDAY, world: f.recording.world, log: () => undefined }); await deliver();
  running.perform(reveal()); expect(() => running.key(0, 0)).toThrow("dueSources"); running.stop();
  const bare = mountDeck(deckOf([]), {  at: MONDAY, world: f.recording.world }); const { change } = defineActions({ change: action(() => undefined, { expect: () => f.clock.patch(data => ({ ...data, note: 1 })) }) });
  expect(() => { bare.perform([showPage("other"), change()]); }).toThrow("dueSources"); expect(bare.page).toBe("home"); bare.stop();
});

});

describe.each(Array.from({ length: 20 }, (_, index) => index + 1))("due recovery repetition %i", () => {
  it.each(["replay", "busy", "empty", "future", "throw"] as const)("completes the loaded due check before a rollback baseline (%s)", async outcome => {
    const focus = defineKeptSource({ name: "focus", shape: { at: "date", done: "boolean" }, initial: { at: later(1000), done: false }, due: (data): DueWork | undefined => data.done ? undefined : { at: outcome === "future" ? later(10000) : data.at, perform: () => {
      if (outcome === "empty") return undefined;
      if (outcome === "throw") throw new Error("no plan");
      return finish();
    } } });
    const { finish, press } = defineActions({ exclusive: true }, { finish: action(() => undefined, { expect: () => focus.patch(data => ({ ...data, done: true })) }), press: action(() => undefined) });
    const { mark } = defineActions({ mark: action<string>(() => undefined) });
    const read = (view: View) => { const data = view.data(focus).value; return data === undefined ? undefined : data.done ? "idle" : "focusing"; };
    const definition = (name: string) => defineDeck({ device: STREAM_DECK_PLUS_XL, dueSources: [focus], pages: [page("home", [])], reactions: [reaction({ name: "mode", read, enter: item => mark(`${name}:${item}`) })] });
    const oldWorld = recordingWorld(); const old = mountDeck(definition("old"), {  at: MONDAY, world: oldWorld.world, log: () => undefined }); await deliver();
    oldWorld.failing.save = "disk full"; old.advanceTo(later(1000));
    // Use explicit input when the selected due policy deliberately does no ending.
    if (outcome !== "replay") old.perform(finish());
    for (const run of oldWorld.runs) run.work(); await deliver();
    const load = Promise.withResolvers<unknown>(); const nextWorld = recordingWorld(); const logs: string[] = [];
    const candidate = mountDeck(definition("new"), {  at: later(2000), committed: false, world: { ...nextWorld.world, load: () => load.promise }, log: line => { logs.push(line); } });
    candidate.handover.commit(old.handover.retire()); candidate.handover.receiveKeptReceipt(old.handover.retirement.receipt);
    if (outcome === "busy") candidate.perform(press());
    load.resolve(undefined); await deliver();
    expect(logs.filter(line => line === "the reaction mode: starting fresh on push: its kept data went back to an older saved revision")).toHaveLength(1);
    expect(nextWorld.runs.filter(run => run.request.action === "mark")).toHaveLength(0);
    expect(nextWorld.runs.filter(run => run.request.action === "finish")).toHaveLength(outcome === "replay" ? 1 : 0);
    old.stop(); candidate.stop();
  });
  it("waits for every older boundary and applies immediate replay before a multi-source baseline", async () => {
    const dnd = defineKeptSource({ name: "dnd", shape: { on: "boolean" }, initial: { on: true } });
    const focus = defineKeptSource({ name: "focus", shape: { at: "date", done: "boolean" }, initial: { at: later(1000), done: false }, due: (data): DueWork | undefined => data.done ? undefined : { at: data.at, perform: () => finish() } });
    const { finish, off, mark } = defineActions({ finish: action(() => undefined, { expect: () => focus.patch(data => ({ ...data, done: true })) }), off: action(() => undefined, { expect: () => dnd.patch(() => ({ on: false })) }), mark: action<string>(() => undefined) });
    const read = (view: View) => { const data = view.data(focus).value; const on = view.data(dnd).value?.on; return data === undefined || on === undefined ? undefined : data.done ? "idle" : "focusing"; };
    const definition = (name: string) => defineDeck({ device: STREAM_DECK_PLUS_XL, dueSources: [focus], pages: [page("home", [])], reactions: [reaction({ name: "mode", read, enter: item => mark(`${name}:${item}`) })] });
    const oldWorld = recordingWorld(); const old = mountDeck(definition("old"), {  at: MONDAY, world: oldWorld.world, log: () => undefined }); await deliver(); oldWorld.failing.save = "disk full";
    old.perform(off()); old.advanceTo(later(1000)); for (const run of oldWorld.runs) run.work(); await deliver();
    const focusLoad = Promise.withResolvers<unknown>(); const dndLoad = Promise.withResolvers<unknown>(); const nextWorld = recordingWorld(); const logs: string[] = [];
    const candidate = mountDeck(definition("new"), {  at: later(2000), committed: false, world: { ...nextWorld.world, load: source => source === focus ? focusLoad.promise : dndLoad.promise }, log: line => { logs.push(line); } });
    candidate.handover.commit(old.handover.retire()); candidate.handover.receiveKeptReceipt(old.handover.retirement.receipt);
    dndLoad.resolve(undefined); await deliver(); expect(logs.filter(line => line.includes("starting fresh"))).toHaveLength(0);
    focusLoad.resolve(undefined); await deliver(); expect(nextWorld.runs.map(run => run.request.action)).toEqual(["finish"]);
    expect(logs.filter(line => line.includes("went back to an older saved revision"))).toHaveLength(1); old.stop(); candidate.stop();
  });
});

describe.each(Array.from({ length: 20 }, (_, index) => index + 1))("due delivery repetition %i", () => {
  it("aborting a due run releases its pending read without resolving the shared load", async () => {
    const f = fixture(); const slow = defineKeptSource({ name: "slow", shape: { n: "integer" }, initial: { n: 0 } }); const load = Promise.withResolvers<unknown>();
    const running = f.mount({ ...f.recording.world, load: source => source === slow ? load.promise : f.recording.world.load(source) }); await deliver(); running.advanceTo(later(1000));
    const context = f.recording.runs[0]?.request.context; if (context === undefined) throw new Error("missing due run"); let rejected = false;
    const reading = context.read(slow).catch(() => { rejected = true; }); running.perform(f.press()); await deliver(); expect(rejected).toBe(true); await reading;
    expect(f.recording.runs.map(run => run.request.action)).toEqual(["end", "press"]); running.stop();
  });
  it("dispatches in the same turn as expected data even while its save remains pending", async () => {
    const f = fixture(() => finish()); const { finish } = defineActions({ finish: action(() => undefined, { expect: () => f.clock.patch(data => ({ ...data, note: 1 })) }) });
    const save = Promise.withResolvers<undefined>(); const running = f.mount({ ...f.recording.world, keep: () => save.promise }); await deliver(); running.advanceTo(later(1000));
    expect(f.recording.runs.map(run => run.request.action)).toEqual(["finish"]); expect(running.read(f.clock).value).toMatchObject({ note: 1 }); expect(running.handover.retirement.saving).toBe(true);
    save.resolve(undefined); await deliver(); running.stop();
  });
  it("contains throwing due diagnostics and fallback while other sources and ordinary input progress", async () => {
    const f = fixture(); const fallback = vi.spyOn(console, "error").mockImplementation(() => { throw new Error("fallback failed"); }); const lines: string[] = [];
    try {
      const other = defineKeptSource({ name: "other", shape: { at: "date" }, initial: { at: MONDAY }, due: (data): DueWork => ({ at: data.at, perform: () => f.chime() }) });
      const running = mountDeck(deckOf([f.clock, other]), {  at: MONDAY, world: f.recording.world, log: line => { lines.push(line); throw new Error("logger failed"); } }); await deliver();
      f.recording.runs[0]?.work(); await deliver(); running.perform(f.press()); running.advanceTo(later(1000));
      f.recording.runs.at(-1)?.work(); await deliver(); expect(f.recording.runs.some(run => run.request.action === "end")).toBe(true);
      expect(fallback.mock.calls.some(call => typeof call[0] === "string" && call[0].includes("due work reporting failed: logger failed"))).toBe(true);
      expect(lines.some(line => line.includes("waiting"))).toBe(true); running.stop();
    } finally { fallback.mockRestore(); }
  });
  it("loads closed-content, hidden-page, dial, strip and invisible due sources without opening content", async () => {
    const { finish } = defineActions({ finish: action<string>(() => undefined) });
    const sources = ["closed", "hidden", "dialTimer", "stripTimer", "invisible"].map(name => defineKeptSource({ name, shape: { at: "date" }, initial: { at: MONDAY }, due: (data): DueWork => ({ at: data.at, perform: () => finish(name) }) }));
    const [closed, hidden, dialTimer, stripTimer] = sources; if (closed === undefined || hidden === undefined || dialTimer === undefined || stripTimer === undefined) throw new Error("missing source");
    let opened = 0; const closedContent = container({ area: { rows: 1, columns: 1 }, shows: () => undefined, content: () => { opened += 1; return [key({ read: view => view.data(closed), show: () => null })]; } });
    const recording = recordingWorld(); const running = mountDeck(defineDeck({ device: STREAM_DECK_PLUS_XL, dueSources: sources,
      pages: [page("home", [at(0, 0, closedContent)]), page("hidden", [at(0, 0, key({ read: view => view.data(hidden), show: () => null }))])],
      dials: { 1: dial({ read: view => view.data(dialTimer), show: () => null }) }, strip: stripLayer({ read: view => view.data(stripTimer), show: () => null }),
    }), {  at: MONDAY, world: recording.world }); await deliver();
    expect(opened).toBe(0); expect([...recording.keptReads.keys()]).toEqual(sources.map(source => source.name));
    expect(recording.runs.map(run => run.request.payload)).toEqual(sources.map(source => source.name)); running.stop();
  });
});

it("logs the same shape refusal for the due piece and each dropped continuation in order", async () => {
  const f = fixture(() => f.end().whenWorked(showPage("other")));
  const { invalid } = defineActions({ invalid: action(() => undefined, { expect: () => f.clock.patch(() => ({ note: 1.5 })) }) });
  const running = f.mount();
  try {
    await deliver();
    running.advanceTo(later(1000));
    f.recording.runs[0]?.work(invalid());
    await deliver();

    const due = `clock: what was due at ${later(1000).toISOString()}`;
    const refusal = "its effects were refused: clock: a write outside its shape was refused: $.note: expected an integer, got 1.5";
    expect(f.logs.filter(line => line.includes("was not performed"))).toEqual([
      `${due} was not performed: ${refusal}`,
      `${due}: invalid was not performed: ${refusal}`,
      `${due}: showing other was not performed: ${refusal}`,
    ]);
    expect(f.recording.runs.map(run => run.request.action)).toEqual(["end"]);
    expect(running.page).toBe("home");
  } finally { running.stop(); }
});

describe.each(Array.from({ length: 20 }, (_, index) => index + 1))("due terminal parts repetition %i", () => {
  it("reports each refused continuation once and cancels its later declared part", async () => {
    const f = fixture(() => f.end().whenWorked(showPage("other"))); const running = f.mount(); await deliver(); running.advanceTo(later(1000));
    const { refused } = defineActions({ refused: action(() => undefined, { expect: () => { throw new Error("refused continuation"); } }) });
    f.recording.runs[0]?.work(refused()); await deliver(); expect(running.page).toBe("home"); expect(f.recording.runs).toHaveLength(1);
    expect(f.logs.filter(line => line.includes(": refused was not performed:"))).toHaveLength(1); expect(f.logs.filter(line => line.includes("showing other was not performed"))).toHaveLength(1); running.stop();
  });
  it("sibling abort rejection drops its known follow-on without failing the successor", async () => {
    const f = fixture(() => [f.chime().whenWorked(showPage("other")), f.end()]); const running = f.mount(); await deliver(); running.advanceTo(later(1000));
    f.recording.runs[0]?.fail("aborted"); f.recording.runs[1]?.work(); await deliver(); expect(running.page).toBe("home");
    expect(f.logs.filter(line => line.includes("showing other was not performed"))).toHaveLength(1);
    expect(f.logs.some(line => line.includes("chime failed"))).toBe(false); running.stop();
  });
  it("a waiting plan does not permanently claim its action names", async () => {
    const slow = defineKeptSource({ name: "slow", shape: { n: "integer" }, initial: { n: 0 } });
    const first = defineActions({ named: action(() => undefined, { expect: () => slow.patch(() => ({ n: 1 })) }) });
    const replacement = defineActions({ named: action(() => undefined) }); const f = fixture(() => first.named()); const load = Promise.withResolvers<unknown>();
    const running = f.mount({ ...f.recording.world, load: source => source === slow ? load.promise : f.recording.world.load(source) }); await deliver(); running.advanceTo(later(1000));
    expect(() => { running.perform(replacement.named()); }).not.toThrow(); load.resolve(undefined); await deliver(); expect(f.recording.runs).toHaveLength(1);
    expect(f.logs.some(line => line.includes("its effects were refused"))).toBe(true); running.stop();
  });
  it("late delivery after final stop produces cleanup only, with no new due outcomes", async () => {
    const f = fixture(() => f.end().whenWorked(showPage("other"))); const running = f.mount(); await deliver(); running.advanceTo(later(1000)); running.stop();
    const before = [...f.logs]; f.recording.runs[0]?.work(f.chime()); await deliver(); expect(f.logs).toEqual(before); expect(f.recording.runs).toHaveLength(1);
    expect(before).toContain(`clock: what was due at ${later(1000).toISOString()}: end was interrupted after dispatch because the deck stopped; completion is unknown`);
  });
});

describe.each(Array.from({ length: 20 }, (_, index) => index + 1))("due ordering repetition %i", () => {
  it("ordinary reactions caused by one due set precede another piece's admission", async () => {
    const flag = defineKeptSource({ name: "flag", shape: { on: "boolean" }, initial: { on: false } });
    const first = defineKeptSource({ name: "first", shape: { at: "date" }, initial: { at: later(1000) }, due: (data): DueWork => ({ at: data.at, perform: () => signal() }) });
    const second = defineKeptSource({ name: "second", shape: { at: "date" }, initial: { at: later(1000) }, due: (data): DueWork => ({ at: data.at, perform: () => finish() }) });
    const { signal, finish, snooze } = defineActions({ signal: action(() => undefined, { expect: () => flag.patch(() => ({ on: true })) }), finish: action(() => undefined), snooze: action(() => undefined, { expect: () => second.patch(() => ({ at: later(4000) })) }) });
    const recording = recordingWorld(); const running = mountDeck(defineDeck({ device: STREAM_DECK_PLUS_XL, dueSources: [first, second], pages: [page("home", [])], reactions: [reaction({ read: view => view.data(flag).value?.on === true ? "on" : undefined, enter: () => snooze() })] }), {  at: MONDAY, world: recording.world });
    await deliver(); running.advanceTo(later(1000)); expect(recording.runs.map(run => run.request.action)).toEqual(["signal", "snooze"]); running.stop();
  });
  it("failure settlement reports still-owed data once without retrying", async () => {
    const f = fixture(); const running = f.mount(); await deliver(); running.advanceTo(later(1000)); f.recording.runs[0]?.fail("offline"); await deliver(); running.advanceTo(later(5000));
    expect(f.logs.filter(line => line.includes("is still due after its actions settled"))).toHaveLength(1); expect(f.recording.runs).toHaveLength(1); running.stop();
  });
});

it("an ordinary write during due admission defers reaction reads until the operation ends", async () => {
  const flag = defineKeptSource({ name: "flag", shape: { on: "boolean" }, initial: { on: false } });
  const clock = defineKeptSource({ name: "clock", shape: { at: "date" }, initial: { at: later(1000) }, due: data => ({ at: data.at, perform: () => due() }) });
  const { due, ordinary } = defineActions({ due: action(() => undefined), ordinary: action(() => undefined) });
  const recording = recordingWorld();
  let inside = false;
  let reentered = false;
  let sawChange = false;
  const world: World = { ...recording.world, perform: request => {
    const execution = recording.world.perform(request);
    if (request.action === "due") {
      const earlier = recording.runs.find(run => run.request.action === "ordinary");
      if (earlier === undefined) throw new Error("Missing ordinary run");
      inside = true;
      void earlier.request.context.write(flag, () => ({ on: true }));
      inside = false;
    }
    return execution;
  } };
  const running = mountDeck(defineDeck({ device: STREAM_DECK_PLUS_XL, dueSources: [clock], pages: [page("home", [])], reactions: [reaction({
    read: view => { if (inside) reentered = true; if (view.data(flag).value?.on === true) sawChange = true; return undefined; },
    enter: () => [],
  })] }), {  at: MONDAY, world });
  await deliver(); running.perform(ordinary()); running.advanceTo(later(1000)); await deliver();
  expect(reentered).toBe(false);
  expect(sawChange).toBe(true);
  running.stop();
});

it("an ordinary write during due-write release defers reaction reads until the due pass ends", async () => {
  const flag = defineKeptSource({ name: "flag", shape: { on: "boolean" }, initial: { on: false } });
  const trigger = defineKeptSource({ name: "trigger", shape: { n: "integer" }, initial: { n: 0 } });
  const { due, ordinary } = defineActions({ due: action(() => undefined), ordinary: action(() => undefined) });
  const recording = recordingWorld(); let inside = false; let reentered = false; let sawChange = false;
  const clock = defineKeptSource({ name: "clock", shape: { at: "date" }, initial: { at: later(1000) }, due: data => ({ at: data.at, perform: () => due() }) });
  // A storage host can synchronously invoke a still-open ordinary run while a due save starts.
  const world: World = { ...recording.world,
    perform: request => { const execution = recording.world.perform(request); if (request.action === "due") void request.context.write(trigger, () => ({ n: 1 })); return execution; },
    keep: (source, data) => {
      if (source === trigger) {
        const earlier = recording.runs.find(run => run.request.action === "ordinary");
        if (earlier === undefined) throw new Error("Missing ordinary run");
        inside = true; void earlier.request.context.write(flag, () => ({ on: true })); inside = false;
      }
      return recording.world.keep(source, data);
    },
  };
  const running = mountDeck(defineDeck({ device: STREAM_DECK_PLUS_XL, dueSources: [clock], pages: [page("home", [])], reactions: [reaction({
    read: view => { if (inside) reentered = true; if (view.data(flag).value?.on === true) sawChange = true; return undefined; },
    enter: () => [],
  })] }), {  at: MONDAY, world });
  running.read(trigger); await deliver(); running.perform(ordinary()); running.advanceTo(later(1000)); await deliver();
  expect(reentered).toBe(false); expect(sawChange).toBe(true); running.stop();
});

it("due writes released in one pass are all applied before reactions read", async () => {
  const flag = defineKeptSource({ name: "flag", shape: { count: "integer" }, initial: { count: 0 } });
  const { first, second } = defineActions({ first: action(() => undefined), second: action(() => undefined) });
  const source = (name: string, perform: () => Effects) => defineKeptSource({ name, shape: { at: "date" }, initial: { at: later(1000) }, due: data => ({ at: data.at, perform }) });
  const recording = recordingWorld(); const seen: number[] = [];
  const world: World = { ...recording.world, perform: request => {
    const execution = recording.world.perform(request);
    void request.context.write(flag, data => ({ count: data.count + 1 }));
    return execution;
  } };
  const running = mountDeck(defineDeck({ device: STREAM_DECK_PLUS_XL, dueSources: [source("a", () => first()), source("b", () => second())], pages: [page("home", [])], reactions: [reaction({
    read: view => { const count = view.data(flag).value?.count; if (count !== undefined) seen.push(count); return undefined; },
    enter: () => [],
  })] }), {  at: MONDAY, world });
  await deliver(); seen.length = 0; running.advanceTo(later(1000)); await deliver();
  expect(seen).toContain(2);
  expect(seen).not.toContain(1);
  running.stop();
});

describe.each(Array.from({ length: 20 }, (_, index) => index + 1))("due persistence repetition %i", () => {
  it.each([false, true])("attributes the covering rollback save when coalesced behind an older save (stop: %s)", async stop => {
    const f = fixture(() => finish()); const { finish } = defineActions({ finish: action(() => undefined, { expect: () => f.clock.patch(data => ({ ...data, at: undefined })) }) });
    const saves: ReturnType<typeof Promise.withResolvers<undefined>>[] = []; const running = f.mount({ ...f.recording.world, keep: () => { const save = Promise.withResolvers<undefined>(); saves.push(save); return save.promise; } });
    await deliver(); running.advanceTo(later(1000)); f.recording.runs[0]?.fail("offline"); await deliver(); expect(saves).toHaveLength(1);
    if (stop) {
      running.stop();
      expect(f.logs).toContain(`clock: what was due at ${later(1000).toISOString()}: take-back of clock was not kept: the deck stopped before its queued save`);
      const before = [...f.logs]; saves[0]?.resolve(undefined); await deliver(); expect(f.logs).toEqual(before);
    } else {
      saves[0]?.resolve(undefined); await deliver(); expect(saves).toHaveLength(2); saves[1]?.reject(new Error("disk full")); await deliver();
      expect(f.logs.filter(line => line.includes("take-back of clock was not kept: disk full"))).toHaveLength(1); running.stop();
    }
  });
  it("logs each reappearance of an attempted moment once", async () => {
    const f = fixture(); const { move } = defineActions({ move: action<Date>(() => undefined, { expect: at => f.clock.patch(data => ({ ...data, at })) }) }); const running = f.mount(); await deliver();
    running.advanceTo(later(1000)); f.recording.runs[0]?.work(); await deliver();
    for (let repeat = 0; repeat < 2; repeat += 1) {
      running.perform(move(later(4000))); f.recording.runs.at(-1)?.work(); await deliver();
      running.perform(move(later(1000))); f.recording.runs.at(-1)?.work(); await deliver(); running.advanceTo(later(2000));
    }
    expect(f.logs.filter(line => line.includes("this moment was already attempted"))).toHaveLength(2); expect(f.recording.runs.filter(run => run.request.action === "end")).toHaveLength(1); running.stop();
  });
  it.each([1, 9])("reports the observed equal-field take-back without a stronger ownership guarantee (later value: %i)", async note => {
    const f = fixture(() => finish()); const { finish, edit } = defineActions({ finish: action(() => undefined, { expect: () => f.clock.patch(data => ({ ...data, at: undefined, note: 1 })) }), edit: action(() => undefined) });
    const running = f.mount(); await deliver(); running.advanceTo(later(1000)); running.perform(edit()); const context = f.recording.runs[1]?.request.context; if (context === undefined) throw new Error("missing edit");
    await context.write(f.clock, data => ({ ...data, note })); f.recording.runs[1]?.work(); await deliver(); f.recording.runs[0]?.fail("offline"); await deliver();
    expect(running.read(f.clock).value).toEqual({ at: later(1000), note: note === 1 ? 0 : 9 });
    expect(f.logs.some(line => line.includes(`${note === 1 ? "all" : "some"} changed fields restored in memory`))).toBe(true); running.stop();
  });
  it("derives its next moment after settlement and admits a moment that elapsed behind its body once, late", async () => {
    const f = fixture(now => next(now)); const { next } = defineActions({ next: action<Date>(() => undefined, { expect: now => f.clock.patch(data => ({ ...data, at: new Date(now.getTime() + 1000) })) }) });
    const running = f.mount(); await deliver(); running.advanceTo(later(1000)); running.advanceTo(later(5000)); f.recording.runs[0]?.work(); await deliver();
    expect(f.recording.runs).toHaveLength(2); expect(f.logs).toContain(`clock: what was due at ${later(2000).toISOString()}: next began late, at ${later(5000).toISOString()}`);
    // The late run derives its next moment from its own now, which is still in the future.
    f.recording.runs[1]?.work(); await deliver(); expect(running.nextDue()).toEqual(later(6000));
    running.advanceTo(later(6000)); expect(f.recording.runs).toHaveLength(3);
    expect(f.logs.some(line => line.includes("was not performed"))).toBe(false); running.stop();
  });
});

describe.each(Array.from({ length: 20 }, (_, index) => index + 1))("due recovery permissions repetition %i", () => {
  it.each([false, true])("holds the carried point through a failed due read and its later permitted first check (shape reset: %s)", async reset => {
    const makeSource = (integer: boolean) => defineKeptSource({ name: "focus", shape: { at: "date", done: "boolean", note: integer ? "integer" : "number" }, initial: { at: later(1000), done: false, note: integer ? 0 : 0.5 }, due: (data): DueWork | undefined => data.done ? undefined : { at: data.at, perform: () => finish() } });
    let source = makeSource(false);
    const { finish, mark } = defineActions({ finish: action(() => undefined, { expect: () => source.patch(data => ({ ...data, done: true })) }), mark: action<string>(() => undefined) });
    const read = (view: View) => { const data = view.data(source).value; return data === undefined ? undefined : data.done ? "idle" : "focusing"; };
    const definition = (name: string) => defineDeck({ device: STREAM_DECK_PLUS_XL, dueSources: [source], pages: [page("home", [])], reactions: [reaction({ name: "mode", read, enter: item => mark(`${name}:${item}`) })] });
    const oldWorld = recordingWorld(); oldWorld.stored.set("focus", { at: later(1000).toISOString(), done: false, note: 0.5 });
    const old = mountDeck(definition("old"), {  at: MONDAY, world: oldWorld.world, log: () => undefined }); await deliver(); oldWorld.failing.save = "disk full"; old.perform(finish()); for (const run of oldWorld.runs) run.work(); await deliver();
    const history = old.handover.retire(); const receipt = old.handover.retirement.receipt;
    if (reset) source = makeSource(true);
    const nextWorld = recordingWorld(); const logs: string[] = []; let allowed = false; let reads = 0;
    const candidate = mountDeck(definition("new"), {  at: later(2000), committed: false, world: { ...nextWorld.world,
      load: () => { reads += 1; return allowed ? Promise.resolve(oldWorld.stored.get("focus")) : Promise.reject(new Error("read unavailable")); }, canRetryLoad: () => allowed,
    }, log: line => { logs.push(line); } });
    candidate.handover.commit(history); candidate.handover.receiveKeptReceipt(receipt); await deliver(); candidate.advanceTo(later(4000)); candidate.replugged(); await deliver();
    expect(reads).toBe(1); expect(nextWorld.runs).toHaveLength(0); expect(logs.filter(line => line.includes("starting fresh"))).toHaveLength(0);
    allowed = true; candidate.replugged(); await deliver(); expect(reads).toBe(2); expect(nextWorld.runs.map(run => run.request.action)).toEqual(["finish"]);
    expect(logs.filter(line => line === `the reaction mode: starting fresh on push: ${reset ? "its kept data was reset for a changed shape" : "its kept data went back to an older saved revision"}`)).toHaveLength(1);
    old.stop(); candidate.stop();
  });
});

describe.each(Array.from({ length: 20 }, (_, index) => index + 1))("due cancellation reason repetition %i", () => {
  it.each(["supersession", "sibling failure"] as const)("aborts remaining open bodies when a moved moment follows %s", async cancellation => {
    const { first, replace } = defineActions({ exclusive: true }, { first: action(() => undefined), replace: action(() => undefined) });
    const { second } = defineActions({ second: action(() => undefined) });
    const f = fixture(() => [first(), second()]);
    const { move } = defineActions({ move: action(() => undefined, { expect: () => f.clock.patch(data => ({ ...data, at: later(4000) })) }) });
    const running = f.mount(); await deliver(); running.advanceTo(later(1000));
    const remaining = f.recording.runs.find(run => run.request.action === "second");
    if (remaining === undefined) throw new Error("missing second run");
    const firstRun = f.recording.runs.find(run => run.request.action === "first");
    if (firstRun === undefined) throw new Error("missing first run");
    if (cancellation === "supersession") running.perform(replace());
    else firstRun.fail("failed");
    await deliver();
    const reason = cancellation === "supersession" ? "first was superseded by another run of its group." : "the remaining work was cancelled after first's failure";
    expect(f.logs).toContain(`clock: what was due at ${later(1000).toISOString()} was not performed: ${reason}`);
    expect(remaining.request.context.signal.aborted).toBe(false);
    running.perform(move()); f.recording.runs.find(run => run.request.action === "move")?.work(); await deliver();
    expect(remaining.request.context.signal.aborted).toBe(true); running.stop();
  });
  it("aborts a stale dispatched piece with its actual cancellation reason", async () => {
    const f = fixture(); const running = f.mount(); await deliver(); running.advanceTo(later(1000));
    const { move } = defineActions({ move: action(() => undefined, { expect: () => f.clock.patch(data => ({ ...data, at: later(4000) })) }) });
    running.perform(move()); f.recording.runs[1]?.work(); await deliver();
    const signal = f.recording.runs[0]?.request.context.signal;
    expect(signal?.aborted).toBe(true); expect(signal?.reason).toEqual(new Error("a complete external change moved or removed its moment")); running.stop();
  });
});
