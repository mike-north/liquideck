/** Ordinary precedence includes field restoration; retirement withdraws waiting write authority. */
import { describe, expect, it } from "vitest";
import { action, defineActions, defineDeck, defineKeptSource, mountDeck, page, STREAM_DECK_PLUS_XL, type DueWork, type Effects, type KeptSource, type RunContext } from "../../src/index.js";
import { MONDAY, later, recordingWorld } from "./helpers.js";

/** Deliver controlled promise outcomes without advancing wall time. */
async function deliver(): Promise<void> { for (let turn = 0; turn < 40; turn += 1) await Promise.resolve(); }
/** Obligations are registered even when no visible control reads them. */
const deckOf = (sources: readonly KeptSource<unknown>[]) => defineDeck({ device: STREAM_DECK_PLUS_XL, dueSources: sources, pages: [page("home", [])] });
/** A separate timer lets expected annotation fields have an independent take-back. */
const timer = (perform: () => Effects) => defineKeptSource({ name: "timer", shape: { "at?": "date" }, initial: { at: later(1000) }, due: (data): DueWork | undefined => data.at === undefined ? undefined : { at: data.at, perform } });
/** Public run contexts keep the tests independent of runtime queue representation. */
function contextOf(world: ReturnType<typeof recordingWorld>, name: string): Omit<RunContext<string>, "secrets"> {
  const context = world.runs.find(run => run.request.action === name)?.request.context;
  if (context === undefined) throw new Error(`No dispatched ${name}`);
  return context;
}

describe.each(Array.from({ length: 20 }, (_, index) => index + 1))("due write boundaries repetition %i", () => {
  it.each(["body", "expectation"] as const)("an overtaking ordinary change starts from restored fields (%s)", async origin => {
    const annotation = defineKeptSource({ name: "annotation", shape: { highlighted: "boolean", revision: "integer" }, initial: { highlighted: false, revision: 0 } });
    const { finish } = defineActions({ finish: action(() => undefined, { expect: () => annotation.patch(data => ({ ...data, highlighted: true })) }) });
    const { edit, revise } = defineActions({ edit: action(() => undefined), revise: action(() => undefined, { expect: () => annotation.patch(data => ({ ...data, revision: 6 })) }) });
    const clock = timer(() => finish()); const world = recordingWorld(); const running = mountDeck(deckOf([clock]), {  at: MONDAY, world: world.world, log: () => undefined });
    await deliver(); running.advanceTo(later(1000)); await deliver(); running.perform(edit());
    const editor = contextOf(world, "edit"); await editor.write(annotation, data => ({ ...data, revision: 5 }));
    let outcome = "waiting"; const due = contextOf(world, "finish");
    const waiting = due.write(annotation, data => ({ ...data, revision: 99 })).then(() => { outcome = "applied"; }, () => { outcome = "refused"; });
    await deliver(); expect(outcome).toBe("waiting");
    if (origin === "body") await editor.write(annotation, data => ({ ...data, revision: 6 })); else running.perform(revise());
    await deliver(); expect(outcome).toBe("refused"); await waiting;
    expect(due.signal.aborted).toBe(true);
    expect(running.read(annotation).value).toEqual({ highlighted: false, revision: 6 });
    expect(world.stored.get("annotation")).toEqual({ highlighted: false, revision: 6 }); running.stop();
  });

  it("ordinary exclusive supersession retains the same field-restoration rule", async () => {
    const annotation = defineKeptSource({ name: "annotation", shape: { highlighted: "boolean", revision: "integer" }, initial: { highlighted: false, revision: 0 } });
    const { select, replace } = defineActions({ exclusive: true }, { select: action(() => undefined, { expect: () => annotation.patch(data => ({ ...data, highlighted: true })) }), replace: action(() => undefined) });
    const { edit } = defineActions({ edit: action(() => undefined) }); const world = recordingWorld();
    const running = mountDeck(deckOf([]), {  at: MONDAY, world: world.world, log: () => undefined }); running.read(annotation); await deliver();
    running.perform(select()); running.perform(edit()); await contextOf(world, "edit").write(annotation, data => ({ ...data, revision: 6 })); running.perform(replace()); await deliver();
    expect(running.read(annotation).value).toEqual({ highlighted: false, revision: 6 }); running.stop();
  });

  it.each(["body", "expectation"] as const)("cancelling an expectation-consuming end leaves the saved record owed (%s)", async origin => {
    const focus = defineKeptSource({ name: "focus", shape: { at: "date", ended: "boolean", note: "integer" }, initial: { at: later(1000), ended: false, note: 0 }, due: (data): DueWork | undefined => data.ended ? undefined : { at: data.at, perform: () => end() } });
    const { end, edit, annotate } = defineActions({ end: action(() => undefined, { expect: () => focus.patch(data => ({ ...data, ended: true })) }), edit: action(() => undefined), annotate: action(() => undefined, { expect: () => focus.patch(data => ({ ...data, note: 6 })) }) });
    const world = recordingWorld(); const definition = deckOf([focus]); const running = mountDeck(definition, {  at: MONDAY, world: world.world, log: () => undefined });
    await deliver(); running.advanceTo(later(1000)); running.perform(edit()); const editor = contextOf(world, "edit");
    await editor.write(focus, data => ({ ...data, note: 5 })); let refused = false;
    const waiting = contextOf(world, "end").write(focus, data => data).catch(() => { refused = true; }); await deliver(); expect(refused).toBe(false);
    if (origin === "body") await editor.write(focus, data => ({ ...data, note: 6 })); else running.perform(annotate());
    await deliver(); await waiting; expect(refused).toBe(true);
    expect(world.stored.get("focus")).toEqual({ at: later(1000).toISOString(), ended: false, note: 6 }); running.stop();
    const before = world.runs.length; const restarted = mountDeck(definition, {  at: later(2000), world: world.world, log: () => undefined }); await deliver();
    expect(world.runs.slice(before).map(run => run.request.action)).toEqual(["end"]); restarted.stop();
  });

  it.each(["body", "expectation"] as const)("a refused ordinary change leaves a parked due piece intact (%s)", async origin => {
    const note = defineKeptSource({ name: "note", shape: { n: "integer" }, initial: { n: 0 } });
    // The due expectation leaves n=1 in memory, but cancelling it restores n=0.
    // This edit is valid only before restoration and must therefore be refused.
    const change = (data: { readonly n: number }) => { if (data.n === 0) throw new Error("invalid edit"); return { n: 2 }; };
    const { end, edit, invalid } = defineActions({ end: action(() => undefined, { expect: () => note.patch(() => ({ n: 1 })) }), edit: action(() => undefined), invalid: action(() => undefined, { expect: () => note.patch(change) }) });
    const clock = timer(() => end()); const world = recordingWorld(); const running = mountDeck(deckOf([clock]), {  at: MONDAY, world: world.world, log: () => undefined });
    await deliver(); running.advanceTo(later(1000)); await deliver(); running.perform(edit()); const editor = contextOf(world, "edit"); await editor.write(note, data => data);
    const due = contextOf(world, "end"); let refused = false; const waiting = due.write(note, () => ({ n: 9 })).catch(() => { refused = true; }); await deliver();
    if (origin === "body") await expect(editor.write(note, change)).rejects.toThrow("invalid edit"); else running.perform(invalid());
    await deliver(); expect(refused).toBe(false); expect(due.signal.aborted).toBe(false); expect(running.read(note).value).toEqual({ n: 1 }); running.stop(); await waiting;
  });

  it("an older held ordinary write applies before the later due request without overtaking it", async () => {
    const note = defineKeptSource({ name: "note", shape: { n: "integer" }, initial: { n: 0 } }); const slow = defineKeptSource({ name: "slow", shape: { n: "integer" }, initial: { n: 0 } });
    const { edit, blocked } = defineActions({ exclusive: true }, { edit: action(() => undefined), blocked: action(() => undefined, { expect: () => slow.patch(() => { throw new Error("declined press"); }) }) });
    const { end } = defineActions({ end: action(() => undefined) }); const clock = timer(() => end()); const world = recordingWorld(); const load = Promise.withResolvers<unknown>();
    const running = mountDeck(deckOf([clock]), {  at: MONDAY, world: { ...world.world, load: source => source === slow ? load.promise : world.world.load(source) }, log: () => undefined });
    await deliver(); running.read(note); await deliver(); running.advanceTo(later(1000)); running.perform(edit()); running.perform(blocked());
    const ordered: string[] = []; const first = contextOf(world, "edit").write(note, () => { ordered.push("ordinary"); return { n: 3 }; });
    let outcome = "waiting"; const due = contextOf(world, "end"); const second = due.write(note, () => { ordered.push("due"); return { n: 4 }; }).then(() => { outcome = "applied"; }, () => { outcome = "refused"; });
    await deliver(); expect(ordered).toEqual([]); expect(outcome).toBe("waiting");
    // The earlier press refuses after loading, so it never supersedes edit.
    // Edit's older held write can then apply while its own operation stays open.
    load.resolve(undefined); await deliver(); await first; expect(ordered).toEqual(["ordinary"]); expect(outcome).toBe("waiting");
    world.runs.find(run => run.request.action === "edit")?.work(); await deliver();
    expect(outcome).toBe("applied"); await second; expect(ordered).toEqual(["ordinary", "due"]); expect(due.signal.aborted).toBe(false); running.stop();
  });

  it.each(["applied", "refused"] as const)("a removed request has no abort listener left to report a second outcome (%s)", async outcome => {
    const { end, press } = defineActions({ exclusive: true }, { end: action(() => undefined), press: action(() => undefined) }); const clock = timer(() => end());
    const world = recordingWorld(); const logs: string[] = []; const running = mountDeck(deckOf([clock]), {  at: MONDAY, world: world.world, log: line => { logs.push(line); } });
    await deliver(); running.advanceTo(later(1000)); const due = contextOf(world, "end");
    if (outcome === "applied") await due.write(clock, () => ({ at: undefined })); else await expect(due.write(clock, () => { throw new Error("declined change"); })).rejects.toThrow("declined change");
    expect(logs.filter(line => line.includes("its write of timer was refused"))).toHaveLength(outcome === "refused" ? 1 : 0);
    running.perform(press()); await deliver(); expect(due.signal.aborted).toBe(true);
    expect(logs.filter(line => line.includes("its write of timer was refused"))).toHaveLength(outcome === "refused" ? 1 : 0); running.stop();
  });

  it.each(["event", "due check"] as const)("a grace write cannot await the current synchronous admission turn (%s)", async during => {
    const note = defineKeptSource({ name: "note", shape: { n: "integer" }, initial: { n: 0 } }); const other = defineKeptSource({ name: "other", shape: { n: "integer" }, initial: { n: 0 } });
    const { end, input } = defineActions({ end: action(() => undefined), input: action(() => undefined) }); const clock = timer(() => end()); const world = recordingWorld();
    let nested: Promise<void> | undefined; let refused = false; let entering = false; const logs: string[] = [];
    const attempt = () => { nested = due.write(other, () => ({ n: 9 })).catch(() => { refused = true; }); };
    const running = mountDeck(deckOf([clock]), {  at: MONDAY, world: { ...world.world,
      perform: request => { if (request.action === "input") attempt(); return world.world.perform(request); },
      keep: (source, data) => { if (entering && source === note) { entering = false; attempt(); } return world.world.keep(source, data); },
    }, log: line => { logs.push(line); } });
    await deliver(); running.read(note); running.read(other); await deliver(); running.advanceTo(later(1000)); const due = contextOf(world, "end"); running.handover.retire();
    if (during === "event") running.perform(input()); else { entering = true; await due.write(note, () => ({ n: 1 })); }
    await deliver(); expect(refused).toBe(true); await nested; expect(running.read(other).value).toEqual({ n: 0 });
    expect(logs).toContain(`timer: what was due at ${later(1000).toISOString()}: end: its write of other was refused: it would wait after this build detached`); running.stop();
  });

  it("a grace refusal does not announce a waiting write before rejecting it", async () => {
    const note = defineKeptSource({ name: "note", shape: { n: "integer" }, initial: { n: 0 } }); const { end, edit } = defineActions({ end: action(() => undefined), edit: action(() => undefined) }); const clock = timer(() => end()); const world = recordingWorld(); const logs: string[] = [];
    const running = mountDeck(deckOf([clock]), {  at: MONDAY, world: world.world, log: line => { logs.push(line); } }); await deliver(); running.advanceTo(later(1000)); running.perform(edit());
    await contextOf(world, "edit").write(note, () => ({ n: 2 })); running.handover.retire(); await expect(contextOf(world, "end").write(note, () => ({ n: 9 }))).rejects.toThrow("it would wait after this build detached");
    expect(logs.some(line => line.includes("is waiting"))).toBe(false); expect(running.read(note).value).toEqual({ n: 2 }); running.stop();
  });

  it("an active deck's saved own-source acknowledgement prevents another ending after restart", async () => {
    const { end } = defineActions({ end: action(() => undefined) }); const clock = timer(() => end()); const world = recordingWorld(); const definition = deckOf([clock]);
    const running = mountDeck(definition, {  at: MONDAY, world: world.world, log: () => undefined }); await deliver(); running.advanceTo(later(1000));
    await contextOf(world, "end").write(clock, () => ({ at: undefined })); world.runs[0]?.work(); await deliver(); expect(world.stored.get("timer")).toEqual({}); running.stop();
    const restarted = mountDeck(definition, {  at: later(2000), world: world.world, log: () => undefined }); await deliver(); expect(world.runs.map(run => run.request.action)).toEqual(["end"]); restarted.stop();
  });

  it.each(["source", "group"] as const)("a write wait names its actual ordinary blocker (%s)", async blocker => {
    const slow = defineKeptSource({ name: "slow", shape: { n: "integer" }, initial: { n: 0 } }); const note = defineKeptSource({ name: "note", shape: { n: "integer" }, initial: { n: 0 } });
    const group = defineActions({ exclusive: true }, { end: action(() => undefined), blocked: action(() => undefined, { expect: () => slow.patch(data => data) }) });
    const { blockedSource } = defineActions({ blockedSource: action(() => undefined, { expect: () => [slow.patch(data => data), note.patch(data => data)] }) });
    const clock = timer(() => group.end()); const world = recordingWorld(); const logs: string[] = [];
    const running = mountDeck(deckOf([clock]), {  at: MONDAY, world: { ...world.world, load: source => source === slow ? new Promise(() => undefined) : world.world.load(source) }, log: line => { logs.push(line); } });
    await deliver(); running.read(note); await deliver(); running.advanceTo(later(1000)); running.perform(blocker === "group" ? group.blocked() : blockedSource());
    const due = contextOf(world, "end"); const requests = [1, 2].map(n => due.write(note, () => ({ n })).catch(() => undefined)); await deliver();
    const reason = blocker === "group" ? "a press of its exclusive group is waiting" : "an ordinary press changing note is waiting";
    expect(logs.filter(line => line === `timer: what was due at ${later(1000).toISOString()}: end: its write of note is waiting: ${reason}`)).toHaveLength(2);
    running.handover.retire(); await Promise.all(requests); running.stop();
  });

  it("names an earlier held ordinary write as the due write's blocker", async () => {
    const note = defineKeptSource({ name: "note", shape: { n: "integer" }, initial: { n: 0 } });
    const slow = defineKeptSource({ name: "slow", shape: { n: "integer" }, initial: { n: 0 } });
    const { edit, blocked } = defineActions({ exclusive: true }, { edit: action(() => undefined), blocked: action(() => undefined, { expect: () => slow.patch(() => { throw new Error("declined"); }) }) });
    const { end } = defineActions({ end: action(() => undefined) }); const clock = timer(() => end()); const world = recordingWorld(); const load = Promise.withResolvers<unknown>(); const logs: string[] = [];
    const running = mountDeck(deckOf([clock]), {  at: MONDAY, world: { ...world.world, load: source => source === slow ? load.promise : world.world.load(source) }, log: line => { logs.push(line); } });
    await deliver(); running.read(note); await deliver(); running.advanceTo(later(1000)); running.perform(edit()); running.perform(blocked());
    const first = contextOf(world, "edit").write(note, () => ({ n: 3 })).catch(() => undefined);
    const second = contextOf(world, "end").write(note, () => ({ n: 4 })).catch(() => undefined); await deliver();
    expect(logs).toContain(`timer: what was due at ${later(1000).toISOString()}: end: its write of note is waiting: an ordinary write of note is waiting`);
    running.stop(); await Promise.all([first, second]);
  });

  it.each([false, true])("a grace write starts no load of unavailable data (previous failure: %s)", async failed => {
    const { end } = defineActions({ end: action(() => undefined) }); const clock = timer(() => end()); const note = defineKeptSource({ name: "note", shape: { n: "integer" }, initial: { n: 0 } }); const world = recordingWorld(); let reads = 0;
    const running = mountDeck(deckOf([clock]), {  at: MONDAY, world: { ...world.world, load: source => { if (source === note) { reads += 1; return Promise.reject(new Error("unavailable")); } return world.world.load(source); } }, log: () => undefined });
    await deliver(); if (failed) { running.read(note); await deliver(); } running.advanceTo(later(1000)); running.handover.retire();
    await expect(contextOf(world, "end").write(note, () => ({ n: 9 }))).rejects.toThrow("it would wait after this build detached");
    expect(reads).toBe(failed ? 1 : 0); running.stop();
  });

  it("a replug leaves a parked due write on its in-flight load, and a failed load refuses it", async () => {
    const { end } = defineActions({ end: action(() => undefined) }); const clock = timer(() => end());
    const slow = defineKeptSource({ name: "slow", shape: { n: "integer" }, initial: { n: 0 } });
    const world = recordingWorld(); const load = Promise.withResolvers<unknown>(); const logs: string[] = []; let loads = 0;
    const running = mountDeck(deckOf([clock]), {  at: MONDAY, world: { ...world.world, load: source => { if (source !== slow) return world.world.load(source); loads += 1; return load.promise; } }, log: line => { logs.push(line); } });
    await deliver(); running.advanceTo(later(1000)); let outcome = "parked";
    const writing = contextOf(world, "end").write(slow, () => ({ n: 9 })).then(() => { outcome = "applied"; }, () => { outcome = "refused"; });
    await deliver(); expect(loads).toBe(1);
    running.replugged(); await deliver();
    // The replug neither reloads the loading source nor settles the request.
    expect(loads).toBe(1); expect(outcome).toBe("parked");
    load.reject(new Error("unreadable")); await deliver(); await writing;
    expect(outcome).toBe("refused"); expect(world.saves.filter(save => save.source === "slow")).toHaveLength(0);
    expect(logs).toContain(`timer: what was due at ${later(1000).toISOString()}: end: its write of slow was refused: slow could not be read: unreadable`); running.stop();
  });

  it("replug reloads a failed source without retrying its refused due write", async () => {
    const { end } = defineActions({ end: action(() => undefined) }); const clock = timer(() => end());
    const slow = defineKeptSource({ name: "slow", shape: { n: "integer" }, initial: { n: 0 } });
    const world = recordingWorld(); const load = Promise.withResolvers<unknown>(); const logs: string[] = []; let loads = 0;
    const running = mountDeck(deckOf([clock]), {  at: MONDAY, world: { ...world.world, load: source => {
      if (source !== slow) return world.world.load(source);
      loads += 1; return loads === 1 ? load.promise : Promise.resolve({ n: 2 });
    } }, log: line => { logs.push(line); } });
    await deliver(); running.advanceTo(later(1000));
    const writing = contextOf(world, "end").write(slow, () => ({ n: 9 }));
    const refused = expect(writing).rejects.toThrow("slow could not be read: unreadable");
    await deliver(); load.reject(new Error("unreadable")); await refused;
    running.replugged(); await deliver();
    expect(loads).toBe(2); expect(running.read(slow).value).toEqual({ n: 2 });
    // Settlement must not make an already-attempted end eligible again.
    expect(world.runs.map(run => run.request.action)).toEqual(["end"]);
    world.runs[0]?.work(); await deliver();
    expect(world.runs.map(run => run.request.action)).toEqual(["end"]); expect(world.saves.filter(save => save.source === "slow")).toHaveLength(0);
    expect(logs.filter(line => line === `timer: what was due at ${later(1000).toISOString()} is still due after its actions settled; not repeated in this mount`)).toHaveLength(1);
    running.stop();
  });

  it("retirement comparison emits no new planning-failure diagnostic", async () => {
    const { end, edit } = defineActions({ end: action(() => undefined), edit: action(() => undefined) });
    const clock = defineKeptSource({ name: "timer", shape: { at: "date", broken: "boolean" }, initial: { at: later(1000), broken: false }, due: (data): DueWork => { if (data.broken) throw new Error("invalid obligation"); return { at: data.at, perform: () => end() }; } });
    const world = recordingWorld(); const logs: string[] = []; const running = mountDeck(deckOf([clock]), {  at: MONDAY, world: world.world, log: line => { logs.push(line); } }); await deliver(); running.advanceTo(later(1000)); running.perform(edit());
    await contextOf(world, "edit").write(clock, data => ({ ...data, broken: true })); running.handover.retire(); world.runs[1]?.work(); await deliver();
    expect(logs.some(line => line.includes("what is due could not be worked out"))).toBe(false); running.stop();
  });
});
