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

import { action, defineActions, defineKeptSource, exact, key, mountDeck, page, showPage, defineDeck, STREAM_DECK_PLUS_XL, at, type DueWork, type View } from "../../src/index.js";
import { flush, label, oneKey, onePage, recordingWorld, tap, type RecordingWorld } from "./helpers.js";

/** Times in UTC, so no expected value depends on the machine's time zone. */
const END = new Date("2026-11-02T18:05:00.000Z");
const BEFORE_END = new Date("2026-11-02T17:50:00.000Z");
const AFTER_END = new Date("2026-11-02T18:30:00.000Z");
const minutes = (n: number): number => n * 60_000;
const plus = (moment: Date, ms: number): Date => new Date(moment.getTime() + ms);

/** What each `perform` of the focus timer's end was given, in order. */
const performedWith: Date[] = [];

const { endFocus, startFocus, pauseFocus, leaveDue } = defineActions(
  { exclusive: true },
  {
    /** The end: its expected change sets `ended`, so it is no longer due. */
    endFocus: action<{ readonly late: boolean }>(() => undefined, { expect: () => focus.patch((timer) => ({ ...timer, ended: true })) }),
    startFocus: action<Date>(() => undefined, { expect: (endsAt) => focus.patch(() => ({ endsAt, pausedLeftMs: undefined, ended: undefined })) }),
    pauseFocus: action<number>(() => undefined, { expect: (left) => focus.patch(() => ({ endsAt: undefined, pausedLeftMs: left, ended: undefined })) }),
    /** An end that changes nothing kept, a mistake in a deck: the work is still due after it. */
    leaveDue: action(() => undefined),
  },
);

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

  it("still resolves an after on the way at its own moment", async () => {
    const seen: Date[] = [];
    const { waitThenLook } = defineActions({
      waitThenLook: action(async (_: undefined, { after }) => {
        await after(minutes(5));
        seen.push(new Date(0));
      }),
    });
    const { running, recording } = await mountWith(BEFORE_END, RUNNING_UNTIL_END);
    running.perform(waitThenLook());
    await flush();
    const run = recording.runs[0];
    const waiting = run?.request.run(undefined, { ...run.request.context, secrets: {} });
    running.advanceTo(AFTER_END);
    await waiting;
    await flush();
    expect(seen).toHaveLength(1);
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["waitThenLook", "endFocus"]);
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
    expect(lines).toContain("focus: could not be kept: another build of the deck holds its kept data now");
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
