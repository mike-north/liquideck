/**
 * Loaded data and input order bound due work. Expected outcomes come from
 * the on-time contract: undiscovered sources do nothing, a read spanning
 * the moment reports a loss, and due work cannot hold a user's press.
 */
import { describe, expect, it } from "vitest";
import { action, at as placeAt, container, defineActions, defineDeck, defineKeptSource, defineSource, key, mountDeck, page, STREAM_DECK_PLUS_XL, type DueWork, type KeptSource, type World } from "../../src/index.js";
import { flush, oneKey, onePage, recordingWorld } from "./helpers.js";

/** Fixed clock boundaries separate a source read from its scheduled moment. */
const at = (minute: number): Date => new Date(Date.UTC(2026, 10, 2, 18, minute));
const reading = (...sources: readonly KeptSource<unknown>[]) => key({ read: (view) => sources.map((source) => view.data(source)), show: () => null });
const missedRead = `work: what was due at ${at(30).toISOString()} was not performed: its data was not yet read`;

/** One future timer, initially loaded only if its reader is placed or explicitly asked for. */
function timer(moment = at(30)) {
  const work = defineKeptSource({ name: "work", shape: { ended: "boolean" }, initial: { ended: false }, due: ({ ended }): DueWork | undefined => ended ? undefined : { at: moment, perform: (now) => end(now) } });
  const { end } = defineActions({ end: action<Date>(() => undefined, { expect: () => work.patch(() => ({ ended: true })) }) });
  return { work, end };
}

describe("loaded-source boundary", () => {
  it("does not load or perform work read only inside closed container content", async () => {
    const { work } = timer();
    const box = container({ area: { rows: 1, columns: 1 }, shows: () => undefined, content: () => [reading(work)] });
    const recording = recordingWorld();
    const lines: string[] = [];
    const live = mountDeck(onePage(placeAt(0, 0, box)), { at: at(29), world: recording.world, log: (line) => lines.push(line) });
    await flush();
    live.advanceTo(at(31));
    await flush();
    expect(recording.keptReads.get("work")).toBeUndefined();
    expect(recording.runs).toEqual([]);
    expect(lines).toEqual([]);
    live.stop();
  });

  it("loads a source read by a placed key on a page that is not showing", async () => {
    const { work } = timer();
    const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", []), page("timer", [placeAt(0, 0, reading(work))])] });
    const recording = recordingWorld();
    const live = mountDeck(deck, { at: at(29), world: recording.world });
    await flush();
    expect(live.page).toBe("home");
    expect(recording.keptReads.get("work")).toBe(1);
    live.advanceTo(at(30));
    await flush();
    expect(recording.runs.map(({ request }) => [request.action, request.payload])).toEqual([["end", at(30)]]);
    live.stop();
  });

  it("does nothing and logs nothing when no control reads the source", async () => {
    timer();
    const recording = recordingWorld();
    const lines: string[] = [];
    const live = mountDeck(onePage(), { at: at(29), world: recording.world, log: (line) => lines.push(line) });
    await flush();
    live.advanceTo(at(31));
    await flush();
    expect(recording.keptReads.size).toBe(0);
    expect(recording.runs).toEqual([]);
    expect(lines).toEqual([]);
    live.stop();
  });

  for (const failedFirst of [false, true]) {
    it(`reports one missed moment after ${failedFirst ? "a failed read and re-read" : "the initial read spans it"}`, async () => {
      const { work } = timer();
      const recording = recordingWorld();
      const loaded = Promise.withResolvers<unknown>();
      let reads = 0;
      const world: World = { ...recording.world, load: () => ++reads === 1 && failedFirst ? Promise.reject(new Error("disk unavailable")) : loaded.promise };
      const lines: string[] = [];
      const live = mountDeck(oneKey(reading(work)), { at: at(29), world, log: (line) => lines.push(line) });
      await flush();
      live.advanceTo(at(31));
      if (failedFirst) live.replugged();
      loaded.resolve(undefined);
      await flush();
      expect(recording.runs).toEqual([]);
      expect(lines.filter((line) => line.includes("was due"))).toEqual([missedRead]);
      live.replugged();
      live.read(work);
      live.advanceTo(at(32));
      await flush();
      expect(lines.filter((line) => line.includes("was due"))).toEqual([missedRead]);
      live.stop();
    });
  }

  it("does not call a past moment introduced by a waiting press a missed read", async () => {
    const work = defineKeptSource({ name: "work", shape: { "at?": "date" }, initial: { at: undefined }, due: ({ at: moment }): DueWork | undefined => moment === undefined ? undefined : { at: moment, perform: () => undefined } });
    const { set } = defineActions({ set: action(() => undefined, { expect: () => work.patch(() => ({ at: at(30) })) }) });
    const recording = recordingWorld();
    const loaded = Promise.withResolvers<unknown>();
    const world: World = { ...recording.world, load: () => loaded.promise };
    const lines: string[] = [];
    const live = mountDeck(onePage(), { at: at(29), world, log: (line) => lines.push(line) });
    live.perform(set());
    live.advanceTo(at(31));
    loaded.resolve(undefined);
    await flush();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["set"]);
    expect(lines).toEqual([]);
    live.stop();
  });

  for (const snapped of [false, true]) {
    it(`performs at mount when the moment ${snapped ? "snaps up to" : "equals"} the clock`, async () => {
      const { work } = timer(new Date(at(30).getTime() - (snapped ? 1 : 0)));
      const recording = recordingWorld();
      const live = mountDeck(oneKey(reading(work)), { at: at(30), world: recording.world });
      await flush();
      expect(recording.runs.map(({ request }) => [request.action, request.payload])).toEqual([["end", at(30)]]);
      expect(live.nextDue()).toBeUndefined();
      live.advanceTo(at(31));
      await flush();
      expect(recording.runs).toHaveLength(1);
      live.stop();
    });
  }

  it("performs now when a press writes a moment equal to the clock", async () => {
    const work = defineKeptSource({ name: "work", shape: { "at?": "date" }, initial: { at: undefined }, due: ({ at: moment }): DueWork | undefined => moment === undefined ? undefined : { at: moment, perform: (now) => end(now) } });
    const { start, end } = defineActions({ start: action(() => undefined, { expect: () => work.patch(() => ({ at: at(30) })) }), end: action<Date>(() => undefined) });
    const recording = recordingWorld();
    const live = mountDeck(oneKey(reading(work)), { at: at(30), world: recording.world });
    await flush();
    live.perform(start());
    await flush();
    expect(recording.runs.map(({ request }) => [request.action, request.payload])).toEqual([["start", undefined], ["end", at(30)]]);
    live.advanceTo(at(31));
    await flush();
    expect(recording.runs).toHaveLength(2);
    live.stop();
  });
});

describe("due writes preserve press authority", () => {
  for (const release of [false, true]) {
    it(`starts a user's press before a due held write while the earlier read ${release ? "eventually settles" : "never settles"}`, async () => {
      const note = defineKeptSource({ name: "note", shape: { n: "integer" }, initial: { n: 0 } });
      const slow = defineKeptSource({ name: "slow", shape: { n: "integer" }, initial: { n: 0 } });
      const { p1 } = defineActions({ exclusive: true }, { p1: action(() => undefined, { expect: () => [note.patch(() => ({ n: 1 })), slow.patch(() => ({ n: 1 }))] }) });
      const { ding, p2 } = defineActions({ exclusive: true }, { ding: action(() => undefined), p2: action(() => undefined) });
      const due = defineKeptSource({ name: "due", shape: { ended: "boolean" }, initial: { ended: false }, due: (): DueWork => ({ at: at(30), perform: () => ding() }) });
      const recording = recordingWorld();
      const loaded = Promise.withResolvers<unknown>();
      const world: World = { ...recording.world, load: (source) => source === slow ? loaded.promise : recording.world.load(source) };
      const lines: string[] = [];
      const live = mountDeck(oneKey(reading(due, note)), { at: at(29), world, log: (line) => lines.push(line) });
      await flush();
      live.perform(p1());
      live.advanceTo(at(30));
      await flush();
      const dingRun = recording.runs[0];
      const written = dingRun?.request.context.write(note, () => ({ n: 9 }));
      let rejected: string | undefined;
      void written?.catch((error: unknown) => { rejected = error instanceof Error ? error.message : String(error); });
      await flush();
      live.perform(p2());
      await flush();
      expect(recording.runs.map(({ request }) => [request.action, request.context.signal.aborted])).toEqual([["ding", true], ["p2", false]]);
      expect(rejected).toContain("superseded");
      expect(live.read(note).value).toEqual({ n: 0 });
      if (release) {
        loaded.resolve(undefined);
        await flush();
        expect(recording.runs.map(({ request }) => request.action)).toEqual(["ding", "p2", "p1"]);
        expect(live.read(note).value).toEqual({ n: 1 });
      }
      expect(lines.some((line) => line.includes("a write from the run of ding was dropped"))).toBe(true);
      live.stop();
    });
  }

  it("retains ordinary press-run held-write order", async () => {
    const note = defineKeptSource({ name: "note", shape: { n: "integer" }, initial: { n: 0 } });
    const slow = defineKeptSource({ name: "slow", shape: { n: "integer" }, initial: { n: 0 } });
    const { p1 } = defineActions({ p1: action(() => undefined, { expect: () => [note.patch(() => ({ n: 1 })), slow.patch(() => ({ n: 1 }))] }) });
    const { ding, p2 } = defineActions({ exclusive: true }, { ding: action(() => undefined), p2: action(() => undefined) });
    const recording = recordingWorld();
    const loaded = Promise.withResolvers<unknown>();
    const world: World = { ...recording.world, load: (source) => source === slow ? loaded.promise : recording.world.load(source) };
    const live = mountDeck(oneKey(reading(note)), { at: at(29), world, log: () => undefined });
    await flush();
    live.perform(ding());
    live.perform(p1());
    const written = recording.runs[0]?.request.context.write(note, () => ({ n: 9 }));
    await flush();
    live.perform(p2());
    await flush();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["ding"]);
    loaded.resolve(undefined);
    await flush();
    await written;
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["ding", "p1", "p2"]);
    expect(live.read(note).value).toEqual({ n: 9 });
    live.stop();
  });

  it("starts an earlier waiting press before a due action's callback for the same load", async () => {
    const slow = defineKeptSource({ name: "slow", shape: { n: "integer" }, initial: { n: 0 } });
    const due = defineKeptSource({ name: "due", shape: { ended: "boolean" }, initial: { ended: false }, due: (): DueWork => ({ at: at(30), perform: () => end() }) });
    const { press, end } = defineActions({ exclusive: true }, { press: action(() => undefined, { expect: () => slow.patch((data) => ({ n: data.n + 1 })) }), end: action(() => undefined, { expect: () => slow.patch((data) => ({ n: data.n + 10 })) }) });
    const recording = recordingWorld();
    const loaded = Promise.withResolvers<unknown>();
    const world: World = { ...recording.world, load: (source) => source === slow ? loaded.promise : recording.world.load(source) };
    const lines: string[] = [];
    const live = mountDeck(oneKey(reading(due)), { at: at(29), world, log: (line) => lines.push(line) });
    await flush();
    live.perform(press());
    live.advanceTo(at(30));
    loaded.resolve(undefined);
    await flush();
    expect(recording.runs.map(({ request }) => [request.action, request.context.signal.aborted])).toEqual([["press", false]]);
    expect(live.read(slow).value).toEqual({ n: 1 });
    expect(lines).toEqual([`due: what was due at ${at(30).toISOString()} was not performed: its exclusive group was busy`]);
    live.stop();
  });
});

/** Successful ordinary runs may retain overlays or writes; neither is a busy execution. */
describe("ordinary work around due admission", () => {
  it("does not mistake a settled run retaining a source overlay for a busy group", async () => {
    const remote = defineSource({ name: "remote", shape: { n: "integer" }, fetch: () => Promise.resolve({ n: 0 }) });
    const work = defineKeptSource({ name: "work", shape: { n: "integer" }, initial: { n: 0 }, due: (): DueWork => ({ at: at(30), perform: () => end() }) });
    const { press, end } = defineActions({ exclusive: true }, { press: action(() => undefined, { expect: () => remote.patch(() => ({ n: 1 })) }), end: action(() => undefined) });
    const recording = recordingWorld();
    const lines: string[] = [];
    const live = mountDeck(oneKey(reading(work)), { at: at(29), world: recording.world, log: (line) => lines.push(line) });
    await flush();
    live.perform(press());
    recording.runs[0]?.work();
    await flush();
    expect(live.read(remote).expected).toBe(true);
    live.advanceTo(at(30));
    await flush();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["press", "end"]);
    expect(lines).toEqual([]);
    live.stop();
  });

  it("leaves an ordinary held write intact when due admission resumes after it was made", async () => {
    const note = defineKeptSource({ name: "note", shape: { n: "integer" }, initial: { n: 0 } });
    const inputData = defineKeptSource({ name: "inputData", shape: { n: "integer" }, initial: { n: 0 } });
    const dueData = defineKeptSource({ name: "dueData", shape: { n: "integer" }, initial: { n: 0 } });
    const { p1 } = defineActions({ p1: action(() => undefined, { expect: () => [note.patch(() => ({ n: 1 })), inputData.patch(() => ({ n: 1 }))] }) });
    const { writer, end } = defineActions({ exclusive: true }, { writer: action(() => undefined), end: action(() => undefined, { expect: () => dueData.patch(() => ({ n: 1 })) }) });
    const work = defineKeptSource({ name: "work", shape: { n: "integer" }, initial: { n: 0 }, due: (): DueWork => ({ at: at(30), perform: () => end() }) });
    const recording = recordingWorld();
    const inputLoaded = Promise.withResolvers<unknown>();
    const dueLoaded = Promise.withResolvers<unknown>();
    const world: World = { ...recording.world, load: (source) => source === inputData ? inputLoaded.promise : source === dueData ? dueLoaded.promise : recording.world.load(source) };
    const lines: string[] = [];
    const live = mountDeck(oneKey(reading(work, note)), { at: at(29), world, log: (line) => lines.push(line) });
    await flush();
    live.perform(p1());
    live.advanceTo(at(30));
    live.perform(writer());
    const written = recording.runs[0]?.request.context.write(note, () => ({ n: 9 }));
    let rejected: unknown;
    void written?.catch((error: unknown) => { rejected = error; });
    recording.runs[0]?.work();
    await flush();
    dueLoaded.resolve(undefined);
    await flush();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["writer", "end"]);
    expect(rejected).toBeUndefined();
    expect(lines).toEqual([]);
    inputLoaded.resolve(undefined);
    await flush();
    await written;
    expect(live.read(note).value).toEqual({ n: 9 });
    expect(lines).toEqual([]);
    live.stop();
  });

  it("does not even describe due effects after stop", async () => {
    let described = 0;
    const work = defineKeptSource({ name: "work", shape: { n: "integer" }, initial: { n: 0 }, due: (): DueWork => ({ at: at(30), perform: () => { described += 1; return undefined; } }) });
    const recording = recordingWorld();
    const live = mountDeck(oneKey(reading(work)), { at: at(29), world: recording.world });
    await flush();
    live.stop();
    live.advanceTo(at(31));
    await flush();
    expect(described).toBe(0);
  });
});
