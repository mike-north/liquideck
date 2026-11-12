/**
 * Due work joins an exclusive group's executions without undoing them.
 * Press staleness observes a complete change, not a transient take-back
 * while that press displaces another run. Clocks and kept reports here
 * come from the admission rules, independently of runtime output.
 */
import { describe, expect, it } from "vitest";
import { action, defineActions, defineKeptSource, key, mountDeck, type DueWork, type KeptSource, type View, type World } from "../../src/index.js";
import { flush, oneKey, recordingWorld } from "./helpers.js";

/** Ten-minute boundaries around a known owed moment, independent of the host's time zone. */
const ZERO = new Date("2026-11-02T18:00:00.000Z");
const at = (minute: number): Date => new Date(ZERO.getTime() + minute * 60_000);
const reading = (...sources: readonly KeptSource<unknown>[]) => oneKey(key({ read: (view: View) => sources.map((source) => view.data(source)), show: () => null }));
const waiting = (name: string, moment: Date): string => `${name}: what was due at ${moment.toISOString()} is waiting for an open run of its exclusive group`;

describe("due work waits for an exclusive group", () => {
  it("keeps a held press's change and performs the end after the press settles", async () => {
    const note = defineKeptSource({ name: "note", shape: { n: "integer" }, initial: { n: 0 } });
    const work = defineKeptSource({ name: "work", shape: { ended: "boolean" }, initial: { ended: false }, due: ({ ended }): DueWork | undefined => ended ? undefined : { at: at(30), perform: () => end() } });
    const { end, press } = defineActions({ exclusive: true }, {
      end: action(() => undefined, { expect: () => work.patch(() => ({ ended: true })) }),
      press: action(() => undefined, { expect: () => note.patch(() => ({ n: 1 })) }),
    });
    const recording = recordingWorld();
    const lines: string[] = [];
    const running = mountDeck(reading(work, note), { at: at(25), world: recording.world, log: (line) => lines.push(line) });
    await flush();
    running.perform(press());
    await flush();
    running.advanceTo(at(30));
    await flush();
    expect(recording.runs.map(({ request }) => [request.action, request.context.signal.aborted])).toEqual([["press", false]]);
    expect(running.read(note).value).toEqual({ n: 1 });
    expect(running.read(work).value).toEqual({ ended: false });
    expect(lines).toEqual([waiting("work", at(30))]);
    recording.runs[0]?.work();
    await flush();
    expect(recording.runs.map(({ request }) => [request.action, request.context.signal.aborted])).toEqual([["press", false], ["end", false]]);
    expect(recording.stored.get("note")).toEqual({ n: 1 });
    recording.runs[1]?.work();
    await flush();
    expect(running.openRuns).toBe(0);
    expect(lines).toEqual([waiting("work", at(30))]);
    running.stop();
  });

  it("replaces a waiting moment when a press moves the source's due time", async () => {
    const note = defineKeptSource({ name: "note", shape: { n: "integer" }, initial: { n: 0 } });
    const work = defineKeptSource({ name: "work", shape: { at: "date", ended: "boolean" }, initial: { at: at(30), ended: false }, due: (data): DueWork | undefined => data.ended ? undefined : { at: data.at, perform: () => end(data.at) } });
    const { end, press } = defineActions({ exclusive: true }, {
      end: action<Date>(() => undefined, { expect: () => work.patch((data) => ({ ...data, ended: true })) }),
      press: action(() => undefined, { expect: () => note.patch(() => ({ n: 1 })) }),
    });
    const { move } = defineActions({ move: action(() => undefined, { expect: () => work.patch(() => ({ at: at(45), ended: false })) }) });
    const recording = recordingWorld();
    const lines: string[] = [];
    const running = mountDeck(reading(work, note), { at: at(25), world: recording.world, log: (line) => lines.push(line) });
    await flush();
    running.perform(press());
    running.advanceTo(at(30));
    await flush();
    running.perform(move());
    await flush();
    recording.runs[0]?.work();
    recording.runs[1]?.work();
    await flush();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["press", "move"]);
    running.advanceTo(at(45));
    await flush();
    expect(recording.runs.map(({ request }) => [request.action, request.payload])).toEqual([["press", undefined], ["move", undefined], ["end", at(45)]]);
    expect(recording.runs.map(({ request }) => request.context.signal.aborted)).toEqual([false, false, false]);
    recording.runs[2]?.work();
    await flush();
    expect(running.openRuns).toBe(0);
    expect(lines).toEqual([waiting("work", at(30))]);
    running.stop();
  });

  it("keeps both sources recurring for three days when their actions share a group", async () => {
    const day = 86_400_000;
    const one = defineKeptSource({ name: "one", shape: { at: "date" }, initial: { at: ZERO }, due: ({ at: moment }): DueWork => ({ at: moment, perform: () => tickOne(moment) }) });
    const two = defineKeptSource({ name: "two", shape: { at: "date" }, initial: { at: ZERO }, due: ({ at: moment }): DueWork => ({ at: moment, perform: () => tickTwo(moment) }) });
    const { tickOne, tickTwo } = defineActions({ exclusive: true }, {
      tickOne: action<Date>(() => undefined, { expect: (moment) => one.patch(() => ({ at: new Date(moment.getTime() + day) })) }),
      tickTwo: action<Date>(() => undefined, { expect: (moment) => two.patch(() => ({ at: new Date(moment.getTime() + day) })) }),
    });
    const recording = recordingWorld();
    const lines: string[] = [];
    const running = mountDeck(reading(one, two), { at: at(-1), world: recording.world, log: (line) => lines.push(line) });
    await flush();
    const names: string[] = [];
    for (let index = 0; index < 3; index += 1) {
      const moment = new Date(ZERO.getTime() + index * day);
      running.advanceTo(moment);
      await flush();
      expect(recording.runs.map(({ request }) => request.action)).toEqual([...names, "tickOne"]);
      recording.runs[index * 2]?.work();
      await flush();
      names.push("tickOne", "tickTwo");
      expect(recording.runs.map(({ request }) => request.action)).toEqual(names);
      recording.runs[index * 2 + 1]?.work();
      await flush();
      const next = new Date(moment.getTime() + day);
      expect(running.read(one).value).toEqual({ at: next });
      expect(running.read(two).value).toEqual({ at: next });
      expect(running.openRuns).toBe(0);
    }
    expect(recording.runs.map(({ request }) => request.context.signal.aborted)).toEqual([false, false, false, false, false, false]);
    expect(lines).toEqual([0, 1, 2].map((index) => waiting("two", new Date(ZERO.getTime() + index * day))));
    running.stop();
  });
  it("performs both sources found late at startup without either superseding the other", async () => {
    const one = defineKeptSource({ name: "one", shape: { ended: "boolean" }, initial: { ended: false }, due: ({ ended }): DueWork | undefined => ended ? undefined : { at: ZERO, perform: () => endOne() } });
    const two = defineKeptSource({ name: "two", shape: { ended: "boolean" }, initial: { ended: false }, due: ({ ended }): DueWork | undefined => ended ? undefined : { at: ZERO, perform: () => endTwo() } });
    const { endOne, endTwo } = defineActions({ exclusive: true }, {
      endOne: action(() => undefined, { expect: () => one.patch(() => ({ ended: true })) }),
      endTwo: action(() => undefined, { expect: () => two.patch(() => ({ ended: true })) }),
    });
    const recording = recordingWorld();
    const lines: string[] = [];
    const running = mountDeck(reading(one, two), { at: at(5), world: recording.world, log: (line) => lines.push(line) });
    await flush();
    expect(recording.runs.map(({ request }) => [request.action, request.context.signal.aborted])).toEqual([["endOne", false]]);
    expect(running.read(two).value).toEqual({ ended: false });
    recording.runs[0]?.work();
    await flush();
    expect(recording.runs.map(({ request }) => [request.action, request.context.signal.aborted])).toEqual([["endOne", false], ["endTwo", false]]);
    recording.runs[1]?.work();
    await flush();
    expect(running.read(one).value).toEqual({ ended: true });
    expect(running.read(two).value).toEqual({ ended: true });
    expect(running.openRuns).toBe(0);
    expect(lines).toEqual([waiting("two", ZERO), `one: what was due at ${ZERO.toISOString()} was performed late, at ${at(5).toISOString()}`, `two: what was due at ${ZERO.toISOString()} was performed late, at ${at(5).toISOString()}`]);
    running.stop();
  });

});

describe("press staleness follows the complete change", () => {
  it("ignores an intermediate take-back when the replacement press leaves the moment unchanged", async () => {
    const note = defineKeptSource({ name: "note", shape: { n: "integer" }, initial: { n: 0 } });
    const work = defineKeptSource({ name: "work", shape: { "at?": "date", ended: "boolean" }, initial: { at: undefined, ended: false }, due: (data): DueWork | undefined => data.at === undefined || data.ended ? undefined : { at: data.at, perform: () => [chime(), end()] } });
    const { start, restart } = defineActions({ exclusive: true }, {
      start: action(() => undefined, { expect: () => work.patch(() => ({ at: at(25), ended: false })) }),
      restart: action(() => undefined, { expect: () => [work.patch(() => ({ at: at(25), ended: false })), note.patch(() => ({ n: 1 }))] }),
    });
    const { end, chime } = defineActions({ end: action(() => undefined, { expect: () => work.patch((data) => ({ ...data, ended: true })) }), chime: action(() => undefined) });
    const recording = recordingWorld();
    const loaded = Promise.withResolvers<unknown>();
    const world: World = { ...recording.world, load: (source) => source.name === "note" ? loaded.promise : recording.world.load(source) };
    const lines: string[] = [];
    const running = mountDeck(reading(work, note), { at: at(25), world, log: (line) => lines.push(line) });
    await flush();
    running.perform(start());
    running.perform(restart());
    await flush();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["start", "chime"]);
    loaded.resolve(undefined);
    await flush();
    expect(recording.runs.map(({ request }) => [request.action, request.context.signal.aborted])).toEqual([["start", true], ["chime", false], ["restart", false], ["end", false]]);
    expect(running.read(work).value).toEqual({ at: at(25), ended: true });
    expect(lines).toEqual([]);
    for (const run of recording.runs) run.work();
    await flush();
    expect(running.openRuns).toBe(0);
    running.stop();
  });

  it("does not stale an effect still loading when a later press moves its due moment (ST1)", async () => {
    const other = defineKeptSource({ name: "other", shape: { n: "integer" }, initial: { n: 0 } });
    const work = defineKeptSource({ name: "work", shape: { at: "date", ended: "boolean" }, initial: { at: ZERO, ended: false }, due: (data): DueWork | undefined => data.ended ? undefined : { at: data.at, perform: () => end() } });
    const { end } = defineActions({ end: action(() => undefined, { expect: () => [work.patch((data) => ({ ...data, ended: true })), other.patch(() => ({ n: 1 }))] }) });
    const { move } = defineActions({ move: action(() => undefined, { expect: () => work.patch((data) => ({ ...data, at: at(30) })) }) });
    const recording = recordingWorld();
    const loaded = Promise.withResolvers<unknown>();
    const world: World = { ...recording.world, load: (source) => source.name === "other" ? loaded.promise : recording.world.load(source) };
    const lines: string[] = [];
    const running = mountDeck(reading(work), { at: at(5), world, log: (line) => lines.push(line) });
    await flush();
    running.perform(move());
    await flush();
    loaded.resolve(undefined);
    await flush();
    expect(recording.runs.map(({ request }) => [request.action, request.context.signal.aborted])).toEqual([["move", false], ["end", false]]);
    expect(running.read(work).value).toEqual({ at: at(30), ended: true });
    expect(lines).toEqual([`work: what was due at ${ZERO.toISOString()} was performed late, at ${at(5).toISOString()}`]);
    for (const run of recording.runs) run.work();
    await flush();
    expect(running.openRuns).toBe(0);
    running.stop();
  });
});
