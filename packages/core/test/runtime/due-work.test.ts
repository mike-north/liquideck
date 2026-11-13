/** Future moments follow kept data changes; invalid data never creates work. */
import { describe, expect, it } from "vitest";

import { action, defineActions, defineKeptSource, exact, key, mountDeck, at, type DueWork, type View } from "../../src/index.js";
import { flush, label, oneKey, onePage, recordingWorld, tap, type RecordingWorld } from "./helpers.js";

/** Times in UTC, so no expected value depends on the machine's time zone. */
const END = new Date("2026-11-02T18:05:00.000Z");
const BEFORE_END = new Date("2026-11-02T17:50:00.000Z");
const AFTER_END = new Date("2026-11-02T18:30:00.000Z");
const minutes = (n: number): number => n * 60_000;
const plus = (moment: Date, ms: number): Date => new Date(moment.getTime() + ms);

/** What each `perform` of the focus timer's end was given, in order. */
const performedWith: Date[] = [];


const { endFocus, startFocus, pauseFocus } = defineActions(
  { exclusive: true },
  {
    /** The end: its expected change sets `ended`, so it is no longer due. */
    endFocus: action(() => undefined, { expect: () => focus.patch((timer) => ({ ...timer, ended: true })) }),
    startFocus: action<Date>(() => undefined, { expect: (endsAt) => focus.patch(() => ({ endsAt, pausedLeftMs: undefined, ended: undefined })) }),
    pauseFocus: action<number>(() => undefined, { expect: (left) => focus.patch(() => ({ endsAt: undefined, pausedLeftMs: left, ended: undefined })) }),

  },
);

/** The timer ends at `endsAt` unless paused or already ended. */
const focus = defineKeptSource({
  name: "focus",
  shape: { "endsAt?": "date", "pausedLeftMs?": "integer", "ended?": "boolean" },
  initial: { endsAt: undefined, pausedLeftMs: undefined, ended: undefined },
  due: ({ endsAt, pausedLeftMs, ended }): DueWork | undefined =>
    endsAt === undefined || pausedLeftMs !== undefined || ended === true
      ? undefined
      : {
          at: endsAt,
          perform: (now) => {
            performedWith.push(now);
            return endFocus();
          },
        },
});

/** A deck whose one key reads the focus timer, and taps to start it 25 minutes from the deck clock. */
function focusDeck() {
  return oneKey(
    key({
      read: (view: View) => ({ timer: view.data(focus).value, now: view.now }),
      show: () => label("focus"),
      tap: ({ now }) => startFocus(plus(now, minutes(25))),
    }),
  );
}

/** Mount the focus deck at `moment` on a world that kept `kept` for the focus timer, and let what is kept load. */
async function mountWith(moment: Date, kept: Record<string, unknown> | undefined, recording: RecordingWorld = recordingWorld()) {
  performedWith.length = 0;
  if (kept !== undefined) recording.stored.set("focus", kept);
  const lines: string[] = [];
  const running = mountDeck(focusDeck(), { at: moment, world: recording.world, log: (line) => { lines.push(line); } });
  await flush();
  return { running, recording, lines, actions: () => recording.runs.map(({ request }) => request.action) };
}

const RUNNING_UNTIL_END = { endsAt: END.toISOString() };

describe("due scheduling and validation", () => {
  it("performs it on time when the clock reaches its moment, given that moment, and logs nothing", async () => {
    const { running, recording, lines } = await mountWith(BEFORE_END, RUNNING_UNTIL_END);
    expect(recording.runs).toEqual([]);
    running.advanceTo(END);
    await flush();
    expect(recording.runs.map(({ request }) => [request.action, request.payload])).toEqual([["endFocus", undefined]]);
    expect(performedWith).toEqual([END]);
    expect(lines).toEqual([]);
  });

  it("includes the moment in nextDue", async () => {
    const { running } = await mountWith(BEFORE_END, RUNNING_UNTIL_END);
    expect(running.nextDue()).toEqual(END);
  });

  it("snaps its moment to the beat: a moment between beats is performed on the beat after it", async () => {
    const { running, recording } = await mountWith(BEFORE_END, { endsAt: plus(END, 10).toISOString() });
    expect(running.nextDue()).toEqual(plus(END, 125));
    running.advanceTo(plus(END, 124));
    await flush();
    expect(recording.runs).toEqual([]);
    running.advanceTo(plus(END, 125));
    await flush();
    expect(recording.runs).toHaveLength(1);
  });

  it("keeps a moment made with exact as it is", async () => {
    const at10 = plus(END, 10);
    const exactly = defineKeptSource({
      name: "exactly",
      shape: { "at?": "date" },
      initial: { at: undefined },
      due: ({ at: moment }): DueWork | undefined => (moment === undefined ? undefined : { at: exact(moment), perform: () => clearExactly() }),
    });
    const { clearExactly } = defineActions({ clearExactly: action(() => undefined, { expect: () => exactly.patch(() => ({ at: undefined })) }) });
    const recording = recordingWorld();
    recording.stored.set("exactly", { at: at10.toISOString() });
    const running = mountDeck(oneKey(key({ read: (view: View) => view.data(exactly), show: () => label("x") })), { at: END, world: recording.world, log: () => undefined });
    await flush();
    expect(running.nextDue()).toEqual(at10);
    running.advanceTo(at10);
    await flush();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["clearExactly"]);
  });

  it("schedules what a press's change makes due, and performs it when the clock reaches it", async () => {
    const { running, recording, actions } = await mountWith(new Date("2026-11-02T17:40:00.000Z"), undefined);
    tap(running, 0, 0);
    await flush();
    expect(running.nextDue()).toEqual(END);
    running.advanceTo(plus(END, -1));
    await flush();
    expect(actions()).toEqual(["startFocus"]);
    recording.runs[0]?.work();
    await flush();
    running.advanceTo(END);
    await flush();
    expect(actions()).toEqual(["startFocus", "endFocus"]);
  });

  it("schedules what a run's write makes due", async () => {
    const { startByWrite } = defineActions({
      startByWrite: action(async (_: undefined, { write }) => { await write(focus, () => ({ endsAt: END, pausedLeftMs: undefined, ended: undefined })); }),
    });
    const recording = recordingWorld();
    const running = mountDeck(onePage(at(0, 0, key({ read: (view: View) => view.data(focus), show: () => label("x"), tap: startByWrite() }))), {
      at: BEFORE_END,
      world: recording.world,
      log: () => undefined,
    });
    await flush();
    tap(running, 0, 0);
    await flush();
    // The recording world holds the run open; it writes through its context.
    const run = recording.runs[0];
    await run?.request.run(undefined, { ...run.request.context, secrets: {} });
    expect(running.nextDue()).toEqual(END);
    running.advanceTo(END);
    await flush();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["startByWrite", "endFocus"]);
  });

  it("forgets the old moment when the data changes before it, aborting nothing", async () => {
    const { running, recording, actions } = await mountWith(BEFORE_END, RUNNING_UNTIL_END);
    running.perform(pauseFocus(minutes(15)));
    await flush();
    expect(running.nextDue()).toBeUndefined();
    running.advanceTo(plus(END, minutes(60)));
    await flush();
    expect(actions()).toEqual(["pauseFocus"]);
    expect(recording.runs[0]?.request.context.signal.aborted).toBe(false);
  });

  it("moves to a new moment when the data names one", async () => {
    const { running, recording, actions } = await mountWith(BEFORE_END, RUNNING_UNTIL_END);
    const later = plus(END, minutes(10));
    running.perform(startFocus(later));
    await flush();
    expect(running.nextDue()).toEqual(later);
    running.advanceTo(END);
    await flush();
    expect(actions()).toEqual(["startFocus"]);
    recording.runs[0]?.work();
    await flush();
    running.advanceTo(later);
    await flush();
    expect(actions()).toEqual(["startFocus", "endFocus"]);
  });

  it("schedules again what a take-back makes due: a pause whose run fails leaves the end due", async () => {
    const { running, recording, actions } = await mountWith(BEFORE_END, RUNNING_UNTIL_END);
    running.perform(pauseFocus(minutes(15)));
    await flush();
    expect(running.nextDue()).toBeUndefined();
    recording.runs[0]?.fail("the pause failed");
    await flush();
    expect(running.nextDue()).toEqual(END);
    running.advanceTo(END);
    await flush();
    expect(actions()).toEqual(["pauseFocus", "endFocus"]);
  });

  it("performs nothing for a kept source with no due, or one whose due returns undefined", async () => {
    const { running, recording } = await mountWith(AFTER_END, { endsAt: END.toISOString(), ended: true });
    running.advanceTo(plus(AFTER_END, minutes(60)));
    await flush();
    expect(recording.runs).toEqual([]);
    expect(running.nextDue()).toBeUndefined();
  });

  it("finds no due work on a kept source that could not be read", async () => {
    const recording = recordingWorld();
    recording.failing.read = "the disk is gone";
    const { running } = await mountWith(AFTER_END, RUNNING_UNTIL_END, recording);
    expect(recording.runs).toEqual([]);
    expect(running.nextDue()).toBeUndefined();
  });

  it("performs nothing after the deck stops", async () => {
    const { running, recording } = await mountWith(BEFORE_END, RUNNING_UNTIL_END);
    running.stop();
    running.advanceTo(plus(END, minutes(1)));
    await flush();
    expect(recording.runs).toEqual([]);
  });

  it("logs a due that throws, and performs nothing", async () => {
    const broken = defineKeptSource({
      name: "broken",
      shape: { n: "integer" },
      initial: { n: 0 },
      due: () => { throw new Error("no moment"); },
    });
    const recording = recordingWorld();
    const lines: string[] = [];
    const running = mountDeck(oneKey(key({ read: (view: View) => view.data(broken), show: () => label("x") })), { at: AFTER_END, world: recording.world, log: (line) => { lines.push(line); } });
    await flush();
    expect(lines).toEqual(["broken: what is due could not be worked out: no moment"]);
    expect(running.nextDue()).toBeUndefined();
    expect(recording.runs).toEqual([]);
  });

  it("logs a moment that is an invalid Date as not worked out", async () => {
    const invalid = defineKeptSource({ name: "invalid", shape: { n: "integer" }, initial: { n: 0 }, due: () => ({ at: new Date(Number.NaN), perform: () => undefined }) });
    const lines: string[] = [];
    const running = mountDeck(oneKey(key({ read: (view) => view.data(invalid), show: () => null })), { at: AFTER_END, world: recordingWorld().world, log: (line) => { lines.push(line); } });
    await flush();
    expect(lines).toEqual(["invalid: what is due could not be worked out: its moment is an invalid Date"]);
    expect(running.nextDue()).toBeUndefined();
  });

  it("finds no due work on a kept source no control reads", async () => {
    const recording = recordingWorld();
    recording.stored.set("focus", RUNNING_UNTIL_END);
    const running = mountDeck(oneKey(key({ show: () => label("nothing read") })), { at: AFTER_END, world: recording.world, log: () => undefined });
    await flush();
    running.advanceTo(plus(AFTER_END, minutes(60)));
    await flush();
    expect(recording.runs).toEqual([]);
  });
});
