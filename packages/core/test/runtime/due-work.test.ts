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

import { action, defineActions, defineKeptSource, exact, key, mountDeck, page, showPage, defineDeck, STREAM_DECK_PLUS_XL, at, type DueWork, type KeptSource, type View, type World } from "../../src/index.js";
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
    const { running, actions } = await mountWith(new Date("2026-11-02T17:40:00.000Z"), undefined);
    tap(running, 0, 0);
    await flush();
    expect(running.nextDue()).toEqual(END);
    running.advanceTo(plus(END, -1));
    await flush();
    expect(actions()).toEqual(["startFocus"]);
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
    const { running, actions } = await mountWith(BEFORE_END, RUNNING_UNTIL_END);
    const later = plus(END, minutes(10));
    running.perform(startFocus(later));
    await flush();
    expect(running.nextDue()).toEqual(later);
    running.advanceTo(END);
    await flush();
    expect(actions()).toEqual(["startFocus"]);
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
    // The end, in waitThenLook's exclusive group, supersedes it at the walk's
    // end; the wait had already resolved at its own moment on the way.
    expect(waits).toEqual(["resolved"]);
    expect(recording.runs[0]?.request.context.signal.aborted).toBe(true);
    expect(performedWith).toEqual([AFTER_END]);
    expect(recording.runs.map(({ request }) => [request.action, request.payload])).toEqual([
      ["waitThenLook", minutes(20)],
      ["endFocus", { late: true }],
    ]);
  });
});

describe("failures (§4)", () => {
  it("performs a moment at most once while the deck runs: a failed run's take-back leaves it due, and it waits for the next start", async () => {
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
    // Its run might still end the work by writing, so nothing is said while it is open.
    expect(lines).toEqual([]);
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
    expect(performs).toBe(2);
    expect(recording.runs.map(({ request }) => request.payload)).toEqual([T1, T0]);
    for (const run of recording.runs) run.work();
    await flush();
    running.advanceTo(plus(AFTER_END, minutes(60)));
    await flush();
    expect(performs).toBe(2);
    expect(running.nextDue()).toBeUndefined();
    expect(lines).toEqual([
      "bouncing: what was due at 2026-11-02T18:00:00.000Z was performed late, at 2026-11-02T18:30:00.000Z",
      "bouncing: what was due at 2026-11-02T18:10:00.000Z was performed late, at 2026-11-02T18:30:00.000Z",
      "bouncing: what was due at 2026-11-02T18:00:00.000Z is still due after it was performed; it is performed again when the deck next starts",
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
    const running = mountDeck(readingDeck(ticking), { at: plus(T0, minutes(25)), world: recording.world, log: () => undefined });
    await flush();
    expect(recording.runs.map(({ request }) => request.payload)).toEqual([T1, plus(T0, minutes(20)), plus(T0, minutes(30))]);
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
    expect(lines).toEqual([]);
    expect(performedWith).toEqual([AFTER_END]);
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
    for (const run of recording.runs) run.work();
    await flush();
    expect(running.read(focus).value).toEqual({ endsAt: END, ended: true });
    expect(lines).toEqual(["focus: what was due at 2026-11-02T18:05:00.000Z was performed late, at 2026-11-02T18:30:00.000Z"]);
  });
});

describe("work that ends through a run's write (§4)", () => {
  const { clearByWrite } = defineActions({
    clearByWrite: action(async (_: undefined, { write }) => { await write(byWrite, () => ({ at: undefined })); }),
  });
  const byWrite = defineKeptSource({
    name: "byWrite",
    shape: { "at?": "date" },
    initial: { at: undefined },
    due: ({ at: moment }): DueWork | undefined => (moment === undefined ? undefined : { at: moment, perform: () => clearByWrite() }),
  });

  it("is not said to be still due once its run has written it to an end", async () => {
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
    expect(lines).toEqual(["byWrite: what was due at 2026-11-02T18:05:00.000Z was performed late, at 2026-11-02T18:30:00.000Z"]);
  });

  it("is not performed by a deck that cannot keep its kept data, as an old build during a push cannot", async () => {
    const recording = recordingWorld();
    recording.stored.set("byWrite", { at: END.toISOString() });
    recording.failing.save = "another build of the deck holds its kept data now";
    const lines: string[] = [];
    mountDeck(readingDeck(byWrite), { at: AFTER_END, world: recording.world, log: (line) => { lines.push(line); } });
    await flush();
    expect(recording.runs).toEqual([]);
    expect(lines).toContain("byWrite: what was due at 2026-11-02T18:05:00.000Z was not performed: byWrite could not be kept: another build of the deck holds its kept data now");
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
