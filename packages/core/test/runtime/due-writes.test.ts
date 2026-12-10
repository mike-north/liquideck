/** Due writes observe ordinary precedence without acquiring a place ahead of input. */
import { describe, expect, it, vi } from "vitest";
import { action, defineActions, defineDeck, defineKeptSource, mountDeck, page, showPage, STREAM_DECK_PLUS_XL, type DueWork, type Effects, type KeptSource, type RunContext, type World } from "../../src/index.js";
import { MONDAY, later, recordingWorld } from "./helpers.js";

/** Deliver deferred outcomes using microtasks only; the mounted clock owns all timing. */
async function deliver(): Promise<void> { for (let turn = 0; turn < 40; turn += 1) await Promise.resolve(); }
/** No visible reader is required for an explicitly registered obligation. */
const deckOf = (sources: readonly KeptSource<unknown>[]) => defineDeck({ device: STREAM_DECK_PLUS_XL, dueSources: sources, pages: [page("home", []), page("other", [])] });
/** Optional owed moment and an independent annotation exercise own-source acknowledgement. */
const timer = (name: string, at: Date, perform: () => Effects) => defineKeptSource({ name, shape: { "at?": "date", note: "integer" }, initial: { at, note: 0 }, due: (data): DueWork | undefined => data.at === undefined ? undefined : { at: data.at, perform } });
/** Fail a fixture loudly rather than silently omitting a context operation. */
function contextOf(recording: ReturnType<typeof recordingWorld>, actionName: string): Omit<RunContext<string>, "secrets"> {
  const context = recording.runs.find(run => run.request.action === actionName)?.request.context;
  if (context === undefined) throw new Error(`Missing ${actionName}`);
  return context;
}

describe.each(Array.from({ length: 20 }, (_, index) => index + 1))("due writes repetition %i", () => {
  it.each([false, true])("a waiting due write cannot hold a superseding press, even on a never-ending read (%s)", async release => {
    const slow = defineKeptSource({ name: "slow", shape: { n: "integer" }, initial: { n: 0 } });
    const note = defineKeptSource({ name: "note", shape: { n: "integer" }, initial: { n: 0 } });
    const { end, press } = defineActions({ exclusive: true }, { end: action(() => undefined), press: action(() => undefined) });
    const { slowPress } = defineActions({ slowPress: action(() => undefined, { expect: () => [slow.patch(() => ({ n: 1 })), note.patch(data => data)] }) });
    const clock = timer("clock", later(1000), () => end()); const recording = recordingWorld(); const load = Promise.withResolvers<unknown>(); const logs: string[] = [];
    const running = mountDeck(deckOf([clock]), {  at: MONDAY, world: { ...recording.world, load: source => source === slow ? load.promise : recording.world.load(source) }, log: line => { logs.push(line); } });
    await deliver(); running.read(note); await deliver(); running.advanceTo(later(1000)); running.perform(slowPress());
    let outcome = "pending"; const writing = contextOf(recording, "end").write(note, () => ({ n: 9 })).then(() => { outcome = "applied"; }, () => { outcome = "rejected"; });
    await deliver(); expect(outcome).toBe("pending");
    // The due request must never propagate its group/source dependencies into ordinary input.
    const { other } = defineActions({ other: action(() => undefined) }); running.perform(other()); running.perform(press());
    expect(recording.runs.map(run => run.request.action)).toEqual(["end", "other", "press"]);
    if (release) { load.resolve(undefined); await deliver(); }
    await deliver(); await writing; expect(outcome).toBe("rejected"); expect(running.read(note).value).toEqual({ n: 0 });
    if (release) expect(recording.runs.map(run => run.request.action)).toEqual(["end", "other", "press", "slowPress"]);
    expect(logs.some(line => line.includes("its write of note was refused"))).toBe(true); running.stop();
  });

  it.each(["body", "expected"] as const)("ordinary writes overtake a parked due request and cancel every remaining part (%s)", async origin => {
    const slow = defineKeptSource({ name: "slow", shape: { n: "integer" }, initial: { n: 0 } });
    const note = defineKeptSource({ name: "note", shape: { n: "integer" }, initial: { n: 0 } });
    const { end, waiting } = defineActions({ exclusive: true }, { end: action(() => undefined), waiting: action(() => undefined, { expect: () => slow.patch(() => ({ n: 1 })) }) });
    const { edit, input } = defineActions({ edit: action(() => undefined, origin === "expected" ? { expect: () => note.patch(() => ({ n: 7 })) } : {}), input: action(() => undefined) });
    const clock = timer("clock", later(1000), () => end().whenWorked(showPage("other"))); const recording = recordingWorld(); const logs: string[] = []; const load = Promise.withResolvers<unknown>();
    const running = mountDeck(deckOf([clock]), {  at: MONDAY, world: { ...recording.world, load: source => source === slow ? load.promise : recording.world.load(source) }, log: line => { logs.push(line); } });
    await deliver(); running.read(note); await deliver(); running.advanceTo(later(1000)); running.perform(waiting());
    const due = contextOf(recording, "end"); let outcome = "pending";
    const writing = due.write(note, () => ({ n: 9 })).then(() => { outcome = "applied"; }, () => { outcome = "rejected"; });
    await deliver(); expect(outcome).toBe("pending"); running.perform(input()); running.perform(edit());
    if (origin === "body") await contextOf(recording, "edit").write(note, () => ({ n: 7 }));
    await deliver(); expect(outcome).toBe("rejected"); await writing;
    expect(outcome).toBe("rejected"); expect(due.signal.aborted).toBe(true); expect(running.read(note).value).toEqual({ n: 7 });
    expect(recording.runs.map(run => run.request.action)).toEqual(["end", "input", "edit"]);
    recording.runs[0]?.work(); await deliver(); expect(running.page).toBe("home");
    expect(logs).toContain(`clock: what was due at ${later(1000).toISOString()}: end: its write of note was refused: a newer ordinary write overtook it`);
    expect(logs.some(line => line.includes("remaining work was cancelled after end's overtaken write"))).toBe(true);
    load.resolve(undefined); await deliver(); expect(running.read(note).value).toEqual({ n: 7 }); running.stop();
  });

  it("a due write waits for an ordinary source operation through its final write", async () => {
    const { end, edit, input } = defineActions({ end: action(() => undefined), edit: action(() => undefined), input: action(() => undefined) });
    const clock = timer("clock", later(1000), () => end()); const recording = recordingWorld(); const running = mountDeck(deckOf([clock]), {  at: MONDAY, world: recording.world });
    await deliver(); running.advanceTo(later(1000)); running.perform(edit()); const ordinary = contextOf(recording, "edit");
    await ordinary.write(clock, data => ({ ...data, note: 1 })); let applied = false;
    const writing = contextOf(recording, "end").write(clock, data => { applied = true; return { ...data, at: undefined }; });
    await deliver(); expect(applied).toBe(false); running.perform(input()); expect(recording.runs).toHaveLength(3);
    recording.runs[1]?.work(); await deliver(); await writing; expect(applied).toBe(true); expect(running.read(clock).value).toEqual({ at: undefined, note: 1 });
    expect(contextOf(recording, "end").signal.aborted).toBe(false); running.stop();
  });

  it.each([false, true])("ready requests keep call order within a piece and scheduled moment then list order across pieces (loaded: %s)", async loaded => {
    const { first, second, third } = defineActions({ first: action(() => undefined), second: action(() => undefined), third: action(() => undefined) });
    const a = timer("a", later(2000), () => first()); const b = timer("b", later(1000), () => second()); const c = timer("c", later(1000), () => third());
    const note = defineKeptSource({ name: "note", shape: { n: "integer" }, initial: { n: 0 } }); const load = Promise.withResolvers<unknown>(); const recording = recordingWorld(); const order: number[] = [];
    const running = mountDeck(deckOf([a, b, c]), {  at: MONDAY, world: { ...recording.world, load: source => source === note ? load.promise : recording.world.load(source) }, log: () => undefined });
    await deliver();
    if (loaded) { running.read(note); load.resolve(undefined); await deliver(); }
    running.advanceTo(later(3000));
    const ask = (name: string, n: number) => contextOf(recording, name).write(note, data => { order.push(n); return { n: data.n + 1 }; });
    const writes = [ask("first", 1), ask("third", 3), ask("second", 2), ask("second", 4)];
    load.resolve(undefined); await deliver(); await Promise.all(writes); expect(order).toEqual([2, 4, 3, 1]); expect(running.read(note).value).toEqual({ n: 4 }); running.stop();
  });

  it("ordinary admission progresses while an applied due write's serial save remains in flight", async () => {
    const { end, edit } = defineActions({ end: action(() => undefined), edit: action(() => undefined) }); const clock = timer("clock", later(1000), () => end());
    const note = defineKeptSource({ name: "note", shape: { n: "integer" }, initial: { n: 0 } }); const recording = recordingWorld();
    const saves: { readonly data: unknown; readonly finish: () => void }[] = [];
    const running = mountDeck(deckOf([clock]), {  at: MONDAY, world: { ...recording.world, keep: (_source, data) => new Promise<void>(resolve => { saves.push({ data, finish: resolve }); }) }, log: () => undefined });
    await deliver(); running.read(note); await deliver(); running.advanceTo(later(1000)); const due = contextOf(recording, "end");
    let dueSaved = false; const first = due.write(note, () => ({ n: 9 })).then(() => { dueSaved = true; }); await deliver();
    running.perform(edit()); let ordinarySaved = false; const second = contextOf(recording, "edit").write(note, () => ({ n: 7 })).then(() => { ordinarySaved = true; });
    expect(running.read(note).value).toEqual({ n: 7 }); expect(saves.map(save => save.data)).toEqual([{ n: 9 }]); expect(dueSaved).toBe(false); expect(ordinarySaved).toBe(false);
    saves[0]?.finish(); await deliver(); await first; expect(saves.map(save => save.data)).toEqual([{ n: 9 }, { n: 7 }]); expect(ordinarySaved).toBe(false);
    saves[1]?.finish(); await second; expect(due.signal.aborted).toBe(false); running.stop();
  });

  it("a settled body releases its unapplied write even when the shared read never finishes", async () => {
    const { end } = defineActions({ end: action(() => undefined) }); const clock = timer("clock", later(1000), () => end());
    const slow = defineKeptSource({ name: "slow", shape: { n: "integer" }, initial: { n: 0 } }); const recording = recordingWorld(); const load = Promise.withResolvers<unknown>();
    const running = mountDeck(deckOf([clock]), {  at: MONDAY, world: { ...recording.world, load: source => source === slow ? load.promise : recording.world.load(source) }, log: () => undefined });
    await deliver(); running.advanceTo(later(1000)); let rejected = false; const writing = contextOf(recording, "end").write(slow, () => ({ n: 9 })).catch(() => { rejected = true; });
    await deliver(); expect(rejected).toBe(false); recording.runs[0]?.work(); await deliver(); await writing; expect(rejected).toBe(true);
    load.resolve(undefined); await deliver(); expect(recording.saves).toHaveLength(0); running.stop();
  });

  it.each(["detach", "stop", "supersede"] as const)("rejects every parked request without waiting for its shared load (%s)", async cause => {
    const { end, press } = defineActions({ exclusive: true }, { end: action(() => undefined), press: action(() => undefined) });
    const clock = timer("clock", later(1000), () => end()); const slow = defineKeptSource({ name: "slow", shape: { n: "integer" }, initial: { n: 0 } });
    const recording = recordingWorld(); const load = Promise.withResolvers<unknown>(); const logs: string[] = []; let changed = 0;
    const running = mountDeck(deckOf([clock]), {  at: MONDAY, world: { ...recording.world, load: source => source === slow ? load.promise : recording.world.load(source) }, log: line => { logs.push(line); } });
    await deliver(); running.advanceTo(later(1000)); const context = contextOf(recording, "end"); let rejected = 0;
    const writes = [1, 2].map(n => context.write(slow, () => { changed += 1; return { n }; }).catch(() => { rejected += 1; }));
    await deliver(); expect(rejected).toBe(0);
    if (cause === "detach") running.handover.retire(); else if (cause === "stop") running.stop(); else running.perform(press());
    await deliver(); await Promise.all(writes); expect(rejected).toBe(2); expect(logs.filter(line => line.includes("its write of slow was refused"))).toHaveLength(2);
    if (cause === "detach") expect(logs.filter(line => line.endsWith("its write of slow was refused: this build detached"))).toHaveLength(2);
    if (cause === "supersede") await expect(context.write(slow, () => ({ n: 3 }))).rejects.toEqual(context.signal.reason);
    load.resolve(undefined); await deliver(); expect(changed).toBe(0); expect(recording.saves).toHaveLength(0); running.stop();
  });

  it("allows only immediately applicable writes from an active dispatched body during grace", async () => {
    const { end } = defineActions({ end: action(() => undefined) }); const clock = timer("clock", later(1000), () => end().whenWorked(showPage("other")));
    const slow = defineKeptSource({ name: "slow", shape: { n: "integer" }, initial: { n: 0 } }); const recording = recordingWorld(); const load = Promise.withResolvers<unknown>(); const logs: string[] = [];
    const running = mountDeck(deckOf([clock]), {  at: MONDAY, world: { ...recording.world, load: source => source === slow ? load.promise : recording.world.load(source) }, log: line => { logs.push(line); } });
    await deliver(); running.advanceTo(later(1000)); running.handover.retire(); const context = contextOf(recording, "end");
    await context.write(clock, data => ({ ...data, at: undefined })); expect(recording.stored.get("clock")).toEqual({ note: 0 });
    await expect(context.write(slow, () => ({ n: 9 }))).rejects.toThrow("it would wait after this build detached");
    load.resolve(undefined); await deliver(); expect(recording.saves.map(save => save.source)).toEqual(["clock"]);
    recording.runs[0]?.work(); await deliver(); expect(running.handover.retirement.pending).toBe(false); expect(running.page).toBe("home");
    await expect(context.write(clock, data => data)).rejects.toThrow(); running.stop();
    const stopped = [...logs];
    await expect(context.write(clock, data => data)).rejects.toThrow();
    expect(logs).toEqual(stopped);
  });

  it.each([false, true])("grace acknowledgement still respects the complete ordinary change (moment moved: %s)", async moved => {
    const { end, edit } = defineActions({ end: action(() => undefined), edit: action(() => undefined) }); const clock = timer("clock", later(1000), () => end()); const recording = recordingWorld(); const logs: string[] = [];
    const running = mountDeck(deckOf([clock]), {  at: MONDAY, world: recording.world, log: line => { logs.push(line); } });
    await deliver(); running.advanceTo(later(1000)); running.perform(edit()); const ordinary = contextOf(recording, "edit"); const due = contextOf(recording, "end");
    await ordinary.write(clock, data => ({ ...data, at: moved ? later(4000) : later(1000), note: 7 })); running.handover.retire();
    // An unfinished ordinary operation cannot gain a parked request during grace.
    await expect(due.write(clock, data => ({ ...data, at: undefined }))).rejects.toThrow("it would wait after this build detached");
    recording.runs[1]?.work(); await deliver(); expect(due.signal.aborted).toBe(moved);
    if (moved) {
      await expect(due.write(clock, data => ({ ...data, at: undefined }))).rejects.toThrow("a complete external change moved or removed its moment");
      expect(running.read(clock).value).toEqual({ at: later(4000), note: 7 });
      expect(logs.some(line => line.includes("a complete external change moved or removed its moment"))).toBe(true);
    } else {
      await due.write(clock, data => ({ ...data, at: undefined })); expect(running.read(clock).value).toEqual({ at: undefined, note: 7 });
      expect(logs.some(line => line.includes("moved or removed"))).toBe(false);
    }
    running.advanceTo(later(5000)); expect(recording.runs.map(run => run.request.action)).toEqual(["end", "edit"]); running.stop();
  });

  it.each(["saved", "failed", "deadline", "world failed"] as const)("only the saved post-success acknowledgement prevents replay (%s)", async outcome => {
    const effect = Promise.withResolvers<undefined>(); const save = Promise.withResolvers<undefined>(); let ended = 0; let writes = 0;
    const { end } = defineActions({ end: action(async (_payload, { write }) => { await effect.promise; ended += 1; await write(clock, data => ({ ...data, at: undefined })); }) });
    const clock = timer("clock", later(1000), () => end()); const recording = recordingWorld(); const logs: string[] = [];
    const world: World = { ...recording.world, perform: async request => { await request.run(request.payload, { ...request.context, secrets: {} }); return undefined; }, keep: async (source, data) => { writes += 1; await save.promise; recording.stored.set(source.name, data); } };
    const running = mountDeck(deckOf([clock]), {  at: MONDAY, world, log: line => { logs.push(line); } }); await deliver(); running.advanceTo(later(1000));
    expect(writes).toBe(0); running.handover.retire();
    if (outcome === "world failed") effect.reject(new Error("end failed")); else effect.resolve(undefined);
    await deliver(); expect(ended).toBe(outcome === "world failed" ? 0 : 1); expect(writes).toBe(outcome === "world failed" ? 0 : 1);
    if (outcome === "saved") save.resolve(undefined); else if (outcome === "failed") save.reject(new Error("disk full")); else if (outcome === "deadline") running.stop();
    await deliver();
    if (outcome === "saved") expect(running.handover.retirement.pending).toBe(false);
    if (outcome === "failed") expect(logs).toContain("clock: could not be kept: disk full");
    if (outcome === "deadline") expect(running.handover.retirement.saving).toBe(true);
    running.stop(); const next = mountDeck(deckOf([clock]), {  at: later(2000), world: recording.world, log: () => undefined }); await deliver();
    expect(recording.runs.map(run => run.request.action)).toEqual(outcome === "saved" ? [] : ["end"]); next.stop();
  });

  it("a write of another listed due source applies and is compared as an external change of that obligation", async () => {
    const { end, chime } = defineActions({ end: action(() => undefined), chime: action(() => undefined) }); const clock = timer("clock", later(1000), () => end()); const other = timer("other", later(9000), () => chime());
    const recording = recordingWorld(); const logs: string[] = []; const running = mountDeck(deckOf([clock, other]), {  at: MONDAY, world: recording.world, log: line => { logs.push(line); } });
    await deliver(); running.advanceTo(later(1000)); let changed = false;
    await contextOf(recording, "end").write(other, data => { changed = true; return { ...data, at: undefined }; });
    expect(changed).toBe(true); expect(recording.saves.map(save => save.source)).toEqual(["other"]); expect(logs.some(line => line.includes("was refused"))).toBe(false);
    recording.runs[0]?.work(); await deliver();
    expect(logs).toContain(`other: what was due at ${later(9000).toISOString()} was not performed: a complete external change moved or removed its moment`);
    running.advanceTo(later(10000)); expect(recording.runs.map(run => run.request.action)).toEqual(["end"]); running.stop();
  });

  it("a throwing refusal logger and fallback cannot retain parked promises", async () => {
    const { end } = defineActions({ end: action(() => undefined) }); const clock = timer("clock", later(1000), () => end()); const slow = defineKeptSource({ name: "slow", shape: { n: "integer" }, initial: { n: 0 } }); const recording = recordingWorld();
    const fallback = vi.spyOn(console, "error").mockImplementation(() => { throw new Error("fallback"); });
    try {
      const running = mountDeck(deckOf([clock]), {  at: MONDAY, world: { ...recording.world, load: source => source === slow ? new Promise(() => undefined) : recording.world.load(source) }, log: () => { throw new Error("logger"); } });
      await deliver(); running.advanceTo(later(1000)); let rejected = 0; const writes = [1, 2].map(n => contextOf(recording, "end").write(slow, () => ({ n })).catch(() => { rejected += 1; }));
      await deliver(); expect(rejected).toBe(0); running.handover.retire(); await deliver(); await Promise.all(writes); expect(rejected).toBe(2); running.stop();
    } finally { fallback.mockRestore(); }
  });
});
