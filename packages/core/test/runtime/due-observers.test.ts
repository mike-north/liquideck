/** Host observers may throw, but cannot strand other sources or silently lose settlement errors. */
import { describe, expect, it, vi } from "vitest";
import { action, defineActions, defineKeptSource, key, mountDeck, type DueWork, type World } from "../../src/index.js";
import { flush, oneKey, recordingWorld } from "./helpers.js";

const BEFORE = new Date("2026-11-02T18:29Z");
const MOMENT = new Date("2026-11-02T18:30Z");

describe("host callback errors", () => {
  it("consumes later sources even if reporting an earlier source's failure throws", async () => {
    const one = defineKeptSource({ name: "one", shape: { n: "integer" }, initial: { n: 0 }, due: (): DueWork => ({ at: MOMENT, perform: () => { throw new Error("work failed"); } }) });
    const two = defineKeptSource({ name: "two", shape: { n: "integer" }, initial: { n: 0 }, due: (): DueWork => ({ at: MOMENT, perform: () => end() }) });
    const { end } = defineActions({ end: action(() => undefined) });
    const recording = recordingWorld();
    const lines: string[] = [];
    const live = mountDeck(oneKey(key({ read: (v) => [v.data(one), v.data(two)], show: () => null })), { at: BEFORE, world: recording.world, log: (line) => { lines.push(line); if (line.startsWith("one: what was due")) throw new Error("host log failed"); } });
    await flush();
    expect(() => { live.advanceTo(MOMENT); }).not.toThrow();
    await flush();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["end"]);
    expect(lines).toContain("the due work of one: host log failed");
    live.advanceTo(new Date(MOMENT.getTime() + 60_000));
    await flush();
    expect(recording.runs).toHaveLength(1);
    live.stop();
  });

  it("starts later due actions sharing a read when an earlier callback's log throws", async () => {
    const note = defineKeptSource({ name: "note", shape: { n: "integer" }, initial: { n: 0 } });
    const one = defineKeptSource({ name: "one", shape: { n: "integer" }, initial: { n: 0 }, due: (): DueWork => ({ at: MOMENT, perform: () => first() }) });
    const two = defineKeptSource({ name: "two", shape: { n: "integer" }, initial: { n: 0 }, due: (): DueWork => ({ at: MOMENT, perform: () => second() }) });
    const { first, press } = defineActions({ exclusive: true }, { first: action(() => undefined, { expect: () => note.patch(() => ({ n: 1 })) }), press: action(() => undefined) });
    const { second } = defineActions({ second: action(() => undefined, { expect: () => note.patch(() => ({ n: 2 })) }) });
    const recording = recordingWorld();
    const loaded = Promise.withResolvers<unknown>();
    const world: World = { ...recording.world, load: (source) => source === note ? loaded.promise : recording.world.load(source) };
    const live = mountDeck(oneKey(key({ read: (v) => [v.data(one), v.data(two)], show: () => null })), { at: BEFORE, world, log: (line) => { if (line.startsWith("one: what was due")) throw new Error("host log failed"); } });
    await flush();
    live.advanceTo(MOMENT);
    live.perform(press());
    loaded.resolve(undefined);
    await flush();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["press", "second"]);
    live.stop();
  });

  it("reports a run-settlement observer failure without undoing worked data", async () => {
    const work = defineKeptSource({ name: "work", shape: { ended: "boolean" }, initial: { ended: false }, due: ({ ended }): DueWork | undefined => ended ? undefined : { at: MOMENT, perform: () => end() } });
    const { end } = defineActions({ end: action(() => undefined, { expect: () => work.patch(() => ({ ended: true })) }) });
    const recording = recordingWorld();
    const lines: string[] = [];
    let armed = false;
    const live = mountDeck(oneKey(key({ read: (v) => v.data(work), show: () => null })), { at: BEFORE, world: recording.world, log: (line) => lines.push(line), changed: () => { if (armed) { armed = false; throw new Error("surface failed"); } } });
    await flush();
    live.advanceTo(MOMENT);
    await flush();
    armed = true;
    recording.runs[0]?.work();
    await flush();
    expect(lines).toEqual(["the run of end: surface failed"]);
    expect(live.read(work).value).toEqual({ ended: true });
    expect(live.openRuns).toBe(0);
    live.stop();
  });

  it("reports a save-settlement observer failure after draining the write", async () => {
    const note = defineKeptSource({ name: "note", shape: { n: "integer" }, initial: { n: 0 } });
    const { write } = defineActions({ write: action(() => undefined) });
    const recording = recordingWorld();
    const lines: string[] = [];
    let armed = false;
    const live = mountDeck(oneKey(key({ read: (v) => v.data(note), show: () => null })), { at: BEFORE, world: recording.world, log: (line) => lines.push(line), changed: () => { if (armed) { armed = false; throw new Error("surface failed"); } } });
    await flush();
    live.perform(write());
    const written = recording.runs[0]?.request.context.write(note, () => ({ n: 1 }));
    armed = true;
    await written;
    await flush();
    expect(lines).toEqual(["note: keeping its data: surface failed"]);
    expect(recording.stored.get("note")).toEqual({ n: 1 });
    live.stop();
  });

  it("uses the default error sink when the host also rejects callback-error reports", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const work = defineKeptSource({ name: "work", shape: { n: "integer" }, initial: { n: 0 }, due: (): DueWork => ({ at: MOMENT, perform: () => { throw new Error("work failed"); } }) });
      const recording = recordingWorld();
      const live = mountDeck(oneKey(key({ read: (v) => v.data(work), show: () => null })), { at: BEFORE, world: recording.world, log: () => { throw new Error("host log failed"); } });
      await flush();
      expect(() => { live.advanceTo(MOMENT); }).not.toThrow();
      expect(error).toHaveBeenCalledWith("the due work of work: host log failed");
      live.stop();
    } finally {
      error.mockRestore();
    }
  });
});
