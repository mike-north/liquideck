/**
 * The deck clock as the runtime keeps it: what is read is the beat the
 * clock is in (architecture review, finding 14: `now` never ran ahead of
 * the clock), what is scheduled is the beat at or after; and moving the
 * clock performs what falls due on the way, jumping from one due moment to
 * the next rather than stepping every beat (finding 10), so a deck advanced
 * a day does the day's work and no more.
 */
import { describe, expect, it } from "vitest";

import { BEAT_MS, action, defineActions, key, mountDeck, state, type Message } from "../../src/index.js";
import { MONDAY, flush, label, later, oneKey, recordingWorld, tap } from "./helpers.js";

const mount = (deck: Parameters<typeof mountDeck>[0]) => mountDeck(deck, {  at: MONDAY, world: recordingWorld().world });

describe("what is read", () => {
  it("is the beat the clock is in: view.now and a message's now never run ahead of the clock", () => {
    let seen: Date | undefined;
    const stamp = state({ initial: undefined as Date | undefined, on: { mark: (_: Date | undefined, { now }: Message) => now } });
    const clock = key({ read: (view) => view.now, show: (now) => {
        seen = now;
        return label(now.toISOString());
      }, tap: stamp.mark() });
    const running = mount(oneKey(clock));
    running.advanceTo(later(BEAT_MS - 1));
    running.key(0, 0);
    expect(seen).toEqual(MONDAY);
    running.advanceTo(later(BEAT_MS));
    running.key(0, 0);
    expect(seen).toEqual(later(BEAT_MS));
    running.advanceTo(later(2 * BEAT_MS - 1));
    tap(running, 0, 0);
    expect(running.key(0, 0).texts).toEqual([later(BEAT_MS).toISOString()]);
  });

  it("is a run's now too", async () => {
    const recording = recordingWorld();
    const { mark } = defineActions({ mark: action(() => undefined) });
    const running = mountDeck(oneKey(key({ show: () => null, tap: mark() })), {  at: MONDAY, world: recording.world });
    running.advanceTo(later(BEAT_MS + 1));
    tap(running, 0, 0);
    await flush();
    expect(recording.runs[0]?.request.context.now).toEqual(later(BEAT_MS));
  });

  it("is exact on the running deck's own clock", () => {
    const running = mount(oneKey(key({ show: () => null })));
    running.advanceTo(later(7));
    expect(running.clock).toEqual(later(7));
  });
});

describe("advanceTo", () => {
  it("performs what falls due on the way, each at its moment", async () => {
    const seen: string[] = [];
    const recording = recordingWorld();
    const note = state({ initial: "initial", on: { set: () => "set" }, expires: () => later(1_000) });
    const { wait } = defineActions({ wait: action(async (_: undefined, { after, now }) => {
        await after(2 * 60 * 60_000);
        seen.push(`after at ${now.toISOString()}`);
      }) });
    const running = mountDeck(oneKey(key({ read: (view) => view.state(note), show: (value) => label(value), tap: [note.set(), wait()] })), {  at: MONDAY, world: recording.world });
    tap(running, 0, 0);
    const [first] = recording.runs;
    if (first === undefined) throw new Error("the run was not handed to the world");
    void first.request.run(undefined, { ...first.request.context, secrets: {} });
    running.advanceTo(later(1_000));
    expect(running.key(0, 0).texts).toEqual(["initial"]);
    expect(running.nextDue()).toEqual(later(2 * 60 * 60_000));
    running.advanceTo(later(24 * 60 * 60_000));
    await flush();
    expect(seen).toEqual([`after at ${MONDAY.toISOString()}`]);
  });

  it("jumps from one due moment to the next, so a day passes in a few steps", () => {
    let reads = 0;
    const clock = key({ read: (view) => {
        reads += 1;
        return view.now.getDate();
      }, show: (day) => label(String(day)) });
    const running = mount(oneKey(clock));
    const before = reads;
    const started = performance.now();
    running.advanceTo(later(365 * 24 * 60 * 60_000));
    expect(performance.now() - started).toBeLessThan(200);
    running.key(0, 0);
    expect(reads).toBe(before + 1);
  });

  it("leaves the clock where it is when given a moment not after it", () => {
    const running = mount(oneKey(key({ show: () => null })));
    running.advanceTo(later(500));
    running.advanceTo(later(100));
    expect(running.clock).toEqual(later(500));
  });
});
