/**
 * Kept sources: world data the deck keeps itself. Every expectation here
 * comes from the accepted design, `docs/research/kept-sources.md`, by
 * section: §2 what it is, §4 writes, §5 staleness and failure, §6 shape
 * changes, §9 the public API.
 */
import { noSecrets } from "../../src/index.js";
import { describe, expect, it, vi } from "vitest";

import { action, defineActions, defineFeed, defineKeptSource, defineSource, key, mountDeck, liveWorld, type KeptSource, type Reading, type RunContext, type View, type World } from "../../src/index.js";
import { MONDAY, flush, label, oneKey, onePage, outcomes, recordingWorld, tap, watching } from "./helpers.js";

/** The focus timer the design is shaped around (§8). */
const focus = defineKeptSource({
  name: "focus",
  shape: { "endsAt?": "date", "pausedLeftMs?": "integer" },
  initial: { endsAt: undefined, pausedLeftMs: undefined },
});

const ENDS = new Date("2026-11-02T11:05:00.000Z");

/** A counter kept by the deck, for the ordering and take-back cases. */
const taps = defineKeptSource({ name: "taps", shape: { count: "integer" }, initial: { count: 0 } });

/** A deck whose one key reads a kept source, and the reading it last saw. */
function reading<Data>(kept: KeptSource<Data>, tapEffects?: Parameters<typeof key>[0]["tap"]) {
  const seen: { last: Reading<Data> | undefined } = { last: undefined };
  const deck = oneKey(key({ read: (view: View) => { seen.last = view.data(kept); return seen.last; }, show: () => label("x"), ...(tapEffects === undefined ? {} : { tap: tapEffects }) }));
  return { deck, seen };
}

describe("defineKeptSource (§9)", () => {
  it("makes a source with its name and shape and no secrets", () => {
    expect(focus.name).toBe("focus");
    expect(focus.shape).toEqual({ "endsAt?": "date", "pausedLeftMs?": "integer" });
    expect(focus.secrets).toEqual([]);
  });

  it.each([[""], ["1focus"], ["focus-timer"], ["focus timer"], ["a".repeat(65)]])("refuses the name %j: 1 to 64 letters and digits, starting with a letter", (name) => {
    expect(() => defineKeptSource({ name, shape: { n: "integer" }, initial: { n: 0 } })).toThrow(RangeError);
  });

  it("accepts a name of 64 letters and digits", () => {
    expect(defineKeptSource({ name: `a${"1".repeat(63)}`, shape: { n: "integer" }, initial: { n: 0 } }).name).toHaveLength(64);
  });

  it("refuses a malformed shape", () => {
    expect(() => defineKeptSource({ name: "bad", shape: { "?": "integer" }, initial: {} })).toThrow(RangeError);
  });

  it("refuses an initial value outside the shape", () => {
    expect(() => defineKeptSource({ name: "bad", shape: { n: "integer" }, initial: { n: 1.5 } })).toThrow(RangeError);
    expect(() => defineKeptSource({ name: "bad", shape: { n: "integer" }, initial: { n: 1, extra: true } as never })).toThrow(/extra/);
  });
});

describe("what a key reads (§2, §5)", () => {
  it("reads initial, not stale and not expected, when nothing was kept, and writes nothing", async () => {
    const recording = recordingWorld();
    const { deck, seen } = reading(focus);
    const running = mountDeck(deck, {  at: MONDAY, world: recording.world });
    await flush();
    running.frame();
    expect(seen.last).toEqual({ value: { endsAt: undefined, pausedLeftMs: undefined }, stale: false, expected: false, missingSecret: undefined });
    expect(recording.saves).toEqual([]);
  });

  it("reads undefined and not stale while what is kept loads", () => {
    const pending: World = { ...recordingWorld().world, load: () => new Promise(() => undefined) };
    const { deck, seen } = reading(focus);
    mountDeck(deck, {  at: MONDAY, world: pending });
    expect(seen.last).toEqual({ value: undefined, stale: false, expected: false, missingSecret: undefined });
  });

  it("reads what was kept, its dates from ISO strings and an omitted optional field as undefined", async () => {
    const recording = recordingWorld();
    recording.stored.set("focus", { endsAt: "2026-11-02T11:05:00.000Z" });
    const running = mountDeck(reading(focus).deck, {  at: MONDAY, world: recording.world });
    await flush();
    expect(running.read(focus)).toEqual({ value: { endsAt: ENDS }, stale: false, expected: false, missingSecret: undefined });
    expect(running.read(focus).value?.endsAt).toBeInstanceOf(Date);
  });

  it("asks the world once, at the first read, and not again at a replug", async () => {
    const recording = recordingWorld();
    const running = mountDeck(reading(focus).deck, {  at: MONDAY, world: recording.world });
    await flush();
    running.replugged();
    await flush();
    expect(recording.keptReads.get("focus")).toBe(1);
  });

  it("keeps two kept sources whose names differ only by case apart: names are case-sensitive", async () => {
    const Taps = defineKeptSource({ name: "Taps", shape: { count: "integer" }, initial: { count: 0 } });
    const { both } = defineActions({ both: action(() => undefined, { expect: () => [taps.patch(() => ({ count: 1 })), Taps.patch(() => ({ count: 2 }))] }) });
    const recording = recordingWorld();
    recording.stored.set("taps", { count: 10 });
    recording.stored.set("Taps", { count: 20 });
    const deck = oneKey(key({ read: (view: View) => [view.data(taps), view.data(Taps)], show: () => label("x") }));
    const running = mountDeck(deck, {  at: MONDAY, world: recording.world });
    await flush();
    expect(running.read(taps).value).toEqual({ count: 10 });
    expect(running.read(Taps).value).toEqual({ count: 20 });
    running.perform(both());
    await flush();
    expect(recording.saves).toEqual([{ source: "taps", data: { count: 1 } }, { source: "Taps", data: { count: 2 } }]);
  });

  it("mounts a polled source and a feed whose names differ only by case", async () => {
    const CPU = defineSource({ name: "CPU", shape: { load: "number" }, fetch: () => Promise.resolve({ load: 0.5 }) });
    const cpu = defineFeed({ name: "cpu", shape: { load: "number" }, keep: 1, connect: () => Promise.resolve() });
    const recording = recordingWorld();
    const deck = oneKey(key({ read: (view: View) => [view.data(CPU), view.data(cpu)], show: () => label("x") }));
    mountDeck(deck, {  at: MONDAY, world: recording.world });
    await flush();
    expect(recording.fetched.map((source) => source.name)).toEqual(["CPU"]);
    expect(recording.connected.map(({ feed }) => feed.name)).toEqual(["cpu"]);
  });

  it("is refused alongside a polled source of the same name", () => {
    const polled = defineSource({ name: "focus", shape: { n: "integer" }, fetch: () => Promise.resolve({ n: 1 }) });
    const deck = onePage();
    const running = mountDeck(deck, {  at: MONDAY, world: recordingWorld().world });
    running.read(polled);
    expect(() => running.read(focus)).toThrow(/Two sources or feeds are named "focus"/);
  });
});

describe("the expected change is the write (§4)", () => {
  const { startFocus, pauseFocus, resetFocus } = defineActions(
    { exclusive: true },
    {
      startFocus: action<{ readonly endsAt: Date }>(() => new Promise<undefined>(() => undefined), {
        expect: ({ endsAt }) => focus.patch(() => ({ endsAt, pausedLeftMs: undefined })),
      }),
      pauseFocus: action<number>(() => undefined, {
        expect: (left) => focus.patch(() => ({ endsAt: undefined, pausedLeftMs: left })),
      }),
      resetFocus: action(() => undefined, { expect: () => focus.patch(() => ({ endsAt: undefined, pausedLeftMs: undefined })) }),
    },
  );

  it("writes and keeps the change at the press, before the run settles, with the reading expected", async () => {
    const recording = recordingWorld();
    const running = mountDeck(reading(focus, startFocus({ endsAt: ENDS })).deck, {  at: MONDAY, world: recording.world });
    await flush();
    tap(running, 0, 0);
    expect(running.read(focus)).toMatchObject({ value: { endsAt: ENDS, pausedLeftMs: undefined }, expected: true });
    expect(recording.saves).toEqual([{ source: "focus", data: { endsAt: "2026-11-02T11:05:00.000Z" } }]);
    expect(recording.runs[0]?.request.expects).toEqual([focus]);
  });

  it("keeps the change, and ends expected, when the run works", async () => {
    const recording = recordingWorld();
    const { start } = defineActions({ start: action(() => undefined, { expect: () => focus.patch(() => ({ endsAt: ENDS, pausedLeftMs: undefined })) }) });
    const running = mountDeck(reading(focus, start()).deck, {  at: MONDAY, world: recording.world });
    await flush();
    tap(running, 0, 0);
    recording.runs[0]?.work();
    await flush();
    expect(running.read(focus)).toMatchObject({ value: { endsAt: ENDS }, expected: false });
    expect(recording.saves).toHaveLength(1);
  });

  it("takes the change back, writing the value from before the press, when the run fails", async () => {
    const recording = recordingWorld();
    recording.stored.set("focus", { pausedLeftMs: 60_000 });
    const lines: string[] = [];
    const { start } = defineActions({ start: action(() => undefined, { expect: () => focus.patch(() => ({ endsAt: ENDS, pausedLeftMs: undefined })) }) });
    const running = mountDeck(reading(focus, start()).deck, {  at: MONDAY, world: recording.world, log: (line) => lines.push(line) });
    await flush();
    tap(running, 0, 0);
    recording.runs[0]?.fail("Do Not Disturb would not turn on");
    await flush();
    expect(running.read(focus)).toMatchObject({ expected: false });
    expect(running.read(focus).value).toEqual({ pausedLeftMs: 60_000 });
    expect(recording.saves.map((save) => save.data)).toEqual([{ endsAt: "2026-11-02T11:05:00.000Z" }, { pausedLeftMs: 60_000 }]);
    expect(lines).toEqual(["start failed: Do Not Disturb would not turn on"]);
  });

  it("aborts a superseded run, and saves its take-back and the next press's change as one save", async () => {
    const recording = recordingWorld();
    const running = mountDeck(onePage(), {  at: MONDAY, world: recording.world });
    running.read(focus);
    await flush();
    running.perform(startFocus({ endsAt: ENDS }));
    running.perform(pauseFocus(42_000));
    expect(running.read(focus).value).toEqual({ endsAt: undefined, pausedLeftMs: 42_000 });
    await flush();
    // The take-back and the pause's change come while the press's save is in
    // flight, so the deck saves the latest of them and skips the one between.
    expect(recording.saves.map((save) => save.data)).toEqual([{ endsAt: "2026-11-02T11:05:00.000Z" }, { pausedLeftMs: 42_000 }]);
    expect(recording.runs[0]?.request.context.signal.aborted).toBe(true);
  });

  it("leaves a failed run's change in place when something else wrote the kept source since its press", async () => {
    const recording = recordingWorld();
    const { add } = defineActions({ add: action<number>(() => undefined, { expect: (n) => taps.patch(({ count }) => ({ count: count + n })) }) });
    const running = mountDeck(onePage(), {  at: MONDAY, world: recording.world, log: () => undefined });
    running.read(taps);
    await flush();
    running.perform(add(1));
    running.perform(add(10));
    recording.runs[0]?.fail("no");
    await flush();
    expect(running.read(taps).value).toEqual({ count: 11 });
    expect(running.read(taps).expected).toBe(true);
    recording.runs[1]?.fail("no");
    await flush();
    expect(running.read(taps).value).toEqual({ count: 1 });
    expect(running.read(taps).expected).toBe(false);
  });

  it("takes nothing back once the deck has stopped", async () => {
    const recording = recordingWorld();
    const running = mountDeck(onePage(), {  at: MONDAY, world: recording.world, log: () => undefined });
    running.read(focus);
    await flush();
    running.perform(resetFocus());
    running.perform(startFocus({ endsAt: ENDS }));
    // Stop no longer dispatches queued saves. Establish the saved expected
    // change first so this case isolates post-stop take-back behavior.
    await flush();
    running.stop();
    recording.runs[1]?.fail("stopped");
    await flush();
    expect(recording.stored.get("focus")).toEqual({ endsAt: "2026-11-02T11:05:00.000Z" });
  });
});

describe("a run's read and write (§4)", () => {
  it("reads what is kept, including its own press's change", async () => {
    const recording = recordingWorld();
    const { bump } = defineActions({ bump: action(() => undefined, { expect: () => taps.patch(({ count }) => ({ count: count + 1 })) }) });
    const running = mountDeck(onePage(), {  at: MONDAY, world: recording.world });
    running.read(taps);
    await flush();
    running.perform(bump());
    const { read } = recording.runs[0]?.request.context as RunContext<never>;
    await expect(read(taps)).resolves.toEqual({ count: 1 });
  });

  it("writes mid-run, against what is kept at that moment, and ends its own take-back", async () => {
    const recording = recordingWorld();
    const { tick } = defineActions({ tick: action(() => undefined, { expect: () => taps.patch(() => ({ count: 5 })) }) });
    const running = mountDeck(onePage(), {  at: MONDAY, world: recording.world, log: () => undefined });
    running.read(taps);
    await flush();
    running.perform(tick());
    const { write } = recording.runs[0]?.request.context as RunContext<never>;
    await write(taps, ({ count }) => ({ count: count * 2 }));
    expect(running.read(taps)).toMatchObject({ value: { count: 10 }, expected: false });
    recording.runs[0]?.fail("later");
    await flush();
    expect(running.read(taps).value).toEqual({ count: 10 });
    expect(recording.stored.get("taps")).toEqual({ count: 10 });
  });

  it("rejects a write whose change throws or whose result is outside the shape, and writes nothing", async () => {
    const recording = recordingWorld();
    const { go } = defineActions({ go: action(() => undefined) });
    const running = mountDeck(onePage(), {  at: MONDAY, world: recording.world });
    running.read(taps);
    await flush();
    running.perform(go());
    const { write } = recording.runs[0]?.request.context as RunContext<never>;
    await expect(write(taps, () => { throw new Error("no count"); })).rejects.toThrow("no count");
    await expect(write(taps, () => ({ count: 1.5 }))).rejects.toThrow(/\$\.count: expected an integer, got 1\.5/);
    expect(running.read(taps).value).toEqual({ count: 0 });
    expect(recording.saves).toEqual([]);
  });

  it("refuses a source that is not a kept source", async () => {
    const recording = recordingWorld();
    const polled = defineSource({ name: "polled", shape: { n: "integer" }, fetch: () => Promise.resolve({ n: 1 }) });
    const { go } = defineActions({ go: action(() => undefined) });
    const running = mountDeck(onePage(), {  at: MONDAY, world: recording.world });
    running.perform(go());
    const { read, write } = recording.runs[0]?.request.context as RunContext<never>;
    await expect(read(polled as unknown as KeptSource<{ n: number }>)).rejects.toThrow(TypeError);
    await expect(write(polled as unknown as KeptSource<{ n: number }>, (data) => data)).rejects.toThrow(TypeError);
  });

  it("resolves a write once its save has settled", async () => {
    const recording = recordingWorld();
    let release = (): void => undefined;
    const slow: World = { ...recording.world, keep: () => new Promise((resolve) => { release = resolve; }) };
    const { go } = defineActions({ go: action(() => undefined) });
    const running = mountDeck(onePage(), {  at: MONDAY, world: slow });
    running.read(taps);
    await flush();
    running.perform(go());
    const { write } = recording.runs[0]?.request.context as RunContext<never>;
    let settled = false;
    const writing = write(taps, () => ({ count: 1 })).then(() => { settled = true; });
    await flush();
    expect(settled).toBe(false);
    expect(running.read(taps).value).toEqual({ count: 1 });
    release();
    await writing;
    expect(settled).toBe(true);
  });

  it("saves one at a time, the latest value, skipping the ones in between", async () => {
    const recording = recordingWorld();
    const saved: unknown[] = [];
    const releases: (() => void)[] = [];
    const slow: World = { ...recording.world, keep: (_, data) => { saved.push(data); return new Promise((resolve) => { releases.push(resolve); }); } };
    const { go } = defineActions({ go: action(() => undefined) });
    const running = mountDeck(onePage(), {  at: MONDAY, world: slow });
    running.read(taps);
    await flush();
    running.perform(go());
    const { write } = recording.runs[0]?.request.context as RunContext<never>;
    const writes = [write(taps, () => ({ count: 1 })), write(taps, () => ({ count: 2 })), write(taps, () => ({ count: 3 }))];
    await flush();
    expect(saved).toEqual([{ count: 1 }]);
    releases[0]?.();
    await flush();
    expect(saved).toEqual([{ count: 1 }, { count: 3 }]);
    releases[1]?.();
    await Promise.all(writes);
  });

  it("gives a polled source's fetch the deck's read", async () => {
    let read: ((kept: KeptSource<{ readonly count: number }>) => Promise<{ readonly count: number }>) | undefined;
    const recording = recordingWorld();
    recording.stored.set("taps", { count: 4 });
    const polled = defineSource({ name: "polled", shape: { n: "integer" }, fetch: () => Promise.resolve({ n: 1 }) });
    const reaching: World = { ...recording.world, fetch: (_source, reads) => { read = reads.read; return new Promise(() => undefined); } };
    const running = mountDeck(onePage(), {  at: MONDAY, world: reaching });
    running.read(polled);
    await flush();
    await expect(read?.(taps)).resolves.toEqual({ count: 4 });
  });
});

describe("staleness and failure (§5)", () => {
  const { start } = defineActions({ start: action(() => undefined, { expect: () => focus.patch(() => ({ endsAt: ENDS, pausedLeftMs: undefined })) }) });

  it("never shows initial for a file it could not read: undefined and stale, logged once", async () => {
    const recording = recordingWorld();
    recording.failing.read = "permission denied";
    const lines: string[] = [];
    const running = mountDeck(reading(focus).deck, {  at: MONDAY, world: recording.world, log: (line) => lines.push(line) });
    await flush();
    expect(running.read(focus)).toEqual({ value: undefined, stale: true, expected: false, missingSecret: undefined });
    expect(lines).toEqual(["focus: could not be read: permission denied"]);
  });

  it("refuses a press whose change targets a kept source it still cannot read, after trying again, and logs it", async () => {
    const recording = recordingWorld();
    recording.failing.read = "permission denied";
    const lines: string[] = [];
    const running = mountDeck(reading(focus, start()).deck, {  at: MONDAY, world: recording.world, log: (line) => lines.push(line) });
    await flush();
    tap(running, 0, 0);
    await flush();
    expect(recording.keptReads.get("focus")).toBe(2);
    expect(recording.runs).toEqual([]);
    expect(lines).toEqual(["focus: could not be read: permission denied", "start was not performed: focus could not be read: permission denied"]);
    expect(recording.saves).toEqual([]);
  });

  it("heals at the press when the read works again, then writes the change and starts the run", async () => {
    const recording = recordingWorld();
    recording.failing.read = "permission denied";
    const lines: string[] = [];
    const running = mountDeck(reading(focus, start()).deck, {  at: MONDAY, world: recording.world, log: (line) => lines.push(line) });
    await flush();
    recording.failing.read = undefined;
    tap(running, 0, 0);
    await flush();
    expect(recording.runs.map((run) => run.request.action)).toEqual(["start"]);
    expect(running.read(focus)).toMatchObject({ value: { endsAt: ENDS }, stale: false, expected: true });
    expect(lines).toEqual(["focus: could not be read: permission denied", "focus: recovered"]);
  });

  it("holds and shows a value whose save failed, marked stale, and saves it again at the next write and at a replug", async () => {
    const recording = recordingWorld();
    recording.failing.save = "disk full";
    const lines: string[] = [];
    const running = mountDeck(reading(focus, start()).deck, {  at: MONDAY, world: recording.world, log: (line) => lines.push(line) });
    await flush();
    tap(running, 0, 0);
    await flush();
    expect(running.read(focus)).toMatchObject({ value: { endsAt: ENDS }, stale: true });
    tap(running, 0, 0);
    await flush();
    expect(lines).toEqual(["focus: could not be kept: disk full"]);
    recording.failing.save = undefined;
    running.replugged();
    await flush();
    expect(recording.stored.get("focus")).toEqual({ endsAt: "2026-11-02T11:05:00.000Z" });
    expect(running.read(focus).stale).toBe(false);
    expect(lines).toEqual(["focus: could not be kept: disk full", "focus: recovered"]);
  });

  it("does not fail the action when a save fails", async () => {
    const recording = recordingWorld();
    recording.failing.save = "disk full";
    const running = mountDeck(reading(focus, start()).deck, {  at: MONDAY, world: recording.world, log: () => undefined });
    await flush();
    tap(running, 0, 0);
    recording.runs[0]?.work();
    await flush();
    expect(running.read(focus)).toMatchObject({ value: { endsAt: ENDS }, stale: true, expected: false });
  });
});

describe("shape changes between deck versions (§6)", () => {
  it("starts from initial when what was kept no longer fits the shape, and logs the reset and why", async () => {
    const recording = recordingWorld();
    recording.stored.set("focus", { endsAt: "2026-11-02T11:05:00.000Z", running: true });
    const lines: string[] = [];
    const running = mountDeck(reading(focus).deck, {  at: MONDAY, world: recording.world, log: (line) => lines.push(line) });
    await flush();
    expect(running.read(focus)).toEqual({ value: { endsAt: undefined, pausedLeftMs: undefined }, stale: false, expected: false, missingSecret: undefined });
    expect(lines).toEqual(["focus: what was kept does not fit its shape ($.running: not in the schema); starting from its initial value"]);
  });

  it("does not take a string that is not a date for a date", async () => {
    const recording = recordingWorld();
    recording.stored.set("focus", { endsAt: "half past ten" });
    const lines: string[] = [];
    const running = mountDeck(reading(focus).deck, {  at: MONDAY, world: recording.world, log: (line) => lines.push(line) });
    await flush();
    expect(running.read(focus).value).toEqual({ endsAt: undefined, pausedLeftMs: undefined });
    expect(lines).toEqual(['focus: what was kept does not fit its shape ($.endsAt: expected a date, got "half past ten"); starting from its initial value']);
  });
});

/** A world whose reads of what is kept wait until the test lets them go, each with what was stored then. */
function heldReads() {
  const recording = recordingWorld();
  const waiting: (() => void)[] = [];
  const world: World = {
    ...recording.world,
    load: (source) => new Promise((resolve, reject) => {
      waiting.push(() => { recording.world.load(source).then(resolve, reject); });
    }),
  };
  return { recording, world, release: () => { for (const go of waiting.splice(0)) go(); } };
}

describe("presses while what is kept loads (§4, Order)", () => {
  it("holds a press until the kept data loads, shows it expected meanwhile, then applies its change to what was loaded", async () => {
    const { recording, world, release } = heldReads();
    recording.stored.set("taps", { count: 4 });
    const { bump } = defineActions({ bump: action(() => undefined, { expect: () => taps.patch(({ count }) => ({ count: count + 1 })) }) });
    const running = mountDeck(onePage(), {  at: MONDAY, world });
    running.read(taps);
    running.perform(bump());
    await flush();
    expect(running.read(taps)).toMatchObject({ value: undefined, expected: true });
    expect(recording.runs).toEqual([]);
    release();
    await flush();
    expect(running.read(taps)).toMatchObject({ value: { count: 5 }, expected: true });
    expect(recording.runs.map((run) => run.request.action)).toEqual(["bump"]);
    expect(recording.stored.get("taps")).toEqual({ count: 5 });
  });

  it("starts a press that changes two kept sources once, after both have loaded", async () => {
    const { recording, world, release } = heldReads();
    const { both } = defineActions({ both: action(() => undefined, { expect: () => [taps.patch(({ count }) => ({ count: count + 1 })), focus.patch(() => ({ endsAt: ENDS, pausedLeftMs: undefined }))] }) });
    const running = mountDeck(onePage(), {  at: MONDAY, world });
    running.read(taps);
    running.read(focus);
    running.perform(both());
    release();
    await flush();
    expect(recording.runs.map((run) => run.request.action)).toEqual(["both"]);
    expect(running.read(taps).value).toEqual({ count: 1 });
    expect(running.read(focus).value).toEqual({ endsAt: ENDS });
  });

  it("applies presses in input order in an exclusive group when the earlier press waits for its kept data", async () => {
    const { recording, world, release } = heldReads();
    const { a, b } = defineActions(
      { exclusive: true },
      {
        a: action(() => new Promise<undefined>(() => undefined), { expect: () => taps.patch(({ count }) => ({ count: count + 1 })) }),
        b: action(() => new Promise<undefined>(() => undefined)),
      },
    );
    const running = mountDeck(onePage(), {  at: MONDAY, world });
    running.read(taps);
    running.perform(a());
    running.perform(b());
    await flush();
    expect(recording.runs).toEqual([]);
    release();
    await flush();
    expect(recording.runs.map((run) => run.request.action)).toEqual(["a", "b"]);
    expect(recording.runs[0]?.request.context.signal.aborted).toBe(true);
    expect(recording.runs[1]?.request.context.signal.aborted).toBe(false);
    // b superseded a, so a's change is taken back.
    expect(running.read(taps).value).toEqual({ count: 0 });
  });

  it("applies two presses' changes to one kept source in input order when the first also waits on another", async () => {
    const recording = recordingWorld();
    let releaseFocus = (): void => undefined;
    const world: World = {
      ...recording.world,
      load: (source) => source.name === "focus" ? new Promise((resolve) => { releaseFocus = () => { resolve(undefined); }; }) : recording.world.load(source),
    };
    const { first, second } = defineActions({
      first: action(() => undefined, { expect: () => [taps.patch(() => ({ count: 1 })), focus.patch(() => ({ endsAt: ENDS, pausedLeftMs: undefined }))] }),
      second: action(() => undefined, { expect: () => taps.patch(({ count }) => ({ count: count * 10 })) }),
    });
    const running = mountDeck(onePage(), {  at: MONDAY, world });
    running.read(taps);
    running.read(focus);
    await flush();
    running.perform(first());
    running.perform(second());
    await flush();
    expect(recording.runs).toEqual([]);
    releaseFocus();
    await flush();
    expect(recording.runs.map((run) => run.request.action)).toEqual(["first", "second"]);
    expect(running.read(taps).value).toEqual({ count: 10 });
  });

  it("does not hold a press that shares neither group nor kept source with a waiting press", async () => {
    const { recording, world, release } = heldReads();
    const { waits } = defineActions({ waits: action(() => undefined, { expect: () => taps.patch(({ count }) => ({ count: count + 1 })) }) });
    const { other } = defineActions({ other: action(() => undefined) });
    const running = mountDeck(onePage(), {  at: MONDAY, world });
    running.read(taps);
    running.perform(waits());
    running.perform(other());
    await flush();
    expect(recording.runs.map((run) => run.request.action)).toEqual(["other"]);
    release();
    await flush();
    expect(recording.runs.map((run) => run.request.action)).toEqual(["other", "waits"]);
  });

  it("lets a run's write and read made during the load wait for it, and the load does not overwrite the write", async () => {
    const { recording, world, release } = heldReads();
    recording.stored.set("taps", { count: 4 });
    const { go } = defineActions({ go: action(() => undefined) });
    const running = mountDeck(onePage(), {  at: MONDAY, world });
    running.read(taps);
    running.perform(go());
    const { read, write } = recording.runs[0]?.request.context as RunContext<never>;
    const writing = write(taps, ({ count }) => ({ count: count + 1 }));
    const reading = read(taps);
    release();
    await writing;
    await expect(reading).resolves.toEqual({ count: 5 });
    expect(running.read(taps).value).toEqual({ count: 5 });
  });
});

describe("a press whose change is refused (§4, §9 MountOptions.log)", () => {
  const { start, outside, throws } = defineActions(
    { exclusive: true },
    {
      start: action(() => new Promise<undefined>(() => undefined), { expect: () => taps.patch(() => ({ count: 5 })) }),
      outside: action(() => undefined, { expect: () => taps.patch(() => ({ count: 1.5 })) }),
      throws: action(() => undefined, { expect: () => taps.patch(() => { throw new Error("no count"); }) }),
    },
  );

  it.each([
    ["outside", outside(), "outside was not performed: taps: a write outside its shape was refused: $.count: expected an integer, got 1.5"],
    ["throws", throws(), "throws was not performed: taps: no count"],
  ] as const)("is not performed when its change %s: no run, nothing written, and its group's open run left alone", async (_, press, line) => {
    const recording = recordingWorld();
    const lines: string[] = [];
    const running = mountDeck(onePage(), {  at: MONDAY, world: recording.world, log: (each) => lines.push(each) });
    running.read(taps);
    await flush();
    running.perform(start());
    await flush();
    running.perform(press);
    await flush();
    expect(lines).toEqual([line]);
    expect(recording.runs.map((run) => run.request.action)).toEqual(["start"]);
    expect(recording.runs[0]?.request.context.signal.aborted).toBe(false);
    expect(running.read(taps)).toMatchObject({ value: { count: 5 }, expected: true });
    expect(recording.saves.map((save) => save.data)).toEqual([{ count: 5 }]);
  });

  it("writes nothing when its second change is refused after its first was accepted", async () => {
    const recording = recordingWorld();
    const lines: string[] = [];
    const { half } = defineActions({ half: action(() => undefined, { expect: () => [focus.patch(() => ({ endsAt: ENDS, pausedLeftMs: undefined })), taps.patch(() => ({ count: 1.5 }))] }) });
    const running = mountDeck(onePage(), {  at: MONDAY, world: recording.world, log: (each) => lines.push(each) });
    running.read(taps);
    running.read(focus);
    await flush();
    running.perform(half());
    await flush();
    expect(recording.runs).toEqual([]);
    expect(recording.saves).toEqual([]);
    expect(running.read(focus).value).toEqual({ endsAt: undefined, pausedLeftMs: undefined });
    expect(lines).toEqual(["half was not performed: taps: a write outside its shape was refused: $.count: expected an integer, got 1.5"]);
  });
});

describe("take-backs (§4)", () => {
  const { add } = defineActions({ exclusive: true }, { add: action<number>(() => new Promise<undefined>(() => undefined), { expect: (n) => taps.patch(({ count }) => ({ count: count + n })) }) });

  it("takes a superseded run's change back before the superseding press applies its own", async () => {
    const recording = recordingWorld();
    const running = mountDeck(onePage(), {  at: MONDAY, world: recording.world });
    running.read(taps);
    await flush();
    running.perform(add(1));
    running.perform(add(1));
    await flush();
    // With no take-back the second press would count from 1, and keep 2.
    expect(running.read(taps)).toMatchObject({ value: { count: 1 }, expected: true });
    expect(recording.stored.get("taps")).toEqual({ count: 1 });
  });

  it("restores the earlier value when a press of the group that does not touch the kept source supersedes, and ends expected", async () => {
    const recording = recordingWorld();
    const { add: addOne, other } = defineActions(
      { exclusive: true },
      { add: action(() => new Promise<undefined>(() => undefined), { expect: () => taps.patch(({ count }) => ({ count: count + 1 })) }), other: action(() => undefined) },
    );
    const running = mountDeck(onePage(), {  at: MONDAY, world: recording.world });
    running.read(taps);
    await flush();
    running.perform(addOne());
    expect(running.read(taps)).toMatchObject({ value: { count: 1 }, expected: true });
    running.perform(other());
    await flush();
    expect(running.read(taps)).toMatchObject({ value: { count: 0 }, expected: false });
    expect(recording.stored.get("taps")).toEqual({ count: 0 });
  });

  it("chains two changes to one kept source in one press, and a failed run takes both back", async () => {
    const recording = recordingWorld();
    const { twice } = defineActions({ twice: action(() => undefined, { expect: () => [taps.patch(({ count }) => ({ count: count + 1 })), taps.patch(({ count }) => ({ count: count + 10 }))] }) });
    const running = mountDeck(onePage(), {  at: MONDAY, world: recording.world, log: () => undefined });
    running.read(taps);
    await flush();
    running.perform(twice());
    expect(running.read(taps).value).toEqual({ count: 11 });
    recording.runs[0]?.fail("no");
    await flush();
    expect(running.read(taps)).toMatchObject({ value: { count: 0 }, expected: false });
    expect(recording.stored.get("taps")).toEqual({ count: 0 });
  });
});

describe("a write after its run has ended (§4, §9 RunContext.write)", () => {
  it("drops a superseded run's write, rejecting with the abort reason, so it never overwrites the newer press", async () => {
    const recording = recordingWorld();
    const { set } = defineActions({ exclusive: true }, { set: action<number>(() => new Promise<undefined>(() => undefined), { expect: (n) => taps.patch(() => ({ count: n })) }) });
    const running = mountDeck(onePage(), {  at: MONDAY, world: recording.world });
    running.read(taps);
    await flush();
    running.perform(set(1));
    running.perform(set(2));
    await flush();
    const { write } = recording.runs[0]?.request.context as RunContext<never>;
    await expect(write(taps, () => ({ count: 99 }))).rejects.toThrow("set was superseded by another run of its group.");
    await flush();
    expect(running.read(taps).value).toEqual({ count: 2 });
    expect(recording.stored.get("taps")).toEqual({ count: 2 });
  });

  it("drops a write made after the deck stopped", async () => {
    const recording = recordingWorld();
    const { go } = defineActions({ go: action(() => new Promise<undefined>(() => undefined)) });
    const running = mountDeck(onePage(), {  at: MONDAY, world: recording.world });
    running.read(taps);
    await flush();
    running.perform(go());
    running.stop();
    const { write } = recording.runs[0]?.request.context as RunContext<never>;
    await expect(write(taps, () => ({ count: 99 }))).rejects.toThrow("The deck stopped.");
    await flush();
    expect(recording.saves).toEqual([]);
  });

  it("drops a write made after the deck stopped without reading the kept source again", async () => {
    const recording = recordingWorld();
    recording.failing.read = "permission denied";
    const { go } = defineActions({ go: action(() => new Promise<undefined>(() => undefined)) });
    const running = mountDeck(onePage(), {  at: MONDAY, world: recording.world, log: () => undefined });
    running.read(taps);
    await flush();
    running.perform(go());
    running.stop();
    const readsBefore = recording.keptReads.get("taps");
    const { write } = recording.runs[0]?.request.context as RunContext<never>;
    await expect(write(taps, () => ({ count: 99 }))).rejects.toThrow("The deck stopped.");
    await flush();
    expect(recording.keptReads.get("taps")).toBe(readsBefore);
  });

  it("drops a write made after its run has worked", async () => {
    const recording = recordingWorld();
    const { go } = defineActions({ go: action(() => undefined) });
    const running = mountDeck(onePage(), {  at: MONDAY, world: recording.world });
    running.read(taps);
    await flush();
    running.perform(go());
    recording.runs[0]?.work();
    await flush();
    const { write } = recording.runs[0]?.request.context as RunContext<never>;
    await expect(write(taps, () => ({ count: 99 }))).rejects.toThrow("taps: the run of go has ended, so its write was dropped");
    expect(running.read(taps).value).toEqual({ count: 0 });
    expect(recording.saves).toEqual([]);
  });

  it("drops a write that waits for the load when its run is superseded meanwhile", async () => {
    const { recording, world, release } = heldReads();
    const { set } = defineActions({ exclusive: true }, { set: action<number>(() => new Promise<undefined>(() => undefined), { expect: (n) => focus.patch(() => ({ endsAt: undefined, pausedLeftMs: n })) }) });
    const running = mountDeck(onePage(), {  at: MONDAY, world });
    running.read(focus);
    release();
    await flush();
    running.perform(set(1));
    running.read(taps);
    const { write } = recording.runs[0]?.request.context as RunContext<never>;
    const writing = write(taps, () => ({ count: 99 }));
    running.perform(set(2));
    release();
    await expect(writing).rejects.toThrow("set was superseded by another run of its group.");
    expect(running.read(taps).value).toEqual({ count: 0 });
  });
});

describe("a run's write while a later press of its group waits for kept data (§4, Order)", () => {
  /** An exclusive group: `r` changes nothing at its press and stays open; `a` adds one to `taps`, or `refused` makes a change outside the shape. */
  const { r, a, refused } = defineActions(
    { exclusive: true },
    {
      r: action(() => new Promise<undefined>(() => undefined)),
      a: action(() => new Promise<undefined>(() => undefined), { expect: () => taps.patch(({ count }) => ({ count: count + 1 })) }),
      refused: action(() => undefined, { expect: () => taps.patch(() => ({ count: 1.5 })) }),
    },
  );

  it("drops what the open run writes after the press arrived, once the press is performed", async () => {
    const { recording, world, release } = heldReads();
    const lines: string[] = [];
    const running = mountDeck(onePage(), {  at: MONDAY, world, log: (line) => lines.push(line) });
    running.read(taps);
    running.perform(r());
    running.perform(a());
    const { write } = recording.runs[0]?.request.context as RunContext<never>;
    const writing = write(taps, ({ count }) => ({ count: count + 100 }));
    release();
    await expect(writing).rejects.toThrow("r was superseded by another run of its group.");
    await flush();
    expect(running.read(taps).value).toEqual({ count: 1 });
    expect(recording.saves.map((save) => save.data)).toEqual([{ count: 1 }]);
    expect(recording.runs.map((run) => run.request.action)).toEqual(["r", "a"]);
  });

  it("drops the open run's write to a loaded kept source while the press waits on another", async () => {
    const recording = recordingWorld();
    let releaseFocus = (): void => undefined;
    const world: World = {
      ...recording.world,
      load: (source) => source.name === "focus" ? new Promise((resolve) => { releaseFocus = () => { resolve(undefined); }; }) : recording.world.load(source),
    };
    const { open, start } = defineActions(
      { exclusive: true },
      {
        open: action(() => new Promise<undefined>(() => undefined)),
        start: action(() => new Promise<undefined>(() => undefined), { expect: () => focus.patch(() => ({ endsAt: ENDS, pausedLeftMs: undefined })) }),
      },
    );
    const running = mountDeck(onePage(), {  at: MONDAY, world, log: () => undefined });
    running.read(taps);
    running.read(focus);
    await flush();
    running.perform(open());
    running.perform(start());
    const { write } = recording.runs[0]?.request.context as RunContext<never>;
    const writing = write(taps, ({ count }) => ({ count: count + 100 }));
    await flush();
    expect(running.read(taps).value).toEqual({ count: 0 });
    releaseFocus();
    await expect(writing).rejects.toThrow("open was superseded by another run of its group.");
    await flush();
    expect(running.read(taps).value).toEqual({ count: 0 });
    expect(recording.saves.map((save) => save.source)).toEqual(["focus"]);
  });

  it("applies the open run's write, and leaves the run alone, when the press is refused once its data has loaded", async () => {
    const { recording, world, release } = heldReads();
    const lines: string[] = [];
    const running = mountDeck(onePage(), {  at: MONDAY, world, log: (line) => lines.push(line) });
    running.read(taps);
    running.perform(r());
    running.perform(refused());
    const { write } = recording.runs[0]?.request.context as RunContext<never>;
    const writing = write(taps, ({ count }) => ({ count: count + 100 }));
    release();
    await expect(writing).resolves.toBeUndefined();
    expect(running.read(taps).value).toEqual({ count: 100 });
    expect(recording.stored.get("taps")).toEqual({ count: 100 });
    expect(recording.runs.map((run) => run.request.action)).toEqual(["r"]);
    expect(recording.runs[0]?.request.context.signal.aborted).toBe(false);
    expect(lines).toEqual(["refused was not performed: taps: a write outside its shape was refused: $.count: expected an integer, got 1.5"]);
  });

  it("applies a write made between a refused press and a later performed press before the later press supersedes the run", async () => {
    const { recording, world, release } = heldReads();
    const lines: string[] = [];
    const running = mountDeck(onePage(), {  at: MONDAY, world, log: (line) => lines.push(line) });
    running.read(taps);
    running.perform(r());
    running.perform(refused());
    const { write } = recording.runs[0]?.request.context as RunContext<never>;
    // In input order: `refused` is refused, this write lands (100), `a` supersedes `r` and adds one (101).
    const before = write(taps, ({ count }) => ({ count: count + 100 }));
    running.perform(a());
    // Made after `a` arrived, so `a` supersedes the run first and this write is dropped.
    const after = write(taps, ({ count }) => ({ count: count + 1_000 }));
    release();
    await expect(before).resolves.toBeUndefined();
    await expect(after).rejects.toThrow("r was superseded by another run of its group.");
    await flush();
    expect(running.read(taps).value).toEqual({ count: 101 });
    expect(recording.stored.get("taps")).toEqual({ count: 101 });
    expect(recording.runs.map((run) => run.request.action)).toEqual(["r", "a"]);
    expect(lines).toEqual([
      "refused was not performed: taps: a write outside its shape was refused: $.count: expected an integer, got 1.5",
      "taps: a write from the run of r was dropped: r was superseded by another run of its group.",
    ]);
  });

  it("applies a held write before a later press of another group changes the same kept source, so that press's failure takes back only its own change", async () => {
    const recording = recordingWorld();
    let releaseFocus = (): void => undefined;
    const world: World = {
      ...recording.world,
      load: (source) => source.name === "focus" ? new Promise((resolve) => { releaseFocus = () => { resolve(undefined); }; }) : recording.world.load(source),
    };
    const { open, outside } = defineActions(
      { exclusive: true },
      {
        open: action(() => new Promise<undefined>(() => undefined)),
        outside: action(() => undefined, { expect: () => focus.patch(() => ({ endsAt: undefined, pausedLeftMs: 1.5 })) }),
      },
    );
    const { bump } = defineActions({ bump: action(() => undefined, { expect: () => taps.patch(({ count }) => ({ count: count + 1 })) }) });
    const running = mountDeck(onePage(), {  at: MONDAY, world, log: () => undefined });
    running.read(taps);
    running.read(focus);
    await flush();
    running.perform(open());
    running.perform(outside());
    const { write } = recording.runs[0]?.request.context as RunContext<never>;
    const writing = write(taps, ({ count }) => ({ count: count + 100 }));
    running.perform(bump());
    releaseFocus();
    await expect(writing).resolves.toBeUndefined();
    await flush();
    // In input order: `outside` is refused, the write lands (100), then `bump` adds one (101).
    expect(running.read(taps).value).toEqual({ count: 101 });
    expect(recording.runs.map((run) => run.request.action)).toEqual(["open", "bump"]);
    recording.runs[1]?.fail("no");
    await flush();
    // `bump` failed with nothing written since its press, so only its own change is taken back.
    expect(running.read(taps)).toMatchObject({ value: { count: 100 }, expected: false });
    expect(recording.stored.get("taps")).toEqual({ count: 100 });
  });

  it("applies writes from runs of two groups in the order they were made when the first is held", async () => {
    const { recording, world, release } = heldReads();
    const { other } = defineActions({ other: action(() => new Promise<undefined>(() => undefined)) });
    const running = mountDeck(onePage(), {  at: MONDAY, world, log: () => undefined });
    running.read(taps);
    running.perform(r());
    running.perform(other());
    running.perform(refused());
    const ofR = recording.runs[0]?.request.context as RunContext<never>;
    const ofOther = recording.runs[1]?.request.context as RunContext<never>;
    const first = ofR.write(taps, () => ({ count: 50 }));
    const second = ofOther.write(taps, () => ({ count: 7 }));
    release();
    await Promise.all([first, second]);
    await flush();
    expect(running.read(taps).value).toEqual({ count: 7 });
    expect(recording.stored.get("taps")).toEqual({ count: 7 });
  });

  it("applies another group's write made after a waiting press after that press's change", async () => {
    const { recording, world, release } = heldReads();
    const { other } = defineActions({ other: action(() => new Promise<undefined>(() => undefined)) });
    const running = mountDeck(onePage(), {  at: MONDAY, world });
    running.read(taps);
    running.perform(other());
    running.perform(a());
    const { write } = recording.runs[0]?.request.context as RunContext<never>;
    const reset = write(taps, () => ({ count: 0 }));
    release();
    await reset;
    await flush();
    // In input order `a` adds one, then the reset sets zero.
    expect(running.read(taps).value).toEqual({ count: 0 });
    expect(recording.stored.get("taps")).toEqual({ count: 0 });
  });

  it("keeps a write the open run made before the press arrived, applying the press's change after it", async () => {
    const { recording, world, release } = heldReads();
    const running = mountDeck(onePage(), {  at: MONDAY, world });
    running.read(taps);
    running.perform(r());
    const { write } = recording.runs[0]?.request.context as RunContext<never>;
    const writing = write(taps, ({ count }) => ({ count: count + 100 }));
    running.perform(a());
    release();
    await writing;
    await flush();
    expect(running.read(taps).value).toEqual({ count: 101 });
    expect(recording.stored.get("taps")).toEqual({ count: 101 });
  });
});

describe("a held write whose run settles, or whose deck stops, before the press ahead of it resolves (§4, §9 RunContext.write)", () => {
  /** `taps` loaded and `focus` loading until `releaseFocus`; an exclusive group whose `open` stays open until the test settles it, `start` changes `focus`, and `outside` makes a change to `focus` outside its shape. */
  async function setUp() {
    const recording = recordingWorld();
    let releaseFocus = (): void => undefined;
    const world: World = {
      ...recording.world,
      load: (source) => source.name === "focus" ? new Promise((resolve) => { releaseFocus = () => { resolve(undefined); }; }) : recording.world.load(source),
    };
    const { open, start, outside } = defineActions(
      { exclusive: true },
      {
        open: action(() => undefined),
        start: action(() => new Promise<undefined>(() => undefined), { expect: () => focus.patch(() => ({ endsAt: ENDS, pausedLeftMs: undefined })) }),
        outside: action(() => undefined, { expect: () => focus.patch(() => ({ endsAt: undefined, pausedLeftMs: 1.5 })) }),
      },
    );
    const lines: string[] = [];
    const running = mountDeck(onePage(), {  at: MONDAY, world, log: (line) => lines.push(line) });
    running.read(taps);
    running.read(focus);
    await flush();
    running.perform(open());
    const context = recording.runs[0]?.request.context as RunContext<never>;
    return { recording, running, lines, context, start, outside, releaseFocus: () => { releaseFocus(); } };
  }

  it("drops the write when its run works and the press ahead of it is then performed", async () => {
    const { recording, running, context, start, releaseFocus } = await setUp();
    running.perform(start());
    const writing = context.write(taps, ({ count }) => ({ count: count + 100 }));
    recording.runs[0]?.work();
    await flush();
    releaseFocus();
    await expect(writing).rejects.toThrow("open was superseded by another run of its group.");
    await flush();
    expect(running.read(taps).value).toEqual({ count: 0 });
    expect(recording.saves.map((save) => save.source)).toEqual(["focus"]);
  });

  it("applies the write as made when its run works and the press ahead of it is then refused", async () => {
    const { recording, running, lines, context, outside, releaseFocus } = await setUp();
    running.perform(outside());
    const writing = context.write(taps, ({ count }) => ({ count: count + 100 }));
    recording.runs[0]?.work();
    await flush();
    releaseFocus();
    await expect(writing).resolves.toBeUndefined();
    expect(running.read(taps).value).toEqual({ count: 100 });
    expect(recording.stored.get("taps")).toEqual({ count: 100 });
    expect(lines.filter((line) => line.includes("a write from"))).toEqual([]);
  });

  it("applies the write as made when its run fails and the press ahead of it is then refused", async () => {
    const { recording, running, lines, context, outside, releaseFocus } = await setUp();
    running.perform(outside());
    const writing = context.write(taps, ({ count }) => ({ count: count + 100 }));
    recording.runs[0]?.fail("boom");
    await flush();
    releaseFocus();
    await expect(writing).resolves.toBeUndefined();
    expect(running.read(taps).value).toEqual({ count: 100 });
    expect(lines).toContain("open failed: boom");
  });

  it("drops a write made after its run worked, though a press ahead of it waits and is then refused", async () => {
    const { recording, running, context, outside, releaseFocus } = await setUp();
    running.perform(outside());
    recording.runs[0]?.work();
    await flush();
    const writing = context.write(taps, ({ count }) => ({ count: count + 100 }));
    releaseFocus();
    await expect(writing).rejects.toThrow("taps: the run of open has ended, so its write was dropped");
    expect(running.read(taps).value).toEqual({ count: 0 });
  });

  it("drops the write when the deck stops, rejecting with the run's abort reason, logged and never saved", async () => {
    const { recording, running, lines, context, start, releaseFocus } = await setUp();
    running.perform(start());
    const writing = context.write(taps, ({ count }) => ({ count: count + 100 }));
    running.stop();
    const rejection = await writing.then(() => undefined, (error: unknown) => error);
    expect(context.signal.aborted).toBe(true);
    expect(rejection).toBe(context.signal.reason);
    expect(lines).toEqual(["taps: a write from the run of open was dropped: The deck stopped."]);
    releaseFocus();
    await flush();
    expect(recording.saves).toEqual([]);
  });

  it("drops the write of a run that worked when the deck stops, rejecting with an Error saying the deck stopped", async () => {
    const { recording, running, lines, context, start, releaseFocus } = await setUp();
    running.perform(start());
    const writing = context.write(taps, ({ count }) => ({ count: count + 100 }));
    recording.runs[0]?.work();
    await flush();
    running.stop();
    await expect(writing).rejects.toThrow("The deck stopped.");
    expect(context.signal.aborted).toBe(false);
    expect(lines).toEqual(["taps: a write from the run of open was dropped: The deck stopped."]);
    releaseFocus();
    await flush();
    expect(recording.saves).toEqual([]);
  });
});

describe("writes and presses held behind a press that waits (§4, Order)", () => {
  /** `taps` loaded and `focus` loading until `releaseFocus`. */
  async function focusLoading() {
    const recording = recordingWorld();
    let releaseFocus = (): void => undefined;
    const world: World = {
      ...recording.world,
      load: (source) => source.name === "focus" ? new Promise((resolve) => { releaseFocus = () => { resolve(undefined); }; }) : recording.world.load(source),
    };
    const running = mountDeck(onePage(), {  at: MONDAY, world, log: () => undefined });
    running.read(taps);
    running.read(focus);
    await flush();
    return { recording, running, releaseFocus: () => { releaseFocus(); } };
  }

  it("holds a later press of the write's group behind a write held for its kept source, so the write lands before that press supersedes the run", async () => {
    const { recording, running, releaseFocus } = await focusLoading();
    const { both } = defineActions({ both: action(() => new Promise<undefined>(() => undefined), { expect: () => [taps.patch(({ count }) => ({ count: count + 1 })), focus.patch(() => ({ endsAt: ENDS, pausedLeftMs: undefined }))] }) });
    const { r, next } = defineActions({ exclusive: true }, { r: action(() => new Promise<undefined>(() => undefined)), next: action(() => new Promise<undefined>(() => undefined)) });
    running.perform(r());
    running.perform(both());
    const { write } = recording.runs[0]?.request.context as RunContext<never>;
    const writing = write(taps, ({ count }) => ({ count: count + 100 }));
    running.perform(next());
    expect(recording.runs.map((run) => run.request.action)).toEqual(["r"]);
    releaseFocus();
    await expect(writing).resolves.toBeUndefined();
    await flush();
    // In input order: `both` adds one, the write adds 100, then `next` supersedes `r`.
    expect(running.read(taps).value).toEqual({ count: 101 });
    expect(recording.runs.map((run) => run.request.action)).toEqual(["r", "both", "next"]);
  });

  it("holds a write of another group behind an earlier held write to the same kept source", async () => {
    const { recording, running, releaseFocus } = await focusLoading();
    const { r, outside } = defineActions(
      { exclusive: true },
      {
        r: action(() => new Promise<undefined>(() => undefined)),
        outside: action(() => undefined, { expect: () => focus.patch(() => ({ endsAt: undefined, pausedLeftMs: 1.5 })) }),
      },
    );
    const { s: other } = defineActions({ s: action(() => new Promise<undefined>(() => undefined)) });
    running.perform(r());
    running.perform(other());
    running.perform(outside());
    const ofR = recording.runs[0]?.request.context as RunContext<never>;
    const ofOther = recording.runs[1]?.request.context as RunContext<never>;
    const first = ofR.write(taps, () => ({ count: 50 }));
    const second = ofOther.write(taps, () => ({ count: 7 }));
    await flush();
    expect(running.read(taps).value).toEqual({ count: 0 });
    releaseFocus();
    await Promise.all([first, second]);
    await flush();
    expect(running.read(taps).value).toEqual({ count: 7 });
    expect(recording.stored.get("taps")).toEqual({ count: 7 });
  });

  it("releases a write that a run makes as it starts, in the walk that starts it, while a later press changing its kept source still waits", async () => {
    // The run of `first` writes `taps` at once, as it starts, the way a run's first statement does.
    const recording = recordingWorld();
    let releaseFocus = (): void => undefined;
    let written: Promise<void> | undefined;
    const world: World = {
      ...recording.world,
      load: (source) => source.name === "focus" ? new Promise((resolve) => { releaseFocus = () => { resolve(undefined); }; }) : recording.world.load(source),
      perform: (request) => {
        if (request.action === "first") written = (request.context as RunContext<never>).write(taps, ({ count }) => ({ count: count + 100 }));
        return recording.world.perform(request);
      },
    };
    const running = mountDeck(onePage(), {  at: MONDAY, world, log: () => undefined });
    running.read(taps);
    running.read(focus);
    await flush();
    // Both wait for focus; `second` arrived after `first`, so it is still waiting when the run of `first` writes.
    const { first } = defineActions({ first: action(() => undefined, { expect: () => focus.patch(() => ({ endsAt: ENDS, pausedLeftMs: undefined })) }) });
    const { second } = defineActions({ second: action(() => undefined, { expect: () => [focus.patch(() => ({ endsAt: undefined, pausedLeftMs: 1 })), taps.patch(({ count }) => ({ count: count + 1 }))] }) });
    running.perform(first());
    running.perform(second());
    releaseFocus();
    await flush();
    // In input order: `second` adds one, then the write made as `first` starts adds 100.
    await expect(written).resolves.toBeUndefined();
    expect(running.read(taps).value).toEqual({ count: 101 });
    expect(recording.stored.get("taps")).toEqual({ count: 101 });
  });

  it("drops a write made while its kept source loads when its run works before the load, though the press of its group ahead of it is refused", async () => {
    const { recording, world, release } = heldReads();
    const { r, refusedTaps } = defineActions(
      { exclusive: true },
      {
        r: action(() => undefined),
        refusedTaps: action(() => undefined, { expect: () => taps.patch(() => ({ count: 1.5 })) }),
      },
    );
    const running = mountDeck(onePage(), {  at: MONDAY, world, log: () => undefined });
    running.read(taps);
    running.perform(r());
    running.perform(refusedTaps());
    const { write } = recording.runs[0]?.request.context as RunContext<never>;
    const writing = write(taps, ({ count }) => ({ count: count + 100 }));
    recording.runs[0]?.work();
    await flush();
    release();
    await expect(writing).rejects.toThrow("taps: the run of r has ended, so its write was dropped");
    expect(running.read(taps).value).toEqual({ count: 0 });
  });
});

describe("a write that nothing awaits (§9 RunContext.write)", () => {
  /** Collect the rejections the process sees as unhandled while `body` runs and a turn of the event loop after it. */
  async function unhandledDuring(body: () => Promise<void>): Promise<unknown[]> {
    const seen: unknown[] = [];
    const listener = (reason: unknown) => { seen.push(reason); };
    process.on("unhandledRejection", listener);
    try {
      await body();
      await new Promise((resolve) => setTimeout(resolve, 10));
    } finally {
      process.off("unhandledRejection", listener);
    }
    return seen;
  }

  it("is logged, and is not an unhandled rejection, when its run was superseded", async () => {
    const recording = recordingWorld();
    const lines: string[] = [];
    const { set } = defineActions({ exclusive: true }, { set: action<number>(() => new Promise<undefined>(() => undefined), { expect: (n) => taps.patch(() => ({ count: n })) }) });
    const running = mountDeck(onePage(), {  at: MONDAY, world: recording.world, log: (line) => lines.push(line) });
    running.read(taps);
    await flush();
    const unhandled = await unhandledDuring(async () => {
      running.perform(set(1));
      running.perform(set(2));
      await flush();
      const { write } = recording.runs[0]?.request.context as RunContext<never>;
      void write(taps, () => ({ count: 99 }));
      await flush();
    });
    expect(unhandled).toEqual([]);
    expect(lines).toEqual(["taps: a write from the run of set was dropped: set was superseded by another run of its group."]);
    expect(recording.stored.get("taps")).toEqual({ count: 2 });
  });

  it("is logged, and is not an unhandled rejection, when its run has worked", async () => {
    const recording = recordingWorld();
    const lines: string[] = [];
    const { go } = defineActions({ go: action(() => undefined) });
    const running = mountDeck(onePage(), {  at: MONDAY, world: recording.world, log: (line) => lines.push(line) });
    running.read(taps);
    await flush();
    const unhandled = await unhandledDuring(async () => {
      running.perform(go());
      recording.runs[0]?.work();
      await flush();
      const { write } = recording.runs[0]?.request.context as RunContext<never>;
      void write(taps, () => ({ count: 99 }));
      await flush();
    });
    expect(unhandled).toEqual([]);
    expect(lines).toEqual(["taps: a write from the run of go was dropped: the run of go has ended"]);
    expect(recording.saves).toEqual([]);
  });

  /** Run `go` once, then make one write from its open run without awaiting it, and collect what is logged and seen as unhandled. */
  async function unawaitedWrite(recording: ReturnType<typeof recordingWorld>, write: (context: RunContext<never>) => Promise<void>) {
    const lines: string[] = [];
    const { go } = defineActions({ go: action(() => new Promise<undefined>(() => undefined)) });
    const running = mountDeck(onePage(), {  at: MONDAY, world: recording.world, log: (line) => lines.push(line) });
    running.read(taps);
    await flush();
    lines.length = 0;
    running.perform(go());
    const context = recording.runs[0]?.request.context as RunContext<never>;
    let written: Promise<void> | undefined;
    const unhandled = await unhandledDuring(async () => {
      written = write(context);
      await flush();
    });
    return { lines, unhandled, written, running };
  }

  it("is logged once, and is not an unhandled rejection, when the kept source could not be read", async () => {
    const recording = recordingWorld();
    recording.failing.read = "permission denied";
    const { lines, unhandled, written } = await unawaitedWrite(recording, ({ write }) => write(taps, () => ({ count: 1 })));
    expect(unhandled).toEqual([]);
    expect(lines.filter((line) => line.includes("a write"))).toEqual(["taps: a write from the run of go failed: taps could not be read: permission denied"]);
    await expect(written).rejects.toThrow("taps could not be read: permission denied");
    expect(recording.saves).toEqual([]);
  });

  it("is logged once, and is not an unhandled rejection, when its change falls outside the shape", async () => {
    const recording = recordingWorld();
    const { lines, unhandled, written, running } = await unawaitedWrite(recording, ({ write }) => write(taps, () => ({ count: 1.5 })));
    expect(unhandled).toEqual([]);
    expect(lines).toEqual(["taps: a write from the run of go failed: taps: a write outside its shape was refused: $.count: expected an integer, got 1.5"]);
    await expect(written).rejects.toThrow("taps: a write outside its shape was refused: $.count: expected an integer, got 1.5");
    expect(running.read(taps).value).toEqual({ count: 0 });
    expect(recording.saves).toEqual([]);
  });

  it("is logged once, and is not an unhandled rejection, when its change throws", async () => {
    const recording = recordingWorld();
    const { lines, unhandled, written } = await unawaitedWrite(recording, ({ write }) => write(taps, () => { throw new Error("no count"); }));
    expect(unhandled).toEqual([]);
    expect(lines).toEqual(["taps: a write from the run of go failed: taps: no count"]);
    await expect(written).rejects.toThrow("taps: no count");
  });

  it("is logged once, and is not an unhandled rejection, when another kept source already has its name", async () => {
    // A different kept source named "taps": the deck refuses it at the run's first write (§9 RunContext.write).
    const clashing = defineKeptSource({ name: "taps", shape: { count: "integer" }, initial: { count: 0 } });
    const recording = recordingWorld();
    const { lines, unhandled, written, running } = await unawaitedWrite(recording, ({ write }) => write(clashing, () => ({ count: 1 })));
    expect(unhandled).toEqual([]);
    const message = 'Two sources or feeds are named "taps". Give each source and feed its own name.';
    expect(lines).toEqual([`taps: a write from the run of go failed: ${message}`]);
    await expect(written).rejects.toThrow(message);
    expect(running.read(taps).value).toEqual({ count: 0 });
    expect(recording.saves).toEqual([]);
  });

  it("does not count as a failure of a run that awaits it after being superseded", async () => {
    const watched = watching(liveWorld({ secrets: noSecrets }));
    const lines: string[] = [];
    const { set } = defineActions({ exclusive: true }, {
      set: action<number>(async (_, { after, write }) => {
        await after(1_000).catch(() => undefined);
        await write(taps, () => ({ count: 99 }));
      }, { expect: (n) => taps.patch(() => ({ count: n })) }),
    });
    const running = mountDeck(onePage(), {  at: MONDAY, world: watched.world, log: (line) => lines.push(line) });
    running.read(taps);
    await flush();
    running.perform(set(1));
    // The run must enter before supersession to exercise its later write.
    await flush();
    running.perform(set(2));
    await flush();
    expect(outcomes(watched)).toEqual(["set:superseded", "set:open"]);
    expect(lines).toEqual(["taps: a write from the run of set was dropped: set was superseded by another run of its group."]);
    expect(running.read(taps).value).toEqual({ count: 2 });
  });
});

describe("a press still waiting for its kept data when the deck stops (§4)", () => {
  it("never starts, and saves nothing, once the load settles", async () => {
    const { recording, world, release } = heldReads();
    const { bump } = defineActions({ bump: action(() => undefined, { expect: () => taps.patch(({ count }) => ({ count: count + 1 })) }) });
    const running = mountDeck(onePage(), {  at: MONDAY, world });
    running.read(taps);
    running.perform(bump());
    running.stop();
    release();
    await flush();
    expect(recording.runs).toEqual([]);
    expect(recording.saves).toEqual([]);
  });
});

describe("unreadable kept data (§5)", () => {
  it("reads a kept source that could not be read again at a replug, and recovers", async () => {
    const recording = recordingWorld();
    recording.failing.read = "permission denied";
    recording.stored.set("taps", { count: 3 });
    const lines: string[] = [];
    const running = mountDeck(reading(taps).deck, {  at: MONDAY, world: recording.world, log: (line) => lines.push(line) });
    await flush();
    recording.failing.read = undefined;
    running.replugged();
    await flush();
    expect(recording.keptReads.get("taps")).toBe(2);
    expect(running.read(taps)).toMatchObject({ value: { count: 3 }, stale: false });
    expect(lines).toEqual(["taps: could not be read: permission denied", "taps: recovered"]);
  });

  it("rejects a run's read and write while the kept source cannot be read, and writes nothing", async () => {
    const recording = recordingWorld();
    recording.failing.read = "permission denied";
    const { go } = defineActions({ go: action(() => undefined) });
    const running = mountDeck(onePage(), {  at: MONDAY, world: recording.world, log: () => undefined });
    running.read(taps);
    await flush();
    running.perform(go());
    const { read, write } = recording.runs[0]?.request.context as RunContext<never>;
    await expect(read(taps)).rejects.toThrow("taps could not be read: permission denied");
    await expect(write(taps, () => ({ count: 1 }))).rejects.toThrow("taps could not be read: permission denied");
    expect(recording.saves).toEqual([]);
  });
});

describe("KeptSource is a brand (§9)", () => {
  it("does not take a polled source or a feed where a kept source is asked for", () => {
    const polled = defineSource({ name: "polled", shape: { on: "boolean" }, fetch: () => Promise.resolve({ on: true }) });
    const feed = defineFeed({ name: "feed", shape: { id: "string" }, keep: 1, connect: () => Promise.resolve() });
    const check = (context: RunContext<never>, world: World) => {
      // @ts-expect-error a polled source is not a kept source, so a run cannot read it.
      void context.read(polled);
      // @ts-expect-error a polled source is not a kept source, so a run cannot write it.
      void context.write(polled, (data) => data);
      // @ts-expect-error a feed is not a kept source.
      void context.read(feed);
      // @ts-expect-error a polled source is not a kept source, so a world does not load it.
      void world.load(polled);
      const asKept = (source: KeptSource<{ readonly on: boolean }>) => source;
      // @ts-expect-error a polled source is not assignable to a kept source.
      void asKept(polled);
      void context.read(taps);
      void context.write(taps, ({ count }) => ({ count: count + 1 }));
    };
    expect(check).toBeTypeOf("function");
  });
});

describe("kept settlement when reporting throws", () => {
  it.each(["logger", "fallback"])("finishes a load and queued press with a throwing %s", async (reporter) => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => { if (reporter === "fallback") throw new Error("report failed"); });
    try {
      const other = defineKeptSource({ name: "other", shape: { count: "integer" }, initial: { count: 0 } });
      const recording = recordingWorld();
      let finishOther: (value: unknown) => void = () => undefined;
      const world: World = { ...recording.world, load: (source) => source.name === "taps"
        ? Promise.resolve({ count: "wrong" })
        : new Promise((resolve) => { finishOther = resolve; }) };
      const { bump } = defineActions({ bump: action(() => undefined, { expect: () => taps.patch(({ count }) => ({ count: count + 1 })) }) });
      const running = mountDeck(onePage(), {  at: MONDAY, world, ...(reporter === "logger" ? { log: () => { throw new Error("report failed"); } } : {}) });
      running.read(taps);
      running.read(other);
      running.perform(bump());
      await flush();
      expect(running.read(taps).value).toEqual({ count: 1 });
      expect(recording.runs).toHaveLength(1);
      expect(consoleError).toHaveBeenCalledTimes(reporter === "logger" ? 1 : 2);
      finishOther({ count: 7 });
      await flush();
      expect(running.read(other).value).toEqual({ count: 7 });
    } finally { consoleError.mockRestore(); }
  });

  it.each(["logger", "fallback"])("settles a failed save and starts the next save with a throwing %s", async (reporter) => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => { if (reporter === "fallback") throw new Error("report failed"); });
    try {
      const recording = recordingWorld();
      const saved: unknown[] = [];
      let rejectFirst: (error: Error) => void = () => undefined;
      const world: World = { ...recording.world, keep: (_source, data) => {
        saved.push(data);
        return saved.length === 1 ? new Promise((_resolve, reject) => { rejectFirst = reject; }) : Promise.resolve();
      } };
      const { work } = defineActions({ work: action(() => undefined) });
      const running = mountDeck(onePage(), {  at: MONDAY, world, ...(reporter === "logger" ? { log: () => { throw new Error("report failed"); } } : {}) });
      running.read(taps);
      await flush();
      running.perform(work());
      const context = recording.runs[0]?.request.context;
      if (context === undefined) throw new Error("run did not start");
      let firstDone = false;
      let secondDone = false;
      void context.write(taps, () => ({ count: 1 })).then(() => { firstDone = true; });
      void context.write(taps, () => ({ count: 2 })).then(() => { secondDone = true; });
      rejectFirst(new Error("storage failed"));
      await flush();
      expect(firstDone).toBe(true);
      expect(secondDone).toBe(true);
      expect(saved).toEqual([{ count: 1 }, { count: 2 }]);
      // Failure and recovery each make one reporting attempt.
      expect(consoleError).toHaveBeenCalledTimes(reporter === "logger" ? 2 : 4);
    } finally { consoleError.mockRestore(); }
  });
});

describe("settlement when the host callback throws", () => {
  it("continues load waiters and a queued press after a write notifies the host", async () => {
    const diagnostic = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const recording = recordingWorld();
      let release = (): void => undefined;
      const world: World = { ...recording.world, load: (source) => source.name === "taps" ? new Promise((resolve) => { release = () => { resolve({ count: 0 }); }; }) : recording.world.load(source) };
      const { work, bump } = defineActions({ work: action(() => undefined), bump: action(() => undefined, { expect: () => taps.patch(({ count }) => ({ count: count + 1 })) }) });
      let throws = false;
      const running = mountDeck(onePage(), {  at: MONDAY, world, changed: () => { if (throws) { throws = false; throw new Error("host failed"); } } });
      running.perform(work());
      const context = recording.runs[0]?.request.context;
      if (context === undefined) throw new Error("run did not start");
      let readDone = false;
      void context.write(taps, () => ({ count: 2 }));
      void context.read(taps).then(() => { readDone = true; });
      running.perform(bump());
      throws = true;
      release();
      await flush();
      expect(readDone).toBe(true);
      expect(recording.runs.map((run) => run.request.action)).toEqual(["work", "bump"]);
      expect(running.read(taps).value).toEqual({ count: 3 });
      expect(diagnostic).toHaveBeenCalledTimes(1);
      running.read(focus);
      await flush();
      expect(running.read(focus).value).toEqual({ endsAt: undefined, pausedLeftMs: undefined });
    } finally { diagnostic.mockRestore(); }
  });

  it("settles saves and an independent source after the host throws", async () => {
    const diagnostic = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const recording = recordingWorld();
      let release = (): void => undefined;
      const saves: unknown[] = [];
      const world: World = { ...recording.world, keep: (_source, data) => { saves.push(data); return saves.length === 1 ? new Promise((resolve) => { release = resolve; }) : Promise.resolve(); } };
      const { work } = defineActions({ work: action(() => undefined) });
      let throws = false;
      const running = mountDeck(onePage(), {  at: MONDAY, world, changed: () => { if (throws) { throws = false; throw new Error("host failed"); } } });
      running.read(taps);
      await flush();
      running.perform(work());
      const context = recording.runs[0]?.request.context;
      if (context === undefined) throw new Error("run did not start");
      const done = { first: false, second: false };
      void context.write(taps, () => ({ count: 1 })).then(() => { done.first = true; });
      void context.write(taps, () => ({ count: 2 })).then(() => { done.second = true; });
      throws = true;
      release();
      await flush();
      expect(done).toEqual({ first: true, second: true });
      expect(saves).toEqual([{ count: 1 }, { count: 2 }]);
      expect(diagnostic).toHaveBeenCalledTimes(1);
      running.read(focus);
      await flush();
      expect(running.read(focus).value).toEqual({ endsAt: undefined, pausedLeftMs: undefined });
    } finally { diagnostic.mockRestore(); }
  });

  it("takes back a failed run and permits the next press when the logger throws", async () => {
    const diagnostic = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const recording = recordingWorld();
      const { bump } = defineActions({ exclusive: true }, { bump: action(() => undefined, { expect: () => taps.patch(({ count }) => ({ count: count + 1 })) }) });
      const running = mountDeck(onePage(), {  at: MONDAY, world: recording.world, log: () => { throw new Error("logger failed"); } });
      running.read(taps);
      await flush();
      running.perform(bump());
      recording.runs[0]?.fail("failed");
      await flush();
      expect(running.read(taps)).toMatchObject({ value: { count: 0 }, expected: false });
      running.perform(bump());
      expect(recording.runs).toHaveLength(2);
      expect(running.read(taps).value).toEqual({ count: 1 });
      expect(diagnostic).toHaveBeenCalledTimes(1);
    } finally { diagnostic.mockRestore(); }
  });

  it("contains a host failure when a run settles", async () => {
    const diagnostic = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const recording = recordingWorld();
      const { work } = defineActions({ work: action(() => undefined) });
      let throws = false;
      const running = mountDeck(onePage(), {  at: MONDAY, world: recording.world, changed: () => { if (throws) { throws = false; throw new Error("host failed"); } } });
      running.perform(work());
      throws = true;
      recording.runs[0]?.work();
      await flush();
      expect(diagnostic).toHaveBeenCalledTimes(1);
      running.perform(work());
      expect(recording.runs).toHaveLength(2);
    } finally { diagnostic.mockRestore(); }
  });
});
