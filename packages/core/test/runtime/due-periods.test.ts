/**
 * Periods of one kept source's due work, from the period and staleness
 * rules on KeptSourceSpec.due. World executions, kept changes and complete
 * logs are observed together: a save or an expected change is not proof
 * that the work reached the world. Other sources and presses retain their
 * own progress and authority while these periods wait.
 */
import { describe, expect, it } from "vitest";

import { action, defineActions, defineKeptSource, key, mountDeck, type DueWork, type KeptSource, type View, type World } from "../../src/index.js";
import { flush, label, oneKey, recordingWorld } from "./helpers.js";

/** The recurrence's first period and ten-minute steps, independent of the host's time zone. */
const START = new Date("2026-11-02T18:00:00.000Z");
const at = (minute: number): Date => new Date(START.getTime() + minute * 60_000);
const late = (source: string, minute: number, clock: number): string => `${source}: what was due at ${at(minute).toISOString()} was performed late, at ${at(clock).toISOString()}`;
const notPerformed = (source: string, minute: number, why: string): string => `${source}: what was due at ${at(minute).toISOString()} was not performed: ${why}`;

/** Read every source at mount, as a deck must do to discover what it owes after a restart. */
const reading = (...sources: readonly KeptSource<unknown>[]) => oneKey(key({ read: (view: View) => sources.map((source) => view.data(source)), show: () => label("due") }));

/** A recurring source whose expected change steps from the data already kept, rather than replacing it from a payload. */
function recurrence(exclusive: boolean) {
  const work = defineKeptSource({ name: "work", shape: { at: "date" }, initial: { at: START }, due: ({ at: moment }): DueWork => ({ at: moment, perform: () => step(moment) }) });
  const { step, touch } = defineActions({ exclusive }, {
    step: action<Date>(() => undefined, { expect: () => work.patch((data) => ({ at: new Date(data.at.getTime() + 10 * 60_000) })) }),
    touch: action(() => undefined, { expect: () => work.patch((data) => data) }),
  });
  return { work, step, touch };
}

describe("one work's periods", () => {
  for (const exclusive of [true, false]) {
    for (const timing of ["late", "on time"] as const) {
      it(`runs one period at a time, keeps its earlier change, and leaves the next period due (${timing}, exclusive=${String(exclusive)})`, async () => {
        const { work } = recurrence(exclusive);
        const recording = recordingWorld();
        const lines: string[] = [];
        const running = mountDeck(reading(work), { at: at(timing === "late" ? 25 : -5), world: recording.world, log: (line) => lines.push(line) });
        await flush();
        if (timing === "on time") {
          for (const minute of [0, 10, 20]) { running.advanceTo(at(minute)); await flush(); }
        }
        const expectedLines = timing === "late" ? [0, 10, 20].map((minute) => late("work", minute, 25)) : [];
        for (let period = 0; period < 3; period += 1) {
          expect(recording.runs.map(({ request }) => request.payload)).toEqual([0, 10, 20].slice(0, period + 1).map(at));
          expect(recording.runs.map(({ request }) => request.context.signal.aborted)).toEqual(Array.from({ length: period + 1 }, () => false));
          expect(lines).toEqual(expectedLines.slice(0, period + 1));
          expect(running.read(work).value).toEqual({ at: at(30) });
          expect(running.nextDue()).toEqual(at(30));
          recording.runs[period]?.work();
          await flush();
        }
        expect(running.openRuns).toBe(0);
        expect(lines).toEqual(expectedLines);
        // Stepping from kept data must continue after all three periods,
        // including when an earlier on-time run was open at the next beat.
        running.advanceTo(at(30));
        await flush();
        expect(recording.runs.map(({ request }) => request.payload)).toEqual([0, 10, 20, 30].map(at));
        expect(running.read(work).value).toEqual({ at: at(40) });
        expect(running.nextDue()).toEqual(at(40));
        expect(lines).toEqual(expectedLines);
      });
    }
  }

  for (const minute of [30, 45]) {
    it(`keeps periods waiting when ${minute === 30 ? "an on-time period" : "a second catch-up"} arrives`, async () => {
      const { work } = recurrence(true);
      const recording = recordingWorld();
      const lines: string[] = [];
      const running = mountDeck(reading(work), { at: at(25), world: recording.world, log: (line) => lines.push(line) });
      await flush();
      running.advanceTo(at(minute));
      await flush();
      const periods = minute === 30 ? [0, 10, 20, 30] : [0, 10, 20, 30, 40];
      const expectedLines = periods.map((period) => period < 30 ? late("work", period, 25) : late("work", period, minute)).filter((_, index) => minute !== 30 || index < 3);
      for (let index = 0; index < periods.length; index += 1) {
        expect(recording.runs.map(({ request }) => request.payload)).toEqual(periods.slice(0, index + 1).map(at));
        expect(recording.runs.map(({ request }) => request.context.signal.aborted)).toEqual(Array.from({ length: index + 1 }, () => false));
        expect(lines).toEqual(expectedLines.slice(0, index + 1));
        expect(running.read(work).value).toEqual({ at: at(minute === 30 ? 40 : 50) });
        expect(running.nextDue()).toEqual(at(minute === 30 ? 40 : 50));
        recording.runs[index]?.work();
        await flush();
      }
      expect(lines).toEqual(expectedLines);
    });
  }
});

/** Work that ticks and records each period, with the record's kept source loaded only when the test serves it. */
function heldRecords() {
  const note = defineKeptSource({ name: "note", shape: { "text?": "string" }, initial: { text: undefined } });
  const recurring = defineKeptSource({
    name: "recurring", shape: { at: "date", extra: "integer" }, initial: { at: START, extra: 0 },
    due: ({ at: moment }): DueWork => ({ at: moment, perform: () => [tick(at((moment.getTime() - START.getTime()) / 60_000 + 10)), record(moment)] }),
  });
  const { tick, record } = defineActions({
    tick: action<Date>(() => undefined, { expect: (next) => recurring.patch((data) => ({ ...data, at: next })) }),
    record: action<Date>(() => undefined, { expect: (moment) => note.patch(() => ({ text: moment.toISOString() })) }),
  });
  return { note, recurring };
}

/** Mount kept data with a controllable note load; no real source or external application is used. */
function holdingNote(sources: readonly KeptSource<unknown>[]) {
  const recording = recordingWorld();
  const { promise, resolve } = Promise.withResolvers<unknown>();
  const world: World = { ...recording.world, load: (source) => source.name === "note" ? promise : recording.world.load(source) };
  const lines: string[] = [];
  const running = mountDeck(reading(...sources), { at: at(25), world, log: (line) => lines.push(line) });
  return { recording, running, lines, serveNote: async () => { resolve(undefined); await flush(); } };
}

describe("writes while a period waits", () => {
  for (const clock of [30, 45]) {
    it(`retains every late record when ${clock === 30 ? "the next on-time period" : "another catch-up"} writes before its source is served (review ${clock === 30 ? "A" : "B"})`, async () => {
      const { note, recurring } = heldRecords();
      const { recording, running, lines, serveNote } = holdingNote([recurring, note]);
      await flush();
      running.advanceTo(at(clock));
      await flush();
      await serveNote();
      const periods = clock === 30 ? [0, 10, 20, 30] : [0, 10, 20, 30, 40];
      for (let index = 0; index < periods.length; index += 1) {
        expect(recording.runs.map(({ request }) => [request.action, request.payload])).toEqual(periods.slice(0, index + 1).flatMap((minute) => [["tick", at(minute + 10)], ["record", at(minute)]]));
        recording.runs[index * 2]?.work();
        recording.runs[index * 2 + 1]?.work();
        await flush();
      }
      expect(recording.runs.map(({ request }) => request.context.signal.aborted)).toEqual(Array.from({ length: periods.length * 2 }, () => false));
      expect(lines).toEqual(periods.filter((minute) => minute !== clock).map((minute) => late("recurring", minute, minute < 30 ? 25 : clock)));
      expect(running.read(recurring).value).toEqual({ at: at(clock === 30 ? 40 : 50), extra: 0 });
      expect(running.read(note).value).toEqual({ text: at(periods.at(-1) ?? 0).toISOString() });
      expect(running.nextDue()).toEqual(at(clock === 30 ? 40 : 50));
      expect(running.openRuns).toBe(0);
    });
  }

  it("does not lose earlier records when the last tick fails before the record source is served in an overlapping runtime (review C)", async () => {
    const { note, recurring } = heldRecords();
    const recording = recordingWorld();
    const { promise, resolve } = Promise.withResolvers<unknown>();
    const world: World = {
      ...recording.world,
      load: (source) => source.name === "note" ? promise : recording.world.load(source),
      perform: (request) => {
        const outcome = recording.world.perform(request);
        const run = recording.runs.at(-1);
        // The world's last tick fails as soon as it is attempted. In an
        // overlapping runtime that is before note loads; period ordering
        // keeps it behind the earlier records instead. The same world
        // outcome is used in both cases, without steering from assertions.
        if (request.action === "tick" && request.payload instanceof Date && request.payload.getTime() === at(30).getTime()) run?.fail("last tick failed");
        else run?.work();
        return outcome;
      },
    };
    const lines: string[] = [];
    const running = mountDeck(reading(recurring, note), { at: at(25), world, log: (line) => lines.push(line) });
    await flush();
    const beforeServing = recording.runs.map(({ request }) => [request.action, request.payload]);
    resolve(undefined);
    await flush();
    expect(recording.runs.filter(({ request }) => request.action === "record").map(({ request }) => request.payload)).toEqual([0, 10, 20].map(at));
    expect(beforeServing).toEqual([["tick", at(10)]]);
    expect(recording.runs.map(({ request }) => [request.action, request.payload])).toEqual([0, 10, 20].flatMap((minute) => [["tick", at(minute + 10)], ["record", at(minute)]]));
    expect(running.read(recurring).value).toEqual({ at: at(20), extra: 0 });
    expect(running.read(note).value).toEqual({ text: at(20).toISOString() });
    expect(lines).toEqual([[0, 10, 20].map((minute) => late("recurring", minute, 25)), "tick failed: last tick failed"].flat());
    expect(running.nextDue()).toBeUndefined();
    expect(running.openRuns).toBe(0);
  });

  it("keeps the first period when another source's due work writes an unrelated field at the same start (review fourth case)", async () => {
    const { note, recurring } = heldRecords();
    const other = defineKeptSource({ name: "other", shape: { ended: "boolean" }, initial: { ended: false }, due: ({ ended }): DueWork | undefined => ended ? undefined : { at: START, perform: () => annotate() } });
    const { annotate } = defineActions({ annotate: action(() => undefined, { expect: () => [other.patch(() => ({ ended: true })), recurring.patch((data) => ({ ...data, extra: 1 }))] }) });
    const { recording, running, lines, serveNote } = holdingNote([recurring, other, note]);
    await flush();
    await serveNote();
    for (let index = 0; index < 3; index += 1) {
      const current = recording.runs.filter(({ request }) => request.action !== "annotate");
      expect(current.map(({ request }) => [request.action, request.payload])).toEqual([0, 10, 20].slice(0, index + 1).flatMap((minute) => [["tick", at(minute + 10)], ["record", at(minute)]]));
      current[index * 2]?.work();
      current[index * 2 + 1]?.work();
      await flush();
    }
    expect(lines).toEqual([late("recurring", 0, 25), late("other", 0, 25), late("recurring", 10, 25), late("recurring", 20, 25)]);
    expect(running.read(recurring).value).toEqual({ at: at(30), extra: 1 });
    expect(running.nextDue()).toEqual(at(30));
  });

  it("a due change being taken back does not stale the next period waiting for a kept source", async () => {
    const note = defineKeptSource({ name: "note", shape: { "text?": "string" }, initial: { text: undefined } });
    const work = defineKeptSource({ name: "work", shape: { at: "date" }, initial: { at: START }, due: ({ at: moment }): DueWork => ({ at: moment, perform: () => moment.getTime() === START.getTime() ? first() : later(moment) }) });
    const { first, later } = defineActions({
      first: action(() => undefined, { expect: () => work.patch(() => ({ at: at(10) })) }),
      later: action<Date>(() => undefined, { expect: (moment) => [work.patch(() => ({ at: at((moment.getTime() - START.getTime()) / 60_000 + 10) })), note.patch(() => ({ text: moment.toISOString() }))] }),
    });
    const { recording, running, lines, serveNote } = holdingNote([work, note]);
    await flush();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["first"]);
    recording.runs[0]?.fail("first failed");
    await flush();
    expect(running.read(work).value).toEqual({ at: START });
    await serveNote();
    expect(recording.runs.map(({ request }) => [request.action, request.payload])).toEqual([["first", undefined], ["later", at(10)]]);
    recording.runs[1]?.work();
    await flush();
    expect(recording.runs.map(({ request }) => [request.action, request.payload])).toEqual([["first", undefined], ["later", at(10)], ["later", at(20)]]);
    expect(running.read(work).value).toEqual({ at: at(30) });
    expect(running.nextDue()).toEqual(at(30));
    expect(lines).toEqual([late("work", 0, 25), "first failed: first failed", late("work", 10, 25), late("work", 20, 25)]);
  });
});

describe("a due run's follow-on", () => {
  it("keeps a later period waiting through the follow-on's own run and own writes", async () => {
    const work = defineKeptSource({ name: "work", shape: { at: "date", noted: "integer" }, initial: { at: START, noted: 0 }, due: ({ at: moment }): DueWork => ({ at: moment, perform: () => tick(moment).whenWorked(record(moment)) }) });
    const { tick } = defineActions({ exclusive: true }, { tick: action<Date>(() => undefined, { expect: (moment) => work.patch((data) => ({ ...data, at: new Date(moment.getTime() + 10 * 60_000) })) }) });
    const { record } = defineActions({ record: action<Date>(() => undefined, { expect: () => work.patch((data) => ({ ...data, noted: data.noted + 1 })) }) });
    const recording = recordingWorld();
    const lines: string[] = [];
    const running = mountDeck(reading(work), { at: at(15), world: recording.world, log: (line) => lines.push(line) });
    await flush();
    recording.runs[0]?.work();
    await flush();
    expect(recording.runs.map(({ request }) => [request.action, request.payload])).toEqual([["tick", START], ["record", START]]);
    expect(lines).toEqual([late("work", 0, 15)]);
    expect(running.read(work).value).toEqual({ at: at(20), noted: 1 });
    expect(running.nextDue()).toEqual(at(20));
    recording.runs[1]?.work();
    await flush();
    expect(recording.runs.map(({ request }) => [request.action, request.payload])).toEqual([["tick", START], ["record", START], ["tick", at(10)]]);
    recording.runs[2]?.work();
    await flush();
    recording.runs[3]?.work();
    await flush();
    expect(recording.runs.map(({ request }) => [request.action, request.payload])).toEqual([0, 10].flatMap((minute) => [["tick", at(minute)], ["record", at(minute)]]));
    expect(recording.runs.map(({ request }) => request.context.signal.aborted)).toEqual([false, false, false, false]);
    expect(lines).toEqual([late("work", 0, 15), late("work", 10, 15)]);
    expect(running.read(work).value).toEqual({ at: at(20), noted: 2 });
    expect(running.openRuns).toBe(0);
  });
});

describe("a throw while leaving a due gate", () => {
  it("settles the run whose late log threw, drains later periods, and forgets the settled moment when the clock moves", async () => {
    const { work } = recurrence(true);
    const recording = recordingWorld();
    const lines: string[] = [];
    let threw = false;
    const running = mountDeck(reading(work), { at: at(25), world: recording.world, log: (line) => {
      if (!threw && line.includes("was performed late")) { threw = true; throw new Error("log failed"); }
      lines.push(line);
    } });
    await flush();
    expect(recording.runs.map(({ request }) => request.payload)).toEqual([at(10)]);
    expect(running.openRuns).toBe(2);
    recording.runs[0]?.work();
    await flush();
    recording.runs[1]?.work();
    await flush();
    expect(recording.runs.map(({ request }) => request.payload)).toEqual([at(10), at(20)]);
    expect(lines).toEqual([notPerformed("work", 0, "log failed"), late("work", 10, 25), late("work", 20, 25)]);
    expect(running.openRuns).toBe(0);
    expect(running.read(work).value).toEqual({ at: at(30) });
    expect(running.nextDue()).toEqual(at(30));
    running.advanceTo(at(26));
    const { rewind } = defineActions({ rewind: action(() => undefined, { expect: () => work.patch(() => ({ at: START })) }) });
    running.perform(rewind());
    await flush();
    expect(recording.runs.map(({ request }) => [request.action, request.payload])).toEqual([["step", at(10)], ["step", at(20)], ["rewind", undefined], ["step", START]]);
    expect(lines).toEqual([notPerformed("work", 0, "log failed"), late("work", 10, 25), late("work", 20, 25), late("work", 0, 26)]);
  });
});

describe("drops caused by a press", () => {
  it("takes back a stale gated run's write to another kept source and logs the dropped period", async () => {
    const note = defineKeptSource({ name: "note", shape: { at: "date" }, initial: { at: at(-10) } });
    const work = defineKeptSource({ name: "work", shape: { at: "date" }, initial: { at: START }, due: ({ at: moment }): DueWork => ({ at: moment, perform: () => [tick(moment), record(moment)] }) });
    const { tick, record, reset } = defineActions({
      tick: action<Date>(() => undefined, { expect: (moment) => work.patch(() => ({ at: new Date(moment.getTime() + 10 * 60_000) })) }),
      record: action<Date>(() => undefined, { expect: (moment) => note.patch(() => ({ at: moment })) }),
      reset: action(() => undefined, { expect: () => work.patch(() => ({ at: at(60) })) }),
    });
    const recording = recordingWorld();
    const lines: string[] = [];
    const running = mountDeck(reading(work, note), { at: at(15), world: recording.world, log: (line) => lines.push(line) });
    await flush();
    expect(running.read(note).value).toEqual({ at: at(10) });
    running.perform(reset());
    await flush();
    recording.runs[0]?.work();
    recording.runs[1]?.work();
    await flush();
    expect(recording.runs.map(({ request }) => [request.action, request.payload])).toEqual([["tick", START], ["record", START], ["reset", undefined]]);
    expect(running.read(note).value).toEqual({ at: START });
    expect(lines).toEqual([late("work", 0, 15), notPerformed("work", 10, "a press changed what was due")]);
    expect(running.read(work).value).toEqual({ at: at(60) });
    expect(running.nextDue()).toEqual(at(60));
  });

  it("restarts only the last period after a press supersedes the waiting periods, and logs the supersession once", async () => {
    const { work, touch } = recurrence(true);
    const recording = recordingWorld();
    const lines: string[] = [];
    const running = mountDeck(reading(work), { at: at(25), world: recording.world, log: (line) => lines.push(line) });
    await flush();
    running.perform(touch());
    await flush();
    const superseded = [0, 10, 20].map((minute) => notPerformed("work", minute, "step was superseded by another run of its group."));
    expect(lines).toEqual([late("work", 0, 25), ...superseded]);
    recording.runs[0]?.fail("the superseded run failed later");
    recording.runs[1]?.work();
    await flush();
    expect(lines).toEqual([late("work", 0, 25), ...superseded]);
    expect(running.read(work).value).toEqual({ at: at(20) });
    running.stop();
    const restartedLines: string[] = [];
    const restarted = mountDeck(reading(work), { at: at(25), world: recording.world, log: (line) => restartedLines.push(line) });
    await flush();
    expect(recording.runs.map(({ request }) => [request.action, request.payload])).toEqual([["step", START], ["touch", undefined], ["step", at(20)]]);
    expect(restartedLines).toEqual([late("work", 20, 25)]);
    expect(restarted.read(work).value).toEqual({ at: at(30) });
    expect(restarted.nextDue()).toEqual(at(30));
  });

  it("does not silently replace a waiting reminder when a press keeps different work due at the same moment", async () => {
    const note = defineKeptSource({ name: "note", shape: { "text?": "string" }, initial: { text: undefined } });
    const reminder = defineKeptSource({ name: "reminder", shape: { at: "date", text: "string", done: "boolean" }, initial: { at: START, text: "call A", done: false }, due: (data): DueWork | undefined => data.done ? undefined : { at: data.at, perform: () => ring(data.text) } });
    const { ring, replace } = defineActions({
      ring: action<string>(() => undefined, { expect: (text) => [reminder.patch((data) => ({ ...data, done: true })), note.patch(() => ({ text }))] }),
      replace: action(() => undefined, { expect: () => [reminder.patch((data) => ({ ...data, text: "call B" })), note.patch(() => ({ text: "replaced" }))] }),
    });
    const { recording, running, lines, serveNote } = holdingNote([reminder, note]);
    // The press arrived first but waits for note. Due work captures A
    // while it waits, then applies its own ending after the press keeps B.
    running.perform(replace());
    await flush();
    await serveNote();
    expect(recording.runs.map(({ request }) => [request.action, request.payload])).toEqual([["replace", undefined], ["ring", "call A"]]);
    expect(running.read(reminder).value).toEqual({ at: START, text: "call B", done: true });
    expect(running.read(note).value).toEqual({ text: "call A" });
    expect(running.nextDue()).toBeUndefined();
    expect(lines).toEqual([late("reminder", 0, 25)]);
  });
});

describe("a due action refused before its run exists", () => {
  for (const reason of ["unreadable", "throw", "shape"] as const) {
    it(`logs the dropped period as well as the action's ${reason} refusal`, async () => {
      const note = defineKeptSource({ name: "note", shape: { n: "integer" }, initial: { n: 0 } });
      const work = defineKeptSource({ name: "work", shape: { at: "date" }, initial: { at: START }, due: ({ at: moment }): DueWork => ({ at: moment, perform: () => refused() }) });
      const { refused } = defineActions({ refused: action(() => undefined, { expect: () => note.patch(() => {
        if (reason === "throw") throw new Error("change refused");
        return { n: reason === "shape" ? 1.5 : 1 };
      }) }) });
      const recording = recordingWorld();
      const world: World = { ...recording.world, load: (source) => reason === "unreadable" && source.name === "note" ? Promise.reject(new Error("cannot read")) : recording.world.load(source) };
      const lines: string[] = [];
      const running = mountDeck(reading(work, note), { at: at(25), world, log: (line) => lines.push(line) });
      await flush();
      const failure = reason === "unreadable" ? "note could not be read: cannot read" : `note: ${reason === "throw" ? "change refused" : "a write outside its shape was refused: $.n: expected an integer, got 1.5"}`;
      expect(lines).toEqual([
        ...(reason === "unreadable" ? ["note: could not be read: cannot read"] : []),
        `refused was not performed: ${failure}`,
        notPerformed("work", 0, failure),
      ]);
      expect(recording.runs).toEqual([]);
      expect(running.openRuns).toBe(0);
      expect(running.nextDue()).toBeUndefined();
    });
  }
});
