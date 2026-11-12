/**
 * Due work: what a kept source has due, which the deck performs at its
 * moment, or late, once, when it finds the moment already past. Every
 * expectation here comes from the accepted design,
 * `docs/research/owed-work.md`: §4 the design (when the deck performs it,
 * late work, a jump of the clock, failures, what the deck must read), §5 the
 * core unit layer, and §8 the API and its log lines.
 *
 * @see ../../../../docs/research/owed-work.md
 */
import { describe, expect, it } from "vitest";

import { action, defineActions, defineKeptSource, exact, key, mountDeck, page, showPage, state, defineDeck, STREAM_DECK_PLUS_XL, at, type DueWork, type KeptSource, type View, type World } from "../../src/index.js";
import { flush, label, oneKey, onePage, recordingWorld, tap, type RecordingWorld } from "./helpers.js";

/** Times in UTC, so no expected value depends on the machine's time zone. */
const END = new Date("2026-11-02T18:05:00.000Z");
const BEFORE_END = new Date("2026-11-02T17:50:00.000Z");
const AFTER_END = new Date("2026-11-02T18:30:00.000Z");
const minutes = (n: number): number => n * 60_000;
const plus = (moment: Date, ms: number): Date => new Date(moment.getTime() + ms);

/** What each `perform` of the focus timer's end was given, in order. */
const performedWith: Date[] = [];

/** How each wait of `waitThenLook` ended: `resolved`, or `aborted` when a later run of its group superseded it first. */
const waits: string[] = [];

const { endFocus, startFocus, pauseFocus, leaveDue, startWithNote, waitThenLook } = defineActions(
  { exclusive: true },
  {
    /** The end: its expected change sets `ended`, so it is no longer due. */
    endFocus: action<{ readonly late: boolean }>(() => undefined, { expect: () => focus.patch((timer) => ({ ...timer, ended: true })) }),
    startFocus: action<Date>(() => undefined, { expect: (endsAt) => focus.patch(() => ({ endsAt, pausedLeftMs: undefined, ended: undefined })) }),
    pauseFocus: action<number>(() => undefined, { expect: (left) => focus.patch(() => ({ endsAt: undefined, pausedLeftMs: left, ended: undefined })) }),
    /** An end that changes nothing kept, a mistake in a deck: the work is still due after it. */
    leaveDue: action(() => undefined),
    /** A start that also changes a second kept source, `note`, so it waits while `note` loads. */
    startWithNote: action<Date>(() => undefined, {
      expect: (endsAt) => [focus.patch(() => ({ endsAt, pausedLeftMs: undefined, ended: undefined })), note.patch(() => ({ text: "started" }))],
    }),
    /** A run that waits `ms` and notes how the wait ended. */
    waitThenLook: action<number>(async (ms, { after }) => {
      await after(ms).then(
        () => { waits.push("resolved"); },
        () => { waits.push("aborted"); },
      );
    }),
  },
);

/** A second kept source, which the tests load late to hold a press. */
const note = defineKeptSource({ name: "note", shape: { "text?": "string" }, initial: { text: undefined } });

/** The focus timer of §4: its end is due at `endsAt` unless paused or ended, and is late more than a minute after. */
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
            return endFocus({ late: now.getTime() - endsAt.getTime() > 60_000 });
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

describe("when the deck performs due work (§4)", () => {
  it("performs it on time when the clock reaches its moment, given that moment, and logs nothing", async () => {
    const { running, recording, lines } = await mountWith(BEFORE_END, RUNNING_UNTIL_END);
    expect(recording.runs).toEqual([]);
    running.advanceTo(END);
    await flush();
    expect(recording.runs.map(({ request }) => [request.action, request.payload])).toEqual([["endFocus", { late: false }]]);
    expect(performedWith).toEqual([END]);
    expect(lines).toEqual([]);
  });

  it("includes the moment in nextDue", async () => {
    const { running } = await mountWith(BEFORE_END, RUNNING_UNTIL_END);
    expect(running.nextDue()).toEqual(END);
  });

  it("performs it at once, late and logged, when what was kept at the start has its moment already past", async () => {
    const { recording, lines } = await mountWith(AFTER_END, RUNNING_UNTIL_END);
    expect(recording.runs.map(({ request }) => [request.action, request.payload])).toEqual([["endFocus", { late: true }]]);
    expect(performedWith).toEqual([AFTER_END]);
    expect(lines).toEqual(["focus: what was due at 2026-11-02T18:05:00.000Z was performed late, at 2026-11-02T18:30:00.000Z"]);
  });

  it("counts work performed within its own beat as on time, though the clock is past its moment", async () => {
    const { recording, lines } = await mountWith(plus(END, 50), RUNNING_UNTIL_END);
    expect(recording.runs.map(({ request }) => request.payload)).toEqual([{ late: false }]);
    expect(performedWith).toEqual([END]);
    expect(lines).toEqual([]);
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
});

describe("a jump of the clock (§4, question 5)", () => {
  it("performs work that falls due during a walk at the walk's end, late, with the walk's target as now", async () => {
    const { running, recording, lines } = await mountWith(BEFORE_END, RUNNING_UNTIL_END);
    running.advanceTo(AFTER_END);
    await flush();
    expect(recording.runs.map(({ request }) => request.payload)).toEqual([{ late: true }]);
    expect(performedWith).toEqual([AFTER_END]);
    expect(lines).toEqual(["focus: what was due at 2026-11-02T18:05:00.000Z was performed late, at 2026-11-02T18:30:00.000Z"]);
  });

  it("performs it at the walk's end even when the walk stops between its moment and the target, after an after on the way has resolved", async () => {
    waits.length = 0;
    const { running, recording } = await mountWith(BEFORE_END, RUNNING_UNTIL_END);
    // The wait ends at 18:10: after the end's moment, 18:05, and before the target, 18:30.
    running.perform(waitThenLook(minutes(20)));
    await flush();
    const run = recording.runs[0];
    const waiting = run?.request.run(minutes(20), { ...run.request.context, secrets: {} });
    running.advanceTo(AFTER_END);
    await waiting;
    await flush();
    // Resolving the wait does not settle the recording world's execution.
    // The due end waits for that execution too, without aborting it.
    expect(waits).toEqual(["resolved"]);
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["waitThenLook"]);
    expect(recording.runs[0]?.request.context.signal.aborted).toBe(false);
    run?.work();
    await flush();
    expect(performedWith).toEqual([AFTER_END]);
    expect(recording.runs.map(({ request }) => [request.action, request.payload])).toEqual([
      ["waitThenLook", minutes(20)],
      ["endFocus", { late: true }],
    ]);
  });
});

describe("failures (§4)", () => {
  it("does not retry a failed moment while the deck runs: its take-back leaves it due until the next start", async () => {
    const { running, recording, lines, actions } = await mountWith(AFTER_END, RUNNING_UNTIL_END);
    expect(actions()).toEqual(["endFocus"]);
    recording.runs[0]?.fail("the Shortcut failed");
    await flush();
    expect(running.read(focus).value).toEqual({ endsAt: END });
    running.advanceTo(plus(AFTER_END, minutes(60)));
    await flush();
    expect(actions()).toEqual(["endFocus"]);
    expect(running.nextDue()).toBeUndefined();
    expect(lines).toEqual([
      "focus: what was due at 2026-11-02T18:05:00.000Z was performed late, at 2026-11-02T18:30:00.000Z",
      "endFocus failed: the Shortcut failed",
      "focus: what was due at 2026-11-02T18:05:00.000Z was not performed: endFocus failed: the Shortcut failed",
    ]);
  });

  it("performs it again at the next start", async () => {
    const first = await mountWith(AFTER_END, RUNNING_UNTIL_END);
    first.recording.runs[0]?.fail("the Shortcut failed");
    await flush();
    first.running.stop();
    const again = await mountWith(plus(AFTER_END, minutes(10)), undefined, first.recording);
    expect(again.actions()).toEqual(["endFocus", "endFocus"]);
  });

  it("is owed no more once performed: its change was kept, so the next start finds nothing due", async () => {
    const first = await mountWith(AFTER_END, RUNNING_UNTIL_END);
    first.recording.runs[0]?.work();
    await flush();
    first.running.stop();
    const again = await mountWith(plus(AFTER_END, minutes(10)), undefined, first.recording);
    expect(again.actions()).toEqual(["endFocus"]);
    expect(first.recording.stored.get("focus")).toEqual({ endsAt: "2026-11-02T18:05:00.000Z", ended: true });
  });

  it("logs once, and does not perform again, work whose effects leave it due", async () => {
    const sticky = defineKeptSource({
      name: "sticky",
      shape: { at: "date" },
      initial: { at: END },
      due: ({ at: moment }): DueWork => ({ at: moment, perform: () => leaveDue() }),
    });
    const recording = recordingWorld();
    const lines: string[] = [];
    const running = mountDeck(oneKey(key({ read: (view: View) => view.data(sticky), show: () => label("x") })), { at: BEFORE_END, world: recording.world, log: (line) => { lines.push(line); } });
    await flush();
    running.advanceTo(END);
    await flush();
    // Checked as its run is handed to the world (§4: "the deck can check this at once").
    expect(lines).toEqual(["sticky: what was due at 2026-11-02T18:05:00.000Z is still due after it was performed; it is performed again when the deck next starts"]);
    recording.runs[0]?.work();
    await flush();
    running.advanceTo(plus(END, minutes(60)));
    await flush();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["leaveDue"]);
    expect(lines).toEqual(["sticky: what was due at 2026-11-02T18:05:00.000Z is still due after it was performed; it is performed again when the deck next starts"]);
  });

  it("does not start the work's run when its change to kept data cannot be kept, and it stays owed until the next start", async () => {
    const recording = recordingWorld();
    recording.failing.save = "another build of the deck holds its kept data now";
    const { running, lines } = await mountWith(AFTER_END, RUNNING_UNTIL_END, recording);
    expect(recording.runs).toEqual([]);
    expect(lines).toEqual([
      "focus: could not be kept: another build of the deck holds its kept data now",
      "focus: what was due at 2026-11-02T18:05:00.000Z was not performed: focus could not be kept: another build of the deck holds its kept data now",
    ]);
    running.advanceTo(plus(AFTER_END, minutes(60)));
    await flush();
    expect(recording.runs).toEqual([]);
    running.stop();
    recording.failing.save = undefined;
    const again = await mountWith(plus(AFTER_END, minutes(61)), undefined, recording);
    expect(again.actions()).toEqual(["endFocus"]);
  });

  it("starts none of the work's runs until every change the work made to kept data is kept", async () => {
    const recording = recordingWorld();
    let keep: (() => void) | undefined;
    const slow = { ...recording.world, keep: (source: Parameters<typeof recording.world.keep>[0], data: unknown) => new Promise<void>((resolve) => { keep = () => { void recording.world.keep(source, data).then(resolve); }; }) };
    const { flash } = defineActions({ flash: action(() => undefined) });
    const both = defineKeptSource({
      name: "both",
      shape: { "at?": "date" },
      initial: { at: undefined },
      due: ({ at: moment }): DueWork | undefined => (moment === undefined ? undefined : { at: moment, perform: () => [flash(), clearBoth()] }),
    });
    const { clearBoth } = defineActions({ clearBoth: action(() => undefined, { expect: () => both.patch(() => ({ at: undefined })) }) });
    recording.stored.set("both", { at: END.toISOString() });
    mountDeck(oneKey(key({ read: (view: View) => view.data(both), show: () => label("x") })), { at: AFTER_END, world: { ...recording.world, keep: slow.keep }, log: () => undefined });
    await flush();
    expect(recording.runs).toEqual([]);
    keep?.();
    await flush();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["flash", "clearBoth"]);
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

  it("logs a perform that throws or gives effects the deck refuses, and does not perform that moment again", async () => {
    const throwing = defineKeptSource({
      name: "throwing",
      shape: { at: "date" },
      initial: { at: END },
      due: ({ at: moment }) => ({ at: moment, perform: () => { throw new Error("nothing to do"); } }),
    });
    const refused = defineKeptSource({
      name: "refused",
      shape: { at: "date" },
      initial: { at: END },
      due: ({ at: moment }) => ({ at: moment, perform: () => showPage("nowhere") }),
    });
    const recording = recordingWorld();
    const lines: string[] = [];
    const deck = defineDeck({
      device: STREAM_DECK_PLUS_XL,
      pages: [page("p", [at(0, 0, key({ read: (view: View) => [view.data(throwing), view.data(refused)], show: () => label("x") }))])],
    });
    const running = mountDeck(deck, { at: END, world: recording.world, log: (line) => { lines.push(line); } });
    await flush();
    running.advanceTo(plus(END, minutes(60)));
    await flush();
    expect(lines).toEqual([
      "throwing: what was due at 2026-11-02T18:05:00.000Z was not performed: nothing to do",
      'refused: what was due at 2026-11-02T18:05:00.000Z was not performed: What refused had due shows the page "nowhere", but no page has that name. The pages are "p".',
    ]);
    expect(recording.runs).toEqual([]);
  });
});

/** A world whose saves each wait until the test lets them through, in order. */
function slowSaves(recording: RecordingWorld): { readonly world: World; readonly letThrough: () => Promise<void> } {
  const waiting: (() => void)[] = [];
  return {
    world: {
      ...recording.world,
      keep: (source: KeptSource<unknown>, data: unknown) => new Promise<void>((resolve, reject) => { waiting.push(() => { recording.world.keep(source, data).then(resolve, reject); }); }),
    },
    // Let every save through, and the saves those ask for after them.
    letThrough: async () => {
      for (let round = 0; round < 10; round += 1) {
        for (const save of waiting.splice(0)) save();
        await flush();
      }
    },
  };
}

/** A deck whose one key reads the given kept sources. */
const readingDeck = (...sources: readonly KeptSource<unknown>[]) => oneKey(key({ read: (view: View) => sources.map((source) => view.data(source)), show: () => label("x") }));

describe("what due gives that is not due work (§4 failures, §8 log lines)", () => {
  it("logs a due that gives null as not worked out, treats nothing as due, and still starts the presses that waited for the load", async () => {
    const { touchNully } = defineActions({ touchNully: action(() => undefined, { expect: () => nully.patch(() => ({ n: 1 })) }) });
    const nully = defineKeptSource({ name: "nully", shape: { "n?": "integer" }, initial: { n: undefined }, due: () => null as unknown as DueWork });
    const recording = recordingWorld();
    const lines: string[] = [];
    const running = mountDeck(readingDeck(nully), { at: AFTER_END, world: recording.world, log: (line) => { lines.push(line); } });
    // Pressed before what is kept has loaded, so the press waits for the load.
    running.perform(touchNully());
    await flush();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["touchNully"]);
    expect(running.nextDue()).toBeUndefined();
    expect(lines).toHaveLength(2);
    expect(lines.every((line) => line.startsWith("nully: what is due could not be worked out: "))).toBe(true);
  });

  it("logs a moment that is not a Date as not worked out, and still saves the press's change, and takes it back when the run fails", async () => {
    const { setOdd } = defineActions({ setOdd: action<number>(() => undefined, { expect: (n) => odd.patch(() => ({ n })) }) });
    const odd = defineKeptSource({
      name: "odd",
      shape: { "n?": "integer" },
      initial: { n: undefined },
      due: ({ n }) => (n === undefined ? undefined : ({ at: "2026-11-02T18:05:00.000Z", perform: () => undefined } as unknown as DueWork)),
    });
    const recording = recordingWorld();
    const lines: string[] = [];
    const running = mountDeck(readingDeck(odd), { at: AFTER_END, world: recording.world, log: (line) => { lines.push(line); } });
    await flush();
    running.perform(setOdd(1));
    await flush();
    expect(lines).toEqual(["odd: what is due could not be worked out: its moment is not a Date"]);
    expect(recording.saves).toEqual([{ source: "odd", data: { n: 1 } }]);
    expect(running.read(odd).value).toEqual({ n: 1 });
    recording.runs[0]?.fail("it failed");
    await flush();
    expect(running.read(odd).value).toEqual({});
    expect(recording.saves.at(-1)).toEqual({ source: "odd", data: {} });
  });

  it("logs a moment that is an invalid Date as not worked out", async () => {
    const invalid = defineKeptSource({ name: "invalid", shape: { n: "integer" }, initial: { n: 0 }, due: () => ({ at: new Date(Number.NaN), perform: () => undefined }) });
    const lines: string[] = [];
    const running = mountDeck(readingDeck(invalid), { at: AFTER_END, world: recordingWorld().world, log: (line) => { lines.push(line); } });
    await flush();
    expect(lines).toEqual(["invalid: what is due could not be worked out: its moment is an invalid Date"]);
    expect(running.nextDue()).toBeUndefined();
  });
});

describe("one moment, performed once (§4 failures)", () => {
  const T0 = new Date("2026-11-02T18:00:00.000Z");
  const T1 = new Date("2026-11-02T18:10:00.000Z");

  it("never performs a moment twice while the deck runs, even when the work moves back to a moment it already performed", async () => {
    let performs = 0;
    const { bounce } = defineActions({ bounce: action<Date>(() => undefined, { expect: (next) => bouncing.patch(() => ({ at: next })) }) });
    const bouncing = defineKeptSource({
      name: "bouncing",
      shape: { at: "date" },
      initial: { at: T0 },
      // 18:00 moves the work to 18:10, and 18:10 moves it back to 18:00; both have passed.
      due: ({ at: moment }): DueWork => ({
        at: moment,
        perform: () => {
          performs += 1;
          // A bound so that a deck that loops still ends this test.
          return performs > 10 ? undefined : bounce(moment.getTime() === T0.getTime() ? T1 : T0);
        },
      }),
    });
    const recording = recordingWorld();
    recording.stored.set("bouncing", { at: T0.toISOString() });
    const lines: string[] = [];
    const running = mountDeck(readingDeck(bouncing), { at: AFTER_END, world: recording.world, log: (line) => { lines.push(line); } });
    await flush();
    expect(performs).toBe(1);
    expect(recording.runs.map(({ request }) => request.payload)).toEqual([T1]);
    recording.runs[0]?.work();
    await flush();
    expect(recording.runs.map(({ request }) => request.payload)).toEqual([T1, T0]);
    recording.runs[1]?.work();
    await flush();
    running.advanceTo(plus(AFTER_END, minutes(60)));
    await flush();
    expect(performs).toBe(2);
    expect(running.nextDue()).toBeUndefined();
    // The completed first moment is remembered even when the second
    // period restores its data. Restoring it cannot create a third run.
    expect(lines).toEqual([
      "bouncing: what was due at 2026-11-02T18:00:00.000Z was performed late, at 2026-11-02T18:30:00.000Z",
      "bouncing: what was due at 2026-11-02T18:10:00.000Z was performed late, at 2026-11-02T18:30:00.000Z",
      "bouncing: what is due at 2026-11-02T18:00:00.000Z was performed already; it is performed again when the deck next starts",
    ]);
  });

  it("performs again at once, late, work that moves itself on to a moment that has also passed: each missed period in turn", async () => {
    const { tickOn } = defineActions({ tickOn: action<Date>(() => undefined, { expect: (next) => ticking.patch(() => ({ at: next })) }) });
    const ticking = defineKeptSource({
      name: "ticking",
      shape: { at: "date" },
      initial: { at: T0 },
      due: ({ at: moment }): DueWork => ({ at: moment, perform: () => tickOn(plus(moment, minutes(10))) }),
    });
    const recording = recordingWorld();
    recording.stored.set("ticking", { at: T0.toISOString() });
    const lines: string[] = [];
    const running = mountDeck(readingDeck(ticking), { at: plus(T0, minutes(25)), world: recording.world, log: (line) => { lines.push(line); } });
    await flush();
    for (let period = 0; period < 3; period += 1) {
      expect(recording.runs.map(({ request }) => request.payload)).toEqual([10, 20, 30].slice(0, period + 1).map((minute) => plus(T0, minutes(minute))));
      recording.runs[period]?.work();
      await flush();
    }
    expect(lines).toEqual([0, 10, 20].map((minute) => `ticking: what was due at ${plus(T0, minutes(minute)).toISOString()} was performed late, at 2026-11-02T18:25:00.000Z`));
    expect(running.nextDue()).toEqual(plus(T0, minutes(30)));
  });

  it("performs the work of two kept sources due at once, each once", async () => {
    const { clearOne } = defineActions({ clearOne: action<string>(() => undefined, { expect: (name) => (name === "one" ? one : two).patch(() => ({ at: undefined })) }) });
    const make = (name: string): KeptSource<{ readonly at?: Date | undefined }> =>
      defineKeptSource({ name, shape: { "at?": "date" }, initial: { at: undefined }, due: ({ at: moment }): DueWork | undefined => (moment === undefined ? undefined : { at: moment, perform: () => clearOne(name) }) });
    const one = make("one");
    const two = make("two");
    const recording = recordingWorld();
    recording.stored.set("one", { at: END.toISOString() });
    recording.stored.set("two", { at: END.toISOString() });
    const lines: string[] = [];
    mountDeck(readingDeck(one, two), { at: AFTER_END, world: recording.world, log: (line) => { lines.push(line); } });
    await flush();
    expect(recording.runs.map(({ request }) => request.payload).sort()).toEqual(["one", "two"]);
    expect([...lines].sort()).toEqual([
      "one: what was due at 2026-11-02T18:05:00.000Z was performed late, at 2026-11-02T18:30:00.000Z",
      "two: what was due at 2026-11-02T18:05:00.000Z was performed late, at 2026-11-02T18:30:00.000Z",
    ]);
  });
});

describe("due work that waits behind a press (§4 when the deck performs it)", () => {
  /** Mount the focus deck, also reading `note`, with `note` loading only when the test says. */
  function mountWithLateNote(moment: Date) {
    performedWith.length = 0;
    const recording = recordingWorld();
    recording.stored.set("focus", RUNNING_UNTIL_END);
    let loadNote: (() => void) | undefined;
    const world: World = {
      ...recording.world,
      load: (source) => (source.name === "note" ? new Promise((resolve) => { loadNote = () => { resolve(undefined); }; }) : recording.world.load(source)),
    };
    const lines: string[] = [];
    const running = mountDeck(readingDeck(focus, note), { at: moment, world, log: (line) => { lines.push(line); } });
    return { running, recording, lines, loadNote: async () => { loadNote?.(); await flush(); } };
  }

  it("is not performed when a press ahead of it changes what is due: the stale end does not undo the new start", async () => {
    const { running, recording, lines, loadNote } = mountWithLateNote(AFTER_END);
    const newEnd = plus(AFTER_END, minutes(25));
    // Pressed before anything loads; it waits for `note`, and the end found past waits behind it.
    running.perform(startWithNote(newEnd));
    await flush();
    expect(recording.runs).toEqual([]);
    await loadNote();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["startWithNote"]);
    expect(recording.runs[0]?.request.context.signal.aborted).toBe(false);
    expect(running.read(focus).value).toEqual({ endsAt: newEnd });
    expect(running.nextDue()).toEqual(newEnd);
    expect(lines).toEqual(["focus: what was due at 2026-11-02T18:05:00.000Z was not performed: a press changed what was due"]);
    expect(performedWith).toEqual([AFTER_END]);
    recording.runs[0]?.work();
    await flush();
    running.advanceTo(newEnd);
    await flush();
    expect(recording.runs.map(({ request }) => [request.action, request.payload])).toEqual([["startWithNote", newEnd], ["endFocus", { late: false }]]);
  });

  it("is performed when the press ahead of it leaves what is due as it was, and is not said to be still due", async () => {
    const { touchBoth } = defineActions({ touchBoth: action(() => undefined, { expect: () => [focus.patch((timer) => timer), note.patch(() => ({ text: "touched" }))] }) });
    const { running, recording, lines, loadNote } = mountWithLateNote(AFTER_END);
    running.perform(touchBoth());
    await flush();
    await loadNote();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["touchBoth", "endFocus"]);
    expect(performedWith).toEqual([AFTER_END]);
    for (const run of recording.runs) run.work();
    await flush();
    expect(running.read(focus).value).toEqual({ endsAt: END, ended: true });
    expect(lines).toEqual(["focus: what was due at 2026-11-02T18:05:00.000Z was performed late, at 2026-11-02T18:30:00.000Z"]);
  });
});

describe("work that ends only through a run's write (§4: the deck checks the expected change at once)", () => {
  const { clearByWrite } = defineActions({
    clearByWrite: action(async (_: undefined, { write }) => { await write(byWrite, () => ({ at: undefined })); }),
  });
  const byWrite = defineKeptSource({
    name: "byWrite",
    shape: { "at?": "date" },
    initial: { at: undefined },
    due: ({ at: moment }): DueWork | undefined => (moment === undefined ? undefined : { at: moment, perform: () => clearByWrite() }),
  });

  it("is said to be still due, since the check comes as its run is handed to the world, though the write does end it", async () => {
    const recording = recordingWorld();
    recording.stored.set("byWrite", { at: END.toISOString() });
    const lines: string[] = [];
    const running = mountDeck(readingDeck(byWrite), { at: AFTER_END, world: recording.world, log: (line) => { lines.push(line); } });
    await flush();
    const run = recording.runs[0];
    await run?.request.run(undefined, { ...run.request.context, secrets: {} });
    run?.work();
    await flush();
    expect(running.read(byWrite).value).toEqual({});
    expect(running.nextDue()).toBeUndefined();
    expect(lines).toEqual([
      "byWrite: what was due at 2026-11-02T18:05:00.000Z was performed late, at 2026-11-02T18:30:00.000Z",
      "byWrite: what was due at 2026-11-02T18:05:00.000Z is still due after it was performed; it is performed again when the deck next starts",
    ]);
  });

  it("is not performed by a deck that cannot keep its kept data, as an old build during a push cannot", async () => {
    const recording = recordingWorld();
    recording.stored.set("byWrite", { at: END.toISOString() });
    recording.failing.save = "another build of the deck holds its kept data now";
    const lines: string[] = [];
    mountDeck(readingDeck(byWrite), { at: AFTER_END, world: recording.world, log: (line) => { lines.push(line); } });
    await flush();
    expect(recording.runs).toEqual([]);
    expect(lines).toEqual([
      "byWrite: could not be kept: another build of the deck holds its kept data now",
      "byWrite: what was due at 2026-11-02T18:05:00.000Z was not performed: byWrite could not be kept: another build of the deck holds its kept data now",
    ]);
  });
});

describe("the save gate (§4 failures)", () => {
  it("takes the work's change back when it cannot be kept, so the deck does not hold the work as done", async () => {
    const recording = recordingWorld();
    recording.failing.save = "the disk is full";
    const { running } = await mountWith(AFTER_END, RUNNING_UNTIL_END, recording);
    expect(recording.runs).toEqual([]);
    expect(running.read(focus).value).toEqual({ endsAt: END });
    // Kept again: what the next save keeps is the end still owed, not an end performed.
    const { touchFocus } = defineActions({ touchFocus: action(() => undefined, { expect: () => focus.patch((timer) => timer) }) });
    recording.failing.save = undefined;
    running.perform(touchFocus());
    await flush();
    expect(recording.stored.get("focus")).toEqual({ endsAt: "2026-11-02T18:05:00.000Z" });
  });

  it("says what happened when a press supersedes the work's run while it waits for its save: it was not performed", async () => {
    performedWith.length = 0;
    const recording = recordingWorld();
    recording.stored.set("focus", RUNNING_UNTIL_END);
    const slow = slowSaves(recording);
    const lines: string[] = [];
    const running = mountDeck(focusDeck(), { at: AFTER_END, world: slow.world, log: (line) => { lines.push(line); } });
    await flush();
    expect(recording.runs).toEqual([]);
    running.perform(pauseFocus(minutes(5)));
    await slow.letThrough();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["pauseFocus"]);
    expect(lines).toEqual(["focus: what was due at 2026-11-02T18:05:00.000Z was not performed: endFocus was superseded by another run of its group."]);
  });
});

describe("what the deck must read (§4)", () => {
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

describe("DueWork (§8)", () => {
  it("is the shape due returns", () => {
    const work: DueWork = { at: END, perform: () => undefined };
    expect(work.perform(END)).toBeUndefined();
  });
});

/** Mount a deck reading `sources`, on a world that kept `stored`, with `note` loading only when the test says. */
function mountHoldingNote(moment: Date, sources: readonly KeptSource<unknown>[], stored: Readonly<Record<string, unknown>>) {
  const recording = recordingWorld();
  for (const [name, data] of Object.entries(stored)) recording.stored.set(name, data);
  let loadNote: (() => void) | undefined;
  const world: World = {
    ...recording.world,
    load: (source) => (source.name === "note" ? new Promise((resolve) => { loadNote = () => { resolve(undefined); }; }) : recording.world.load(source)),
  };
  const lines: string[] = [];
  const running = mountDeck(readingDeck(...sources, note), { at: moment, world, log: (line) => { lines.push(line); } });
  return { running, recording, lines, loadNote: async () => { loadNote?.(); await flush(); } };
}

const T18 = new Date("2026-11-02T18:00:00.000Z");

describe("catching up missed periods (§4 late work)", () => {
  const { tickAlone, touchAlone } = defineActions(
    { exclusive: true },
    {
      tickAlone: action<Date>(() => undefined, { expect: (next) => alone.patch(() => ({ at: next })) }),
      touchAlone: action(() => undefined, { expect: () => alone.patch((data) => data) }),
    },
  );
  /** A recurring kept source every 10 minutes from 18:00, whose work is in an exclusive group. */
  const alone = defineKeptSource({
    name: "alone",
    shape: { at: "date" },
    initial: { at: T18 },
    due: ({ at: moment }): DueWork => ({ at: moment, perform: () => tickAlone(plus(moment, minutes(10))) }),
  });

  /** Mount a deck reading `alone` at 18:25, three periods after 18:00. */
  async function mountAlone() {
    const recording = recordingWorld();
    recording.stored.set("alone", { at: T18.toISOString() });
    const lines: string[] = [];
    const running = mountDeck(readingDeck(alone), { at: plus(T18, minutes(25)), world: recording.world, log: (line) => { lines.push(line); } });
    await flush();
    return { running, recording, lines, inWorld: () => recording.runs.map(({ request }) => request.payload) };
  }

  it("performs every missed period of an exclusive group in order, one run at a time: a later period's run starts once the earlier one has settled", async () => {
    const { running, recording, lines, inWorld } = await mountAlone();
    expect(inWorld()).toEqual([plus(T18, minutes(10))]);
    recording.runs[0]?.work();
    await flush();
    expect(inWorld()).toEqual([plus(T18, minutes(10)), plus(T18, minutes(20))]);
    recording.runs[1]?.work();
    await flush();
    expect(inWorld()).toEqual([plus(T18, minutes(10)), plus(T18, minutes(20)), plus(T18, minutes(30))]);
    recording.runs[2]?.work();
    await flush();
    expect(recording.runs.map(({ request }) => request.context.signal.aborted)).toEqual([false, false, false]);
    expect(lines).toEqual([
      "alone: what was due at 2026-11-02T18:00:00.000Z was performed late, at 2026-11-02T18:25:00.000Z",
      "alone: what was due at 2026-11-02T18:10:00.000Z was performed late, at 2026-11-02T18:25:00.000Z",
      "alone: what was due at 2026-11-02T18:20:00.000Z was performed late, at 2026-11-02T18:25:00.000Z",
    ]);
    expect(running.nextDue()).toEqual(plus(T18, minutes(30)));
  });

  it("leaves a failed period owed until the next start without preparing later periods", async () => {
    const { running, recording, lines, inWorld } = await mountAlone();
    recording.runs[0]?.fail("the tick failed");
    await flush();
    expect(inWorld()).toEqual([plus(T18, minutes(10))]);
    expect(running.read(alone).value).toEqual({ at: T18 });
    expect(running.nextDue()).toBeUndefined();
    expect(lines).toEqual([
      "alone: what was due at 2026-11-02T18:00:00.000Z was performed late, at 2026-11-02T18:25:00.000Z",
      "tickAlone failed: the tick failed",
      "alone: what was due at 2026-11-02T18:00:00.000Z was not performed: tickAlone failed: the tick failed",
    ]);
    running.advanceTo(plus(T18, minutes(26)));
    await flush();
    expect(inWorld()).toEqual([plus(T18, minutes(10))]);
  });

  it("still lets a press of the group supersede the open period: the run in the world is aborted, and the later periods' runs never reach it", async () => {
    const { running, recording, lines } = await mountAlone();
    running.perform(touchAlone());
    await flush();
    expect(recording.runs.map(({ request }) => [request.action, request.context.signal.aborted])).toEqual([
      ["tickAlone", true],
      ["touchAlone", false],
    ]);
    expect(lines).toEqual([
      "alone: what was due at 2026-11-02T18:00:00.000Z was performed late, at 2026-11-02T18:25:00.000Z",
      ...["18:00"].map((moment) => `alone: what was due at 2026-11-02T${moment}:00.000Z was not performed: tickAlone was superseded by another run of its group.`),
    ]);
    expect(running.read(alone).value).toEqual({ at: T18 });
    expect(running.nextDue()).toBeUndefined();
    recording.runs[0]?.fail("superseded");
    recording.runs[1]?.work();
    await flush();
    running.advanceTo(plus(T18, minutes(60)));
    await flush();
    expect(recording.runs.map(({ request }) => [request.action, request.context.signal.aborted])).toEqual([["tickAlone", true], ["touchAlone", false]]);
    expect(lines).toEqual([
      "alone: what was due at 2026-11-02T18:00:00.000Z was performed late, at 2026-11-02T18:25:00.000Z",
      ...["18:00"].map((moment) => `alone: what was due at 2026-11-02T${moment}:00.000Z was not performed: tickAlone was superseded by another run of its group.`),
    ]);
    expect(running.read(alone).value).toEqual({ at: T18 });
    expect(running.nextDue()).toBeUndefined();
  });

  it("does not drop late record runs when later periods changed the same work before another kept source loads", async () => {
    const { tick, record } = defineActions({
      tick: action<Date>(() => undefined, { expect: (at) => recurring.patch(() => ({ at })) }),
      record: action<Date>(() => undefined, { expect: (at) => note.patch(() => ({ text: at.toISOString() })) }),
    });
    const recurring = defineKeptSource({
      name: "recurring", shape: { at: "date" }, initial: { at: T18 },
      due: ({ at }): DueWork => ({ at, perform: () => [tick(plus(at, minutes(10))), record(at)] }),
    });
    const { recording, loadNote, lines } = mountHoldingNote(plus(T18, minutes(25)), [recurring], {});
    await flush();
    await loadNote();
    for (let period = 0; period < 3; period += 1) {
      expect(recording.runs.filter(({ request }) => request.action === "record").map(({ request }) => request.payload)).toEqual([0, 10, 20].slice(0, period + 1).map((minute) => plus(T18, minutes(minute))));
      recording.runs[period * 2]?.work();
      recording.runs[period * 2 + 1]?.work();
      await flush();
    }
    expect(lines).toEqual([0, 10, 20].map((minute) => `recurring: what was due at ${plus(T18, minutes(minute)).toISOString()} was performed late, at 2026-11-02T18:25:00.000Z`));
  });

  it("waits for the previous on-time period and keeps its change", async () => {
    const recording = recordingWorld();
    const lines: string[] = [];
    const running = mountDeck(readingDeck(alone), { at: plus(T18, -minutes(5)), world: recording.world, log: (line) => { lines.push(line); } });
    await flush();
    running.advanceTo(T18);
    await flush();
    running.advanceTo(plus(T18, minutes(10)));
    await flush();
    expect(recording.runs.map(({ request }) => [request.payload, request.context.signal.aborted])).toEqual([[plus(T18, minutes(10)), false]]);
    expect(running.read(alone).value).toEqual({ at: plus(T18, minutes(10)) });
    expect(running.nextDue()).toBeUndefined();
    expect(lines).toEqual([]);
    recording.runs[0]?.work();
    await flush();
    expect(recording.runs.map(({ request }) => [request.payload, request.context.signal.aborted])).toEqual([[plus(T18, minutes(10)), false], [plus(T18, minutes(20)), false]]);
    expect(lines).toEqual([]);
  });

  it("waits for all of the previous period's runs, including those in another group", async () => {
    const { ping } = defineActions({ ping: action<Date>(() => undefined) });
    const { tick } = defineActions({ exclusive: true }, { tick: action<Date>(() => undefined, { expect: (at) => mixed.patch(() => ({ at })) }) });
    const mixed = defineKeptSource({ name: "mixed", shape: { at: "date" }, initial: { at: T18 }, due: ({ at }): DueWork => ({ at, perform: () => [ping(at), tick(plus(at, minutes(10)))] }) });
    const recording = recordingWorld();
    const lines: string[] = [];
    mountDeck(readingDeck(mixed), { at: plus(T18, minutes(25)), world: recording.world, log: (line) => { lines.push(line); } });
    await flush();
    expect(recording.runs.map(({ request }) => [request.action, request.payload])).toEqual([["ping", T18], ["tick", plus(T18, minutes(10))]]);
    recording.runs[1]?.work();
    await flush();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["ping", "tick"]);
    recording.runs[0]?.work();
    await flush();
    expect(recording.runs.map(({ request }) => [request.action, request.payload])).toEqual([["ping", T18], ["tick", plus(T18, minutes(10))], ["ping", plus(T18, minutes(10))], ["tick", plus(T18, minutes(20))]]);
    expect(lines).toEqual([0, 10].map((minute) => `mixed: what was due at ${plus(T18, minutes(minute)).toISOString()} was performed late, at 2026-11-02T18:25:00.000Z`));
  });

  for (const outcome of ["work", "fail"] as const) {
    it(`drains waiting runs without work or logging after stop, when the world reports ${outcome}`, async () => {
      const { running, recording, lines } = await mountAlone();
      expect(running.openRuns).toBe(1);
      running.stop();
      const before = ["alone: what was due at 2026-11-02T18:00:00.000Z was performed late, at 2026-11-02T18:25:00.000Z"];
      expect(lines).toEqual(before);
      if (outcome === "work") recording.runs[0]?.work();
      else recording.runs[0]?.fail("stopped");
      await flush();
      expect(running.openRuns).toBe(0);
      expect(recording.runs.map(({ request }) => request.payload)).toEqual([plus(T18, minutes(10))]);
      expect(lines).toEqual(before);
    });
  }

  it("rechecks waiting periods when a press in another group resets the work", async () => {
    const { reset } = defineActions({ reset: action(() => undefined, { expect: () => alone.patch(() => ({ at: plus(T18, minutes(60)) })) }) });
    const { running, recording, lines } = await mountAlone();
    running.perform(reset());
    await flush();
    recording.runs[0]?.work();
    await flush();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["tickAlone", "reset"]);
    expect(running.read(alone).value).toEqual({ at: plus(T18, minutes(60)) });
    expect(running.nextDue()).toEqual(plus(T18, minutes(60)));
    expect(lines).toEqual([
      "alone: what was due at 2026-11-02T18:00:00.000Z was performed late, at 2026-11-02T18:25:00.000Z",
    ]);
    expect(running.openRuns).toBe(1);
  });

  it("reports a synchronous world failure at the gate and leaves its work owed", async () => {
    const recording = recordingWorld();
    const lines: string[] = [];
    let first = true;
    const world: World = { ...recording.world, perform: (request) => {
      if (first) { first = false; throw new Error("world refused"); }
      return recording.world.perform(request);
    } };
    const running = mountDeck(readingDeck(alone), { at: plus(T18, minutes(25)), world, log: (line) => { lines.push(line); } });
    await flush();
    expect(lines).toEqual([
      "alone: what was due at 2026-11-02T18:00:00.000Z was performed late, at 2026-11-02T18:25:00.000Z",
      "tickAlone failed: world refused",
      "alone: what was due at 2026-11-02T18:00:00.000Z was not performed: tickAlone failed: world refused",
    ]);
    expect(recording.runs).toEqual([]);
    expect(running.read(alone).value).toEqual({ at: T18 });
    expect(running.openRuns).toBe(0);
  });

  it("keeps a throwing surface callback outside the work attribution at a gate", async () => {
    const recording = recordingWorld();
    const lines: string[] = [];
    let threw = false;
    mountDeck(readingDeck(alone), { at: plus(T18, minutes(25)), world: recording.world, log: (line) => { lines.push(line); }, changed: () => {
      if (recording.runs.length === 1 && !threw) { threw = true; throw new Error("surface failed"); }
    } });
    await flush();
    expect(lines).toEqual(["alone: what was due at 2026-11-02T18:00:00.000Z was performed late, at 2026-11-02T18:25:00.000Z"]);
    recording.runs[0]?.work();
    await flush();
    expect(recording.runs.map(({ request }) => request.payload)).toEqual([plus(T18, minutes(10)), plus(T18, minutes(20))]);
    expect(lines).toEqual([0, 10].map((minute) => `alone: what was due at ${plus(T18, minutes(minute)).toISOString()} was performed late, at 2026-11-02T18:25:00.000Z`));
  });

  for (const cause of ["restart", "advance"] as const) {
    it(`notifies the surface as each exclusive period reaches the world after ${cause}`, async () => {
      const recording = recordingWorld();
      const seen: number[] = [];
      const lines: string[] = [];
      const running = mountDeck(readingDeck(alone), { at: plus(T18, cause === "restart" ? minutes(25) : -minutes(5)), world: recording.world, log: (line) => { lines.push(line); }, changed: () => { seen.push(recording.runs.length); } });
      await flush();
      if (cause === "advance") { running.advanceTo(plus(T18, minutes(25))); await flush(); }
      expect(seen).toContain(1);
      expect(lines).toEqual(["alone: what was due at 2026-11-02T18:00:00.000Z was performed late, at 2026-11-02T18:25:00.000Z"]);
      seen.length = 0;
      recording.runs[0]?.work();
      await flush();
      expect(seen).toContain(2);
      expect(lines).toEqual([0, 10].map((minute) => `alone: what was due at ${plus(T18, minutes(minute)).toISOString()} was performed late, at 2026-11-02T18:25:00.000Z`));
      seen.length = 0;
      recording.runs[1]?.work();
      await flush();
      expect(seen).toContain(3);
      expect(lines).toEqual([0, 10, 20].map((minute) => `alone: what was due at ${plus(T18, minutes(minute)).toISOString()} was performed late, at 2026-11-02T18:25:00.000Z`));
    });
  }

  it("gives another kept source's waiting work its turn without stopping recurrence", async () => {
    const other = defineKeptSource({ name: "other", shape: { at: "date" }, initial: { at: plus(T18, minutes(25) + 30_000) }, due: ({ at }): DueWork => ({ at, perform: () => touchAlone() }) });
    const recording = recordingWorld();
    const lines: string[] = [];
    const running = mountDeck(readingDeck(alone, other), { at: plus(T18, minutes(25)), world: recording.world, log: (line) => { lines.push(line); } });
    await flush();
    running.advanceTo(plus(T18, minutes(26)));
    await flush();
    expect(recording.runs.map(({ request }) => [request.action, request.context.signal.aborted])).toEqual([["tickAlone", false]]);
    recording.runs[0]?.work();
    await flush();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["tickAlone", "touchAlone"]);
    recording.runs[1]?.work();
    await flush();
    recording.runs[2]?.work();
    await flush();
    recording.runs[3]?.work();
    await flush();
    expect(recording.runs.map(({ request }) => [request.action, request.context.signal.aborted])).toEqual([["tickAlone", false], ["touchAlone", false], ["tickAlone", false], ["tickAlone", false]]);
    expect(running.read(alone).value).toEqual({ at: plus(T18, minutes(30)) });
    expect(running.openRuns).toBe(0);
    expect(lines).toEqual([
      "alone: what was due at 2026-11-02T18:00:00.000Z was performed late, at 2026-11-02T18:25:00.000Z",
      "other: what was due at 2026-11-02T18:25:30.000Z is waiting for an open run of its exclusive group",
      "alone: what was due at 2026-11-02T18:10:00.000Z is waiting for an open run of its exclusive group",
      "other: what was due at 2026-11-02T18:25:30.000Z was performed late, at 2026-11-02T18:26:00.000Z",
      "other: what was due at 2026-11-02T18:25:30.000Z is still due after it was performed; it is performed again when the deck next starts",
      "alone: what was due at 2026-11-02T18:10:00.000Z was performed late, at 2026-11-02T18:26:00.000Z",
      "alone: what was due at 2026-11-02T18:20:00.000Z was performed late, at 2026-11-02T18:26:00.000Z",
    ]);
  });

  it("waits for each action in one performance to settle in its exclusive group", async () => {
    const pair = defineKeptSource({ name: "pair", shape: { ended: "boolean" }, initial: { ended: false }, due: ({ ended }): DueWork | undefined => ended ? undefined : { at: T18, perform: () => [touchPair(1), touchPair(2)] } });
    const { touchPair } = defineActions({ exclusive: true }, { touchPair: action<number>(() => undefined, { expect: () => pair.patch(() => ({ ended: true })) }) });
    const recording = recordingWorld();
    const lines: string[] = [];
    const running = mountDeck(readingDeck(pair), { at: plus(T18, minutes(25)), world: recording.world, log: (line) => { lines.push(line); } });
    await flush();
    expect(recording.runs.map(({ request }) => [request.action, request.payload, request.context.signal.aborted])).toEqual([["touchPair", 1, false]]);
    recording.runs[0]?.work();
    await flush();
    expect(recording.runs.map(({ request }) => [request.action, request.payload, request.context.signal.aborted])).toEqual([["touchPair", 1, false], ["touchPair", 2, false]]);
    recording.runs[1]?.work();
    await flush();
    expect(running.openRuns).toBe(0);
    expect(running.read(pair).value).toEqual({ ended: true });
    expect(running.nextDue()).toBeUndefined();
    expect(lines).toEqual([
      "pair: what was due at 2026-11-02T18:00:00.000Z is waiting for an open run of its exclusive group",
      "pair: what was due at 2026-11-02T18:00:00.000Z was performed late, at 2026-11-02T18:25:00.000Z",
    ]);
  });

  it("waits for a non-exclusive period's runs after its slow save before starting the next period", async () => {
    const { noteIt } = defineActions({ noteIt: action(() => undefined, { expect: () => note.patch(() => ({ text: "first period" })) }) });
    const { tickSlow } = defineActions({ tickSlow: action<Date>(() => undefined, { expect: (next) => slowly.patch(() => ({ at: next })) }) });
    const slowly = defineKeptSource({
      name: "slowly",
      shape: { at: "date" },
      initial: { at: T18 },
      // Only the first period also changes `note`, whose saves wait for the test.
      due: ({ at: moment }): DueWork => ({ at: moment, perform: () => (moment.getTime() === T18.getTime() ? [noteIt(), tickSlow(plus(moment, minutes(10)))] : tickSlow(plus(moment, minutes(10)))) }),
    });
    const recording = recordingWorld();
    recording.stored.set("slowly", { at: T18.toISOString() });
    let letNoteThrough: (() => void) | undefined;
    const world: World = {
      ...recording.world,
      keep: (source, data) => (source.name === "note" ? new Promise<void>((resolve) => { letNoteThrough = () => { void recording.world.keep(source, data).then(resolve); }; }) : recording.world.keep(source, data)),
    };
    const lines: string[] = [];
    mountDeck(readingDeck(slowly, note), { at: plus(T18, minutes(15)), world, log: (line) => { lines.push(line); } });
    await flush();
    expect(recording.runs).toEqual([]);
    letNoteThrough?.();
    await flush();
    expect(recording.runs.map(({ request }) => [request.action, request.payload])).toEqual([["noteIt", undefined], ["tickSlow", plus(T18, minutes(10))]]);
    recording.runs[0]?.work();
    await flush();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["noteIt", "tickSlow"]);
    recording.runs[1]?.work();
    await flush();
    expect(recording.runs.map(({ request }) => [request.action, request.payload])).toEqual([["noteIt", undefined], ["tickSlow", plus(T18, minutes(10))], ["tickSlow", plus(T18, minutes(20))]]);
    expect(lines).toEqual([0, 10].map((minute) => `slowly: what was due at ${plus(T18, minutes(minute)).toISOString()} was performed late, at 2026-11-02T18:15:00.000Z`));
  });
});

describe("whether work that waits behind a press is still due, decided for each run (§4)", () => {
  const { chimeTwo } = defineActions({ chimeTwo: action(() => undefined) });
  const { endTwo, startTwoWithNote } = defineActions(
    { exclusive: true },
    {
      endTwo: action(() => undefined, { expect: () => two.patch((timer) => ({ ...timer, ended: true })) }),
      startTwoWithNote: action<Date>(() => undefined, { expect: (endsAt) => [two.patch(() => ({ endsAt, ended: undefined })), note.patch(() => ({ text: "started" }))] }),
    },
  );
  /** A focus timer whose end chimes first and then ends it, so the chime starts at once and the end waits behind a press. */
  const two = defineKeptSource({
    name: "two",
    shape: { "endsAt?": "date", "ended?": "boolean" },
    initial: { endsAt: undefined, ended: undefined },
    due: ({ endsAt, ended }): DueWork | undefined => (endsAt === undefined || ended === true ? undefined : { at: endsAt, perform: () => [chimeTwo(), endTwo()] }),
  });

  it("does not let a run that starts at once decide for one that waits: the new start pressed ahead survives", async () => {
    const { running, recording, lines, loadNote } = mountHoldingNote(AFTER_END, [two], { two: RUNNING_UNTIL_END });
    const newEnd = plus(AFTER_END, minutes(25));
    running.perform(startTwoWithNote(newEnd));
    await flush();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["chimeTwo"]);
    await loadNote();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["chimeTwo", "startTwoWithNote"]);
    expect(running.read(two).value).toEqual({ endsAt: newEnd });
    expect(running.nextDue()).toEqual(newEnd);
    // The chime reached the world; the end did not, and the log accounts for both.
    expect(lines).toEqual([
      "two: what was due at 2026-11-02T18:05:00.000Z was performed late, at 2026-11-02T18:30:00.000Z",
      "two: what was due at 2026-11-02T18:05:00.000Z was not performed: a press changed what was due",
    ]);
    recording.runs[1]?.fail("the start failed");
    await flush();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["chimeTwo", "startTwoWithNote"]);
    expect(running.read(two).value).toEqual({ endsAt: END });
    expect(lines).toEqual([
      "two: what was due at 2026-11-02T18:05:00.000Z was performed late, at 2026-11-02T18:30:00.000Z",
      "two: what was due at 2026-11-02T18:05:00.000Z was not performed: a press changed what was due",
      "startTwoWithNote failed: the start failed",
    ]);
  });
});

describe("a run of the work that waits after the work's own earlier run ended it (§4)", () => {
  const { endThree, endThreeByWrite } = defineActions({
    endThree: action(() => undefined, { expect: () => three.patch(() => ({ at: undefined })) }),
    endThreeByWrite: action(async (_: undefined, { write }) => { await write(three, () => ({ at: undefined })); }),
  });
  const { noteThree } = defineActions({ noteThree: action(() => undefined, { expect: () => note.patch(() => ({ text: "three" })) }) });
  /** Work whose first run ends it, by its expected change or by a write, and whose second waits for `note` to load. */
  function threeWith(ending: "expected change" | "write") {
    return defineKeptSource({
      name: "three",
      shape: { "at?": "date" },
      initial: { at: undefined },
      due: ({ at: moment }): DueWork | undefined => (moment === undefined ? undefined : { at: moment, perform: () => [ending === "write" ? endThreeByWrite() : endThree(), noteThree()] }),
    });
  }
  let three = threeWith("expected change");

  it("starts: the work's own expected change does not count as a press changing what is due", async () => {
    three = threeWith("expected change");
    const { recording, loadNote } = mountHoldingNote(AFTER_END, [three], { three: { at: END.toISOString() } });
    await flush();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["endThree"]);
    await loadNote();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["endThree", "noteThree"]);
  });

  it("starts: the work's own run's write does not count as a press changing what is due", async () => {
    three = threeWith("write");
    const { running, recording, loadNote } = mountHoldingNote(AFTER_END, [three], { three: { at: END.toISOString() } });
    await flush();
    const run = recording.runs[0];
    await run?.request.run(undefined, { ...run.request.context, secrets: {} });
    expect(running.read(three).value).toEqual({});
    await loadNote();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["endThreeByWrite", "noteThree"]);
  });
});

describe("work that went stale behind a press, then became due again (§4 failures)", () => {
  it("is performed, late, when the press ahead fails and takes its change back: the moment was forgotten, since it was never performed", async () => {
    performedWith.length = 0;
    const { running, recording, lines, loadNote } = mountHoldingNote(AFTER_END, [focus], { focus: RUNNING_UNTIL_END });
    running.perform(startWithNote(plus(AFTER_END, minutes(25))));
    await flush();
    await loadNote();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["startWithNote"]);
    recording.runs[0]?.fail("the start failed");
    await flush();
    expect(recording.runs.map(({ request }) => [request.action, request.payload])).toEqual([
      ["startWithNote", plus(AFTER_END, minutes(25))],
      ["endFocus", { late: true }],
    ]);
    expect(lines).toEqual(["focus: what was due at 2026-11-02T18:05:00.000Z was not performed: a press changed what was due", "startWithNote failed: the start failed", "focus: what was due at 2026-11-02T18:05:00.000Z is waiting for an open run of its exclusive group", "focus: what was due at 2026-11-02T18:05:00.000Z was performed late, at 2026-11-02T18:30:00.000Z"]);
    recording.runs[1]?.work();
    await flush();
    expect(running.read(focus).value).toEqual({ endsAt: END, ended: true });
  });
});

describe("what the deck says of due work (§4 failures, §8 log lines)", () => {
  const STILL_DUE = (name: string) => `${name}: what was due at 2026-11-02T18:05:00.000Z is still due after it was performed; it is performed again when the deck next starts`;
  const LATE = (name: string) => `${name}: what was due at 2026-11-02T18:05:00.000Z was performed late, at 2026-11-02T18:30:00.000Z`;

  it("checks whether the work is still due as its runs are handed to the world, whether or not the runs have settled", async () => {
    const sticky = defineKeptSource({ name: "sticky", shape: { at: "date" }, initial: { at: END }, due: ({ at: moment }): DueWork => ({ at: moment, perform: () => leaveDue() }) });
    const recording = recordingWorld();
    const lines: string[] = [];
    mountDeck(readingDeck(sticky), { at: AFTER_END, world: recording.world, log: (line) => { lines.push(line); } });
    await flush();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["leaveDue"]);
    expect(lines).toEqual([LATE("sticky"), STILL_DUE("sticky")]);
  });

  it("logs work that starts no run at once: late, then still due when nothing changed the data", async () => {
    const quiet = defineKeptSource({ name: "quiet", shape: { at: "date" }, initial: { at: END }, due: ({ at: moment }): DueWork => ({ at: moment, perform: () => undefined }) });
    const recording = recordingWorld();
    const lines: string[] = [];
    mountDeck(readingDeck(quiet), { at: AFTER_END, world: recording.world, log: (line) => { lines.push(line); } });
    await flush();
    expect(recording.runs).toEqual([]);
    expect(lines).toEqual([LATE("quiet"), STILL_DUE("quiet")]);
  });

  it("logs work that leaves itself due while its run waits behind a press, once the run starts", async () => {
    const { touchSticky, leaveSticky } = defineActions(
      { exclusive: true },
      {
        touchSticky: action(() => undefined, { expect: () => [held.patch((data) => data), note.patch(() => ({ text: "touched" }))] }),
        leaveSticky: action(() => undefined),
      },
    );
    const held = defineKeptSource({ name: "held", shape: { at: "date" }, initial: { at: END }, due: ({ at: moment }): DueWork => ({ at: moment, perform: () => leaveSticky() }) });
    const { running, recording, lines, loadNote } = mountHoldingNote(AFTER_END, [held], { held: { at: END.toISOString() } });
    running.perform(touchSticky());
    await flush();
    expect(lines).toEqual([]);
    await loadNote();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["touchSticky"]);
    const wait = "held: what was due at 2026-11-02T18:05:00.000Z is waiting for an open run of its exclusive group";
    expect(lines).toEqual([wait]);
    recording.runs[0]?.work();
    await flush();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["touchSticky", "leaveSticky"]);
    expect(lines).toEqual([wait, LATE("held"), STILL_DUE("held")]);
  });

  it("logs work whose run a press supersedes in the world, and does not perform it again", async () => {
    const { running, recording, lines } = await mountWith(AFTER_END, RUNNING_UNTIL_END);
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["endFocus"]);
    // A start of the same timer, in endFocus's group: it supersedes the end
    // in the world, takes its change back, and leaves the end due again.
    running.perform(startFocus(END));
    await flush();
    expect(recording.runs[0]?.request.context.signal.aborted).toBe(true);
    for (const run of recording.runs) run.work();
    await flush();
    running.advanceTo(plus(AFTER_END, minutes(60)));
    await flush();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["endFocus", "startFocus"]);
    expect(lines).toEqual([LATE("focus"), "focus: what was due at 2026-11-02T18:05:00.000Z was not performed: endFocus was superseded by another run of its group."]);
  });

  it("performs none of the work's runs, and says nothing, once the deck stops while they wait for their saves", async () => {
    performedWith.length = 0;
    const recording = recordingWorld();
    recording.stored.set("focus", RUNNING_UNTIL_END);
    const slow = slowSaves(recording);
    const lines: string[] = [];
    const running = mountDeck(focusDeck(), { at: AFTER_END, world: slow.world, log: (line) => { lines.push(line); } });
    await flush();
    expect(performedWith).toEqual([AFTER_END]);
    running.stop();
    await slow.letThrough();
    expect(recording.runs).toEqual([]);
    expect(lines).toEqual([]);
  });

  it("does not log the late line when perform's effects threw, though a run ahead of the throw was performed", async () => {
    const boom = state({ initial: 0, on: { go: (): number => { throw new Error("handler exploded"); } } });
    const throwing = defineKeptSource({ name: "throwing", shape: { at: "date" }, initial: { at: END }, due: ({ at: moment }): DueWork => ({ at: moment, perform: () => [leaveDue(), boom.go()] }) });
    const recording = recordingWorld();
    const lines: string[] = [];
    mountDeck(readingDeck(throwing), { at: AFTER_END, world: recording.world, log: (line) => { lines.push(line); } });
    await flush();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["leaveDue"]);
    expect(lines).toEqual(["throwing: what was due at 2026-11-02T18:05:00.000Z was not performed: handler exploded"]);
  });

  describe("runs kept from the world while they wait for their saves", () => {
    const { first, pressFirst } = defineActions({ exclusive: true }, { first: action(() => undefined), pressFirst: action(() => undefined) });
    const { second, pressSecond } = defineActions({ exclusive: true }, { second: action(() => undefined), pressSecond: action(() => undefined) });
    const pair = defineKeptSource({ name: "pair", shape: { at: "date" }, initial: { at: END }, due: ({ at: moment }): DueWork => ({ at: moment, perform: () => [first(), second()] }) });

    function mountPair() {
      const recording = recordingWorld();
      recording.stored.set("pair", { at: END.toISOString() });
      const slow = slowSaves(recording);
      const lines: string[] = [];
      const running = mountDeck(readingDeck(pair), { at: AFTER_END, world: slow.world, log: (line) => { lines.push(line); } });
      return { running, recording, slow, lines };
    }

    it("gives the reason of the first run kept back, in the order the work started them", async () => {
      const { running, slow, lines } = mountPair();
      await flush();
      running.perform(pressSecond());
      running.perform(pressFirst());
      await slow.letThrough();
      expect(lines).toEqual(["pair: what was due at 2026-11-02T18:05:00.000Z was not performed: first was superseded by another run of its group."]);
    });

    it("says a run was kept back even when another run of the work reached the world", async () => {
      const { running, recording, slow, lines } = mountPair();
      await flush();
      running.perform(pressSecond());
      await slow.letThrough();
      expect(recording.runs.map(({ request }) => [request.action, request.context.signal.aborted])).toEqual([
        ["pressSecond", false],
        ["first", false],
      ]);
      expect(lines).toEqual([LATE("pair"), "pair: what was due at 2026-11-02T18:05:00.000Z was not performed: second was superseded by another run of its group."]);
    });
  });
});

describe("a walk that ends inside the moment's beat (§4 a jump of the clock)", () => {
  it("performs the work on time, given its own moment, and logs nothing", async () => {
    const { running, recording, lines } = await mountWith(BEFORE_END, RUNNING_UNTIL_END);
    running.advanceTo(plus(END, 50));
    await flush();
    expect(recording.runs.map(({ request }) => request.payload)).toEqual([{ late: false }]);
    expect(performedWith).toEqual([END]);
    expect(lines).toEqual([]);
  });
});

describe("what due gives that is not due work, each reason (§8 log lines)", () => {
  async function linesFor(name: string, given: unknown): Promise<string[]> {
    const odd = defineKeptSource({ name, shape: { n: "integer" }, initial: { n: 0 }, due: () => given as DueWork });
    const lines: string[] = [];
    const recording = recordingWorld();
    const running = mountDeck(readingDeck(odd), { at: AFTER_END, world: recording.world, log: (line) => { lines.push(line); } });
    await flush();
    expect(running.nextDue()).toBeUndefined();
    expect(recording.runs).toEqual([]);
    return lines;
  }

  it("names null", async () => {
    expect(await linesFor("nullish", null)).toEqual(["nullish: what is due could not be worked out: it gave null, not due work or undefined"]);
  });

  it("names the type of a primitive", async () => {
    expect(await linesFor("five", 5)).toEqual(["five: what is due could not be worked out: it gave number, not due work or undefined"]);
  });

  it("names a perform that is not a function", async () => {
    expect(await linesFor("noPerform", { at: END, perform: 5 })).toEqual(["noPerform: what is due could not be worked out: its perform is not a function"]);
  });
});

describe("which moments the deck remembers (§4 failures)", () => {
  it("says so when work falls due again at a moment it already performed and ended, before the clock moves", async () => {
    const { running, recording, lines } = await mountWith(AFTER_END, RUNNING_UNTIL_END);
    recording.runs[0]?.work();
    await flush();
    running.perform(startFocus(END));
    await flush();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["endFocus", "startFocus"]);
    expect(lines).toEqual([
      "focus: what was due at 2026-11-02T18:05:00.000Z was performed late, at 2026-11-02T18:30:00.000Z",
      "focus: what is due at 2026-11-02T18:05:00.000Z was performed already; it is performed again when the deck next starts",
    ]);
    running.advanceTo(plus(AFTER_END, minutes(60)));
    await flush();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["endFocus", "startFocus"]);
    expect(lines).toHaveLength(2);
  });

  it("remembers a completed moment after the clock moves, so restoring its data does not repeat it", async () => {
    const { running, recording } = await mountWith(AFTER_END, RUNNING_UNTIL_END);
    recording.runs[0]?.work();
    await flush();
    running.advanceTo(plus(AFTER_END, minutes(1)));
    await flush();
    running.perform(startFocus(END));
    await flush();
    expect(recording.runs.map(({ request }) => [request.action, request.payload])).toEqual([
      ["endFocus", { late: true }],
      ["startFocus", END],
    ]);
  });

  it("keeps a moment whose run is still in the world when the clock moves, so a failure there is not tried again until the next start", async () => {
    const { running, recording, actions } = await mountWith(AFTER_END, RUNNING_UNTIL_END);
    running.advanceTo(plus(AFTER_END, minutes(1)));
    await flush();
    recording.runs[0]?.fail("the Shortcut failed");
    await flush();
    running.advanceTo(plus(AFTER_END, minutes(60)));
    await flush();
    expect(actions()).toEqual(["endFocus"]);
  });
});
