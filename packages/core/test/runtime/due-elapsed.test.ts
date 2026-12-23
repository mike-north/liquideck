/**
 * Elapsed moments behind an open piece: what a piece's settlement does with
 * the next moment it derives. The piece's begin time divides the work: a
 * moment already due when the piece began was its plan's to select; a moment
 * that elapsed while it was open is admitted late, at most once in a row.
 * Every step moves the mounted clock explicitly; nothing waits on wall time.
 *
 * @see ../../../../docs/research/due-work.md (§4 "A moment that elapses behind an open piece", §6 "C3 cases")
 */
import { describe, expect, it } from "vitest";
import { action, defineActions, defineDeck, defineKeptSource, mountDeck, page, reaction, showPage, STREAM_DECK_PLUS_XL, type DataOf, type DueWork, type KeptSource, type MountedDeck, type RunContext, type World } from "../../src/index.js";
import { MONDAY, contextOf, later, recordingWorld, runOf, type RecordingWorld } from "./helpers.js";
import { heldDueHolds } from "../../src/runtime.js";

/** Deliver deferred outcomes using microtasks only; the mounted clock owns all timing. */
async function deliver(): Promise<void> { for (let turn = 0; turn < 40; turn += 1) await Promise.resolve(); }
/** Seconds after `MONDAY`; in the reminder cases +1 s stands for 18:30, +2 s for 18:31 and so on. */
const s = (seconds: number): Date => later(seconds * 1000);
/** The scheduled ISO moment a due line names. */
const iso = (moment: Date): string => moment.toISOString();

/** The items one reminders record can hold; `z` is an earlier item an ordinary press adds. */
type Item = "a" | "b" | "c" | "z";
const ITEMS: readonly Item[] = ["a", "b", "c", "z"];
/** What one reminders record holds. */
const REMINDERS = { "a?": "date", "b?": "date", "c?": "date", "z?": "date", note: "integer" } as const;
type Reminders = DataOf<typeof REMINDERS>;
/** The record without one item: how a reminder is consumed, by `expect` or by its body's own write. */
const without = (data: Reminders, id: Item): Reminders => ({ ...data, ...{ [id]: undefined } });
/** Present items, earliest first. */
const present = (data: Reminders): readonly (readonly [Item, Date])[] => ITEMS.flatMap(id => { const moment = data[id]; return moment === undefined ? [] : [[id, moment] as const]; }).sort((one, other) => one[1].getTime() - other[1].getTime());

/** How the reminders fixture consumes and selects its items. */
interface ReminderOptions {
  /** `expect` consumes an item when its action is admitted; `body` leaves it for the test to write through the run's context. */
  readonly consume?: "expect" | "body";
  /** Leave skipped items in the record while selecting later moments in this mount. */
  readonly passSkipped?: boolean;
  /** Observe when the deck asks this fixture to describe its current moment. */
  readonly onDescribe?: () => void;
  /** Select one `remind` per item reached at `now`, rather than only the earliest. */
  readonly sweep?: boolean;
  /** Put `remind`, `press` and `touch` in one exclusive group. */
  readonly exclusive?: boolean;
}

/**
 * One source of independent reminders whose `due` returns the earliest item
 * still present. `press` and `touch` share `remind`'s group; `touch` expects
 * a change of the record's `note`. `edit` and `addZ` are ordinary presses in
 * their own group.
 */
function reminders(times: Partial<Record<Item, Date>>, options: ReminderOptions = {}) {
  const consume = options.consume ?? "expect";
  const source: KeptSource<Reminders> = defineKeptSource({ name: "reminders", shape: REMINDERS, initial: { a: times.a, b: times.b, c: times.c, z: times.z, note: 0 },
    due: (data, wasSkipped): DueWork | undefined => {
      options.onDescribe?.();
      const presentItems = present(data);
      const items = options.passSkipped === true ? presentItems.filter(([, at]) => wasSkipped?.(at) !== true) : presentItems;
      const first = items[0];
      if (first === undefined) return undefined;
      return { at: first[1], perform: now => options.sweep === true ? items.filter(([, moment]) => moment.getTime() <= now.getTime()).map(([id]) => remind(id)) : remind(first[0]) };
    } });
  const { remind, press, touch } = defineActions({ exclusive: options.exclusive ?? false }, {
    remind: action<Item>(() => undefined, consume === "expect" ? { expect: id => source.patch(data => without(data, id)) } : {}),
    press: action(() => undefined),
    touch: action(() => undefined, { expect: () => source.patch(data => ({ ...data, note: data.note + 1 })) }),
  });
  const { edit, addZ } = defineActions({ edit: action(() => undefined), addZ: action(() => undefined, { expect: () => source.patch(data => ({ ...data, z: s(0.5) })) }) });
  return { source, remind, press, touch, edit, addZ };
}

/** A deck whose only obligation sources are those given; no control reads them. */
const deckOf = (sources: readonly KeptSource<unknown>[]) => defineDeck({ device: STREAM_DECK_PLUS_XL, dueSources: sources, pages: [page("home", [])] });

/** One mounted deck with its recording world and log. */
interface Mounted { readonly running: MountedDeck; readonly recording: RecordingWorld; readonly logs: string[] }
function mount(sources: readonly KeptSource<unknown>[], moment: Date, recording: RecordingWorld = recordingWorld(), world: World = recording.world): Mounted {
  const logs: string[] = [];
  const running = mountDeck(deckOf(sources), {  at: moment, world, log: line => { logs.push(line); } });
  return { running, recording, logs };
}

/** Each remind run's payload, in dispatch order. */
const reminded = (recording: RecordingWorld): readonly unknown[] => recording.runs.filter(run => run.request.action === "remind").map(run => run.request.payload);

const SKIP_BEGAN = "it was already due when the work before it began";
const SKIP_CATCHING_UP = "it elapsed while the work before it was catching up";
/** A line naming the late admission of an item's moment. */
const beganLate = (moment: Date, now: Date): string => `reminders: what was due at ${iso(moment)}: remind began late, at ${iso(now)}`;
const skipped = (moment: Date, why: string): string => `reminders: what was due at ${iso(moment)} was not performed: ${why}`;

describe("reminder lists after a skip", () => {
  it("runs a later reminder on time after a skip behind a catching-up piece", async () => {
    // C's stored time is off the beat. Selection must recognize the same
    // moment that the runtime skipped at +4 s.
    const r = reminders({ a: s(1), b: s(2), c: s(3.99), z: s(6) }, { passSkipped: true });
    const { running, recording, logs } = mount([r.source], MONDAY);
    await deliver();
    running.advanceTo(s(1));
    running.advanceTo(s(3));
    runOf(recording, "remind", "a").work();
    await deliver();
    expect(reminded(recording)).toEqual(["a", "b"]);

    running.advanceTo(s(5));
    runOf(recording, "remind", "b").work();
    await deliver();
    expect(logs).toContain(skipped(s(4), SKIP_CATCHING_UP));
    expect(running.read(r.source).value?.c).toEqual(s(3.99));
    expect(running.nextDue()).toEqual(s(6));
    running.advanceTo(s(6));
    expect(reminded(recording)).toEqual(["a", "b", "z"]);
    running.stop();
  });

  it("leaves a list quiet when due keeps describing the skipped moment", async () => {
    const r = reminders({ a: s(1), b: s(2), c: s(4) });
    const { running, recording, logs } = mount([r.source], s(3));
    await deliver();
    runOf(recording, "remind", "a").work();
    await deliver();
    running.advanceTo(s(5));
    expect(reminded(recording)).toEqual(["a"]);
    expect(logs.filter(line => line.includes(iso(s(2))))).toEqual([skipped(s(2), SKIP_BEGAN)]);
    expect(running.read(r.source).value).toEqual({ b: s(2), c: s(4), note: 0 });
    running.stop();
  });

  it("judges consecutive skipped moments by the same preceding piece", async () => {
    const r = reminders({ a: s(1), b: s(2), c: s(3), z: s(5) }, { passSkipped: true });
    const { running, recording, logs } = mount([r.source], s(4));
    await deliver();
    runOf(recording, "remind", "a").work();
    await deliver();
    expect(logs.filter(line => line.includes("was not performed"))).toEqual([skipped(s(2), SKIP_BEGAN), skipped(s(3), SKIP_BEGAN)]);
    expect(running.read(r.source).value).toEqual({ b: s(2), c: s(3), z: s(5), note: 0 });
    running.advanceTo(s(5));
    expect(reminded(recording)).toEqual(["a", "z"]);
    running.stop();
  });

  it.each(["stop", "retire"] as const)("does not select or log another skip after the logger calls %s", async boundary => {
    const firstSkip = skipped(s(2), SKIP_BEGAN);
    const logs: string[] = [];
    let ended = false;
    let descriptionsAfterBoundary = 0;
    const r = reminders({ a: s(1), b: s(2), c: s(3), z: s(5) }, {
      passSkipped: true,
      onDescribe() { if (ended) descriptionsAfterBoundary += 1; },
    });
    const recording = recordingWorld();
    const running = mountDeck(deckOf([r.source]), { at: s(4), world: recording.world, log: line => {
      logs.push(line);
      if (line !== firstSkip) return;
      if (boundary === "stop") running.stop();
      else running.handover.retire();
      ended = true;
    } });
    try {
      await deliver();
      runOf(recording, "remind", "a").work();
      await deliver();
      expect.soft(logs.filter(line => line.includes("was not performed"))).toEqual([firstSkip]);
      expect(descriptionsAfterBoundary).toBe(0);
      expect(reminded(recording)).toEqual(["a"]);
    } finally { running.stop(); }
  });

  it("reconciles a skip logger's edit after judging the original candidates", async () => {
    const firstSkip = skipped(s(2), SKIP_BEGAN);
    const logs: string[] = [];
    const r = reminders({ a: s(1), b: s(2), c: s(3) }, { passSkipped: true });
    const recording = recordingWorld();
    const running = mountDeck(deckOf([r.source]), { at: s(4), world: recording.world, log: line => {
      logs.push(line);
      if (line === firstSkip) running.perform(r.addZ());
    } });
    try {
      await deliver();
      runOf(recording, "remind", "a").work();
      await deliver();

      // B and C belong to A's settlement. Z belongs to the edit and waits for it.
      expect(recording.runs.map(({ request }) => request.action)).toEqual(["remind", "addZ"]);
      expect.soft(logs.filter(line => line.includes(SKIP_BEGAN))).toEqual([firstSkip, skipped(s(3), SKIP_BEGAN)]);
      runOf(recording, "addZ").work();
      await deliver();
      expect(reminded(recording)).toEqual(["a", "z"]);
    } finally { running.stop(); }
  });

  it("can run a stored skipped moment on a new mount of the same source", async () => {
    const r = reminders({ a: s(1), b: s(2), c: s(4) }, { passSkipped: true });
    const first = mount([r.source], s(3));
    await deliver();
    runOf(first.recording, "remind", "a").work();
    await deliver();
    expect(first.logs).toContain(skipped(s(2), SKIP_BEGAN));
    first.running.advanceTo(s(4));
    expect(reminded(first.recording)).toEqual(["a", "c"]);
    runOf(first.recording, "remind", "c").work();
    await deliver();
    first.running.stop();

    const second = mount([r.source], s(5), first.recording);
    await deliver();
    expect(reminded(second.recording)).toEqual(["a", "c", "b"]);
    expect(second.logs).toContain(beganLate(s(2), s(5)));
    second.running.stop();
  });

  it("does not bypass a previously performed moment restored by a later run", async () => {
    const r = reminders({ a: s(1), c: s(3), z: s(4) }, { consume: "body", passSkipped: true });
    const { running, recording } = mount([r.source], MONDAY);
    await deliver();
    running.advanceTo(s(1));
    await contextOf(recording, "remind", "a").write(r.source, data => without(data, "a"));
    runOf(recording, "remind", "a").work();
    await deliver();

    running.advanceTo(s(3));
    await contextOf(recording, "remind", "c").write(r.source, data => ({ ...data, a: s(1), c: undefined }));
    runOf(recording, "remind", "c").work();
    await deliver();
    running.advanceTo(s(4));
    expect(reminded(recording)).toEqual(["a", "c"]);
    running.stop();
  });
});

describe.each(Array.from({ length: 20 }, (_, index) => index + 1))("elapsed moments repetition %i", () => {
  it.each(["expect", "body"] as const)("B elapses while A is open and runs late once (consumed by %s)", async consume => {
    const r = reminders({ a: s(1), b: s(2) }, { consume }); const { running, recording, logs } = mount([r.source], MONDAY); await deliver();
    running.advanceTo(s(1)); expect(reminded(recording)).toEqual(["a"]);
    running.advanceTo(s(3));
    if (consume === "body") await contextOf(recording, "remind", "a").write(r.source, data => without(data, "a"));
    runOf(recording, "remind", "a").work(); await deliver();
    expect(reminded(recording)).toEqual(["a", "b"]);
    expect(logs).toContain(beganLate(s(2), s(3)));
    expect(contextOf(recording, "remind", "b").now).toEqual(s(3));
    expect(logs.some(line => line.includes("was not performed"))).toBe(false);
    running.advanceTo(s(4)); expect(reminded(recording)).toEqual(["a", "b"]); running.stop();
  });

  it("a mount after both times with an earliest-only plan skips B, and a later mount performs it", async () => {
    const r = reminders({ a: s(1), b: s(2) }); const first = mount([r.source], s(3)); await deliver();
    expect(reminded(first.recording)).toEqual(["a"]);
    expect(first.logs).toContain(beganLate(s(1), s(3)));
    runOf(first.recording, "remind", "a").work(); await deliver();
    expect(first.logs.filter(line => line === skipped(s(2), SKIP_BEGAN))).toHaveLength(1);
    first.running.advanceTo(s(3.5)); expect(reminded(first.recording)).toEqual(["a"]);
    expect(first.logs.filter(line => line.includes(iso(s(2))))).toHaveLength(1); first.running.stop();
    const second = mount([r.source], s(4), first.recording); await deliver();
    expect(reminded(first.recording)).toEqual(["a", "b"]); second.running.stop();
  });

  it.each([false, true])("a mount after both times with a sweeping plan performs both in one piece (exclusive: %s)", async exclusive => {
    const r = reminders({ a: s(1), b: s(2) }, { sweep: true, exclusive }); const { running, recording, logs } = mount([r.source], s(3)); await deliver();
    expect(reminded(recording)).toEqual(["a", "b"]);
    expect(runOf(recording, "remind", "a").request.context.signal.aborted).toBe(exclusive);
    if (exclusive) expect(logs).toContain(`reminders: what was due at ${iso(s(1))}: remind was superseded by remind in the same set`);
    for (const run of recording.runs) run.work(); await deliver();
    // An exclusive group's supersession takes the earlier item's consumption back.
    expect(running.read(r.source).value).toEqual({ note: 0, ...(exclusive ? { a: s(1) } : {}) });
    expect(logs.some(line => line.includes("was not performed"))).toBe(false); running.stop();
  });

  it("a chain of late reminders: C elapses behind late B (control: B works at once)", async () => {
    const r = reminders({ a: s(1), b: s(2), c: s(4) }); const { running, recording, logs } = mount([r.source], MONDAY); await deliver();
    running.advanceTo(s(1)); running.advanceTo(s(3)); runOf(recording, "remind", "a").work(); await deliver();
    expect(reminded(recording)).toEqual(["a", "b"]); expect(logs).toContain(beganLate(s(2), s(3)));
    running.advanceTo(s(5)); runOf(recording, "remind", "b").work(); await deliver();
    expect(logs.filter(line => line === skipped(s(4), SKIP_CATCHING_UP))).toHaveLength(1);
    running.advanceTo(s(9)); expect(reminded(recording)).toEqual(["a", "b"]);
    expect(logs.filter(line => line.includes(iso(s(4))))).toHaveLength(1); running.stop();
    const restarted = mount([r.source], s(6), recording); await deliver(); expect(reminded(recording)).toEqual(["a", "b", "c"]); restarted.running.stop();
    const control = reminders({ a: s(1), b: s(2), c: s(4) }); const on = mount([control.source], MONDAY); await deliver();
    on.running.advanceTo(s(1)); on.running.advanceTo(s(3)); runOf(on.recording, "remind", "a").work(); await deliver();
    runOf(on.recording, "remind", "b").work(); await deliver(); expect(on.running.nextDue()).toEqual(s(4));
    on.running.advanceTo(s(4)); expect(reminded(on.recording)).toEqual(["a", "b", "c"]);
    expect(on.logs.some(line => line.includes(`${iso(s(4))}: remind began late`))).toBe(false); on.running.stop();
  });

  it.each([false, true])("same-piece supersession leaves settlement to its open run (same set: %s)", async sameSet => {
    const source: KeptSource<Reminders> = defineKeptSource({ name: "reminders", shape: REMINDERS, initial: { a: s(1), b: s(2), c: s(4), z: undefined, note: 0 },
      due: data => {
        const first = present(data)[0];
        return first === undefined ? undefined : { at: first[1], perform: () => first[0] === "a" && sameSet ? [prepare(), remind(first[0])] : remind(first[0]) };
      } });
    const { prepare, remind } = defineActions({ exclusive: true }, {
      prepare: action(() => undefined),
      remind: action<Item>(() => undefined, { expect: id => source.patch(data => without(data, id)) }),
    });
    const { running, recording, logs } = mount([source], MONDAY); await deliver();
    running.advanceTo(s(1));
    if (sameSet) { expect(contextOf(recording, "prepare").signal.aborted).toBe(true); runOf(recording, "prepare").fail("aborted"); await deliver(); }
    // B elapses while A is open, so B is catching up when it runs.
    running.advanceTo(s(3)); runOf(recording, "remind", "a").work(); await deliver();
    expect(reminded(recording)).toEqual(["a", "b"]);
    // C elapses while catching-up B is open and must be skipped.
    running.advanceTo(s(5)); runOf(recording, "remind", "b").work(); await deliver();
    expect(reminded(recording)).toEqual(["a", "b"]);
    expect(logs.filter(line => line === skipped(s(4), SKIP_CATCHING_UP))).toHaveLength(1);
    running.stop();
  });

  it.each([false, true])("a third reminder already due when late B begins (sweep: %s)", async sweep => {
    const r = reminders({ a: s(1), b: s(2), c: s(2.5) }, { sweep }); const { running, recording, logs } = mount([r.source], MONDAY); await deliver();
    running.advanceTo(s(1)); running.advanceTo(s(3)); runOf(recording, "remind", "a").work(); await deliver();
    expect(reminded(recording)).toEqual(sweep ? ["a", "b", "c"] : ["a", "b"]);
    for (const run of recording.runs) run.work(); await deliver();
    if (sweep) expect(logs.some(line => line.includes("was not performed"))).toBe(false);
    else expect(logs.filter(line => line === skipped(s(2.5), SKIP_BEGAN))).toHaveLength(1);
    running.advanceTo(s(9)); expect(reminded(recording)).toEqual(sweep ? ["a", "b", "c"] : ["a", "b"]); running.stop();
  });

  /** A 15-minute tick due at `t0`; its next moment is derived from its old time, or from the run's `now` when `fromNow`. */
  const MINUTE = 60_000; const t0 = later(15 * MINUTE); const after = (minutes: number): Date => new Date(t0.getTime() + minutes * MINUTE);
  const ticking = (fromNow: boolean) => {
    const tick: KeptSource<{ readonly at: Date }> = defineKeptSource({ name: "tick", shape: { at: "date" }, initial: { at: t0 }, due: (data): DueWork => ({ at: data.at, perform: now => step(now) }) });
    const { step, busy } = defineActions({ exclusive: true }, {
      step: action<Date>(() => undefined, { expect: now => tick.patch(data => ({ at: new Date((fromNow ? now.getTime() : data.at.getTime()) + 15 * MINUTE) })) }),
      busy: action(() => undefined),
    });
    return { tick, step, busy };
  };
  /** Work every open step at once, as a body that takes no time. */
  const workSteps = async (recording: RecordingWorld): Promise<void> => { for (let turn = 0; turn < 12; turn += 1) { for (const each of recording.runs) if (each.request.action === "step") each.work(); await deliver(); } };
  const steps = (recording: RecordingWorld): number => recording.runs.filter(each => each.request.action === "step").length;

  it("old-time recurrence cannot replay after a mount; deriving from the run's now stays live", async () => {
    const old = ticking(false); const { running, recording, logs } = mount([old.tick], after(20)); await deliver();
    expect(steps(recording)).toBe(1); await workSteps(recording);
    // The piece began at the mount, +20 min, and its old-time next moment +15 min was already due then.
    expect(logs.filter(line => line === `tick: what was due at ${iso(after(15))} was not performed: ${SKIP_BEGAN}`)).toHaveLength(1);
    running.advanceTo(after(60)); expect(steps(recording)).toBe(1); running.stop();
    const restarted = mount([old.tick], after(21), recording); await deliver(); expect(steps(recording)).toBe(2); restarted.running.stop();
    const live = ticking(true); const control = mount([live.tick], after(20)); await deliver(); await workSteps(control.recording);
    expect(control.running.nextDue()).toEqual(after(35));
    control.running.advanceTo(after(35)); expect(steps(control.recording)).toBe(2); control.running.stop();
  });

  // A hold of at most one beat decides as no hold; a longer one runs at most
  // one missed beat, the held step aside, and skips the rest for the mount.
  it.each([0, 20, 60, 120])("an old-time recurrence held %i minutes behind its busy group runs at most one missed beat", async held => {
    const old = ticking(false); const { running, recording, logs } = mount([old.tick], MONDAY); await deliver();
    if (held > 0) running.perform(old.busy());
    running.advanceTo(t0); running.advanceTo(after(held));
    if (held > 0) { runOf(recording, "busy").work(); await deliver(); }
    await workSteps(recording);
    if (held === 0) { expect(steps(recording)).toBe(1); running.advanceTo(after(15)); await workSteps(recording); }
    // The held step and the beat at +15 min.
    expect(steps(recording)).toBe(2);
    expect(logs.some(line => line.includes(iso(t0)) && line.includes("was not performed"))).toBe(false);
    if (held <= 20) {
      // As with no hold, the next beat is on time.
      expect(running.nextDue()).toEqual(after(30));
      running.advanceTo(after(30)); await workSteps(recording); expect(steps(recording)).toBe(3);
    } else {
      expect(logs.filter(line => line === `tick: what was due at ${iso(after(30))} was not performed: ${SKIP_CATCHING_UP}`)).toHaveLength(1);
      running.advanceTo(after(held + 60)); await workSteps(recording); expect(steps(recording)).toBe(2);
      // The record keeps the skipped beat, so a later mount runs it once.
      running.stop(); const restarted = mount([old.tick], after(held + 61), recording); await deliver(); expect(steps(recording)).toBe(3); restarted.running.stop();
    }
    running.stop();
  });
});

/** A one-second tick whose next moment derives from the run's `now`. */
function secondTick() {
  const tick: KeptSource<{ readonly at: Date }> = defineKeptSource({ name: "tick", shape: { at: "date" }, initial: { at: s(1) }, due: (data): DueWork => ({ at: data.at, perform: now => step(now) }) });
  const { step } = defineActions({ step: action<Date>(() => undefined, { expect: now => tick.patch(() => ({ at: new Date(now.getTime() + 1000) })) }) });
  return tick;
}
const tickLate = (moment: Date, now: Date): string => `tick: what was due at ${iso(moment)}: step began late, at ${iso(now)}`;

describe.each(Array.from({ length: 20 }, (_, index) => index + 1))("long bodies repetition %i", () => {
  it("a body outlasting its period once gets one late tick", async () => {
    const tick = secondTick(); const { running, recording, logs } = mount([tick], MONDAY); await deliver();
    running.advanceTo(s(1)); running.advanceTo(s(5)); recording.runs[0]?.work(); await deliver();
    expect(recording.runs).toHaveLength(2); expect(logs).toContain(tickLate(s(2), s(5)));
    recording.runs[1]?.work(); await deliver();
    expect(recording.runs).toHaveLength(2); expect(running.nextDue()).toEqual(s(6));
    expect(logs.some(line => line.includes("was not performed"))).toBe(false); running.stop();
  });

  it("a body that always outlasts its period stops after one catching-up tick; a restart allows one more", async () => {
    const tick = secondTick(); const { running, recording, logs } = mount([tick], MONDAY); await deliver();
    running.advanceTo(s(1)); running.advanceTo(s(5)); recording.runs.at(-1)?.work(); await deliver();
    expect(recording.runs).toHaveLength(2); expect(logs).toContain(tickLate(s(2), s(5)));
    running.advanceTo(s(9)); recording.runs.at(-1)?.work(); await deliver();
    expect(logs.filter(line => line === `tick: what was due at ${iso(s(6))} was not performed: ${SKIP_CATCHING_UP}`)).toHaveLength(1);
    const settled = logs.length;
    running.advanceTo(s(30)); expect(recording.runs).toHaveLength(2); expect(logs).toHaveLength(settled); running.stop();
    const again = mount([tick], s(31), recording); await deliver(); expect(recording.runs).toHaveLength(3);
    again.running.advanceTo(s(35)); recording.runs.at(-1)?.work(); await deliver();
    expect(recording.runs).toHaveLength(4); expect(again.logs).toContain(tickLate(s(32), s(35)));
    again.running.advanceTo(s(39)); recording.runs.at(-1)?.work(); await deliver();
    expect(again.logs.filter(line => line === `tick: what was due at ${iso(s(36))} was not performed: ${SKIP_CATCHING_UP}`)).toHaveLength(1);
    again.running.advanceTo(s(60)); expect(recording.runs).toHaveLength(4); again.running.stop();
  });
});

describe.each(Array.from({ length: 20 }, (_, index) => index + 1))("touched sources repetition %i", () => {
  it.each(["open across A's settlement", "settled before A's settlement"] as const)("an unrelated touch while B elapses behind A does not change the rule (edit %s)", async timing => {
    const r = reminders({ a: s(1), b: s(2) }); const { running, recording, logs } = mount([r.source], MONDAY); await deliver();
    running.advanceTo(s(1)); running.advanceTo(s(2)); running.perform(r.edit());
    await contextOf(recording, "edit").write(r.source, data => ({ ...data, note: 1 }));
    if (timing === "settled before A's settlement") { runOf(recording, "edit").work(); await deliver(); }
    running.advanceTo(s(3)); runOf(recording, "remind", "a").work(); await deliver();
    if (timing === "open across A's settlement") { runOf(recording, "edit").work(); await deliver(); }
    expect(reminded(recording)).toEqual(["a", "b"]);
    expect(logs).toContain(beganLate(s(2), s(3)));
    expect(logs.some(line => line.includes("was not performed"))).toBe(false); running.stop();
  });

  it("an unrelated touch across A's settlement after a mount past both times still skips B", async () => {
    const r = reminders({ a: s(1), b: s(2) }); const { running, recording, logs } = mount([r.source], s(3)); await deliver();
    running.perform(r.edit()); await contextOf(recording, "edit").write(r.source, data => ({ ...data, note: 1 }));
    runOf(recording, "remind", "a").work(); await deliver(); runOf(recording, "edit").work(); await deliver();
    expect(reminded(recording)).toEqual(["a"]);
    expect(logs.filter(line => line === skipped(s(2), SKIP_BEGAN))).toHaveLength(1); running.stop();
  });

  it.each(["fail", "supersede", "supersede touching", "fail before own write"] as const)("failure or supersession after the piece's own write (%s)", async variant => {
    const r = reminders({ a: s(1), b: s(2) }, { consume: "body", exclusive: true }); const { running, recording, logs } = mount([r.source], MONDAY); await deliver();
    running.advanceTo(s(1));
    if (variant !== "fail before own write") await contextOf(recording, "remind", "a").write(r.source, data => without(data, "a"));
    running.advanceTo(s(3));
    if (variant === "supersede") running.perform(r.press()); else if (variant === "supersede touching") running.perform(r.touch());
    runOf(recording, "remind", "a").fail("offline"); await deliver();
    if (variant === "supersede") { runOf(recording, "press").work(); await deliver(); }
    if (variant === "supersede touching") { runOf(recording, "touch").work(); await deliver(); }
    if (variant === "fail before own write") {
      expect(reminded(recording)).toEqual(["a"]);
      expect(logs.filter(line => line === `reminders: what was due at ${iso(s(1))} is still due after its actions settled; not repeated in this mount`)).toHaveLength(1);
    } else {
      expect(reminded(recording)).toEqual(["a", "b"]);
      expect(logs).toContain(beganLate(s(2), s(3)));
      expect(logs.some(line => line.startsWith(`reminders: what was due at ${iso(s(2))} was not performed`))).toBe(false);
    }
    running.advanceTo(s(9)); expect(reminded(recording).filter(id => id === "a")).toHaveLength(1); running.stop();
  });

  // The begin-time rule never depends on latency: a cancelled piece's settlement
  // is the same whether its aborted body reports back before or after the
  // change that cancelled it settles.
  it.each([
    ["before both", "the aborted body reports first"], ["before both", "the touch settles first"],
    ["after both", "the aborted body reports first"], ["after both", "the touch settles first"],
  ] as const)("a supersession touching the source decides B by A's begin time in either order (mount %s; %s)", async (mounted, order) => {
    const r = reminders({ a: s(1), b: s(2) }, { consume: "body", exclusive: true });
    const { running, recording, logs } = mount([r.source], mounted === "before both" ? MONDAY : s(3)); await deliver();
    if (mounted === "before both") running.advanceTo(s(1));
    await contextOf(recording, "remind", "a").write(r.source, data => without(data, "a"));
    running.advanceTo(s(3)); running.perform(r.touch());
    if (order === "the aborted body reports first") { runOf(recording, "remind", "a").fail("offline"); await deliver(); runOf(recording, "touch").work(); await deliver(); }
    else { runOf(recording, "touch").work(); await deliver(); runOf(recording, "remind", "a").fail("offline"); await deliver(); }
    if (mounted === "before both") {
      expect(reminded(recording)).toEqual(["a", "b"]);
      expect(logs).toContain(beganLate(s(2), s(3)));
      expect(logs.some(line => line.startsWith(`reminders: what was due at ${iso(s(2))} was not performed`))).toBe(false);
    } else {
      expect(reminded(recording)).toEqual(["a"]);
      expect(logs.filter(line => line === skipped(s(2), SKIP_BEGAN))).toHaveLength(1);
    }
    running.advanceTo(s(9)); expect(reminded(recording).filter(id => id === "a")).toHaveLength(1); running.stop();
  });

  it.each(["the aborted body reports first", "the touch settles first"] as const)("a catching-up piece superseded by a touch carries no further late moment (%s)", async order => {
    const r = reminders({ a: s(1), b: s(2), c: s(4) }, { consume: "body", exclusive: true }); const { running, recording, logs } = mount([r.source], MONDAY); await deliver();
    running.advanceTo(s(1)); await contextOf(recording, "remind", "a").write(r.source, data => without(data, "a"));
    running.advanceTo(s(3)); runOf(recording, "remind", "a").work(); await deliver();
    expect(reminded(recording)).toEqual(["a", "b"]); expect(logs).toContain(beganLate(s(2), s(3)));
    await contextOf(recording, "remind", "b").write(r.source, data => without(data, "b"));
    running.advanceTo(s(5)); running.perform(r.touch());
    if (order === "the aborted body reports first") { runOf(recording, "remind", "b").fail("offline"); await deliver(); runOf(recording, "touch").work(); await deliver(); }
    else { runOf(recording, "touch").work(); await deliver(); runOf(recording, "remind", "b").fail("offline"); await deliver(); }
    expect(logs.filter(line => line === skipped(s(4), SKIP_CATCHING_UP))).toHaveLength(1);
    running.advanceTo(s(9)); expect(reminded(recording)).toEqual(["a", "b"]); running.stop();
  });

  // A cross-piece refusal cancels the piece inside its body's write. Its
  // settlement is judged at that cancel, so the clock moving on before the
  // aborted body reports back, its never reporting, or the clock moving in
  // the same turn as the refused write, before anything else runs, changes
  // nothing.
  it.each(["the aborted body reports first", "the clock moves first", "the aborted body never reports", "the clock moves in the same turn"] as const)("a piece cancelled by a cross-piece refusal is judged at the refusal (%s)", async order => {
    const Q = { "at?": "date", note: "integer" } as const;
    const q: KeptSource<DataOf<typeof Q>> = defineKeptSource({ name: "q", shape: Q, initial: { at: s(0.5), note: 0 }, due: (data): DueWork | undefined => data.at === undefined ? undefined : { at: data.at, perform: () => endQ() } });
    const { endQ } = defineActions({ endQ: action(() => undefined) });
    const r = reminders({ a: s(1), b: s(2), c: s(6) }, { consume: "body" });
    const { running, recording, logs } = mount([q, r.source], MONDAY); await deliver();
    running.advanceTo(s(0.5)); await runOf(recording, "endQ").request.context.write(q, data => ({ ...data, note: 1 }));
    running.advanceTo(s(1)); await contextOf(recording, "remind", "a").write(r.source, data => without(data, "a"));
    const refused = contextOf(recording, "remind", "a").write(q, data => ({ ...data, note: 2 }));
    if (order === "the clock moves in the same turn") running.advanceTo(s(5));
    await expect(refused).rejects.toThrow(`what q had due at ${iso(s(0.5))} is changing q`);
    if (order === "the clock moves in the same turn") await deliver();
    else if (order === "the aborted body reports first") { runOf(recording, "remind", "a").fail("offline"); await deliver(); running.advanceTo(s(5)); }
    else { running.advanceTo(s(5)); await deliver(); if (order === "the clock moves first") { runOf(recording, "remind", "a").fail("offline"); await deliver(); } }
    // B was in the future when A was cancelled, so B is an ordinary piece, not a catching-up one.
    expect(reminded(recording)).toEqual(["a", "b"]); expect(logs).toContain(beganLate(s(2), s(5)));
    running.advanceTo(s(7)); await contextOf(recording, "remind", "b").write(r.source, data => without(data, "b"));
    runOf(recording, "remind", "b").work(); await deliver();
    expect(reminded(recording)).toEqual(["a", "b", "c"]); expect(logs).toContain(beganLate(s(6), s(7)));
    expect(logs.some(line => line.includes(SKIP_CATCHING_UP))).toBe(false); running.stop();
  });

  // A continuation can be refused while the due check that plans it is
  // running, after that check has judged the piece's entry. The check judges
  // the cancelled piece again before it returns, at the refusal's clock, and
  // does not leave it for whatever wakes the deck next.
  it("a piece whose continuation is refused during a due check is judged at the refusal", async () => {
    const r = reminders({ a: s(1), b: s(2), c: s(6) }, { consume: "body" });
    // A's save is held until B has begun, so no save's settlement wakes the deck after the refusal.
    const recording = recordingWorld(); const held = Promise.withResolvers<undefined>(); let holding = false;
    const world: World = { ...recording.world, keep: (source, data) => holding ? held.promise.then(() => recording.world.keep(source, data)) : recording.world.keep(source, data) };
    const { running, logs } = mount([r.source], MONDAY, recording, world); await deliver();
    running.advanceTo(s(1)); holding = true; const consumed = contextOf(recording, "remind", "a").write(r.source, data => without(data, "a")); await deliver();
    runOf(recording, "remind", "a").work(showPage("nowhere")); await deliver();
    expect(logs.some(line => line.includes("its effects were refused"))).toBe(true);
    running.advanceTo(s(5)); holding = false; held.resolve(undefined); await consumed;
    // B was in the future when A was cancelled, so B is an ordinary piece, not a catching-up one.
    expect(reminded(recording)).toEqual(["a", "b"]); expect(logs).toContain(beganLate(s(2), s(5)));
    running.advanceTo(s(7)); await contextOf(recording, "remind", "b").write(r.source, data => without(data, "b"));
    runOf(recording, "remind", "b").work(); await deliver();
    expect(reminded(recording)).toEqual(["a", "b", "c"]); expect(logs).toContain(beganLate(s(6), s(7)));
    expect(logs.some(line => line.includes(SKIP_CATCHING_UP))).toBe(false); running.stop();
  });

  // A body can make its refused cross-piece write before its perform call
  // returns, while the piece is still being dispatched. The piece is then
  // settled when that dispatch's due check ends, and a reaction entered on
  // something the piece's plan did first stays ordinary work: its runs are
  // not the cancelled piece's, and they do not hold its settlement.
  it.each(["before perform returns", "after perform returns"] as const)("a reaction entered beside a cross-piece refusal is not the cancelled piece's work (the write is made %s)", async when => {
    const Q = { "at?": "date", note: "integer" } as const;
    const q: KeptSource<DataOf<typeof Q>> = defineKeptSource({ name: "q", shape: Q, initial: { at: s(0.5), note: 0 }, due: (data): DueWork | undefined => data.at === undefined ? undefined : { at: data.at, perform: () => endQ() } });
    const R = { "at?": "date" } as const;
    const r: KeptSource<DataOf<typeof R>> = defineKeptSource({ name: "r", shape: R, initial: { at: s(1) }, due: (data): DueWork | undefined => data.at === undefined ? undefined : { at: data.at, perform: () => [showPage("p2"), hit()] } });
    const n: KeptSource<{ n: number }> = defineKeptSource({ name: "n", shape: { n: "integer" }, initial: { n: 0 } });
    const { endQ, hit } = defineActions({ endQ: action(() => undefined), hit: action(() => undefined) });
    const { ping } = defineActions({ ping: action(() => undefined) });
    const recording = recordingWorld(); const logs: string[] = []; let refused: Promise<void> | undefined;
    const writeQ = (context: Omit<RunContext<string>, "secrets">) => context.write(q, data => ({ ...data, note: 2 }));
    const world: World = { ...recording.world, perform: request => {
      const execution = recording.world.perform(request);
      if (request.action === "hit" && when === "before perform returns") refused = writeQ(request.context);
      return execution;
    } };
    const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, dueSources: [q, r], pages: [page("home", []), page("p2", [])],
      reactions: [reaction({ name: "pager", read: view => view.page, enter: shown => shown === "p2" ? ping() : [] })] });
    const running = mountDeck(deck, {  at: MONDAY, world, log: line => { logs.push(line); } }); await deliver();
    running.advanceTo(s(0.5)); await runOf(recording, "endQ").request.context.write(q, data => ({ ...data, note: 1 }));
    running.advanceTo(s(1.5));
    if (when === "after perform returns") refused = writeQ(contextOf(recording, "hit"));
    await expect(refused).rejects.toThrow(`what q had due at ${iso(s(0.5))} is changing q`); await deliver();
    // r's record is unchanged, so its moment is still due once the cancelled piece settles.
    expect(logs).toContain(`r: what was due at ${iso(s(1))} is still due after its actions settled; not repeated in this mount`);
    // ping is an ordinary run: no due line names it, and its write of an ordinary source applies.
    await contextOf(recording, "ping").write(n, data => ({ n: data.n + 1 }));
    expect(running.read(n).value).toEqual({ n: 1 });
    expect(logs.filter(line => line.includes("ping"))).toEqual([]); running.stop();
  });

  // A take-back of the piece's own change is the piece's own progress
  // whatever ended the run, so it never counts as another operation's move.
  it.each([false, true])("a superseded follow-on's take-back leaves B skipped after a mount past both times (edit open: %s)", async touched => {
    const source: KeptSource<Reminders> = defineKeptSource({ name: "reminders", shape: REMINDERS, initial: { a: s(1), b: s(2), c: undefined, z: undefined, note: 0 },
      due: (data): DueWork | undefined => { const first = present(data)[0]; return first === undefined ? undefined : { at: first[1], perform: () => first[0] === "a" ? remind("a").whenWorked(drop()) : remind(first[0]) }; } });
    const { remind } = defineActions({ remind: action<Item>(() => undefined) });
    const { drop, press } = defineActions({ exclusive: true }, { drop: action(() => undefined, { expect: () => source.patch(data => without(data, "b")) }), press: action(() => undefined) });
    const { edit } = defineActions({ edit: action(() => undefined) });
    const { running, recording, logs } = mount([source], s(3)); await deliver();
    await contextOf(recording, "remind", "a").write(source, data => without(data, "a"));
    runOf(recording, "remind", "a").work(); await deliver();
    expect(recording.runs.map(run => run.request.action)).toEqual(["remind", "drop"]);
    if (touched) { running.perform(edit()); await contextOf(recording, "edit").write(source, data => ({ ...data, note: 1 })); }
    running.perform(press()); expect(running.read(source).value?.b).toEqual(s(2));
    runOf(recording, "drop").fail("aborted"); await deliver(); runOf(recording, "press").work(); await deliver();
    if (touched) { runOf(recording, "edit").work(); await deliver(); }
    expect(reminded(recording)).toEqual(["a"]);
    expect(logs.filter(line => line === skipped(s(2), SKIP_BEGAN))).toHaveLength(1);
    running.advanceTo(s(9)); expect(reminded(recording)).toEqual(["a"]); running.stop();
  });

  it.each([
    ["press", false], ["press", true], ["touch", false], ["touch", true],
  ] as const)("a piece superseded by %s keeps its moment still due (edit open: %s)", async (superseder, touched) => {
    const r = reminders({ a: s(1), b: s(2) }, { exclusive: true }); const { running, recording, logs } = mount([r.source], MONDAY); await deliver();
    running.advanceTo(s(1)); running.advanceTo(s(2));
    if (touched) { running.perform(r.edit()); await contextOf(recording, "edit").write(r.source, data => ({ ...data, note: 1 })); }
    running.perform(superseder === "press" ? r.press() : r.touch());
    expect(runOf(recording, "remind", "a").request.context.signal.aborted).toBe(true);
    runOf(recording, "remind", "a").fail("aborted"); await deliver(); runOf(recording, superseder).work(); await deliver();
    if (touched) { runOf(recording, "edit").work(); await deliver(); }
    expect(logs.filter(line => line === `reminders: what was due at ${iso(s(1))} is still due after its actions settled; not repeated in this mount`)).toHaveLength(1);
    running.advanceTo(s(9)); expect(reminded(recording)).toEqual(["a"]); running.stop();
  });

  // The begin-time rule never depends on an unrelated touch: each case below
  // has the same outcome with and without an ordinary edit of the record's
  // `note` open across the piece's own changes and its settlement.
  it.each([false, true])("a body acknowledgement after a mount past both times skips B (edit open: %s)", async touched => {
    const r = reminders({ a: s(1), b: s(2) }, { consume: "body" }); const { running, recording, logs } = mount([r.source], s(3)); await deliver();
    if (touched) { running.perform(r.edit()); await contextOf(recording, "edit").write(r.source, data => ({ ...data, note: 1 })); }
    const acknowledged = contextOf(recording, "remind", "a").write(r.source, data => without(data, "a")); await deliver();
    if (touched) { runOf(recording, "edit").work(); await deliver(); }
    await acknowledged; runOf(recording, "remind", "a").work(); await deliver();
    expect(reminded(recording)).toEqual(["a"]);
    expect(logs.filter(line => line === skipped(s(2), SKIP_BEGAN))).toHaveLength(1);
    running.advanceTo(s(9)); expect(reminded(recording)).toEqual(["a"]); running.stop();
  });

  it.each([false, true])("a chain of late reminders acknowledged in their bodies stays bounded (edit open: %s)", async touched => {
    const r = reminders({ a: s(1), b: s(2), c: s(4) }, { consume: "body" }); const { running, recording, logs } = mount([r.source], MONDAY); await deliver();
    running.advanceTo(s(1)); await contextOf(recording, "remind", "a").write(r.source, data => without(data, "a"));
    running.advanceTo(s(3)); runOf(recording, "remind", "a").work(); await deliver();
    expect(reminded(recording)).toEqual(["a", "b"]);
    running.advanceTo(s(5));
    if (touched) { running.perform(r.edit()); await contextOf(recording, "edit").write(r.source, data => ({ ...data, note: 1 })); }
    const acknowledged = contextOf(recording, "remind", "b").write(r.source, data => without(data, "b")); await deliver();
    if (touched) { runOf(recording, "edit").work(); await deliver(); }
    await acknowledged; runOf(recording, "remind", "b").work(); await deliver();
    expect(logs.filter(line => line === skipped(s(4), SKIP_CATCHING_UP))).toHaveLength(1);
    running.advanceTo(s(9)); expect(reminded(recording)).toEqual(["a", "b"]); running.stop();
  });

  it.each([false, true])("a failure's take-back restoring the piece's own moment leaves it still due (edit open: %s)", async touched => {
    const r = reminders({ a: s(1), b: s(2) }); const { running, recording, logs } = mount([r.source], MONDAY); await deliver();
    running.advanceTo(s(1)); running.advanceTo(s(2));
    if (touched) { running.perform(r.edit()); await contextOf(recording, "edit").write(r.source, data => ({ ...data, note: 1 })); }
    runOf(recording, "remind", "a").fail("offline"); await deliver();
    if (touched) { runOf(recording, "edit").work(); await deliver(); }
    expect(logs.filter(line => line === `reminders: what was due at ${iso(s(1))} is still due after its actions settled; not repeated in this mount`)).toHaveLength(1);
    running.advanceTo(s(9)); expect(reminded(recording)).toEqual(["a"]); running.stop();
  });

  it("a next moment exactly at the begin time was already due when the piece began", async () => {
    const r = reminders({ a: s(1), b: s(2) }); const { running, recording, logs } = mount([r.source], s(2)); await deliver();
    expect(logs).toContain(beganLate(s(1), s(2)));
    runOf(recording, "remind", "a").work(); await deliver();
    expect(reminded(recording)).toEqual(["a"]);
    expect(logs.filter(line => line === skipped(s(2), SKIP_BEGAN))).toHaveLength(1);
    running.advanceTo(s(9)); expect(reminded(recording)).toEqual(["a"]); running.stop();
  });

  it("a moment that elapses while a follow-on waits runs late once", async () => {
    const source: KeptSource<Reminders> = defineKeptSource({ name: "reminders", shape: REMINDERS, initial: { a: s(1), b: s(2), c: undefined, z: undefined, note: 0 },
      due: (data): DueWork | undefined => { const first = present(data)[0]; return first === undefined ? undefined : { at: first[1], perform: () => remind(first[0]).whenWorked(chime()) }; } });
    const { remind, chime } = defineActions({ remind: action<Item>(() => undefined, { expect: id => source.patch(data => without(data, id)) }), chime: action(() => undefined) });
    const { running, recording, logs } = mount([source], MONDAY); await deliver();
    running.advanceTo(s(1)); running.advanceTo(s(3)); runOf(recording, "remind", "a").work(); await deliver();
    expect(recording.runs.map(run => run.request.action)).toEqual(["remind", "chime"]);
    // The follow-on began at +3 s, after B's moment; the piece began at +1 s.
    runOf(recording, "chime").work(); await deliver();
    expect(reminded(recording)).toEqual(["a", "b"]);
    expect(logs).toContain(beganLate(s(2), s(3)));
    expect(logs.some(line => line.includes("was not performed"))).toBe(false); running.stop();
  });

  it.each(["while A is open", "after A settled"] as const)("an external earlier moment stays eligible (%s)", async timing => {
    const r = reminders({ a: s(1), b: s(2) }); const { running, recording, logs } = mount([r.source], MONDAY); await deliver();
    running.advanceTo(s(1));
    const pressedAt = timing === "after A settled" ? s(1.5) : s(2);
    if (timing === "after A settled") { runOf(recording, "remind", "a").work(); await deliver(); }
    running.advanceTo(pressedAt); running.perform(r.addZ()); runOf(recording, "addZ").work(); await deliver();
    expect(runOf(recording, "remind", "a").request.context.signal.aborted).toBe(timing === "while A is open");
    if (timing === "while A is open") expect(logs).toContain(`reminders: what was due at ${iso(s(1))} was not performed: a complete external change moved or removed its moment`);
    // The cancelled piece's aborted body can change nothing more, so Z need not wait for it to report back.
    expect(reminded(recording)).toEqual(["a", "z"]);
    expect(logs).toContain(beganLate(s(0.5), pressedAt));
    expect(logs.some(line => line.includes("is waiting"))).toBe(false); running.stop();
  });

  // Reachedness of the next moment is judged at the clock when the piece's
  // runs settled. Another operation still touching the source delays that
  // judgement until it settles, but never moves the instant it is made
  // against, so the outcome is the same as with no touch at all.
  it.each(["none", "open across B's settlement", "opened after B's settlement"] as const)("a catching-up piece that settles before the next moment leaves it to run (edit %s)", async edit => {
    const r = reminders({ a: s(1), b: s(2), c: s(4) }); const { running, recording, logs } = mount([r.source], MONDAY); await deliver();
    running.advanceTo(s(1)); running.advanceTo(s(3)); runOf(recording, "remind", "a").work(); await deliver();
    expect(reminded(recording)).toEqual(["a", "b"]); expect(logs).toContain(beganLate(s(2), s(3)));
    running.advanceTo(s(3.2));
    if (edit === "open across B's settlement") { running.perform(r.edit()); await contextOf(recording, "edit").write(r.source, data => ({ ...data, note: 1 })); }
    running.advanceTo(s(3.5)); runOf(recording, "remind", "b").work(); await deliver();
    if (edit === "opened after B's settlement") { running.perform(r.edit()); await contextOf(recording, "edit").write(r.source, data => ({ ...data, note: 1 })); }
    running.advanceTo(s(4.5));
    if (edit !== "none") { runOf(recording, "edit").work(); await deliver(); }
    // C was still in the future when B's run settled at +3.5 s, so it is an ordinary piece.
    expect(reminded(recording)).toEqual(["a", "b", "c"]); expect(logs).toContain(beganLate(s(4), s(4.5)));
    expect(logs.some(line => line.includes("was not performed"))).toBe(false);
    runOf(recording, "remind", "c").work(); await deliver(); running.stop();
  });

  it.each(["none", "open across A's settlement"] as const)("an on-time piece that settles before the next moment does not make it catching up (edit %s)", async edit => {
    const r = reminders({ a: s(1), b: s(2), c: s(3) }); const { running, recording, logs } = mount([r.source], MONDAY); await deliver();
    running.advanceTo(s(1));
    if (edit === "open across A's settlement") { running.perform(r.edit()); await contextOf(recording, "edit").write(r.source, data => ({ ...data, note: 1 })); }
    running.advanceTo(s(1.5)); runOf(recording, "remind", "a").work(); await deliver();
    running.advanceTo(s(2.5));
    if (edit !== "none") { runOf(recording, "edit").work(); await deliver(); }
    // B was in the future when A's run settled at +1.5 s, so B is ordinary and C, elapsing behind it, runs late once.
    expect(reminded(recording)).toEqual(["a", "b"]); expect(logs).toContain(beganLate(s(2), s(2.5)));
    running.advanceTo(s(3.5)); runOf(recording, "remind", "b").work(); await deliver();
    expect(reminded(recording)).toEqual(["a", "b", "c"]); expect(logs).toContain(beganLate(s(3), s(3.5)));
    expect(logs.some(line => line.includes("was not performed"))).toBe(false); running.stop();
  });

  // A continuation that waits for admission behind another operation is not
  // the piece's own work. Its piece is open only while its own runs are, so
  // the wait never makes a later moment elapse while the piece was open.
  it.each(["none", "open across A's settlement"] as const)("a continuation held behind an unrelated edit does not make the next moment catching up (edit %s)", async edit => {
    const r = reminders({ a: s(1), b: s(2), c: s(3) }); const { running, recording, logs } = mount([r.source], MONDAY); await deliver();
    running.advanceTo(s(1));
    if (edit !== "none") { running.advanceTo(s(1.2)); running.perform(r.edit()); await contextOf(recording, "edit").write(r.source, data => ({ ...data, note: 1 })); }
    running.advanceTo(s(1.5)); runOf(recording, "remind", "a").work(r.press()); await deliver();
    if (edit !== "none") {
      expect(logs).toContain(`reminders: what was due at ${iso(s(1))}: press is waiting: an external change of reminders has not settled`);
      running.advanceTo(s(2.5)); runOf(recording, "edit").work(); await deliver();
    }
    // The continuation runs for 0.1 s from its admission either way, so the piece's own work ends 0.1 s after A's body.
    const admittedAt = edit === "none" ? 1.5 : 2.5;
    running.advanceTo(s(admittedAt + 0.1)); runOf(recording, "press").work(); await deliver();
    running.advanceTo(s(Math.max(2, admittedAt + 0.1))); await deliver();
    expect(reminded(recording)).toEqual(["a", "b"]);
    running.advanceTo(s(3.5)); runOf(recording, "remind", "b").work(); await deliver();
    // B was future when A's own work ended at +1.6 s, so B is ordinary, and C, elapsing behind B, runs late once.
    expect(reminded(recording)).toEqual(["a", "b", "c"]); expect(logs).toContain(beganLate(s(3), s(3.5)));
    expect(logs.some(line => line.includes("was not performed"))).toBe(false);
    running.advanceTo(s(5)); running.stop();
  });

  // A piece begins at the later of its moment and the settlement of the work
  // before it. Waiting behind other work after that does not move its begin.
  // (The mounted clock reads in eighths of a second, so the instants here are multiples of 125 ms.)
  it.each(["none", "open from +2.625 s to +3.625 s"] as const)("an edit that holds a catching-up piece's begin leaves the next moment to run (edit %s)", async edit => {
    const r = reminders({ a: s(1), b: s(2), c: s(3.75) }); const { running, recording, logs } = mount([r.source], MONDAY); await deliver();
    running.advanceTo(s(1));
    if (edit !== "none") { running.advanceTo(s(2.625)); running.perform(r.edit()); await contextOf(recording, "edit").write(r.source, data => ({ ...data, note: 1 })); }
    running.advanceTo(s(3)); runOf(recording, "remind", "a").work(); await deliver();
    if (edit !== "none") {
      expect(reminded(recording)).toEqual(["a"]);
      running.advanceTo(s(3.625)); runOf(recording, "edit").work(); await deliver();
    }
    // B catches up; its body takes 0.5 s from its admission either way.
    const admittedAt = edit === "none" ? 3 : 3.625;
    expect(reminded(recording)).toEqual(["a", "b"]); expect(logs).toContain(beganLate(s(2), s(admittedAt)));
    running.advanceTo(s(admittedAt + 0.5)); runOf(recording, "remind", "b").work(); await deliver();
    running.advanceTo(s(4.5)); await deliver();
    // B's own work ended at +3.5 s on its own timeline, before C's moment, so C is ordinary and runs.
    expect(reminded(recording)).toEqual(["a", "b", "c"]);
    expect(logs.some(line => line.includes("was not performed"))).toBe(false); running.stop();
  });

  // A moment between a piece's begin and its delayed admission: the plan
  // still sees the real clock, an earliest-only plan's next piece runs that
  // moment late once, and a sweeping plan selects it itself. Neither runs it twice.
  it.each([false, true])("a moment that elapses while an unrelated edit holds a piece's admission runs once (sweep: %s)", async sweep => {
    const r = reminders({ a: s(1), b: s(2), c: s(3) }, { sweep }); const { running, recording, logs } = mount([r.source], MONDAY); await deliver();
    running.advanceTo(s(1)); runOf(recording, "remind", "a").work(); await deliver();
    running.advanceTo(s(1.875)); running.perform(r.edit()); await contextOf(recording, "edit").write(r.source, data => ({ ...data, note: 1 }));
    running.advanceTo(s(2)); expect(reminded(recording)).toEqual(["a"]);
    running.advanceTo(s(3.25)); runOf(recording, "edit").work(); await deliver();
    expect(contextOf(recording, "remind", "b").now).toEqual(s(3.25));
    expect(reminded(recording)).toEqual(sweep ? ["a", "b", "c"] : ["a", "b"]);
    running.advanceTo(s(3.375)); runOf(recording, "remind", "b").work(); await deliver();
    if (!sweep) { expect(logs).toContain(beganLate(s(3), s(3.375))); runOf(recording, "remind", "c").work(); await deliver(); }
    running.advanceTo(s(9)); await deliver();
    expect(reminded(recording)).toEqual(["a", "b", "c"]);
    expect(logs.some(line => line.includes("was not performed"))).toBe(false); running.stop();
  });

  // A piece's own save holds its scope until it settles, but a save in flight
  // is not an open run: storage latency never decides whether a moment elapsed
  // while the piece was open.
  it.each(["fast", "slow"] as const)("a catching-up piece's own save past the next moment does not skip it (%s save)", async save => {
    const r = reminders({ a: s(1), b: s(2), c: s(4) }, { consume: "body" });
    const recording = recordingWorld(); const held = Promise.withResolvers<undefined>(); let holding = false;
    const world: World = { ...recording.world, keep: (source, data) => holding ? held.promise.then(() => recording.world.keep(source, data)) : recording.world.keep(source, data) };
    const { running, logs } = mount([r.source], MONDAY, recording, world); await deliver();
    running.advanceTo(s(1)); await contextOf(recording, "remind", "a").write(r.source, data => without(data, "a"));
    running.advanceTo(s(3)); runOf(recording, "remind", "a").work(); await deliver();
    expect(reminded(recording)).toEqual(["a", "b"]); expect(logs).toContain(beganLate(s(2), s(3)));
    running.advanceTo(s(3.2)); holding = save === "slow";
    const acknowledged = contextOf(recording, "remind", "b").write(r.source, data => without(data, "b")); await deliver();
    running.advanceTo(s(3.5)); runOf(recording, "remind", "b").work(); await deliver();
    running.advanceTo(s(4)); await deliver();
    expect(reminded(recording)).toEqual(save === "fast" ? ["a", "b", "c"] : ["a", "b"]);
    running.advanceTo(s(4.5)); holding = false; held.resolve(undefined); await acknowledged; await deliver();
    expect(reminded(recording)).toEqual(["a", "b", "c"]);
    if (save === "slow") expect(logs).toContain(beganLate(s(4), s(4.5)));
    expect(logs.some(line => line.includes("was not performed"))).toBe(false);
    running.advanceTo(s(9)); running.stop();
  });

  it("supersession records settlement before the superseding press advances the clock", async () => {
    const r = reminders({ a: s(1), b: s(2), c: s(4) }, { consume: "body", exclusive: true });
    const recording = recordingWorld();
    const world: World = { ...recording.world, perform: request => {
      const execution = recording.world.perform(request);
      if (request.action === "press") running.advanceTo(s(3));
      return execution;
    } };
    const mounted = mount([r.source], MONDAY, recording, world); const running = mounted.running; await deliver();
    running.advanceTo(s(1)); await contextOf(recording, "remind", "a").write(r.source, data => without(data, "a"));
    running.advanceTo(s(1.5)); running.perform(r.press());
    runOf(recording, "remind", "a").fail("aborted"); runOf(recording, "press").work(); await deliver();
    expect(reminded(recording)).toEqual(["a", "b"]);
    running.advanceTo(s(5)); await contextOf(recording, "remind", "b").write(r.source, data => without(data, "b"));
    runOf(recording, "remind", "b").work(); await deliver();
    expect(reminded(recording)).toEqual(["a", "b", "c"]);
    expect(mounted.logs.some(line => line.includes(SKIP_CATCHING_UP))).toBe(false);
    running.stop();
  });

  it("a continuation with no runs settles before a reaction advances the clock", async () => {
    const r = reminders({ a: s(1), b: s(2), c: s(4) }, { consume: "body" });
    const recording = recordingWorld(); let advanced = false;
    const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, dueSources: [r.source], pages: [page("home", []), page("other", [])], reactions: [reaction({
      read: view => { if (view.page === "other" && !advanced) { advanced = true; running.advanceTo(s(3)); } return undefined; },
      enter: () => [],
    })] });
    const running = mountDeck(deck, {  at: MONDAY, world: recording.world }); await deliver();
    running.advanceTo(s(1)); await contextOf(recording, "remind", "a").write(r.source, data => without(data, "a"));
    running.advanceTo(s(1.5)); runOf(recording, "remind", "a").work(showPage("other")); await deliver();
    expect(advanced).toBe(true); expect(reminded(recording)).toEqual(["a", "b"]);
    running.advanceTo(s(5)); await contextOf(recording, "remind", "b").write(r.source, data => without(data, "b"));
    runOf(recording, "remind", "b").work(); await deliver();
    expect(reminded(recording)).toEqual(["a", "b", "c"]);
    running.stop();
  });

  it.each(["stop", "push"] as const)("currently cancels a due piece between another piece's clear and its waiting restore follow-on (%s)", async boundary => {
    const r = reminders({ a: s(1) }, { consume: "body" });
    const gate = defineKeptSource({ name: "gate", shape: { n: "integer" }, initial: { n: 0 } });
    const { clear, restore } = defineActions({ clear: action(() => undefined), restore: action(() => undefined, { expect: () => [gate.patch(data => data), r.source.patch(data => ({ ...data, a: s(1) }))] }) });
    const other = defineKeptSource({ name: "other", shape: { at: "date" }, initial: { at: s(2) }, due: data => ({ at: data.at, perform: () => clear().whenWorked(restore()) }) });
    const recording = recordingWorld(); const load = Promise.withResolvers<unknown>();
    const world: World = { ...recording.world, load: source => source === gate ? load.promise : recording.world.load(source) };
    const { running, logs } = mount([r.source, other], MONDAY, recording, world); await deliver();
    running.advanceTo(s(1)); running.advanceTo(s(2));
    const cleared = contextOf(recording, "clear").write(r.source, data => without(data, "a")); await deliver(); await cleared;
    runOf(recording, "clear").work(); await deliver();
    expect(contextOf(recording, "remind", "a").signal.aborted).toBe(true);
    expect(logs).toContain(`reminders: what was due at ${iso(s(1))} was not performed: a complete external change moved or removed its moment`);
    expect(recording.runs.some(run => run.request.action === "restore")).toBe(false);
    load.resolve(undefined); await deliver();
    expect(recording.runs.some(run => run.request.action === "restore")).toBe(true);
    expect(running.read(r.source).value?.a).toEqual(s(1));
    expect(reminded(recording)).toEqual(["a"]);
    if (boundary === "push") running.handover.retire();
    running.stop();
    const successor = mount([r.source, other], s(3), recording, world); await deliver();
    expect(reminded(recording)).toEqual(["a", "a"]);
    expect(successor.logs).toContain(beganLate(s(1), s(3)));
    recording.runs.filter(run => run.request.action === "remind").at(-1)?.work(); await deliver();
    successor.running.advanceTo(s(4)); await deliver();
    expect(reminded(recording)).toEqual(["a", "a"]);
    successor.running.stop();
  });

  it("keeps a usable hold until its last judgement and drops it after a skip", async () => {
    const r = reminders({ a: s(1), b: s(2), c: s(2.5) }, { consume: "body" });
    const { running, recording, logs } = mount([r.source], MONDAY); await deliver();
    running.advanceTo(s(0.5)); running.perform(r.edit()); await contextOf(recording, "edit").write(r.source, data => ({ ...data, note: 1 }));
    running.advanceTo(s(3)); runOf(recording, "edit").work(); await deliver();
    await contextOf(recording, "remind", "a").write(r.source, data => without(data, "a"));
    runOf(recording, "remind", "a").work(); await deliver();
    expect(reminded(recording)).toEqual(["a", "b"]); expect(heldDueHolds(running, r.source)).toBe(1);
    await contextOf(recording, "remind", "b").write(r.source, data => without(data, "b"));
    runOf(recording, "remind", "b").work(); await deliver();
    expect(logs).toContain(skipped(s(2.5), SKIP_CATCHING_UP));
    expect(heldDueHolds(running, r.source)).toBe(0);
    running.stop();
  });

  it("judges a body-written earlier moment after an obsolete hold was dropped", async () => {
    const r = reminders({ a: s(1), b: s(4) }, { consume: "body" });
    const { running, recording, logs } = mount([r.source], MONDAY); await deliver();
    running.advanceTo(s(0.5)); running.perform(r.edit()); await contextOf(recording, "edit").write(r.source, data => ({ ...data, note: 1 }));
    running.advanceTo(s(3)); runOf(recording, "edit").work(); await deliver();
    await contextOf(recording, "remind", "a").write(r.source, data => without(data, "a"));
    runOf(recording, "remind", "a").work(); await deliver();
    expect(heldDueHolds(running, r.source)).toBe(0);
    running.advanceTo(s(4));
    await contextOf(recording, "remind", "b").write(r.source, data => ({ ...without(data, "b"), z: s(2.5) }));
    runOf(recording, "remind", "b").work(); await deliver();
    expect(reminded(recording)).toEqual(["a", "b"]);
    expect(logs).toContain(skipped(s(2.5), SKIP_BEGAN));
    running.stop();
  });

  it("an open piece keeps its begin time across a replug", async () => {
    const r = reminders({ a: s(1), b: s(2) }); const { running, recording, logs } = mount([r.source], MONDAY); await deliver();
    running.advanceTo(s(1)); running.advanceTo(s(2)); running.replugged(); await deliver();
    running.advanceTo(s(3)); runOf(recording, "remind", "a").work(); await deliver();
    expect(reminded(recording)).toEqual(["a", "b"]); expect(logs).toContain(beganLate(s(2), s(3))); running.stop();
  });

  it("a catching-up piece keeps its flag across a replug", async () => {
    const r = reminders({ a: s(1), b: s(2), c: s(4) });
    const { running, recording, logs } = mount([r.source], MONDAY); await deliver();
    running.advanceTo(s(1)); running.advanceTo(s(3)); runOf(recording, "remind", "a").work(); await deliver();
    expect(reminded(recording)).toEqual(["a", "b"]);
    running.replugged(); await deliver();
    running.advanceTo(s(5)); runOf(recording, "remind", "b").work(); await deliver();
    expect(reminded(recording)).toEqual(["a", "b"]);
    expect(logs.filter(line => line === skipped(s(4), SKIP_CATCHING_UP))).toHaveLength(1);
    running.stop();
  });

  it("a completed hold record survives replug until its moments are judged", async () => {
    const r = reminders({ a: s(1), b: s(2), c: s(2.5) }, { consume: "body" });
    const { running, recording, logs } = mount([r.source], MONDAY); await deliver();
    running.advanceTo(s(0.5)); running.perform(r.edit()); await contextOf(recording, "edit").write(r.source, data => ({ ...data, note: 1 }));
    running.advanceTo(s(3)); runOf(recording, "edit").work(); await deliver();
    expect(reminded(recording)).toEqual(["a"]); expect(heldDueHolds(running, r.source)).toBe(1);
    running.replugged(); await deliver(); expect(heldDueHolds(running, r.source)).toBe(1);
    await contextOf(recording, "remind", "a").write(r.source, data => without(data, "a"));
    runOf(recording, "remind", "a").work(); await deliver();
    expect(reminded(recording)).toEqual(["a", "b"]); expect(logs).toContain(beganLate(s(2), s(3)));
    await contextOf(recording, "remind", "b").write(r.source, data => without(data, "b"));
    runOf(recording, "remind", "b").work(); await deliver();
    expect(reminded(recording)).toEqual(["a", "b"]); expect(logs).toContain(skipped(s(2.5), SKIP_CATCHING_UP));
    running.stop();
  });

  it("a failed source reloaded by replug holds due admission across two moments", async () => {
    const gate = defineKeptSource({ name: "gate", shape: { n: "integer" }, initial: { n: 0 } });
    const source: KeptSource<Reminders> = defineKeptSource({ name: "reminders", shape: REMINDERS, initial: { a: s(1), b: s(2), c: s(2.5), z: undefined, note: 0 },
      due: data => { const first = present(data)[0]; return first === undefined ? undefined : { at: first[1], perform: () => remind(first[0]) }; } });
    const { remind } = defineActions({ remind: action<Item>(() => undefined, { expect: id => id === "a" ? [source.patch(data => without(data, id)), gate.patch(data => data)] : [source.patch(data => without(data, id))] }) });
    const recording = recordingWorld(); const reload = Promise.withResolvers<unknown>(); let loads = 0;
    const world: World = { ...recording.world, load: requested => requested === gate ? (++loads === 1 ? Promise.reject(new Error("unreadable")) : reload.promise) : recording.world.load(requested) };
    const { running, logs } = mount([source], MONDAY, recording, world); await deliver();
    running.advanceTo(s(1)); await deliver(); expect(loads).toBe(1); expect(reminded(recording)).toEqual([]);
    running.advanceTo(s(1.5)); running.replugged(); await deliver(); expect(loads).toBe(2);
    running.advanceTo(s(3)); reload.resolve(undefined); await deliver();
    expect(reminded(recording)).toEqual(["a"]);
    runOf(recording, "remind", "a").work(); await deliver(); expect(reminded(recording)).toEqual(["a", "b"]);
    expect(logs).toContain(beganLate(s(2), s(3)));
    runOf(recording, "remind", "b").work(); await deliver();
    expect(logs).toContain(skipped(s(2.5), SKIP_CATCHING_UP));
    running.stop();
  });

  it.each(["detach", "stop"] as const)("a hold open at %s does not cross to a successor", async boundary => {
    const r = reminders({ a: s(1), b: s(2) }, { consume: "body" });
    const first = mount([r.source], MONDAY); await deliver();
    first.running.advanceTo(s(0.5)); first.running.perform(r.edit());
    await contextOf(first.recording, "edit").write(r.source, data => ({ ...data, note: 1 }));
    first.running.advanceTo(s(2.5)); expect(reminded(first.recording)).toEqual([]);
    if (boundary === "detach") first.running.handover.retire();
    first.running.stop();
    const successor = mount([r.source], s(3), first.recording); await deliver();
    expect(reminded(first.recording)).toEqual(["a"]);
    await contextOf(first.recording, "remind", "a").write(r.source, data => without(data, "a"));
    runOf(first.recording, "remind", "a").work(); await deliver();
    expect(reminded(first.recording)).toEqual(["a"]);
    expect(successor.logs).toContain(skipped(s(2), SKIP_BEGAN));
    successor.running.stop();
  });

  it("a successor mounted after a push admits a moment that elapsed during grace", async () => {
    const r = reminders({ a: s(1), b: s(2) }, { consume: "body" }); const { running, recording, logs } = mount([r.source], MONDAY); await deliver();
    running.advanceTo(s(1)); await contextOf(recording, "remind", "a").write(r.source, data => without(data, "a"));
    running.handover.retire(); running.advanceTo(s(2.5)); runOf(recording, "remind", "a").work(); await deliver();
    expect(reminded(recording)).toEqual(["a"]); expect(logs.some(line => line.includes(iso(s(2))))).toBe(false); running.stop();
    const successor = mount([r.source], s(3), recording); await deliver();
    expect(reminded(recording)).toEqual(["a", "b"]); expect(successor.logs).toContain(beganLate(s(2), s(3))); successor.running.stop();
  });
});
