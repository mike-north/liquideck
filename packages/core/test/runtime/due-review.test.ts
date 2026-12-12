/** Admission, recovery and lifecycle proofs for obligations that wait on ordinary work. */
import { describe, expect, it } from "vitest";
import { action, defineActions, defineDeck, defineKeptSource, mountDeck, page, reaction, showPage, STREAM_DECK_PLUS_XL, type DueWork, type Effects, type KeptSource, type View, type World } from "../../src/index.js";
import { MONDAY, later, recordingWorld } from "./helpers.js";

/** Deliver the controlled world's promise outcomes without moving wall time. */
async function deliver(): Promise<void> { for (let turn = 0; turn < 30; turn += 1) await Promise.resolve(); }
/** An obligation can be exercised without any control reading its source. */
const deckOf = (sources: readonly KeptSource<unknown>[]) => defineDeck({ device: STREAM_DECK_PLUS_XL, dueSources: sources, pages: [page("home", []), page("other", [])] });
/** One optional moment, allowing an ending to consume its own record. */
const timer = (name: string, at: Date, perform: (now: Date) => Effects) => defineKeptSource({ name, shape: { "at?": "date" }, initial: { at }, due: (data): DueWork | undefined => data.at === undefined ? undefined : { at: data.at, perform } });

/** A saved result and owed moment let a later piece deliver an expected change. */
function owedResultDeck() {
  const lights = timer("lights", later(2000), () => restore());
  const focus = defineKeptSource({
    name: "focus", shape: { "at?": "date", "owedAt?": "date", "result?": "date" }, initial: { at: later(1000) },
    due: (data): DueWork | undefined => {
      const { at, owedAt, result } = data;
      if (owedAt !== undefined && result !== undefined) return { at: owedAt, perform: () => deliverResult(result) };
      return at === undefined ? undefined : { at, perform: () => begin() };
    },
  });
  const { begin, deliverResult, restore } = defineActions({
    begin: action(() => undefined),
    deliverResult: action<Date>(() => undefined, { expect: result => [focus.patch(data => ({ ...data, owedAt: undefined })), lights.patch(() => ({ at: result }))] }),
    restore: action(() => undefined, { expect: () => lights.patch(data => data) }),
  });
  return { focus, lights, deck: deckOf([focus, lights]) };
}

// Each proof repeats the same clock boundaries with independently owned sources and actions.
describe.each(Array.from({ length: 20 }, (_, index) => index + 1))("due review repetition %i", () => {
  it.each(["initial", "returned", "declared"] as const)("admits an expected change to another obligation as an external change of its piece (%s)", async stage => {
    const lights = timer("lights", later(9000), () => restore());
    const focus = timer("focus", later(1000), () => stage === "initial" ? [showPage("other"), finish()] : stage === "declared" ? begin().whenWorked([showPage("other"), finish()]) : begin());
    const { begin, finish, restore } = defineActions({ begin: action(() => undefined), finish: action(() => undefined, { expect: () => lights.patch(() => ({ at: undefined })) }), restore: action(() => undefined) });
    const recording = recordingWorld(); const logs: string[] = [];
    const running = mountDeck(deckOf([focus, lights]), {  at: MONDAY, world: recording.world, log: line => { logs.push(line); } }); await deliver(); running.advanceTo(later(1000));
    if (stage !== "initial") { recording.runs[0]?.work(stage === "returned" ? [showPage("other"), finish()] : undefined); await deliver(); }
    expect(recording.runs.map(run => run.request.action)).toEqual(stage === "initial" ? ["finish"] : ["begin", "finish"]);
    expect(running.page).toBe("other"); expect(running.read(lights).value).toEqual({}); expect(recording.saves.map(save => save.source)).toEqual(["lights"]);
    expect(logs.some(line => line.includes("another listed due source") || line.includes("was refused"))).toBe(false);
    // The lights piece is compared once focus's whole operation settles, not at the expected change.
    expect(logs.some(line => line.includes("moved or removed"))).toBe(false);
    recording.runs.at(-1)?.work(); await deliver();
    expect(logs.filter(line => line === `lights: what was due at ${later(9000).toISOString()} was not performed: a complete external change moved or removed its moment`)).toHaveLength(1);
    running.advanceTo(later(10000)); expect(recording.runs.some(run => run.request.action === "restore")).toBe(false); running.stop();
  });

  it("carries a body result into a follow-on expectation for another listed source", async () => {
    const lights = timer("lights", later(2000), () => restore());
    const focus = defineKeptSource({ name: "focus", shape: { "at?": "date", "result?": "date" }, initial: { at: later(1000) }, due: (data): DueWork | undefined => data.at === undefined ? undefined : { at: data.at, perform: () => begin() } });
    const { begin, finish, restore } = defineActions({ begin: action(() => undefined), finish: action<Date>(() => undefined, { expect: at => lights.patch(() => ({ at })) }), restore: action(() => undefined, { expect: () => lights.patch(data => data) }) });
    const recording = recordingWorld(); const logs: string[] = [];
    const running = mountDeck(deckOf([focus, lights]), {  at: MONDAY, world: recording.world, log: line => { logs.push(line); } }); await deliver();
    running.advanceTo(later(1000)); await deliver();
    const result = later(12000);
    await recording.runs[0]?.request.context.write(focus, () => ({ at: undefined, result }));
    running.advanceTo(later(2000)); await deliver();
    // The completed body supplies its result as the follow-on payload.
    recording.runs[0]?.work(finish(result)); await deliver();
    expect(recording.runs.map(run => run.request.action)).toEqual(["begin", "restore"]);
    expect(running.read(focus).value).toEqual({ result });
    expect(running.read(lights).value).toEqual({ at: later(2000) });
    recording.runs[1]?.work(); await deliver();
    expect(recording.runs.map(run => run.request.action)).toEqual(["begin", "restore", "finish"]);
    expect(running.read(lights).value).toEqual({ at: result });
    expect(logs.some(line => line.includes("was refused"))).toBe(false);
    recording.runs[2]?.work(); await deliver();
    running.advanceTo(result); await deliver();
    expect(recording.runs.map(run => run.request.action)).toEqual(["begin", "restore", "finish", "restore"]);
    running.stop();
  });

  it.each(["push", "stop-then-remount"] as const)("loses a waiting result-dependent follow-on at %s", async boundary => {
    const lights = timer("lights", later(2000), () => restore());
    const focus = defineKeptSource({ name: "focus", shape: { "at?": "date", "result?": "date" }, initial: { at: later(1000) }, due: (data): DueWork | undefined => data.at === undefined ? undefined : { at: data.at, perform: () => begin() } });
    const { begin, finish, restore } = defineActions({ begin: action(() => undefined), finish: action<Date>(() => undefined, { expect: at => lights.patch(() => ({ at })) }), restore: action(() => undefined, { expect: () => lights.patch(data => data) }) });
    const recording = recordingWorld(); const logs: string[] = [];
    const deck = deckOf([focus, lights]);
    const running = mountDeck(deck, {  at: MONDAY, world: recording.world, log: line => { logs.push(line); } }); await deliver();
    running.advanceTo(later(1000)); await deliver();
    const result = later(12000);
    await recording.runs[0]?.request.context.write(focus, () => ({ at: undefined, result }));
    running.advanceTo(later(2000)); await deliver();
    recording.runs[0]?.work(finish(result)); await deliver();
    expect(recording.runs.map(run => run.request.action)).toEqual(["begin", "restore"]);
    expect(logs).toContain(`focus: what was due at ${later(1000).toISOString()}: finish is waiting: an external change of lights has not settled`);
    expect(running.read(lights).value).toEqual({ at: later(2000) });
    if (boundary === "push") {
      running.handover.retire();
      expect(logs).toContain(`focus: what was due at ${later(1000).toISOString()}: finish was not performed: this build detached before the continuation began`);
    }
    running.stop();
    recording.runs[1]?.work(); await deliver();
    const successorLogs: string[] = [];
    const successor = mountDeck(deck, {  at: later(3000), world: recording.world, log: line => { successorLogs.push(line); } }); await deliver();
    expect(successorLogs).toContain(`lights: what was due at ${later(2000).toISOString()}: restore began late, at ${later(3000).toISOString()}`);
    expect(successor.read(focus).value).toEqual({ result });
    expect(successor.read(lights).value).toEqual({ at: later(2000) });
    expect(recording.runs.map(run => run.request.action)).toEqual(["begin", "restore", "restore"]);
    recording.runs[2]?.work(); await deliver();
    successor.advanceTo(result); await deliver();
    expect(successor.read(lights).value).toEqual({ at: later(2000) });
    expect(recording.runs.some(run => run.request.action === "finish")).toBe(false);
    expect(successorLogs.some(line => line.includes("finish"))).toBe(false);
    successor.stop();
  });

  it("delivers a saved result through an owed moment in the same mount", async () => {
    const { focus, lights, deck } = owedResultDeck(); const recording = recordingWorld(); const logs: string[] = [];
    const running = mountDeck(deck, {  at: MONDAY, world: recording.world, log: line => { logs.push(line); } }); await deliver();
    running.advanceTo(later(1000)); await deliver();
    running.advanceTo(later(2000)); await deliver();
    const result = later(12000);
    await recording.runs[0]?.request.context.write(focus, () => ({ at: undefined, owedAt: later(2000), result }));
    recording.runs[0]?.work(); await deliver();
    expect(recording.runs.map(run => run.request.action)).toEqual(["begin", "restore"]);
    expect(logs).toContain(`focus: what was due at ${later(2000).toISOString()} is waiting: an external change of lights has not settled`);
    expect(running.read(focus).value).toEqual({ owedAt: later(2000), result });
    expect(running.read(lights).value).toEqual({ at: later(2000) });
    recording.runs[1]?.work(); await deliver();
    expect(recording.runs.map(run => run.request.action)).toEqual(["begin", "restore", "deliverResult"]);
    expect(running.read(focus).value).toEqual({ result });
    expect(running.read(lights).value).toEqual({ at: result });
    recording.runs[2]?.work(); await deliver();
    running.advanceTo(later(3000)); await deliver();
    expect(recording.runs.filter(run => run.request.action === "deliverResult")).toHaveLength(1);
    running.stop();
  });

  it.each(["push", "stop-then-remount"] as const)("delivers a saved result through an owed moment after %s", async boundary => {
    const { focus, lights, deck } = owedResultDeck(); const recording = recordingWorld(); const logs: string[] = [];
    const running = mountDeck(deck, {  at: MONDAY, world: recording.world, log: line => { logs.push(line); } }); await deliver();
    running.advanceTo(later(1000)); await deliver();
    running.advanceTo(later(2000)); await deliver();
    const result = later(12000);
    await recording.runs[0]?.request.context.write(focus, () => ({ at: undefined, owedAt: later(2000), result }));
    recording.runs[0]?.work(); await deliver();
    expect(recording.runs.map(run => run.request.action)).toEqual(["begin", "restore"]);
    expect(logs).toContain(`focus: what was due at ${later(2000).toISOString()} is waiting: an external change of lights has not settled`);
    expect(running.read(focus).value).toEqual({ owedAt: later(2000), result });
    expect(recording.stored.get("focus")).toEqual({ owedAt: later(2000).toISOString(), result: later(12000).toISOString() });
    expect(running.read(lights).value).toEqual({ at: later(2000) });
    if (boundary === "push") running.handover.retire();
    running.stop(); recording.runs[1]?.work(); await deliver();
    const successorLogs: string[] = [];
    const successor = mountDeck(deck, {  at: later(3000), world: recording.world, log: line => { successorLogs.push(line); } }); await deliver();
    expect(successorLogs).toContain(`focus: what was due at ${later(2000).toISOString()}: deliverResult began late, at ${later(3000).toISOString()}`);
    expect(recording.runs.filter(run => run.request.action === "deliverResult")).toHaveLength(1);
    expect(successor.read(focus).value).toEqual({ result });
    expect(successor.read(lights).value).toEqual({ at: result });
    recording.runs.find(run => run.request.action === "deliverResult")?.work(); await deliver();
    successor.advanceTo(later(4000)); await deliver();
    expect(recording.runs.filter(run => run.request.action === "deliverResult")).toHaveLength(1);
    expect(successor.read(focus).value).toEqual({ result });
    successor.stop();
  });

  it.each(["focus", "lights"] as const)("independent save failure of %s after owed admission determines what a successor sees", async failedSource => {
    const { focus, lights, deck } = owedResultDeck(); const recording = recordingWorld(); let failing = false;
    const world: World = { ...recording.world, keep: (source, data) => failing && source.name === failedSource ? Promise.reject(new Error("disk full")) : recording.world.keep(source, data) };
    const running = mountDeck(deck, {  at: MONDAY, world, log: () => undefined }); await deliver();
    running.advanceTo(later(1000)); running.advanceTo(later(2000)); await deliver();
    const result = later(12000);
    await recording.runs[0]?.request.context.write(focus, () => ({ at: undefined, owedAt: later(2000), result }));
    recording.runs[0]?.work(); await deliver();
    failing = true; recording.runs[1]?.work(); await deliver();
    expect(recording.runs.map(run => run.request.action)).toEqual(["begin", "restore", "deliverResult"]);
    expect(running.read(focus).value).toEqual({ result }); expect(running.read(lights).value).toEqual({ at: result });
    recording.runs[2]?.work(); await deliver();
    expect(recording.stored.get("focus")).toEqual(failedSource === "focus" ? { owedAt: later(2000).toISOString(), result: later(12000).toISOString() } : { result: later(12000).toISOString() });
    expect(recording.stored.get("lights")).toEqual({ at: (failedSource === "focus" ? result : later(2000)).toISOString() });
    running.stop(); failing = false;
    const successor = mountDeck(deck, {  at: later(3000), world, log: () => undefined }); await deliver();
    expect(recording.runs.filter(run => run.request.action === "deliverResult")).toHaveLength(failedSource === "focus" ? 2 : 1);
    expect(successor.read(focus).value).toEqual({ result });
    expect(successor.read(lights).value).toEqual({ at: failedSource === "focus" ? result : later(2000) });
    successor.stop();
  });

  it("recovers an unavailable required read without consuming the scheduled attempt", async () => {
    const history = defineKeptSource({ name: "history", shape: { n: "integer" }, initial: { n: 0 } });
    const clock = timer("clock", later(1000), () => finish());
    const { finish } = defineActions({ finish: action(() => undefined, { expect: () => history.patch(() => ({ n: 1 })) }) });
    const recording = recordingWorld(); const logs: string[] = []; let denied = true;
    const world: World = { ...recording.world, load: source => source === history && denied ? Promise.reject(new Error("denied")) : recording.world.load(source) };
    const running = mountDeck(deckOf([clock]), {  at: MONDAY, world, log: line => { logs.push(line); } }); await deliver(); running.advanceTo(later(1000)); await deliver();
    expect(recording.runs).toHaveLength(0); expect(running.read(history).stale).toBe(true); running.advanceTo(later(2000));
    denied = false; running.replugged(); await deliver();
    expect(recording.runs.map(run => run.request.action)).toEqual(["finish"]); expect(recording.runs[0]?.request.context.now).toEqual(later(2000));
    expect(logs.filter(line => line === `clock: what was due at ${later(1000).toISOString()} was not performed: history could not be read: denied`)).toHaveLength(1);
    expect(logs.some(line => line.includes("its effects were refused") || line.includes("already attempted"))).toBe(false);
    expect(logs).toContain(`clock: what was due at ${later(1000).toISOString()}: finish began late, at ${later(2000).toISOString()}`);
    recording.runs[0]?.work(); await deliver(); running.advanceTo(later(5000)); expect(recording.runs).toHaveLength(1); running.stop();
  });

  it("holds an older loaded record through commitment when preparation already completed its load", async () => {
    const focus = defineKeptSource({ name: "focus", shape: { at: "date", done: "boolean" }, initial: { at: later(1000), done: false }, due: (data): DueWork | undefined => data.done ? undefined : { at: data.at, perform: () => finish() } });
    const { finish, mark } = defineActions({ finish: action(() => undefined, { expect: () => focus.patch(data => ({ ...data, done: true })) }), mark: action<string>(() => undefined) });
    const read = (view: View) => { const data = view.data(focus).value; return data === undefined ? undefined : data.done ? "idle" : "focusing"; };
    const definition = (name: string) => defineDeck({ device: STREAM_DECK_PLUS_XL, dueSources: [focus], pages: [page("home", [])], reactions: [reaction({ name: "mode", read, enter: item => mark(`${name}:${item}`) })] });
    const oldWorld = recordingWorld(); oldWorld.stored.set("focus", { at: later(1000).toISOString(), done: false });
    const old = mountDeck(definition("old"), {  at: MONDAY, world: oldWorld.world, log: () => undefined }); await deliver(); oldWorld.failing.save = "disk full"; old.perform(finish());
    for (const run of oldWorld.runs) run.work(); await deliver(); const history = old.handover.retire(); const receipt = old.handover.retirement.receipt;
    const nextWorld = recordingWorld(); nextWorld.stored.set("focus", oldWorld.stored.get("focus")); const logs: string[] = [];
    const candidate = mountDeck(definition("new"), {  at: later(2000), committed: false, world: nextWorld.world, log: line => { logs.push(line); } }); await deliver();
    expect(candidate.read(focus).value?.done).toBe(false); expect(nextWorld.runs).toHaveLength(0);
    candidate.handover.receiveKeptReceipt(receipt); candidate.handover.commit(history); await deliver();
    expect(nextWorld.runs.map(run => run.request.action)).toEqual(["finish"]);
    expect(logs.filter(line => line === "the reaction mode: starting fresh on push: its kept data went back to an older saved revision")).toHaveLength(1); old.stop(); candidate.stop();
  });

  it("keeps an ordinary operation pending after its run settles while its accepted write still waits", async () => {
    const clock = timer("clock", later(1000), () => end()); const slow = defineKeptSource({ name: "slow", shape: { n: "integer" }, initial: { n: 0 } });
    const { end, independent } = defineActions({ end: action(() => undefined), independent: action(() => undefined) });
    const { snooze, block } = defineActions({ exclusive: true }, { snooze: action(() => undefined), block: action(() => undefined, { expect: () => slow.patch(() => ({ n: 1 })) }) });
    const recording = recordingWorld(); const loading = Promise.withResolvers<unknown>(); const running = mountDeck(deckOf([clock]), {  at: MONDAY, world: { ...recording.world, load: source => source === slow ? loading.promise : recording.world.load(source) }, log: () => undefined }); await deliver();
    running.perform(snooze()); const context = recording.runs[0]?.request.context; if (context === undefined) throw new Error("missing snooze");
    running.perform(block()); const written = context.write(clock, () => ({ at: later(9000) })); void written.catch(() => undefined); recording.runs[0]?.work(); await deliver(); running.advanceTo(later(1000));
    expect(recording.runs.map(run => run.request.action)).toEqual(["snooze"]); running.perform(independent()); expect(recording.runs.map(run => run.request.action)).toEqual(["snooze", "independent"]);
    running.stop(); await expect(written).rejects.toThrow("The deck stopped.");
  });

  it("orders ready pieces by their moments and uses registration order only for ties", async () => {
    const late = timer("late", later(2000), () => last()); const early = timer("early", later(1000), () => first()); const tie = timer("tie", later(1000), () => second());
    const { first, second, last } = defineActions({ first: action(() => undefined), second: action(() => undefined), last: action(() => undefined) }); const recording = recordingWorld();
    const running = mountDeck(deckOf([late, early, tie]), {  at: MONDAY, world: recording.world, log: () => undefined }); await deliver(); running.advanceTo(later(5000));
    expect(recording.runs.map(run => run.request.action)).toEqual(["first", "second", "last"]); expect(recording.runs.map(run => run.request.context.now)).toEqual([later(5000), later(5000), later(5000)]); running.stop();
  });

  it.each(["detach", "stop"] as const)("names and drops an already-waiting continuation at its lifecycle boundary (%s)", async cause => {
    const clock = timer("clock", later(1000), () => end().whenWorked(chime())); const { end } = defineActions({ end: action(() => undefined) });
    const { chime, other } = defineActions({ exclusive: true }, { chime: action(() => undefined), other: action(() => undefined) }); const recording = recordingWorld(); const logs: string[] = [];
    const running = mountDeck(deckOf([clock]), {  at: MONDAY, world: recording.world, log: line => { logs.push(line); } }); await deliver(); running.perform(other()); running.advanceTo(later(1000)); recording.runs[1]?.work(); await deliver();
    expect(recording.runs.map(run => run.request.action)).toEqual(["other", "end"]); expect(logs.some(line => line.includes("chime is waiting"))).toBe(true);
    if (cause === "detach") running.handover.retire(); else running.stop();
    const reason = cause === "detach" ? "this build detached before the continuation began" : "the remaining work was cancelled after end's stop";
    expect(logs.filter(line => line === `clock: what was due at ${later(1000).toISOString()}: chime was not performed: ${reason}`)).toHaveLength(1);
    recording.runs[0]?.work(); await deliver(); expect(recording.runs.map(run => run.request.action)).toEqual(["other", "end"]); expect(logs.filter(line => line.includes("chime was not performed"))).toHaveLength(1); running.stop();
  });

  it.each(["detach", "stop"] as const)("hands a future obligation to a successor without reporting it missed (%s)", async cause => {
    const clock = timer("clock", later(60_000), () => finish()); const { finish } = defineActions({ finish: action(() => undefined) }); const recording = recordingWorld(); const logs: string[] = [];
    const running = mountDeck(deckOf([clock]), {  at: MONDAY, world: recording.world, log: line => { logs.push(line); } }); await deliver();
    if (cause === "detach") running.handover.retire(); else running.stop(); running.stop(); expect(logs).toEqual([]); expect(recording.runs).toHaveLength(0);
    const successor = mountDeck(deckOf([clock]), {  at: later(1000), world: recording.world, log: () => undefined }); await deliver(); expect(successor.nextDue()).toEqual(later(60_000)); successor.advanceTo(later(60_000)); expect(recording.runs.map(run => run.request.action)).toEqual(["finish"]); successor.stop();
  });

  it("keeps moments beyond retirement outside this build's missed-work report during grace", async () => {
    const clock = timer("clock", later(60_000), () => finish()); const { finish } = defineActions({ finish: action(() => undefined) }); const recording = recordingWorld(); const logs: string[] = [];
    const running = mountDeck(deckOf([clock]), {  at: MONDAY, world: recording.world, log: line => { logs.push(line); } }); await deliver();
    const history = running.handover.retire(); running.advanceTo(later(61_000)); expect(running.handover.retire()).toBe(history); running.stop();
    expect(recording.runs).toHaveLength(0); expect(logs.filter(line => line.includes("was not performed"))).toEqual([]);
    const successor = mountDeck(deckOf([clock]), {  at: later(61_000), world: recording.world, log: () => undefined }); await deliver();
    expect(recording.runs.map(run => run.request.action)).toEqual(["finish"]); expect(recording.runs[0]?.request.context.now).toEqual(later(61_000)); successor.stop();
  });

  it.each(["works", "fails"] as const)("reports the declared follow-on of an interrupted due body once before late settlement (%s)", async outcome => {
    const clock = timer("clock", later(1000), () => end().whenWorked(chime())); const { end, chime, unknown } = defineActions({ end: action(() => undefined), chime: action(() => undefined), unknown: action(() => undefined) }); const recording = recordingWorld(); const logs: string[] = [];
    const running = mountDeck(deckOf([clock]), {  at: MONDAY, world: recording.world, log: line => { logs.push(line); } }); await deliver(); running.advanceTo(later(1000));
    expect(recording.runs.map(run => run.request.action)).toEqual(["end"]); running.stop(); running.stop();
    expect(logs.filter(line => line.includes("chime was not performed"))).toEqual([`clock: what was due at ${later(1000).toISOString()}: chime was not performed: the remaining work was cancelled after end's stop`]);
    const stopped = [...logs];
    if (outcome === "works") recording.runs[0]?.work(unknown()); else recording.runs[0]?.fail("finished after stop");
    await deliver(); expect(logs).toEqual(stopped); expect(recording.runs.map(run => run.request.action)).toEqual(["end"]);
  });

  it("reports an unavailable continuation once and admits it after recovery without holding input", async () => {
    const history = defineKeptSource({ name: "history", shape: { n: "integer" }, initial: { n: 0 } }); const clock = timer("clock", later(1000), () => end().whenWorked(finish()));
    const { end, finish, input } = defineActions({ end: action(() => undefined), finish: action(() => undefined, { expect: () => history.patch(() => ({ n: 1 })) }), input: action(() => undefined) }); const recording = recordingWorld(); const logs: string[] = []; let denied = true;
    const world: World = { ...recording.world, load: source => source === history && denied ? Promise.reject(new Error("denied")) : recording.world.load(source) };
    const running = mountDeck(deckOf([clock]), {  at: MONDAY, world, log: line => { logs.push(line); } }); await deliver(); running.read(history); await deliver();
    running.advanceTo(later(1000)); recording.runs[0]?.work(); await deliver(); expect(recording.runs.map(run => run.request.action)).toEqual(["end"]);
    running.perform(input()); expect(recording.runs.map(run => run.request.action)).toEqual(["end", "input"]); running.advanceTo(later(2000)); running.advanceTo(later(3000));
    expect(logs.filter(line => line === `clock: what was due at ${later(1000).toISOString()}: finish was not performed: history could not be read: denied`)).toHaveLength(1);
    denied = false; running.replugged(); await deliver(); expect(recording.runs.map(run => run.request.action)).toEqual(["end", "input", "finish"]);
    expect(recording.runs[2]?.request.context.now).toEqual(later(3000)); expect(running.read(history).value).toEqual({ n: 1 });
    recording.runs[2]?.work(); await deliver(); running.replugged(); running.advanceTo(later(9000)); await deliver(); expect(recording.runs.filter(run => run.request.action === "finish")).toHaveLength(1); running.stop();
  });

});
