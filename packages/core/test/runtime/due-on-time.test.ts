/**
 * Due work is an on-time opportunity of a running deck. These outcomes
 * pin the clock boundary, busy-group loss and ordinary press ownership;
 * no queue or restart is allowed to recover a missed opportunity.
 */
import { describe, expect, it } from "vitest";
import { action, defineActions, defineKeptSource, key, mountDeck, type DueWork, type KeptSource, type World } from "../../src/index.js";
import { flush, oneKey, recordingWorld } from "./helpers.js";

/** Fixed instants keep the clock contract independent of the host zone. */
const at = (minutes: number): Date => new Date(Date.UTC(2026, 10, 2, 18, minutes));
const reading = (...sources: readonly KeptSource<unknown>[]) => oneKey(key({ read: (view) => sources.map((source) => view.data(source)), show: () => null }));
const busy = `work: what was due at ${at(30).toISOString()} was not performed: its exclusive group was busy`;

/** A timer whose expected ending can be rolled back under ordinary action rules. */
function timer(exclusive = true) {
  const work = defineKeptSource({ name: "work", shape: { at: "date", ended: "boolean" }, initial: { at: at(30), ended: false }, due: (data): DueWork | undefined => data.ended ? undefined : { at: data.at, perform: (now) => end(now) } });
  const note = defineKeptSource({ name: "note", shape: { n: "integer" }, initial: { n: 0 } });
  const { end, press } = defineActions({ exclusive }, {
    end: action<Date>(() => undefined, { expect: () => work.patch((data) => ({ ...data, ended: true })) }),
    press: action(() => undefined, { expect: () => note.patch(() => ({ n: 1 })) }),
  });
  const { move } = defineActions({ move: action<Date>(() => undefined, { expect: (moment) => work.patch(() => ({ at: moment, ended: false })) }) });
  return { work, note, end, press, move };
}

describe("on-time due work", () => {
  for (const jump of [false, true]) {
    it(`performs once at ${jump ? "the end of a clock jump" : "its moment"}`, async () => {
      const { work } = timer();
      const recording = recordingWorld();
      const lines: string[] = [];
      const live = mountDeck(reading(work), { at: at(25), world: recording.world, log: (line) => lines.push(line) });
      await flush();
      live.advanceTo(at(29));
      await flush();
      expect(recording.runs).toHaveLength(0);
      live.advanceTo(at(jump ? 45 : 30));
      await flush();
      expect(recording.runs.map(({ request }) => [request.action, request.payload])).toEqual([["end", at(jump ? 45 : 30)]]);
      recording.runs[0]?.work();
      await flush();
      live.advanceTo(at(50));
      await flush();
      expect(recording.runs).toHaveLength(1);
      expect(lines).toEqual([]);
      live.stop();
    });
  }

  it("replaces a pending moment before it arrives", async () => {
    const { work, move } = timer();
    const recording = recordingWorld();
    const live = mountDeck(reading(work), { at: at(25), world: recording.world });
    await flush();
    live.perform(move(at(40)));
    recording.runs[0]?.work();
    await flush();
    live.advanceTo(at(30));
    await flush();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["move"]);
    live.advanceTo(at(40));
    await flush();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["move", "end"]);
    live.stop();
  });

  it("skips a busy press's group without undoing it, never recovers that moment, and performs a later one", async () => {
    const { work, note, press, move } = timer();
    const recording = recordingWorld();
    const lines: string[] = [];
    const live = mountDeck(reading(work, note), { at: at(25), world: recording.world, log: (line) => lines.push(line) });
    await flush();
    live.perform(press());
    live.advanceTo(at(30));
    await flush();
    expect(recording.runs.map(({ request }) => [request.action, request.context.signal.aborted])).toEqual([["press", false]]);
    expect(live.read(note).value).toEqual({ n: 1 });
    expect(lines).toEqual([busy]);
    recording.runs[0]?.work();
    await flush();
    live.advanceTo(at(35));
    await flush();
    expect(recording.runs).toHaveLength(1);
    live.perform(move(at(40)));
    recording.runs[1]?.work();
    await flush();
    live.advanceTo(at(40));
    await flush();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["press", "move", "end"]);
    expect(recording.stored.get("note")).toEqual({ n: 1 });
    expect(lines).toEqual([busy]);
    live.stop();
  });

  it("skips a busy follow-on and never holds a later press or the open press's write", async () => {
    const work = defineKeptSource({ name: "work", shape: { ended: "boolean" }, initial: { ended: false }, due: ({ ended }): DueWork | undefined => ended ? undefined : { at: at(30), perform: () => sound().whenWorked(follow()) } });
    const note = defineKeptSource({ name: "note", shape: { n: "integer" }, initial: { n: 0 } });
    const { sound } = defineActions({ sound: action(() => undefined) });
    const { follow, press } = defineActions({ exclusive: true }, { follow: action(() => undefined, { expect: () => work.patch(() => ({ ended: true })) }), press: action(() => undefined, { expect: () => note.patch(() => ({ n: 1 })) }) });
    const recording = recordingWorld();
    const lines: string[] = [];
    const live = mountDeck(reading(work, note), { at: at(25), world: recording.world, log: (line) => lines.push(line) });
    await flush();
    live.perform(press());
    live.advanceTo(at(30));
    await flush();
    recording.runs[1]?.work();
    await flush();
    expect(lines).toEqual([`work: what was due at ${at(30).toISOString()}: follow was not performed: its exclusive group was busy; the earlier part's change stays`]);
    const written = recording.runs[0]?.request.context.write(note, () => ({ n: 2 }));
    await flush();
    expect(live.read(note).value).toEqual({ n: 2 });
    await written;
    live.perform(press());
    await flush();
    expect(recording.runs.map(({ request }) => [request.action, request.context.signal.aborted])).toEqual([["press", true], ["sound", false], ["press", false]]);
    recording.runs[2]?.work();
    await flush();
    live.advanceTo(at(40));
    await flush();
    expect(recording.runs).toHaveLength(3);
    expect(lines).toEqual([`work: what was due at ${at(30).toISOString()}: follow was not performed: its exclusive group was busy; the earlier part's change stays`]);
    live.stop();
  });

  for (const next of ["write", "press"] as const) {
    it(`does not hold a due run's own ${next} behind another action of its piece`, async () => {
      const note = defineKeptSource({ name: "note", shape: { n: "integer" }, initial: { n: 0 } });
      const work = defineKeptSource({ name: "work", shape: { ended: "boolean" }, initial: { ended: false }, due: ({ ended }): DueWork | undefined => ended ? undefined : { at: at(30), perform: () => [sound(), end()] } });
      const { sound, end, press } = defineActions({ exclusive: true }, { sound: action(() => undefined), end: action(() => undefined, { expect: () => work.patch(() => ({ ended: true })) }), press: action(() => undefined, { expect: () => note.patch(() => ({ n: 3 })) }) });
      const recording = recordingWorld();
      const lines: string[] = [];
      const live = mountDeck(reading(work, note), { at: at(25), world: recording.world, log: (line) => lines.push(line) });
      await flush();
      live.advanceTo(at(30));
      await flush();
      expect(recording.runs.map(({ request }) => request.action)).toEqual(["sound", "end"]);
      if (next === "write") {
        const written = recording.runs[0]?.request.context.write(note, () => ({ n: 2 }));
        await flush();
        expect(live.read(note).value).toEqual({ n: 2 });
        await written;
      } else {
        live.perform(press());
        await flush();
        expect(recording.runs.map(({ request }) => request.action)).toEqual(["sound", "end", "press"]);
        expect(live.read(note).value).toEqual({ n: 3 });
        expect(recording.runs.slice(0, 2).map(({ request }) => request.context.signal.aborted)).toEqual([true, true]);
        expect(lines).toHaveLength(1);
        expect(lines[0]).toContain("was not performed:");
        expect(lines[0]).toContain("superseded");
      }
      for (const run of recording.runs) run.work();
      await flush();
      expect(live.openRuns).toBe(0);
      live.advanceTo(at(40));
      await flush();
      expect(recording.runs).toHaveLength(next === "write" ? 2 : 3);
      live.stop();
    });
  }

  for (const pressOpen of [false, true]) {
    it(`does not put a due action's data load ahead of a press (${pressOpen ? "busy at readiness" : "press settled"})`, async () => {
      const note = defineKeptSource({ name: "note", shape: { n: "integer" }, initial: { n: 0 } });
      const work = defineKeptSource({ name: "work", shape: { ended: "boolean" }, initial: { ended: false }, due: ({ ended }): DueWork | undefined => ended ? undefined : { at: at(30), perform: () => end() } });
      const { end, press } = defineActions({ exclusive: true }, { end: action(() => undefined, { expect: () => [work.patch(() => ({ ended: true })), note.patch(() => ({ n: 2 }))] }), press: action(() => undefined) });
      const recording = recordingWorld();
      const loaded = Promise.withResolvers<unknown>();
      const world: World = { ...recording.world, load: (source) => source.name === "note" ? loaded.promise : recording.world.load(source) };
      const lines: string[] = [];
      const live = mountDeck(reading(work), { at: at(25), world, log: (line) => lines.push(line) });
      await flush();
      live.advanceTo(at(30));
      live.perform(press());
      await flush();
      expect(recording.runs.map(({ request }) => request.action)).toEqual(["press"]);
      if (!pressOpen) { recording.runs[0]?.work(); await flush(); }
      loaded.resolve(undefined);
      await flush();
      expect(recording.runs.map(({ request }) => request.action)).toEqual(pressOpen ? ["press"] : ["press", "end"]);
      expect(recording.runs[0]?.request.context.signal.aborted).toBe(false);
      expect(lines).toEqual(pressOpen ? [busy] : []);
      if (!pressOpen) {
        expect(live.read(note).value).toEqual({ n: 2 });
        recording.runs[1]?.work();
        await flush();
        expect(live.openRuns).toBe(0);
      }
      live.stop();
    });
  }

  it("reports a superseding press once and never retries the due moment", async () => {
    const { work, note, press } = timer();
    const recording = recordingWorld();
    const lines: string[] = [];
    const live = mountDeck(reading(work, note), { at: at(25), world: recording.world, log: (line) => lines.push(line) });
    await flush();
    live.advanceTo(at(30));
    await flush();
    live.perform(press());
    await flush();
    expect(recording.runs.map(({ request }) => [request.action, request.context.signal.aborted])).toEqual([["end", true], ["press", false]]);
    expect(lines).toEqual([`work: what was due at ${at(30).toISOString()} was not performed: end was superseded by another run of its group.`]);
    recording.runs[0]?.work();
    recording.runs[1]?.work();
    await flush();
    live.advanceTo(at(45));
    await flush();
    expect(recording.runs).toHaveLength(2);
    expect(live.read(work).value).toEqual({ at: at(30), ended: false });
    live.stop();
  });

  it("logs a failed end, takes back its change and never retries, including a restart", async () => {
    const { work } = timer();
    const recording = recordingWorld();
    const lines: string[] = [];
    const live = mountDeck(reading(work), { at: at(25), world: recording.world, log: (line) => lines.push(line) });
    await flush();
    live.advanceTo(at(30));
    await flush();
    recording.runs[0]?.fail("could not end");
    await flush();
    expect(live.read(work).value).toEqual({ at: at(30), ended: false });
    expect(recording.stored.get("work")).toEqual({ at: at(30).toISOString(), ended: false });
    expect(lines).toEqual(["end failed: could not end", `work: what was due at ${at(30).toISOString()} was not performed: end failed: could not end`]);
    live.advanceTo(at(45));
    await flush();
    expect(recording.runs).toHaveLength(1);
    expect(live.openRuns).toBe(0);
    live.stop();
    const restarted = mountDeck(reading(work), { at: at(45), world: recording.world, log: (line) => lines.push(line) });
    await flush();
    expect(recording.runs).toHaveLength(1);
    expect(lines).toHaveLength(2);
    restarted.stop();
  });

  it("never repeats an attempted moment after data changes back or the clock goes backward", async () => {
    const { work, move } = timer(false);
    const recording = recordingWorld();
    const live = mountDeck(reading(work), { at: at(25), world: recording.world });
    await flush();
    live.advanceTo(at(30));
    await flush();
    recording.runs[0]?.work();
    await flush();
    live.advanceTo(at(25));
    live.perform(move(at(30)));
    recording.runs[1]?.work();
    await flush();
    live.advanceTo(at(31));
    await flush();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["end", "move"]);
    live.stop();
  });

  it("performs nothing for a moment already past at startup, even after an explicit read", async () => {
    const { work } = timer();
    const recording = recordingWorld();
    const lines: string[] = [];
    const live = mountDeck(reading(work), { at: at(45), world: recording.world, log: (line) => lines.push(line) });
    await flush();
    expect(recording.runs).toEqual([]);
    live.read(work);
    live.advanceTo(at(50));
    await flush();
    expect(recording.runs).toEqual([]);
    expect(lines).toEqual([]);
    live.stop();
  });
});
