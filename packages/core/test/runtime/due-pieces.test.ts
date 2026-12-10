/**
 * Two due pieces meeting on one source. On ordinary kept data their body
 * writes stay independent and requests released together apply by scheduled
 * moment, then `dueSources` order, then call order. On a listed due source,
 * another piece's work is an external change, and a due write that meets
 * another piece's unfinished change of that source is refused under the
 * conservative conflict rule, cancelling its piece.
 *
 * @see ../../../../docs/research/due-work.md (§4 "When two due pieces meet on one source", §6 "C3 cases")
 */
import { describe, expect, it } from "vitest";
import { action, defineActions, defineDeck, defineKeptSource, mountDeck, page, STREAM_DECK_PLUS_XL, type DataOf, type DueWork, type Effects, type KeptSource, type MountedDeck, type RunContext, type World } from "../../src/index.js";
import { MONDAY, later, recordingWorld, type RecordingWorld } from "./helpers.js";

/** Deliver deferred outcomes using microtasks only; the mounted clock owns all timing. */
async function deliver(): Promise<void> { for (let turn = 0; turn < 40; turn += 1) await Promise.resolve(); }
/** Seconds after `MONDAY`. */
const s = (seconds: number): Date => later(seconds * 1000);
const iso = (moment: Date): string => moment.toISOString();
/** A deck whose only obligation sources are those given; no control reads them. */
const deckOf = (sources: readonly KeptSource<unknown>[]) => defineDeck({ device: STREAM_DECK_PLUS_XL, dueSources: sources, pages: [page("home", [])] });
/** One optional owed moment and an independent annotation. */
const TIMER = { "at?": "date", note: "integer" } as const;
type Timer = DataOf<typeof TIMER>;
const timer = (name: string, moment: Date, perform: (now: Date) => Effects): KeptSource<Timer> => defineKeptSource({ name, shape: TIMER, initial: { at: moment, note: 0 }, due: (data): DueWork | undefined => data.at === undefined ? undefined : { at: data.at, perform } });

/** The context of an action's recorded run; fails loudly rather than skipping a step. */
function contextOf(recording: RecordingWorld, name: string): Omit<RunContext<string>, "secrets"> {
  const context = recording.runs.find(run => run.request.action === name)?.request.context;
  if (context === undefined) throw new Error(`Missing ${name}`);
  return context;
}
function runOf(recording: RecordingWorld, name: string): RecordingWorld["runs"][number] {
  const run = recording.runs.find(each => each.request.action === name);
  if (run === undefined) throw new Error(`Missing ${name}`);
  return run;
}
const actions = (recording: RecordingWorld): readonly string[] => recording.runs.map(run => run.request.action);

/** A source whose load waits for the test, and a world that serves it. */
function deferring(recording: RecordingWorld, deferred: ReadonlyMap<KeptSource<unknown>, Promise<unknown>>): World {
  return { ...recording.world, load: source => deferred.get(source) ?? recording.world.load(source) };
}
interface Mounted { readonly running: MountedDeck; readonly logs: string[] }
function mount(sources: readonly KeptSource<unknown>[], moment: Date, world: World): Mounted {
  const logs: string[] = [];
  return { running: mountDeck(deckOf(sources), {  at: moment, world, log: line => { logs.push(line); } }), logs };
}
/** Lines that would show one piece refusing or cancelling another on ordinary data. */
const crossPiece = (logs: readonly string[]) => logs.filter(line => line.includes("is changing") || line.includes("cross-piece") || line.includes("was refused"));

/** Sketch S9: P parked behind a waiting press of its group; Q and R meet it on ordinary `note`. */
function parkedFixture() {
  const note = defineKeptSource({ name: "note", shape: { n: "integer", by: "string" }, initial: { n: 0, by: "" } });
  const slow = defineKeptSource({ name: "slow", shape: { n: "integer" }, initial: { n: 0 } });
  const { endP, waiting } = defineActions({ exclusive: true }, { endP: action(() => undefined), waiting: action(() => undefined, { expect: () => slow.patch(() => ({ n: 1 })) }) });
  const { endQ, endR, edit } = defineActions({ endQ: action(() => undefined), endR: action(() => undefined, { expect: () => note.patch(data => data) }), edit: action(() => undefined) });
  const p = timer("p", s(1), () => endP()); const q = timer("q", s(2), () => endQ()); const r = timer("r", s(3), () => endR());
  const recording = recordingWorld(); const load = Promise.withResolvers<unknown>();
  const { running, logs } = mount([p, q, r], MONDAY, deferring(recording, new Map([[slow, load.promise]])));
  return { note, slow, waiting, edit, p, q, r, recording, load, running, logs };
}

describe.each(Array.from({ length: 20 }, (_, index) => index + 1))("two pieces on ordinary data repetition %i", () => {
  it("a later piece's write passes a parked request, and a pending piece waits without conflict", async () => {
    const f = parkedFixture(); await deliver(); f.running.read(f.note); await deliver();
    f.running.advanceTo(s(1)); f.running.perform(f.waiting());
    const pWrite = contextOf(f.recording, "endP").write(f.note, data => ({ n: data.n + 1, by: "p" })); await deliver();
    expect(f.logs).toContain(`p: what was due at ${iso(s(1))}: endP: its write of note is waiting: a press of its exclusive group is waiting`);
    f.running.advanceTo(s(2)); await contextOf(f.recording, "endQ").write(f.note, data => ({ n: data.n + 1, by: "q" }));
    expect(f.running.read(f.note).value).toEqual({ n: 1, by: "q" });
    f.running.advanceTo(s(3)); await deliver();
    expect(f.logs.filter(line => line === `r: what was due at ${iso(s(3))} is waiting: an external change of note has not settled`)).toHaveLength(1);
    f.load.reject(new Error("unavailable")); await deliver(); await pWrite;
    expect(f.running.read(f.note).value).toEqual({ n: 2, by: "p" });
    expect(actions(f.recording)).toEqual(["endP", "endQ"]);
    runOf(f.recording, "endP").work(); runOf(f.recording, "endQ").work(); await deliver();
    expect(actions(f.recording)).toEqual(["endP", "endQ", "endR"]);
    expect(contextOf(f.recording, "endP").signal.aborted).toBe(false); expect(contextOf(f.recording, "endQ").signal.aborted).toBe(false);
    expect(crossPiece(f.logs)).toEqual([]); f.running.stop();
  });

  it("an ordinary press still overtakes a parked request while a pending piece waits", async () => {
    const f = parkedFixture(); await deliver(); f.running.read(f.note); await deliver();
    f.running.advanceTo(s(1)); f.running.perform(f.waiting());
    const pWrite = contextOf(f.recording, "endP").write(f.note, data => ({ n: data.n + 1, by: "p" })).catch((error: unknown) => error);
    f.running.advanceTo(s(2)); await contextOf(f.recording, "endQ").write(f.note, data => ({ n: data.n + 1, by: "q" }));
    f.running.advanceTo(s(3)); await deliver();
    f.running.perform(f.edit()); await contextOf(f.recording, "edit").write(f.note, data => ({ ...data, by: "edit" }));
    expect(await pWrite).toBeInstanceOf(Error);
    expect(f.logs).toContain(`p: what was due at ${iso(s(1))}: endP: its write of note was refused: a newer ordinary write overtook it`);
    expect(f.logs).toContain(`p: what was due at ${iso(s(1))} was not performed: the remaining work was cancelled after endP's overtaken write`);
    expect(f.running.read(f.note).value).toEqual({ n: 1, by: "edit" });
    runOf(f.recording, "endP").work(); runOf(f.recording, "endQ").work(); runOf(f.recording, "edit").work(); await deliver();
    expect(actions(f.recording)).toEqual(["endP", "endQ", "edit", "endR"]);
    expect(f.logs.filter(line => line.includes("r: what was due") && line.includes("is waiting"))).toHaveLength(1);
    expect(f.logs.some(line => line.includes("cross-piece") || line.includes("is changing"))).toBe(false);
    f.load.resolve(undefined); await deliver(); f.running.stop();
  });

  it("an applied write imposes nothing on a later piece's write", async () => {
    const note = defineKeptSource({ name: "note", shape: { log: "string" }, initial: { log: "" } });
    const { endP, endQ } = defineActions({ endP: action(() => undefined), endQ: action(() => undefined) });
    const p = timer("p", s(1), () => endP()); const q = timer("q", s(2), () => endQ()); const recording = recordingWorld();
    const { running, logs } = mount([p, q], MONDAY, recording.world); await deliver(); running.read(note); await deliver();
    running.advanceTo(s(1)); await contextOf(recording, "endP").write(note, data => ({ log: `${data.log}p;` }));
    running.advanceTo(s(2)); await contextOf(recording, "endQ").write(note, data => ({ log: `${data.log}q;` }));
    expect(running.read(note).value).toEqual({ log: "p;q;" });
    expect(contextOf(recording, "endP").signal.aborted).toBe(false); expect(contextOf(recording, "endQ").signal.aborted).toBe(false);
    expect(crossPiece(logs)).toEqual([]); running.stop();
  });

  it("updaters compose on a shared source in moment order whatever the call order", async () => {
    const history = defineKeptSource({ name: "history", shape: { log: "string" }, initial: { log: "" } });
    const { one, two, three } = defineActions({ one: action(() => undefined), two: action(() => undefined), three: action(() => undefined) });
    const sources = [timer("t1", s(1), () => one()), timer("t2", s(2), () => two()), timer("t3", s(3), () => three())];
    const recording = recordingWorld(); const load = Promise.withResolvers<unknown>();
    const { running, logs } = mount(sources, MONDAY, deferring(recording, new Map([[history, load.promise]]))); await deliver();
    running.advanceTo(s(3));
    const writes = ["three", "one", "two"].map(name => contextOf(recording, name).write(history, data => ({ log: `${data.log}${name};` })));
    load.resolve(undefined); await deliver(); await Promise.all(writes);
    expect(running.read(history).value).toEqual({ log: "one;two;three;" });
    expect(crossPiece(logs)).toEqual([]); running.stop();
  });

  it("parked requests survive a replug and apply in moment order once the load settles", async () => {
    const note = defineKeptSource({ name: "note", shape: { log: "string" }, initial: { log: "" } });
    const { endP, endQ } = defineActions({ endP: action(() => undefined), endQ: action(() => undefined) });
    const p = timer("p", s(1), () => endP()); const q = timer("q", s(2), () => endQ()); const recording = recordingWorld(); const load = Promise.withResolvers<unknown>();
    const { running, logs } = mount([p, q], MONDAY, deferring(recording, new Map([[note, load.promise]]))); await deliver(); running.read(note);
    running.advanceTo(s(2));
    const writes = [contextOf(recording, "endQ").write(note, data => ({ log: `${data.log}q;` })), contextOf(recording, "endP").write(note, data => ({ log: `${data.log}p;` }))];
    await deliver(); running.replugged(); await deliver(); load.resolve(undefined); await deliver(); await Promise.all(writes);
    expect(running.read(note).value).toEqual({ log: "p;q;" });
    expect(logs.filter(line => line.endsWith("its write of note is waiting: the kept data of note is loading"))).toHaveLength(2); running.stop();
  });
});

/**
 * Q is admitted at +0.5 s and stays open; P at +1 s calls a write of Q's
 * listed source behind a waiting press of P's exclusive group.
 */
function conflictFixture() {
  const slow = defineKeptSource({ name: "slow", shape: { n: "integer" }, initial: { n: 0 } });
  const { endP, waiting } = defineActions({ exclusive: true }, { endP: action(() => undefined), waiting: action(() => undefined, { expect: () => slow.patch(() => ({ n: 1 })) }) });
  const { endQ } = defineActions({ endQ: action(() => undefined) });
  const q = timer("q", s(0.5), () => endQ()); const p = timer("p", s(1), () => endP());
  const recording = recordingWorld(); const load = Promise.withResolvers<unknown>();
  const { running, logs } = mount([q, p], MONDAY, deferring(recording, new Map([[slow, load.promise]])));
  return { q, p, waiting, recording, load, running, logs };
}

describe.each(Array.from({ length: 20 }, (_, index) => index + 1))("listed due sources repetition %i", () => {
  it("a piece's own write meets another piece's parked request", async () => {
    const f = conflictFixture(); await deliver(); f.running.advanceTo(s(0.5)); f.running.advanceTo(s(1)); f.running.perform(f.waiting());
    const pWrite = contextOf(f.recording, "endP").write(f.q, data => ({ ...data, note: 5 })).then(() => "applied", (error: unknown) => (error as Error).message);
    await deliver();
    expect(f.logs).toContain(`p: what was due at ${iso(s(1))}: endP: its write of q is waiting: a press of its exclusive group is waiting`);
    const qWrite = contextOf(f.recording, "endQ").write(f.q, data => ({ ...data, at: undefined }));
    await expect(qWrite).rejects.toThrow(`what p had due at ${iso(s(1))} is changing q`);
    expect(f.logs).toContain(`q: what was due at ${iso(s(0.5))}: endQ: its write of q was refused: what p had due at ${iso(s(1))} is changing q`);
    expect(f.logs).toContain(`q: what was due at ${iso(s(0.5))} was not performed: the remaining work was cancelled after endQ's cross-piece conflict`);
    expect(contextOf(f.recording, "endQ").signal.aborted).toBe(true);
    f.load.reject(new Error("unavailable")); await deliver(); expect(await pWrite).toBe("applied");
    expect(f.running.read(f.q).value).toEqual({ at: s(0.5), note: 5 }); expect(contextOf(f.recording, "endP").signal.aborted).toBe(false); f.running.stop();
  });

  it("a refused piece stays refused and reports its owed record across a replug", async () => {
    const f = conflictFixture(); await deliver(); f.running.advanceTo(s(0.5)); f.running.advanceTo(s(1)); f.running.perform(f.waiting());
    void contextOf(f.recording, "endP").write(f.q, data => ({ ...data, note: 5 })).catch(() => undefined);
    await contextOf(f.recording, "endQ").write(f.q, data => data).catch(() => undefined);
    expect(f.logs.some(line => line.endsWith("endQ's cross-piece conflict"))).toBe(true);
    f.running.replugged(); await deliver(); f.running.advanceTo(s(5)); await deliver();
    expect(actions(f.recording).filter(name => name === "endQ")).toHaveLength(1);
    f.load.reject(new Error("unavailable")); await deliver(); runOf(f.recording, "endP").work(); await deliver();
    expect(f.logs.filter(line => line === `q: what was due at ${iso(s(0.5))} is still due after its actions settled; not repeated in this mount`)).toHaveLength(1);
    f.running.stop();
  });

  it("a cross-source write is refused even though the other piece needs nothing from it", async () => {
    const { lightsOn, endFocus } = defineActions({ lightsOn: action(() => undefined), endFocus: action(() => undefined) });
    const lights = timer("lights", s(1), () => lightsOn()); const focus = timer("focus", s(1.5), () => endFocus()); const recording = recordingWorld();
    const { running, logs } = mount([lights, focus], MONDAY, recording.world); await deliver();
    running.advanceTo(s(1)); running.advanceTo(s(1.5));
    await contextOf(recording, "endFocus").write(lights, data => ({ ...data, note: 1 }));
    await expect(contextOf(recording, "lightsOn").write(lights, data => ({ ...data, note: 2 }))).rejects.toThrow(`what focus had due at ${iso(s(1.5))} is changing lights`);
    expect(logs).toContain(`lights: what was due at ${iso(s(1))}: lightsOn: its write of lights was refused: what focus had due at ${iso(s(1.5))} is changing lights`);
    expect(logs).toContain(`lights: what was due at ${iso(s(1))} was not performed: the remaining work was cancelled after lightsOn's cross-piece conflict`);
    expect(running.read(lights).value).toEqual({ at: s(1), note: 1 }); expect(contextOf(recording, "endFocus").signal.aborted).toBe(false); running.stop();
  });

  it("a cross-source write meeting the owner's own unfinished change is refused", async () => {
    const lights: KeptSource<Timer> = timer("lights", s(1), () => lightsOn());
    const { lightsOn, endFocus } = defineActions({ lightsOn: action(() => undefined, { expect: () => lights.patch(data => ({ ...data, at: undefined })) }), endFocus: action(() => undefined) });
    const focus = timer("focus", s(1.5), () => endFocus()); const recording = recordingWorld();
    const { running, logs } = mount([lights, focus], MONDAY, recording.world); await deliver();
    running.advanceTo(s(1)); running.advanceTo(s(1.5));
    await expect(contextOf(recording, "endFocus").write(lights, data => ({ ...data, note: 1 }))).rejects.toThrow(`what lights had due at ${iso(s(1))} is changing lights`);
    expect(logs).toContain(`focus: what was due at ${iso(s(1.5))} was not performed: the remaining work was cancelled after endFocus's cross-piece conflict`);
    expect(running.read(lights).value).toEqual({ note: 0 }); expect(contextOf(recording, "lightsOn").signal.aborted).toBe(false); running.stop();
  });

  it("declaring the cross-source change as an expected change waits instead of being refused", async () => {
    const lights: KeptSource<Timer> = timer("lights", s(1), () => lightsOn());
    const { lightsOn, endFocus } = defineActions({ lightsOn: action(() => undefined), endFocus: action(() => undefined, { expect: () => lights.patch(data => ({ ...data, note: 1 })) }) });
    const focus = timer("focus", s(1.5), () => endFocus()); const recording = recordingWorld();
    const { running, logs } = mount([lights, focus], MONDAY, recording.world); await deliver();
    running.advanceTo(s(1)); await contextOf(recording, "lightsOn").write(lights, data => ({ ...data, at: undefined }));
    running.advanceTo(s(1.5));
    expect(actions(recording)).toEqual(["lightsOn"]);
    expect(logs).toContain(`focus: what was due at ${iso(s(1.5))} is waiting: an external change of lights has not settled`);
    runOf(recording, "lightsOn").work(); await deliver();
    expect(actions(recording)).toEqual(["lightsOn", "endFocus"]);
    expect(running.read(lights).value).toEqual({ note: 1 });
    expect(crossPiece(logs)).toEqual([]); running.stop();
  });

  it("a follow-on that touches nothing holds none of its earlier run's sources", async () => {
    const { begin, lightsOn } = defineActions({ begin: action(() => undefined), lightsOn: action(() => undefined) });
    const { finish, hold } = defineActions({ exclusive: true }, { finish: action(() => undefined), hold: action(() => undefined) });
    const lights = timer("lights", s(2), () => lightsOn()); const focus = timer("focus", s(1), () => begin().whenWorked(finish())); const recording = recordingWorld();
    const { running, logs } = mount([focus, lights], MONDAY, recording.world); await deliver();
    running.perform(hold()); running.advanceTo(s(1));
    await contextOf(recording, "begin").write(lights, data => ({ ...data, note: 1 }));
    runOf(recording, "begin").work(); await deliver();
    expect(logs).toContain(`focus: what was due at ${iso(s(1))}: finish is waiting: its exclusive group is busy`);
    running.advanceTo(s(2)); await contextOf(recording, "lightsOn").write(lights, data => ({ ...data, note: 2 }));
    runOf(recording, "hold").work(); await deliver();
    expect(actions(recording)).toEqual(["hold", "begin", "lightsOn", "finish"]);
    await contextOf(recording, "lightsOn").write(lights, data => ({ ...data, note: 3 }));
    expect(running.read(lights).value).toEqual({ at: s(2), note: 3 });
    // Lights settles while the follow-on is still open: its comparison does not wait on it.
    runOf(recording, "lightsOn").work(); await deliver();
    expect(logs).toContain(`lights: what was due at ${iso(s(2))} is still due after its actions settled; not repeated in this mount`);
    expect(contextOf(recording, "lightsOn").signal.aborted).toBe(false);
    expect(crossPiece(logs)).toEqual([]);
    runOf(recording, "finish").work(); await deliver(); running.stop();
  });

  it.each(["restored", "cleared"] as const)("a cross-source due change is compared net, after its piece settles (%s)", async ending => {
    const { lightsOn, endFocus } = defineActions({ lightsOn: action(() => undefined), endFocus: action(() => undefined) });
    const lights = timer("lights", s(2), () => lightsOn()); const focus = timer("focus", s(1), () => endFocus()); const recording = recordingWorld();
    const { running, logs } = mount([focus, lights], MONDAY, recording.world); await deliver();
    running.advanceTo(s(1));
    await contextOf(recording, "endFocus").write(lights, data => ({ ...data, at: undefined }));
    running.advanceTo(s(3)); expect(actions(recording)).toEqual(["endFocus"]);
    if (ending === "restored") await contextOf(recording, "endFocus").write(lights, data => ({ ...data, at: s(2) }));
    expect(actions(recording)).toEqual(["endFocus"]);
    runOf(recording, "endFocus").work(); await deliver();
    expect(logs.filter(line => line === `lights: what was due at ${iso(s(2))} is waiting: an external change of lights has not settled`)).toHaveLength(1);
    if (ending === "restored") {
      expect(actions(recording)).toEqual(["endFocus", "lightsOn"]);
      expect(logs).toContain(`lights: what was due at ${iso(s(2))}: lightsOn began late, at ${iso(s(3))}`);
      expect(logs.some(line => line.includes("moved or removed"))).toBe(false);
    } else {
      expect(actions(recording)).toEqual(["endFocus"]);
      expect(logs.filter(line => line === `lights: what was due at ${iso(s(2))} was not performed: a complete external change moved or removed its moment`)).toHaveLength(1);
    }
    running.advanceTo(s(9)); expect(actions(recording).filter(name => name === "lightsOn")).toHaveLength(ending === "restored" ? 1 : 0); running.stop();
  });
});

describe.each(Array.from({ length: 20 }, (_, index) => index + 1))("lifecycle of parked and refused work repetition %i", () => {
  it.each(["restart", "reinstall"] as const)("a parked request is lost at %s and a successor admits what the record owes", async event => {
    const slow = defineKeptSource({ name: "slow", shape: { n: "integer" }, initial: { n: 0 } });
    const build = () => {
      const { endA } = defineActions({ endA: action(() => undefined) });
      return timer("a", s(1), () => endA());
    };
    const a = build(); const recording = recordingWorld(); const load = Promise.withResolvers<unknown>();
    const first = mount([a], MONDAY, deferring(recording, new Map([[slow, load.promise]]))); await deliver();
    first.running.advanceTo(s(1)); const parked = contextOf(recording, "endA").write(slow, () => ({ n: 9 })).catch((error: unknown) => (error as Error).message);
    await deliver(); first.running.stop(); expect(await parked).toBe("the deck stopped");
    const next = mount([event === "reinstall" ? build() : a], s(3), recording.world); await deliver();
    expect(actions(recording)).toEqual(["endA", "endA"]); expect(recording.saves.some(save => save.source === "slow")).toBe(false);
    load.resolve(undefined); next.running.stop();
  });

  it("a successor performs the moment a refused piece's record still owes", async () => {
    const f = conflictFixture(); await deliver(); f.running.advanceTo(s(0.5)); f.running.advanceTo(s(1)); f.running.perform(f.waiting());
    void contextOf(f.recording, "endP").write(f.q, data => ({ ...data, note: 5 })).catch(() => undefined);
    await contextOf(f.recording, "endQ").write(f.q, data => ({ ...data, at: undefined })).catch(() => undefined);
    f.load.reject(new Error("unavailable")); await deliver(); for (const run of f.recording.runs) run.work(); await deliver();
    f.running.handover.retire(); await deliver(); f.running.stop();
    const successor = mount([f.q, f.p], s(3), f.recording.world); await deliver();
    expect(actions(f.recording).filter(name => name === "endQ")).toHaveLength(2);
    expect(successor.logs).toContain(`q: what was due at ${iso(s(0.5))}: endQ began late, at ${iso(s(3))}`); successor.running.stop();
  });
});

describe.each(Array.from({ length: 20 }, (_, index) => index + 1))("complete external changes repetition %i", () => {
  it("overlapping ordinary operations merge into one comparison", async () => {
    const { end } = defineActions({ end: action(() => undefined) }); const { first, second } = defineActions({ first: action(() => undefined), second: action(() => undefined) });
    const clock = timer("clock", s(1), () => end()); const recording = recordingWorld(); const { running, logs } = mount([clock], MONDAY, recording.world); await deliver();
    running.perform(first()); await contextOf(recording, "first").write(clock, data => ({ ...data, at: undefined }));
    // The second operation touches the source before the first settles, so their scopes overlap.
    running.perform(second()); await contextOf(recording, "second").write(clock, data => ({ ...data, note: 1 }));
    runOf(recording, "first").work(); await deliver();
    running.advanceTo(s(1)); await contextOf(recording, "second").write(clock, data => ({ ...data, at: s(1) }));
    expect(actions(recording)).toEqual(["first", "second"]); runOf(recording, "second").work(); await deliver();
    expect(actions(recording)).toEqual(["first", "second", "end"]);
    expect(logs.some(line => line.includes("moved or removed"))).toBe(false); running.stop();
  });

  it.each(["settled", "still open"] as const)("an obsolete load callback never dispatches after an external snooze (snooze %s)", async timing => {
    const history = defineKeptSource({ name: "history", shape: { n: "integer" }, initial: { n: 0 } });
    const { finish } = defineActions({ finish: action(() => undefined, { expect: () => history.patch(() => ({ n: 1 })) }) });
    const clock = timer("clock", s(1), () => finish());
    const { snooze } = defineActions({ snooze: action(() => undefined, { expect: () => clock.patch(data => ({ ...data, at: s(4) })) }) });
    const recording = recordingWorld(); const load = Promise.withResolvers<unknown>();
    const { running, logs } = mount([clock], MONDAY, deferring(recording, new Map([[history, load.promise]]))); await deliver();
    running.advanceTo(s(1)); running.perform(snooze());
    if (timing === "settled") { runOf(recording, "snooze").work(); await deliver(); }
    load.resolve(undefined); await deliver(); expect(actions(recording)).toEqual(["snooze"]);
    if (timing === "still open") { runOf(recording, "snooze").work(); await deliver(); }
    expect(actions(recording)).toEqual(["snooze"]);
    expect(logs.filter(line => line === `clock: what was due at ${iso(s(1))} was not performed: a complete external change moved or removed its moment`)).toHaveLength(1);
    running.advanceTo(s(4)); expect(actions(recording)).toEqual(["snooze", "finish"]); running.stop();
  });
});
