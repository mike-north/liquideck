/** Ordinary edits validate against the same ordered field restoration they actually perform. */
import { describe, expect, it } from "vitest";
import { action, defineActions, defineDeck, defineKeptSource, mountDeck, page, STREAM_DECK_PLUS_XL, type DueWork, type Effects, type KeptSource } from "../../src/index.js";
import { MONDAY, contextOf, later, recordingWorld } from "./helpers.js";

/** Deliver controlled world replies without a wall-clock delay. */
async function deliver(): Promise<void> { for (let turn = 0; turn < 40; turn += 1) await Promise.resolve(); }
/** Registered obligations do not require a visible reader. */
const deckOf = (sources: readonly KeptSource<unknown>[]) => defineDeck({ device: STREAM_DECK_PLUS_XL, dueSources: sources, pages: [page("home", [])] });
/** Keep scheduling separate from annotation fields unless the test exercises consumption. */
const timer = (perform: () => Effects) => defineKeptSource({ name: "timer", shape: { at: "date" }, initial: { at: later(1000) }, due: (data): DueWork => ({ at: data.at, perform }) });

describe.each(Array.from({ length: 20 }, (_, index) => index + 1))("due field restoration repetition %i", () => {
  it.each(["one action", "two actions"] as const)("overtaking aborts every remaining body after group cancellation and leaves the end owed (%s)", async admission => {
    const focus = defineKeptSource({ name: "focus", shape: { at: "date", ended: "boolean", note: "integer" }, initial: { at: later(1000), ended: false, note: 0 }, due: (data): DueWork | undefined => data.ended ? undefined : { at: data.at, perform: () => [prepare(), end(), feedback()] } });
    const flag = defineKeptSource({ name: "flag", shape: { on: "boolean" }, initial: { on: false } });
    const { prepare, replace } = defineActions({ exclusive: true }, { prepare: action(() => undefined), replace: action(() => undefined, admission === "one action" ? { expect: () => focus.patch(data => ({ ...data, note: 6 })) } : {}) });
    const { end, feedback, edit, annotate } = defineActions({ end: action(() => undefined, { expect: () => focus.patch(data => ({ ...data, ended: true })) }), feedback: action(() => undefined, { expect: () => flag.patch(() => ({ on: true })) }), edit: action(() => undefined), annotate: action(() => undefined, { expect: () => focus.patch(data => ({ ...data, note: 6 })) }) });
    const world = recordingWorld(); const definition = deckOf([focus]); const running = mountDeck(definition, {  at: MONDAY, world: world.world, log: () => undefined });
    await deliver(); running.advanceTo(later(1000)); await deliver(); running.perform(edit());
    await contextOf(world, "edit").write(focus, data => ({ ...data, note: 5 }));
    let outcome = "waiting"; const waiting = contextOf(world, "end").write(focus, data => ({ ...data, note: 99 })).then(() => { outcome = "applied"; }, () => { outcome = "refused"; });
    await deliver(); expect(outcome).toBe("waiting"); running.perform(admission === "one action" ? replace() : [replace(), annotate()]); await deliver(); await waiting;
    expect(outcome).toBe("refused");
    for (const name of ["prepare", "end", "feedback"]) expect(contextOf(world, name).signal.aborted).toBe(true);
    expect(running.read(focus).value).toEqual({ at: later(1000), ended: false, note: 6 }); expect(running.read(flag).value).toEqual({ on: false });
    // An external body may tolerate a rejected write and resolve later. It
    // cannot turn its cancelled expectation into durable completion.
    for (const run of world.runs) if (run.request.action === "end" || run.request.action === "feedback") run.work(); await deliver();
    expect(world.stored.get("focus")).toEqual({ at: later(1000).toISOString(), ended: false, note: 6 }); expect(world.stored.get("flag")).toEqual({ on: false }); running.stop();
    const before = world.runs.length; const restarted = mountDeck(definition, {  at: later(2000), world: world.world, log: () => undefined }); await deliver();
    expect(world.runs.slice(before).filter(run => run.request.action === "end")).toHaveLength(1); restarted.stop();
  });

  it("group restoration precedes the overtaken body's restoration of the same field", async () => {
    const note = defineKeptSource({ name: "note", shape: { level: "integer", revision: "integer" }, initial: { level: 0, revision: 0 } });
    const { due } = defineActions({ due: action(() => undefined, { expect: () => note.patch(data => ({ ...data, level: 1 })) }) });
    const seen: number[] = [];
    const { select, replace } = defineActions({ exclusive: true }, { select: action(() => undefined, { expect: () => note.patch(data => ({ ...data, level: 2 })) }), replace: action(() => undefined, { expect: () => note.patch(data => { seen.push(data.level); return { ...data, revision: 6 }; }) }) });
    const clock = timer(() => due()); const world = recordingWorld(); const running = mountDeck(deckOf([clock]), {  at: MONDAY, world: world.world, log: () => undefined });
    await deliver(); running.advanceTo(later(1000)); await deliver(); running.perform(select());
    let refused = false; const waiting = contextOf(world, "due").write(note, data => data).catch(() => { refused = true; }); await deliver(); expect(refused).toBe(false);
    running.perform(replace()); await deliver(); await waiting;
    expect(refused).toBe(true); expect(seen).toEqual([0]); expect(running.read(note).value).toEqual({ level: 0, revision: 6 }); running.stop();
  });

  it("a run restored by group supersession is not restored again in the overtaking preview", async () => {
    const note = defineKeptSource({ name: "note", shape: { level: "integer", revision: "integer" }, initial: { level: 0, revision: 0 } }); const seen: number[] = [];
    const { overlay, edit } = defineActions({ overlay: action(() => undefined, { expect: () => note.patch(data => ({ ...data, level: 1 })) }), edit: action(() => undefined) });
    const { reset, replace } = defineActions({ exclusive: true }, { reset: action(() => undefined, { expect: () => note.patch(data => ({ ...data, level: 0 })) }), replace: action(() => undefined, { expect: () => note.patch(data => { seen.push(data.level); return { ...data, revision: 6 }; }) }) });
    // The cycle 0 -> 1 -> 0 makes an extra restoration observable: after
    // reset returns to 1 and overlay returns to 0, reset must not run again.
    const clock = timer(() => [overlay(), reset()]); const world = recordingWorld(); const running = mountDeck(deckOf([clock]), {  at: MONDAY, world: world.world, log: () => undefined });
    await deliver(); running.advanceTo(later(1000)); await deliver(); running.perform(edit()); await contextOf(world, "edit").write(note, data => data);
    let refused = false; const waiting = contextOf(world, "overlay").write(note, data => data).catch(() => { refused = true; }); await deliver(); expect(refused).toBe(false);
    running.perform(replace()); await deliver(); await waiting;
    expect(seen).toEqual([0]); expect(contextOf(world, "overlay").signal.aborted).toBe(true); expect(running.read(note).value).toEqual({ level: 0, revision: 6 }); running.stop();
  });

  it("a multi-source ordinary expectation writes only after the whole due piece is taken back", async () => {
    const first = defineKeptSource({ name: "first", shape: { level: "integer", revision: "integer" }, initial: { level: 0, revision: 0 } });
    const second = defineKeptSource({ name: "second", shape: { level: "integer", revision: "integer" }, initial: { level: 0, revision: 0 } });
    const { due, edit, replace } = defineActions({ due: action(() => undefined, { expect: () => [first.patch(data => ({ ...data, level: 1 })), second.patch(data => ({ ...data, level: 1 }))] }), edit: action(() => undefined),
      replace: action(() => undefined, { expect: () => [first.patch(data => ({ ...data, level: 1, revision: 6 })), second.patch(data => ({ ...data, revision: 6 }))] }) });
    const clock = timer(() => due()); const world = recordingWorld(); const running = mountDeck(deckOf([clock]), {  at: MONDAY, world: world.world, log: () => undefined });
    await deliver(); running.advanceTo(later(1000)); await deliver(); running.perform(edit()); await contextOf(world, "edit").write(second, data => ({ ...data, revision: 5 }));
    let refused = false; const waiting = contextOf(world, "due").write(second, data => data).catch(() => { refused = true; }); await deliver(); expect(refused).toBe(false);
    // The new first.level intentionally equals the due expectation's value.
    // A later take-back inside this same ordinary set would erase it.
    running.perform(replace()); await deliver(); await waiting;
    expect(running.read(first).value).toEqual({ level: 1, revision: 6 }); expect(running.read(second).value).toEqual({ level: 0, revision: 6 });
    expect(world.stored.get("first")).toEqual({ level: 1, revision: 6 }); expect(refused).toBe(true); running.stop();
  });

  it("an older held write validates against an expectation owned by a newer due request", async () => {
    const note = defineKeptSource({ name: "note", shape: { level: "integer", revision: "integer" }, initial: { level: 0, revision: 0 } }); const slow = defineKeptSource({ name: "slow", shape: { n: "integer" }, initial: { n: 0 } });
    const { due } = defineActions({ due: action(() => undefined, { expect: () => note.patch(data => ({ ...data, level: 1 })) }) });
    const { edit, blocked } = defineActions({ exclusive: true }, { edit: action(() => undefined), blocked: action(() => undefined, { expect: () => slow.patch(() => { throw new Error("declined press"); }) }) });
    const clock = timer(() => due()); const world = recordingWorld(); const load = Promise.withResolvers<unknown>(); const seen: number[] = [];
    const running = mountDeck(deckOf([clock]), {  at: MONDAY, world: { ...world.world, load: source => source === slow ? load.promise : world.world.load(source) }, log: () => undefined });
    await deliver(); running.advanceTo(later(1000)); await deliver(); running.perform(edit()); running.perform(blocked());
    const older = contextOf(world, "edit").write(note, data => { seen.push(data.level); return { ...data, revision: 6 }; });
    let outcome = "waiting"; const newer = contextOf(world, "due").write(note, data => ({ ...data, revision: 99 })).then(() => { outcome = "applied"; }, () => { outcome = "refused"; });
    await deliver(); expect(seen).toEqual([]); load.resolve(undefined); await deliver(); await older;
    expect(seen).toEqual([1]); expect(running.read(note).value).toEqual({ level: 1, revision: 6 }); expect(outcome).toBe("waiting"); expect(contextOf(world, "due").signal.aborted).toBe(false);
    world.runs.find(run => run.request.action === "edit")?.work(); await deliver(); expect(outcome).toBe("applied"); await newer; running.stop();
  });
});
