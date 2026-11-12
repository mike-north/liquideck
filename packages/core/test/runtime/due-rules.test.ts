/**
 * Due work's five rules, observed at the world boundary and in kept data.
 * A known clock and deferred loads/saves expose the points at which a
 * press can change a decision and a host can retire a deck. Expected
 * moments and log lines follow the rules, independently of the runtime.
 */
import { describe, expect, it } from "vitest";

import { action, at as put, defineActions, defineDeck, defineKeptSource, key, mountDeck, page, showPage, state, STREAM_DECK_PLUS_XL, type DueWork, type KeptSource, type View, type World } from "../../src/index.js";
import { flush, label, oneKey, recordingWorld, type RecordingWorld } from "./helpers.js";

/** The first owed moment, with ten-minute recurrence boundaries in UTC. */
const ZERO = new Date("2026-11-02T18:00:00.000Z");
const at = (minute: number): Date => new Date(ZERO.getTime() + minute * 60_000);
const late = (name: string, minute: number, now: number): string => `${name}: what was due at ${at(minute).toISOString()} was performed late, at ${at(now).toISOString()}`;
const dropped = (name: string, minute: number, why: string): string => `${name}: what was due at ${at(minute).toISOString()} was not performed: ${why}`;

/** Discover the given kept sources through a control, as an ordinary deck does at startup. */
const reading = (...sources: readonly KeptSource<unknown>[]) => oneKey(key({ read: (view: View) => sources.map((source) => view.data(source)), show: () => null }));

/** A source that moves to its next period through the expected change alone. */
function recurring(exclusive: boolean) {
  const work = defineKeptSource({ name: "work", shape: { at: "date", extra: "integer" }, initial: { at: ZERO, extra: 0 }, due: ({ at: moment }): DueWork => ({ at: moment, perform: () => tick(moment) }) });
  const { tick } = defineActions({ exclusive }, { tick: action<Date>(() => undefined, { expect: (moment) => work.patch((data) => ({ ...data, at: new Date(moment.getTime() + 600_000) })) }) });
  return { work, tick };
}

/** Hold one kept source's load so presses can have a genuine input order before it completes. */
function lateNote(recording: RecordingWorld): { readonly world: World; readonly serve: () => Promise<void> } {
  const { promise, resolve } = Promise.withResolvers<unknown>();
  return {
    world: { ...recording.world, load: (source) => source.name === "note" ? promise : recording.world.load(source) },
    serve: async () => { resolve(undefined); await flush(); },
  };
}

describe("Due work ends through its action's expected change.", () => {
  it("keeps the end before handing the run to the world", async () => {
    const work = defineKeptSource({ name: "work", shape: { ended: "boolean" }, initial: { ended: false }, due: ({ ended }): DueWork | undefined => ended ? undefined : { at: ZERO, perform: () => end() } });
    const { end } = defineActions({ end: action(() => undefined, { expect: () => work.patch(() => ({ ended: true })) }) });
    const recording = recordingWorld();
    const lines: string[] = [];
    const running = mountDeck(reading(work), { at: at(25), world: recording.world, log: (line) => lines.push(line) });
    await flush();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["end"]);
    expect(recording.stored.get("work")).toEqual({ ended: true });
    expect(lines).toEqual([late("work", 0, 25)]);
    recording.runs[0]?.work();
    await flush();
    expect(running.openRuns).toBe(0);
    expect(running.nextDue()).toBeUndefined();
  });
});

describe("A kept source has one piece of due work open at a time.", () => {
  for (const exclusive of [true, false]) {
    for (const timing of ["on time", "late"] as const) {
      it(`defers the next period's change, message and page until this work ends (${timing}, exclusive=${String(exclusive)})`, async () => {
        const count = state({ initial: 0, on: { step: (value) => value + 1 } });
        const performed: Date[] = [];
        const work = defineKeptSource({ name: "work", shape: { at: "date" }, initial: { at: ZERO }, due: ({ at: moment }): DueWork => ({ at: moment, perform: () => {
          performed.push(moment);
          return [tick(moment), count.step(), showPage(moment.getTime() === at(10).getTime() ? "p" : "q")];
        } }) });
        const { tick } = defineActions({ exclusive }, { tick: action<Date>(() => undefined, { expect: (moment) => work.patch(() => ({ at: new Date(moment.getTime() + 600_000) })) }) });
        const control = () => key({ read: (view: View) => ({ value: view.data(work), count: view.state(count) }), show: ({ count: value }) => label(String(value)) });
        const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [put(0, 0, control())]), page("q", [put(0, 0, control())])] });
        const recording = recordingWorld();
        const lines: string[] = [];
        const running = mountDeck(deck, { at: at(timing === "late" ? 25 : -5), world: recording.world, log: (line) => lines.push(line) });
        await flush();
        if (timing === "on time") {
          for (const minute of [0, 10, 20]) { running.advanceTo(at(minute)); await flush(); }
        }
        const expectedLines = timing === "late" ? [0, 10, 20].map((minute) => late("work", minute, 25)) : [late("work", 10, 20)];
        for (let period = 0; period < 3; period += 1) {
          expect(performed).toEqual([0, 10, 20].slice(0, period + 1).map(at));
          expect(recording.runs.map(({ request }) => request.payload)).toEqual([0, 10, 20].slice(0, period + 1).map(at));
          expect(recording.runs.map(({ request }) => request.context.signal.aborted)).toEqual(Array.from({ length: period + 1 }, () => false));
          expect(running.read(work).value).toEqual({ at: at((period + 1) * 10) });
          expect(recording.stored.get("work")).toEqual({ at: at((period + 1) * 10).toISOString() });
          expect(running.page).toBe(period === 1 ? "p" : "q");
          expect(running.key(0, 0).texts).toEqual([String(period + 1)]);
          expect(running.openRuns).toBe(1);
          expect(running.nextDue()).toBeUndefined();
          expect(lines).toEqual(timing === "late" ? expectedLines.slice(0, period + 1) : period === 0 ? [] : expectedLines);
          recording.runs[period]?.work();
          await flush();
        }
        expect(running.openRuns).toBe(0);
        expect(running.nextDue()).toEqual(at(30));
        expect(lines).toEqual(expectedLines);
      });
    }
  }

  it("P1-1: keeps an earlier period's held write when a press finishes loading", async () => {
    const { work } = recurring(true);
    const note = defineKeptSource({ name: "note", shape: { n: "integer" }, initial: { n: 0 } });
    const { poke } = defineActions({ poke: action(() => undefined, { expect: () => [note.patch(() => ({ n: 1 })), work.patch((data) => data)] }) });
    const recording = recordingWorld();
    const slow = lateNote(recording);
    const lines: string[] = [];
    const running = mountDeck(reading(work, note), { at: at(-5), world: slow.world, log: (line) => lines.push(line) });
    await flush();
    running.advanceTo(ZERO);
    await flush();
    running.perform(poke());
    running.advanceTo(at(10));
    await flush();
    const outcome: string[] = [];
    const written = recording.runs[0]?.request.context.write(work, (data) => ({ ...data, extra: 7 }));
    void written?.then(() => { outcome.push("kept"); }, (error: unknown) => { outcome.push(error instanceof Error ? error.message : String(error)); });
    await slow.serve();
    expect(outcome).toEqual(["kept"]);
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["tick", "poke"]);
    expect(recording.runs.map(({ request }) => request.context.signal.aborted)).toEqual([false, false]);
    expect(running.read(work).value).toEqual({ at: at(10), extra: 7 });
    expect(lines).toEqual([]);
    running.stop();
  });

  it("P2-1: has no later gated period left open after stop while a source load waits", async () => {
    const note = defineKeptSource({ name: "note", shape: { n: "integer" }, initial: { n: 0 } });
    const work = defineKeptSource({ name: "work", shape: { at: "date" }, initial: { at: ZERO }, due: ({ at: moment }): DueWork => ({ at: moment, perform: () => [tick(moment), record()] }) });
    const { tick, record } = defineActions({
      tick: action<Date>(() => undefined, { expect: (moment) => work.patch(() => ({ at: new Date(moment.getTime() + 600_000) })) }),
      record: action(() => undefined, { expect: () => note.patch((data) => ({ n: data.n + 1 })) }),
    });
    const recording = recordingWorld();
    const slow = lateNote(recording);
    const lines: string[] = [];
    const running = mountDeck(reading(work, note), { at: at(15), world: slow.world, log: (line) => lines.push(line) });
    await flush();
    running.stop();
    recording.runs[0]?.work();
    await flush();
    expect(running.openRuns).toBe(0);
    expect(recording.stored.get("work")).toEqual({ at: at(10).toISOString() });
    await slow.serve();
    expect(recording.runs.map(({ request }) => [request.action, request.payload])).toEqual([["tick", ZERO]]);
    expect(lines).toEqual([late("work", 0, 15)]);
  });
});

describe("Only an earlier press that changes the due moment invalidates a run.", () => {
  it("aborts an open due run when a press ahead of it finally changes the moment", async () => {
    const note = defineKeptSource({ name: "note", shape: { n: "integer" }, initial: { n: 0 } });
    const work = defineKeptSource({ name: "work", shape: { at: "date", ended: "boolean" }, initial: { at: ZERO, ended: false }, due: (data): DueWork | undefined => data.ended ? undefined : { at: data.at, perform: () => [sound(), end()] } });
    const { sound, end, press } = defineActions({
      sound: action(() => undefined),
      end: action(() => undefined, { expect: () => work.patch((data) => ({ ...data, ended: true })) }),
      press: action(() => undefined, { expect: () => [work.patch(() => ({ at: at(60), ended: false })), note.patch(() => ({ n: 1 }))] }),
    });
    const recording = recordingWorld();
    const slow = lateNote(recording);
    const lines: string[] = [];
    const running = mountDeck(reading(work, note), { at: at(25), world: slow.world, log: (line) => lines.push(line) });
    running.perform(press());
    await flush();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["sound"]);
    await slow.serve();
    expect(recording.runs.map(({ request }) => [request.action, request.context.signal.aborted])).toEqual([["sound", true], ["press", false]]);
    for (const run of recording.runs) run.work();
    await flush();
    expect(running.openRuns).toBe(0);
    expect(running.read(work).value).toEqual({ at: at(60), ended: false });
    expect(running.nextDue()).toEqual(at(60));
    expect(lines).toEqual([late("work", 0, 25), dropped("work", 0, "a press changed what was due")]);
  });

  it("attributes a due change taken back by an earlier press to that press", async () => {
    const note = defineKeptSource({ name: "note", shape: { n: "integer" }, initial: { n: 0 } });
    const work = defineKeptSource({ name: "work", shape: { at: "date", ended: "boolean" }, initial: { at: at(60), ended: false }, due: (data): DueWork | undefined => data.ended ? undefined : { at: data.at, perform: () => [sound(), end()] } });
    const other = defineKeptSource({ name: "other", shape: { ended: "boolean" }, initial: { ended: false }, due: ({ ended }): DueWork | undefined => ended ? undefined : { at: ZERO, perform: () => bringForward() } });
    const { bringForward, press } = defineActions({ exclusive: true }, {
      bringForward: action(() => undefined, { expect: () => [other.patch(() => ({ ended: true })), work.patch(() => ({ at: at(30), ended: false }))] }),
      press: action(() => undefined, { expect: () => note.patch(() => ({ n: 1 })) }),
    });
    const { sound, end } = defineActions({
      sound: action(() => undefined),
      end: action(() => undefined, { expect: () => [work.patch((data) => ({ ...data, ended: true })), note.patch(() => ({ n: 2 }))] }),
    });
    const recording = recordingWorld();
    const slow = lateNote(recording);
    const lines: string[] = [];
    const running = mountDeck(reading(other, work, note), { at: at(25), world: slow.world, log: (line) => lines.push(line) });
    await flush();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["bringForward"]);
    running.perform(press());
    running.advanceTo(at(35));
    await flush();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["bringForward", "sound"]);
    await slow.serve();
    expect(recording.runs.map(({ request }) => [request.action, request.context.signal.aborted])).toEqual([["bringForward", true], ["sound", true], ["press", false]]);
    expect(running.read(work).value).toEqual({ at: at(60), ended: false });
    expect(running.read(note).value).toEqual({ n: 1 });
    for (const run of recording.runs) run.work();
    await flush();
    expect(running.openRuns).toBe(0);
    expect(running.nextDue()).toEqual(at(60));
    expect(lines).toEqual([late("other", 0, 25), late("work", 30, 35), dropped("other", 0, "bringForward was superseded by another run of its group."), dropped("work", 30, "a press changed what was due")]);
  });

  for (const order of ["before", "after"] as const) {
    for (const change of ["moment", "none", "extra", "unchanged"] as const) {
      it(`checks a press ${order} the due run that changes ${change}`, async () => {
        const note = defineKeptSource({ name: "note", shape: { n: "integer" }, initial: { n: 0 } });
        const work = defineKeptSource({ name: "work", shape: { at: "date", ended: "boolean", extra: "integer" }, initial: { at: ZERO, ended: false, extra: 0 }, due: (data): DueWork | undefined => data.ended ? undefined : { at: data.at, perform: () => [end(), record()] } });
        const { end, record, press } = defineActions({
          end: action(() => undefined, { expect: () => work.patch((data) => ({ ...data, ended: true })) }),
          record: action(() => undefined, { expect: () => note.patch(() => ({ n: 1 })) }),
          press: action(() => undefined, { expect: () => [work.patch((data) => change === "unchanged" ? data : { ...data, at: change === "moment" ? at(60) : data.at, ended: change === "none" ? true : change === "moment" ? false : data.ended, extra: 7 }), note.patch(() => ({ n: 2 }))] }),
        });
        const recording = recordingWorld();
        const slow = lateNote(recording);
        const lines: string[] = [];
        const running = mountDeck(reading(work, note), { at: at(25), world: slow.world, log: (line) => lines.push(line) });
        if (order === "before") running.perform(press());
        await flush();
        if (order === "after") running.perform(press());
        await slow.serve();
        const stale = order === "before" && (change === "moment" || change === "none");
        expect(recording.runs.map(({ request }) => request.action)).toEqual(stale ? ["press"] : order === "before" ? ["press", "end", "record"] : ["end", "press", "record"]);
        expect(recording.runs.map(({ request }) => request.context.signal.aborted)).toEqual(Array.from({ length: stale ? 1 : 3 }, () => false));
        expect(lines).toEqual(stale ? [dropped("work", 0, "a press changed what was due")] : [late("work", 0, 25)]);
        expect(running.read(work).value).toEqual({ at: change === "moment" ? at(60) : ZERO, ended: stale ? change === "none" : order === "after" && change === "moment" ? false : true, extra: change === "unchanged" ? 0 : 7 });
        expect(running.read(note).value).toEqual({ n: stale || order === "after" ? 2 : 1 });
        for (const run of recording.runs) run.work();
        await flush();
        expect(running.openRuns).toBe(0);
        expect(running.nextDue()).toEqual(change === "moment" ? at(60) : undefined);
        expect(lines).toEqual(stale ? [dropped("work", 0, "a press changed what was due")] : [late("work", 0, 25)]);
      });
    }
  }

  it("does not carry a press made before a follow-on into the follow-on's decision", async () => {
    const note = defineKeptSource({ name: "note", shape: { n: "integer" }, initial: { n: 0 } });
    const work = defineKeptSource({ name: "work", shape: { ended: "boolean", extra: "integer" }, initial: { ended: false, extra: 0 }, due: (data): DueWork | undefined => data.ended ? undefined : { at: ZERO, perform: () => end().whenWorked(record()) } });
    const { end, record, press } = defineActions({
      end: action(() => undefined, { expect: () => work.patch((data) => ({ ...data, ended: true })) }),
      record: action(() => undefined, { expect: () => note.patch(() => ({ n: 1 })) }),
      press: action(() => undefined, { expect: () => work.patch((data) => ({ ...data, extra: 7 })) }),
    });
    const recording = recordingWorld();
    const lines: string[] = [];
    const running = mountDeck(reading(work, note), { at: at(25), world: recording.world, log: (line) => lines.push(line) });
    await flush();
    running.perform(press());
    recording.runs[0]?.work();
    await flush();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["end", "press", "record"]);
    for (const run of recording.runs) run.work();
    await flush();
    expect(running.read(work).value).toEqual({ ended: true, extra: 7 });
    expect(running.read(note).value).toEqual({ n: 1 });
    expect(lines).toEqual([late("work", 0, 25)]);
    expect(running.openRuns).toBe(0);
  });

  it("does not stale a follow-on over a press made before the follow-on existed, even if the press waited", async () => {
    const note = defineKeptSource({ name: "note", shape: { n: "integer" }, initial: { n: 0 } });
    const work = defineKeptSource({ name: "work", shape: { at: "date", ended: "boolean" }, initial: { at: ZERO, ended: false }, due: (data): DueWork | undefined => data.ended ? undefined : { at: data.at, perform: () => end().whenWorked(record()) } });
    const { end, record, press } = defineActions({
      end: action(() => undefined, { expect: () => work.patch((data) => ({ ...data, ended: true })) }),
      record: action(() => undefined, { expect: () => note.patch(() => ({ n: 1 })) }),
      press: action(() => undefined, { expect: () => [work.patch(() => ({ at: at(60), ended: false })), note.patch(() => ({ n: 2 }))] }),
    });
    const recording = recordingWorld();
    const slow = lateNote(recording);
    const lines: string[] = [];
    const running = mountDeck(reading(work, note), { at: at(25), world: slow.world, log: (line) => lines.push(line) });
    await flush();
    running.perform(press());
    recording.runs[0]?.work();
    await flush();
    await slow.serve();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["end", "press", "record"]);
    for (const run of recording.runs) run.work();
    await flush();
    expect(running.read(note).value).toEqual({ n: 1 });
    expect(running.read(work).value).toEqual({ at: at(60), ended: false });
    expect(running.openRuns).toBe(0);
    expect(running.nextDue()).toEqual(at(60));
    expect(lines).toEqual([late("work", 0, 25)]);
  });
});

describe("Failed due ends follow ordinary action rollback.", () => {
  it("holds the run open until the take-back is saved, then performs the failed end at the next start", async () => {
    const work = defineKeptSource({ name: "ending", shape: { ended: "boolean" }, initial: { ended: false }, due: ({ ended }): DueWork | undefined => ended ? undefined : { at: ZERO, perform: () => end() } });
    const { end } = defineActions({ end: action(() => undefined, { expect: () => work.patch(() => ({ ended: true })) }) });
    const recording = recordingWorld();
    const rollback = Promise.withResolvers<undefined>();
    let holdRollback = false;
    const world: World = { ...recording.world, keep: (source, data) => holdRollback && source.name === "ending" && typeof data === "object" && data !== null && "ended" in data && data.ended === false ? rollback.promise.then(() => recording.world.keep(source, data)) : recording.world.keep(source, data) };
    const lines: string[] = [];
    const first = mountDeck(reading(work), { at: at(25), world, log: (line) => lines.push(line) });
    await flush();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["end"]);
    holdRollback = true;
    recording.runs[0]?.fail("end refused");
    await flush();
    // A host retires a deck when openRuns drains. The failed end must not
    // appear drained while its durable record still says it ended.
    expect(first.openRuns).toBe(1);
    expect(recording.stored.get("ending")).toEqual({ ended: true });
    rollback.resolve(undefined);
    await flush();
    expect(first.openRuns).toBe(0);
    expect(recording.stored.get("ending")).toEqual({ ended: false });
    first.advanceTo(at(60));
    await flush();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["end"]);
    first.stop();
    const nextLines: string[] = [];
    const second = mountDeck(reading(work), { at: at(60), world: recording.world, log: (line) => nextLines.push(line) });
    await flush();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["end", "end"]);
    expect(second.read(work).value).toEqual({ ended: true });
    expect(lines).toEqual([late("ending", 0, 25), "end failed: end refused", dropped("ending", 0, "end failed: end refused")]);
    expect(nextLines).toEqual([late("ending", 0, 60)]);
  });
});

describe("Successful work is not repeated at its moment.", () => {
  for (const exclusive of [true, false]) {
    it(`P1-2: a stop can lose the open period, leaving all later periods owed (exclusive=${String(exclusive)})`, async () => {
      const { work } = recurring(exclusive);
      const recording = recordingWorld();
      const first = mountDeck(reading(work), { at: at(25), world: recording.world, log: () => undefined });
      await flush();
      first.stop();
      expect(recording.stored.get("work")).toEqual({ at: at(10).toISOString(), extra: 0 });
      const lines: string[] = [];
      const next = mountDeck(reading(work), { at: at(25), world: recording.world, log: (line) => lines.push(line) });
      await flush();
      expect(recording.runs.map(({ request }) => request.payload)).toEqual([ZERO, at(10)]);
      recording.runs[1]?.work();
      await flush();
      expect(recording.runs.map(({ request }) => request.payload)).toEqual([ZERO, at(10), at(20)]);
      recording.runs[2]?.work();
      await flush();
      expect(next.openRuns).toBe(0);
      expect(next.read(work).value).toEqual({ at: at(30), extra: 0 });
      expect(next.nextDue()).toEqual(at(30));
      expect(lines).toEqual([late("work", 10, 25), late("work", 20, 25)]);
    });
  }

  it("does not repeat a succeeded moment even after the clock moves and a press restores it", async () => {
    const work = defineKeptSource({ name: "work", shape: { ended: "boolean" }, initial: { ended: false }, due: ({ ended }): DueWork | undefined => ended ? undefined : { at: ZERO, perform: () => end() } });
    const { end, reset } = defineActions({
      end: action(() => undefined, { expect: () => work.patch(() => ({ ended: true })) }),
      reset: action(() => undefined, { expect: () => work.patch(() => ({ ended: false })) }),
    });
    const recording = recordingWorld();
    const lines: string[] = [];
    const running = mountDeck(reading(work), { at: at(25), world: recording.world, log: (line) => lines.push(line) });
    await flush();
    recording.runs[0]?.work();
    await flush();
    running.advanceTo(at(30));
    running.perform(reset());
    await flush();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["end", "reset"]);
    expect(lines).toEqual([late("work", 0, 25), "work: what is due at 2026-11-02T18:00:00.000Z was performed already; it is performed again when the deck next starts"]);
  });
});
