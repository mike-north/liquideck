/**
 * A due moment's outcome belongs to that moment, even if its run failed.
 * Startup discovery and the expected-ending check are observed without
 * a test read accidentally supplying a missing control.
 */
import { describe, expect, it } from "vitest";
import { action, at, container, defineActions, defineKeptSource, key, mountDeck, type DueWork, type KeptSource, type View } from "../../src/index.js";
import { flush, oneKey, onePage, recordingWorld } from "./helpers.js";

const MOMENT = new Date("2026-11-02T18:00:00.000Z");
const reading = (...sources: readonly KeptSource<unknown>[]) => oneKey(key({ read: (view: View) => sources.map((source) => view.data(source)), show: () => null }));

describe("ordinary failure handling for due ends", () => {
  it("logs a plain failed end once, takes it back, and performs it late only at the next start", async () => {
    const work = defineKeptSource({ name: "work", shape: { ended: "boolean" }, initial: { ended: false }, due: ({ ended }): DueWork | undefined => ended ? undefined : { at: MOMENT, perform: () => end() } });
    const { end } = defineActions({ end: action(() => undefined, { expect: () => work.patch(() => ({ ended: true })) }) });
    const recording = recordingWorld();
    const lines: string[] = [];
    const deck = reading(work);
    const first = mountDeck(deck, { at: MOMENT, world: recording.world, log: (line) => lines.push(line) });
    await flush();
    recording.runs[0]?.fail("end refused");
    await flush();
    const failed = "work: what was due at 2026-11-02T18:00:00.000Z was not performed: end failed: end refused";
    expect(lines).toEqual(["end failed: end refused", failed]);
    expect(first.read(work).value).toEqual({ ended: false });
    expect(recording.stored.get("work")).toEqual({ ended: false });
    expect(first.openRuns).toBe(0);
    // The recorded failure has settled; later executions can work. Time
    // passing alone must not create another execution in this deck.
    first.advanceTo(new Date(MOMENT.getTime() + 600_000));
    await flush();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["end"]);
    expect(lines).toEqual(["end failed: end refused", failed]);
    first.stop();
    const nextLines: string[] = [];
    const second = mountDeck(deck, { at: new Date(MOMENT.getTime() + 900_000), world: recording.world, log: (line) => nextLines.push(line) });
    await flush();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["end", "end"]);
    expect(nextLines).toEqual(["work: what was due at 2026-11-02T18:00:00.000Z was performed late, at 2026-11-02T18:15:00.000Z"]);
    expect(second.read(work).value).toEqual({ ended: true });
    recording.runs[1]?.work();
    await flush();
    second.stop();
    const finalLines: string[] = [];
    const third = mountDeck(deck, { at: new Date(MOMENT.getTime() + 1_200_000), world: recording.world, log: (line) => finalLines.push(line) });
    await flush();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["end", "end"]);
    expect(finalLines).toEqual([]);
    third.stop();
  });

  it("logs a failed own-write end once and keeps the write, so no work remains due after restart", async () => {
    const work = defineKeptSource({ name: "work", shape: { ended: "boolean", extra: "integer" }, initial: { ended: false, extra: 0 }, due: ({ ended }): DueWork | undefined => ended ? undefined : { at: MOMENT, perform: () => end() } });
    const { end } = defineActions({ end: action(() => undefined, { expect: () => work.patch((data) => ({ ...data, ended: true })) }) });
    const recording = recordingWorld();
    const lines: string[] = [];
    const deck = reading(work);
    const first = mountDeck(deck, { at: MOMENT, world: recording.world, log: (line) => lines.push(line) });
    await flush();
    await recording.runs[0]?.request.context.write(work, (data) => ({ ...data, extra: 1 }));
    recording.runs[0]?.fail("end refused");
    await flush();
    const failed = "work: what was due at 2026-11-02T18:00:00.000Z was not performed: end failed: end refused";
    expect(lines).toEqual(["end failed: end refused", failed]);
    expect(first.read(work).value).toEqual({ ended: true, extra: 1 });
    expect(recording.stored.get("work")).toEqual({ ended: true, extra: 1 });
    first.advanceTo(new Date(MOMENT.getTime() + 600_000));
    await flush();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["end"]);
    expect(lines).toEqual(["end failed: end refused", failed]);
    first.stop();
    const nextLines: string[] = [];
    const second = mountDeck(deck, { at: new Date(MOMENT.getTime() + 900_000), world: recording.world, log: (line) => nextLines.push(line) });
    await flush();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["end"]);
    expect(second.read(work).value).toEqual({ ended: true, extra: 1 });
    expect(nextLines).toEqual([]);
    second.stop();
  });

  it("reports the failed piece once when more than one of its runs fails", async () => {
    const work = defineKeptSource({ name: "work", shape: { ended: "boolean" }, initial: { ended: false }, due: ({ ended }): DueWork | undefined => ended ? undefined : { at: MOMENT, perform: () => [end(), sound()] } });
    const { end, sound } = defineActions({ end: action(() => undefined, { expect: () => work.patch(() => ({ ended: true })) }), sound: action(() => undefined) });
    const recording = recordingWorld();
    const lines: string[] = [];
    const running = mountDeck(reading(work), { at: MOMENT, world: recording.world, log: (line) => lines.push(line) });
    await flush();
    recording.runs[0]?.fail("end refused");
    recording.runs[1]?.fail("sound refused");
    await flush();
    expect(lines).toEqual(["end failed: end refused", "work: what was due at 2026-11-02T18:00:00.000Z was not performed: end failed: end refused", "sound failed: sound refused"]);
    expect(running.openRuns).toBe(0);
    running.stop();
  });
  it("takes back the due source while an unrelated source's newer write remains kept", async () => {
    const other = defineKeptSource({ name: "other", shape: { n: "integer" }, initial: { n: 0 } });
    const work = defineKeptSource({ name: "work", shape: { ended: "boolean" }, initial: { ended: false }, due: ({ ended }): DueWork | undefined => ended ? undefined : { at: MOMENT, perform: () => end() } });
    const { end, bump } = defineActions({
      end: action(() => undefined, { expect: () => [work.patch(() => ({ ended: true })), other.patch(() => ({ n: 1 }))] }),
      bump: action(() => undefined, { expect: () => other.patch(() => ({ n: 2 })) }),
    });
    const recording = recordingWorld();
    const lines: string[] = [];
    const running = mountDeck(reading(work, other), { at: MOMENT, world: recording.world, log: (line) => lines.push(line) });
    await flush();
    running.perform(bump());
    await flush();
    recording.runs[1]?.work();
    recording.runs[0]?.fail("end refused");
    await flush();
    expect(running.read(work).value).toEqual({ ended: false });
    expect(running.read(other).value).toEqual({ n: 2 });
    expect(lines).toEqual(["end failed: end refused", "work: what was due at 2026-11-02T18:00:00.000Z was not performed: end failed: end refused"]);
    expect(running.openRuns).toBe(0);
    running.stop();
  });

});

describe("expected ending and startup discovery", () => {
  it("logs work ended only by a follow-on as still due before that follow-on starts", async () => {
    const work = defineKeptSource({ name: "work", shape: { ended: "boolean" }, initial: { ended: false }, due: ({ ended }): DueWork | undefined => ended ? undefined : { at: MOMENT, perform: () => sound().whenWorked(end()) } });
    const { sound, end } = defineActions({ sound: action(() => undefined), end: action(() => undefined, { expect: () => work.patch(() => ({ ended: true })) }) });
    const recording = recordingWorld();
    const lines: string[] = [];
    const running = mountDeck(reading(work), { at: MOMENT, world: recording.world, log: (line) => lines.push(line) });
    await flush();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["sound"]);
    expect(lines).toEqual(["work: what was due at 2026-11-02T18:00:00.000Z is still due after it was performed; it is performed again when the deck next starts"]);
    recording.runs[0]?.work();
    await flush();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["sound", "end"]);
    recording.runs[1]?.work();
    await flush();
    expect(running.read(work).value).toEqual({ ended: true });
    expect(running.openRuns).toBe(0);
    expect(lines).toHaveLength(1);
    running.stop();
  });

  it("does not discover a source read only in a closed container's content", async () => {
    const work = defineKeptSource({ name: "work", shape: { ended: "boolean" }, initial: { ended: false }, due: ({ ended }): DueWork | undefined => ended ? undefined : { at: MOMENT, perform: () => end() } });
    const { end } = defineActions({ end: action(() => undefined, { expect: () => work.patch(() => ({ ended: true })) }) });
    const content = container({ area: { rows: 1, columns: 1 }, shows: () => undefined, content: () => [key({ read: (view) => view.data(work), show: () => null })] });
    const recording = recordingWorld();
    recording.stored.set("work", { ended: false });
    const lines: string[] = [];
    const running = mountDeck(onePage(at(0, 0, content)), { at: new Date(MOMENT.getTime() + 600_000), world: recording.world, log: (line) => lines.push(line) });
    await flush();
    expect(recording.runs).toEqual([]);
    expect(recording.keptReads.get("work")).toBeUndefined();
    expect(lines).toEqual([]);
    expect(recording.stored.get("work")).toEqual({ ended: false });
    running.stop();
  });

  it("reports an invalid due description after an expected ending without repeating the action", async () => {
    const work = defineKeptSource({ name: "work", shape: { ended: "boolean" }, initial: { ended: false }, due: ({ ended }): DueWork => {
      if (ended) throw new Error("invalid due description");
      return { at: MOMENT, perform: () => end() };
    } });
    const { end } = defineActions({ end: action(() => undefined, { expect: () => work.patch(() => ({ ended: true })) }) });
    const recording = recordingWorld();
    const lines: string[] = [];
    const running = mountDeck(reading(work), { at: MOMENT, world: recording.world, log: (line) => lines.push(line) });
    await flush();
    recording.runs[0]?.work();
    await flush();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["end"]);
    expect(lines).toContain("work: what is due could not be worked out: invalid due description");
    expect(running.openRuns).toBe(0);
    running.stop();
  });
});
