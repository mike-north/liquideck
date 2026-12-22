/**
 * A failed press restores only its changed top-level fields that still
 * equal what it wrote. Expected data follows the kept-source contract;
 * nested values are indivisible and every kept record must be plain data.
 */
import { describe, expect, it } from "vitest";

import { action, defineActions, defineKeptSource, key, mountDeck } from "../../src/index.js";
import { MONDAY, flush, label, oneKey, onePage, recordingWorld } from "./helpers.js";

/** Independent fields let annotation succeed while ending remains pending. */
const work = defineKeptSource({ name: "work", shape: { ended: "boolean", extra: "integer" }, initial: { ended: false, extra: 0 } });

/** The refusal explains the allowed data and rejected object category without printing its contents. */
const PLAIN_DATA_REFUSAL = "kept data must be plain data matching its shape (plain objects with enumerable string data fields, dense ordinary lists of plain objects, strings, finite numbers, booleans and valid ordinary Dates without attached fields; optional fields may be absent or undefined); a non-plain object such as a class instance was given";

/** Each press records a run whose outcome the test controls. */
const { end, annotate, reopen } = defineActions({
  end: action(() => undefined, { expect: () => work.patch((data) => ({ ...data, ended: true })) }),
  annotate: action<number>(() => undefined, { expect: (extra) => work.patch((data) => ({ ...data, extra })) }),
  reopen: action(() => undefined, { expect: () => work.patch((data) => ({ ...data, ended: false })) }),
});

/** Structurally matching fields still carry class identity that kept records must not lose. */
class Entry {
  /** Whether ending has been recorded. */
  readonly ended: boolean;
  /** Annotation held independently of ending. */
  readonly extra: number;

  constructor(ended: boolean, extra: number) {
    this.ended = ended;
    this.extra = extra;
  }
}

describe("a failed press's top-level take-back", () => {
  it.each(["press", "run"] as const)("admits arithmetic zero from a %s and reloads the same value", async (how) => {
    const { zero } = defineActions({ zero: action(() => undefined, how === "press" ? { expect: () => work.patch((data) => ({ ...data, extra: -data.extra })) } : {}) });
    const recording = recordingWorld();
    const logs: string[] = [];
    const first = mountDeck(onePage(), {  at: MONDAY, world: recording.world, log: (line) => logs.push(line) });
    first.read(work);
    await flush();
    first.perform(zero());
    expect(recording.runs).toHaveLength(1);
    const run = recording.runs[0];
    if (run === undefined) throw new Error("Arithmetic zero must start a run.");
    if (how === "run") await run.request.context.write(work, (data) => ({ ...data, extra: Math.round(data.extra - 0.4) }));
    run.work();
    await flush();
    expect(first.read(work).value?.extra).toBe(0);
    expect(recording.stored.get("work")).toStrictEqual({ ended: false, extra: 0 });
    first.stop();
    const second = mountDeck(onePage(), {  at: MONDAY, world: recording.world });
    second.read(work);
    await flush();
    expect(second.read(work).value?.extra).toBe(0);
    expect(logs).toEqual([]);
    second.stop();
  });

  it.each([false, true])("compares arithmetic zero with a later zero write (negative %s) when taking a failed press back", async (negative) => {
    const count = defineKeptSource({ name: "count", shape: { n: "number" }, initial: { n: 5 } });
    const { zero, confirm } = defineActions({
      zero: action(() => undefined, { expect: () => count.patch((data) => ({ n: (data.n - 5) * -1 })) }),
      confirm: action(() => undefined),
    });
    const recording = recordingWorld();
    const running = mountDeck(onePage(), {  at: MONDAY, world: recording.world, log: () => undefined });
    running.read(count);
    await flush();
    running.perform(zero());
    expect(recording.runs).toHaveLength(1);
    expect(running.read(count).value?.n).toBe(0);
    running.perform(confirm());
    const later = recording.runs[1];
    if (later === undefined) throw new Error("The confirming run must have started.");
    await later.request.context.write(count, () => ({ n: negative ? 0 * -1 : 0 }));
    later.work();
    recording.runs[0]?.fail("zero failed");
    await flush();
    expect(running.read(count).value?.n).toBe(5);
    expect(recording.stored.get("count")).toStrictEqual({ n: 5 });
    running.stop();
  });

  it("normalizes initial zero recursively without changing the supplied graph", async () => {
    const data = { n: -0, nested: { n: -0 }, rows: [{ n: -0 }] };
    const originalRow = data.rows[0];
    Object.setPrototypeOf(data.nested, null);
    const count = defineKeptSource({ name: "count", shape: { n: "integer", nested: { n: "number" }, rows: [{ n: "integer" }] }, initial: data });
    const recording = recordingWorld();
    const running = mountDeck(onePage(), {  at: MONDAY, world: recording.world });
    running.read(count);
    await flush();
    expect(running.read(count).value?.n).toBe(0);
    expect(running.read(count).value?.nested.n).toBe(0);
    expect(running.read(count).value?.rows[0]?.n).toBe(0);
    expect(Object.getPrototypeOf(running.read(count).value?.nested)).toBeNull();
    expect(data.n).toBe(-0);
    expect(data.nested.n).toBe(-0);
    expect(data.rows[0]?.n).toBe(-0);
    expect(data.rows[0]).toBe(originalRow);
    running.stop();
  });

  it.each([
    ["forged", () => Object.create(Date.prototype) as Date],
    ["proxied", () => new Proxy(new Date(MONDAY), {})],
  ] as const)("refuses a %s Date in initial data and at a press", async (_kind, makeDate) => {
    const invalid = () => defineKeptSource({ name: "bad", shape: { at: "date" }, initial: { at: makeDate() } });
    expect(invalid).toThrow(RangeError);
    expect(invalid).toThrow("$.at: kept data must be plain data");
    const dated = defineKeptSource({ name: "dated", shape: { at: "date" }, initial: { at: new Date(MONDAY) } });
    const { update } = defineActions({ update: action(() => undefined, { expect: () => dated.patch(() => ({ at: makeDate() })) }) });
    const recording = recordingWorld();
    const logs: string[] = [];
    const running = mountDeck(onePage(), {  at: MONDAY, world: recording.world, log: (line) => logs.push(line) });
    running.read(dated);
    await flush();
    running.perform(update());
    expect(recording.runs).toEqual([]);
    expect(recording.saves).toEqual([]);
    expect(running.read(dated).value).toStrictEqual({ at: new Date(MONDAY) });
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain("$.at: kept data must be plain data");
    running.stop();
  });

  it.each(["revoked", "throwing prototype"] as const)("refuses a %s Proxy in initial data, at a press and in a run write", async (kind) => {
    const date = Proxy.revocable(new Date(MONDAY), {});
    date.revoke();
    const at = kind === "revoked" ? date.proxy : new Proxy(new Date(MONDAY), { getPrototypeOf: () => { throw new Error("PRIVATE_TRAP_DETAIL"); } });
    const invalid = () => defineKeptSource({ name: "bad", shape: { at: "date" }, initial: { at } });
    expect(invalid).toThrow(RangeError);
    expect(invalid).toThrow("$.at: kept data must be plain data");
    expect(invalid).not.toThrow("PRIVATE_TRAP_DETAIL");
    const dated = defineKeptSource({ name: "dated", shape: { at: "date" }, initial: { at: new Date(MONDAY) } });
    const { replace, update } = defineActions({
      replace: action(() => undefined, { expect: () => dated.patch(() => ({ at })) }),
      update: action(() => undefined),
    });
    const recording = recordingWorld();
    const logs: string[] = [];
    const running = mountDeck(onePage(), {  at: MONDAY, world: recording.world, log: (line) => logs.push(line) });
    running.read(dated);
    await flush();
    running.perform(replace());
    expect(recording.runs).toEqual([]);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain("replace was not performed: dated: a write outside its shape was refused: $.at: kept data must be plain data");
    running.perform(update());
    const context = recording.runs[0]?.request.context;
    if (context === undefined) throw new Error("The update run must be open.");
    await expect(context.write(dated, () => ({ at }))).rejects.toThrow("$.at: kept data must be plain data");
    expect(recording.saves).toEqual([]);
    expect(running.read(dated).value).toStrictEqual({ at: new Date(MONDAY) });
    expect(logs.join("\n")).not.toContain("PRIVATE_TRAP_DETAIL");
    running.stop();
  });

  it("refuses an invalid Date in initial data with its path", () => {
    expect(() => defineKeptSource({ name: "dated", shape: { at: "date" }, initial: { at: new Date("nope") } })).toThrow("$.at: expected a date, got Date(invalid)");
  });

  it("refuses an invalid Date from a run without replacing or saving the held Date", async () => {
    const dated = defineKeptSource({ name: "dated", shape: { at: "date" }, initial: { at: new Date(MONDAY) } });
    const { update } = defineActions({ update: action(() => undefined) });
    const recording = recordingWorld();
    const running = mountDeck(onePage(), {  at: MONDAY, world: recording.world, log: () => undefined });
    running.read(dated);
    await flush();
    running.perform(update());
    const context = recording.runs[0]?.request.context;
    if (context === undefined) throw new Error("The update run must be open.");
    await expect(context.write(dated, () => ({ at: new Date("nope") }))).rejects.toThrow("$.at: expected a date, got Date(invalid)");
    expect(running.read(dated).value).toStrictEqual({ at: new Date(MONDAY) });
    expect(recording.saves).toEqual([]);
    running.stop();
  });

  it("restores ended while preserving a later annotation, including after restart", async () => {
    const recording = recordingWorld();
    const first = mountDeck(onePage(), {  at: MONDAY, world: recording.world, log: () => undefined });
    first.read(work);
    await flush();
    first.perform(end());
    first.perform(annotate(7));
    recording.runs[1]?.work();
    await flush();
    recording.runs[0]?.fail("ending failed");
    await flush();
    const beforeRestart = first.read(work).value;
    // Stop and reload before asserting so persisted take-back is proved independently.
    first.stop();
    const restarted = mountDeck(onePage(), {  at: MONDAY, world: recording.world });
    restarted.read(work);
    await flush();
    expect(restarted.read(work)).toMatchObject({ value: { ended: false, extra: 7 }, expected: false, stale: false });
    expect(recording.keptReads.get("work")).toBe(2);
    expect(beforeRestart).toEqual({ ended: false, extra: 7 });
    expect(recording.stored.get("work")).toEqual({ ended: false, extra: 7 });
  });

  it("preserves a later change to the same field while restoring another changed field", async () => {
    const recording = recordingWorld();
    const { finish } = defineActions({ finish: action(() => undefined, { expect: () => work.patch(() => ({ ended: true, extra: 1 })) }) });
    const running = mountDeck(onePage(), {  at: MONDAY, world: recording.world, log: () => undefined });
    running.read(work);
    await flush();
    running.perform(finish());
    running.perform(annotate(7));
    recording.runs[1]?.work();
    recording.runs[0]?.fail("ending failed");
    await flush();
    expect(running.read(work)).toMatchObject({ value: { ended: false, extra: 7 }, expected: false });
  });

  it.each([false, true])("documents the equal-value limit with an intervening reopen %s: an earlier failure undoes a later end that worked", async (reopenBetween) => {
    const recording = recordingWorld();
    const running = mountDeck(onePage(), {  at: MONDAY, world: recording.world, log: () => undefined });
    running.read(work);
    await flush();
    expect(running.read(work)).toMatchObject({ value: { ended: false, extra: 0 }, expected: false });
    running.perform(end());
    if (reopenBetween) {
      running.perform(reopen());
      recording.runs[1]?.work();
      await flush();
      expect(running.read(work).value).toEqual({ ended: false, extra: 0 });
    }
    running.perform(end());
    expect(recording.runs.map(({ request }) => request.action)).toEqual(reopenBetween ? ["end", "reopen", "end"] : ["end", "end"]);
    recording.runs.at(-1)?.work();
    await flush();
    expect(running.read(work)).toMatchObject({ value: { ended: true, extra: 0 }, expected: true });
    recording.runs[0]?.fail("ending failed");
    await flush();
    expect(running.read(work)).toMatchObject({ value: { ended: false, extra: 0 }, expected: false });
  });

  it("keeps the second successful end when repeated presses belong to an exclusive group", async () => {
    const { end: exclusiveEnd } = defineActions({ exclusive: true }, {
      end: action(() => undefined, { expect: () => work.patch((data) => ({ ...data, ended: true })) }),
    });
    const recording = recordingWorld();
    const running = mountDeck(onePage(), {  at: MONDAY, world: recording.world, log: () => undefined });
    running.read(work);
    await flush();
    expect(running.read(work)).toMatchObject({ value: { ended: false, extra: 0 }, expected: false });
    running.perform(exclusiveEnd());
    running.perform(exclusiveEnd());
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["end", "end"]);
    expect(recording.runs[0]?.request.context.signal.aborted).toBe(true);
    recording.runs[1]?.work();
    await flush();
    expect(running.read(work)).toMatchObject({ value: { ended: true, extra: 0 }, expected: false });
    recording.runs[0]?.fail("ending failed");
    await flush();
    expect(running.read(work)).toMatchObject({ value: { ended: true, extra: 0 }, expected: false });
  });

  it("groups different actions replacing ended while leaving annotation outside the group", async () => {
    const { end: groupEnd, finish } = defineActions({ exclusive: true }, {
      end: action(() => undefined, { expect: () => work.patch((data) => ({ ...data, ended: true })) }),
      finish: action(() => undefined, { expect: () => work.patch((data) => ({ ...data, ended: true })) }),
    });
    const recording = recordingWorld();
    const running = mountDeck(onePage(), {  at: MONDAY, world: recording.world, log: () => undefined });
    running.read(work);
    await flush();
    running.perform(groupEnd());
    running.perform(annotate(7));
    recording.runs[1]?.work();
    await flush();
    expect(recording.runs[0]?.request.context.signal.aborted).toBe(false);
    expect(running.read(work)).toMatchObject({ value: { ended: true, extra: 7 }, expected: true });
    running.perform(finish());
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["end", "annotate", "finish"]);
    expect(recording.runs[0]?.request.context.signal.aborted).toBe(true);
    recording.runs[2]?.work();
    recording.runs[0]?.fail("ending failed");
    await flush();
    expect(running.read(work)).toMatchObject({ value: { ended: true, extra: 7 }, expected: false });
  });

  it("takes back an earlier end when an unrelated annotation is put in its exclusive group", async () => {
    const { end: groupEnd, annotate: groupAnnotate } = defineActions({ exclusive: true }, {
      end: action(() => undefined, { expect: () => work.patch((data) => ({ ...data, ended: true })) }),
      annotate: action(() => undefined, { expect: () => work.patch((data) => ({ ...data, extra: 7 })) }),
    });
    const recording = recordingWorld();
    const running = mountDeck(onePage(), {  at: MONDAY, world: recording.world });
    running.read(work);
    await flush();
    running.perform(groupEnd());
    running.perform(groupAnnotate());
    recording.runs[1]?.work();
    await flush();
    expect(recording.runs[0]?.request.context.signal.aborted).toBe(true);
    expect(running.read(work)).toMatchObject({ value: { ended: false, extra: 7 }, expected: false });
  });

  it("keeps the take-back across a replug before the failure", async () => {
    const recording = recordingWorld();
    const running = mountDeck(onePage(), {  at: MONDAY, world: recording.world, log: () => undefined });
    running.read(work);
    await flush();
    running.perform(end());
    running.perform(annotate(7));
    recording.runs[1]?.work();
    await flush();
    running.replugged();
    await flush();
    expect(running.read(work)).toMatchObject({ value: { ended: true, extra: 7 }, expected: true });
    expect(recording.keptReads.get("work")).toBe(1);
    recording.runs[0]?.fail("ending failed");
    await flush();
    expect(running.read(work)).toMatchObject({ value: { ended: false, extra: 7 }, expected: false });
  });

  it("takes back an earlier failure while a later annotation remains open", async () => {
    const recording = recordingWorld();
    const running = mountDeck(onePage(), {  at: MONDAY, world: recording.world, log: () => undefined });
    running.read(work);
    await flush();
    running.perform(end());
    running.perform(annotate(7));
    expect(recording.runs).toHaveLength(2);
    recording.runs[0]?.fail("ending failed");
    await flush();
    expect(running.read(work)).toMatchObject({ value: { ended: false, extra: 7 }, expected: true });
    recording.runs[1]?.work();
    await flush();
    expect(running.read(work)).toMatchObject({ value: { ended: false, extra: 7 }, expected: false });
  });

  it.each([false, true])("takes back two independent failed fields with reverse failure order %s", async (reverse) => {
    const recording = recordingWorld();
    const running = mountDeck(onePage(), {  at: MONDAY, world: recording.world, log: () => undefined });
    running.read(work);
    await flush();
    running.perform(end());
    running.perform(annotate(7));
    expect(recording.runs).toHaveLength(2);
    const [first, second] = reverse ? [1, 0] : [0, 1];
    recording.runs[first]?.fail("first failure");
    await flush();
    expect(running.read(work)).toMatchObject({ value: reverse ? { ended: true, extra: 0 } : { ended: false, extra: 7 }, expected: true });
    recording.runs[second]?.fail("second failure");
    await flush();
    expect(running.read(work)).toMatchObject({ value: { ended: false, extra: 0 }, expected: false });
  });

  it.each([false, true])("documents overlapping count failures with reverse failure order %s", async (reverse) => {
    const count = defineKeptSource({ name: "count", shape: { count: "integer" }, initial: { count: 0 } });
    const { add } = defineActions({ add: action(() => undefined, { expect: () => count.patch((data) => ({ count: data.count + 1 })) }) });
    const recording = recordingWorld();
    const running = mountDeck(onePage(), {  at: MONDAY, world: recording.world, log: () => undefined });
    running.read(count);
    await flush();
    running.perform(add());
    running.perform(add());
    expect(recording.runs).toHaveLength(2);
    expect(running.read(count).value).toEqual({ count: 2 });
    const [first, second] = reverse ? [1, 0] : [0, 1];
    recording.runs[first]?.fail("first failure");
    await flush();
    expect(running.read(count)).toMatchObject({ value: { count: reverse ? 1 : 2 }, expected: true });
    recording.runs[second]?.fail("second failure");
    await flush();
    expect(running.read(count)).toMatchObject({ value: { count: reverse ? 0 : 1 }, expected: false });
  });

  it.each([false, true])("treats a nested value as one field when changed later is %s", async (changedLater) => {
    const nested = defineKeptSource({ name: "nested", shape: { detail: { ended: "boolean", note: "integer" }, extra: "integer" }, initial: { detail: { ended: false, note: 0 }, extra: 0 } });
    const { finish, update } = defineActions({
      finish: action(() => undefined, { expect: () => nested.patch((data) => ({ ...data, detail: { ended: true, note: 1 } })) }),
      update: action(() => undefined, { expect: () => nested.patch(() => ({ detail: { ended: true, note: changedLater ? 9 : 1 }, extra: 7 })) }),
    });
    const recording = recordingWorld();
    const running = mountDeck(onePage(), {  at: MONDAY, world: recording.world, log: () => undefined });
    running.read(nested);
    await flush();
    running.perform(finish());
    running.perform(update());
    recording.runs[1]?.work();
    recording.runs[0]?.fail("ending failed");
    await flush();
    expect(running.read(nested).value).toEqual({ detail: changedLater ? { ended: true, note: 9 } : { ended: false, note: 0 }, extra: 7 });
  });

  it("restores absent optional fields and compares dates and arrays by value", async () => {
    const dated = defineKeptSource({ name: "dated", shape: { "at?": "date", tags: [{ label: "string" }], extra: "integer" }, initial: { at: undefined, tags: [], extra: 0 } });
    const { finish, update } = defineActions({
      finish: action(() => undefined, { expect: () => dated.patch((data) => ({ ...data, at: new Date(MONDAY), tags: [{ label: "ended" }] })) }),
      update: action(() => undefined, { expect: () => dated.patch(() => ({ at: new Date(MONDAY), tags: [{ label: "ended" }], extra: 7 })) }),
    });
    const recording = recordingWorld();
    recording.stored.set("dated", { tags: [], extra: 0 });
    const running = mountDeck(onePage(), {  at: MONDAY, world: recording.world, log: () => undefined });
    running.read(dated);
    await flush();
    running.perform(finish());
    running.perform(update());
    recording.runs[1]?.work();
    recording.runs[0]?.fail("ending failed");
    await flush();
    expect(running.read(dated).value).toStrictEqual({ tags: [], extra: 7 });
    expect(recording.stored.get("dated")).toEqual({ tags: [], extra: 7 });
  });

  it.each([false, true])("refuses a class press result before starting its run, with a later plain annotation %s", async (laterWrite) => {
    const { finish, update } = defineActions({
      finish: action(() => undefined, { expect: () => work.patch(() => new Entry(true, 0)) }),
      update: action(() => undefined, { expect: () => work.patch((data) => ({ ...data, extra: 7 })) }),
    });
    const recording = recordingWorld();
    const logs: string[] = [];
    const running = mountDeck(onePage(), {  at: MONDAY, world: recording.world, log: (line) => logs.push(line) });
    running.read(work);
    await flush();
    running.perform(finish());
    if (laterWrite) {
      running.perform(update());
      recording.runs.find(({ request }) => request.action === "update")?.work();
    }
    await flush();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(laterWrite ? ["update"] : []);
    expect(running.read(work)).toMatchObject({ value: { ended: false, extra: laterWrite ? 7 : 0 }, expected: false });
    expect(logs).toEqual([`finish was not performed: work: a write outside its shape was refused: $: ${PLAIN_DATA_REFUSAL}`]);
  });

  it("refuses a class replacement while an earlier end remains open", async () => {
    const later = new Entry(true, 7);
    const { replace } = defineActions({ replace: action(() => undefined, { expect: () => work.patch(() => later) }) });
    const recording = recordingWorld();
    const running = mountDeck(onePage(), {  at: MONDAY, world: recording.world, log: () => undefined });
    running.read(work);
    await flush();
    running.perform(end());
    running.perform(replace());
    await flush();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["end"]);
    expect(running.read(work)).toMatchObject({ value: { ended: true, extra: 0 }, expected: true });
    recording.runs[0]?.fail("ending failed");
    await flush();
    expect(running.read(work)).toMatchObject({ expected: false });
    expect(running.read(work).value).toStrictEqual({ ended: false, extra: 0 });
  });

  it("refuses a class initial value rather than silently changing what a key can read", () => {
    expect(() => defineKeptSource({ name: "entry", shape: { ended: "boolean", extra: "integer" }, initial: new Entry(false, 0) })).toThrow(`initial value outside its shape: $: ${PLAIN_DATA_REFUSAL}`);
  });

  it("refuses a class inside an initial nested record", () => {
    expect(() => defineKeptSource({ name: "nested", shape: { entry: { ended: "boolean", extra: "integer" } }, initial: { entry: new Entry(false, 0) } })).toThrow(`$.entry: ${PLAIN_DATA_REFUSAL}`);
  });

  it("refuses a class inside an initial list item", () => {
    expect(() => defineKeptSource({ name: "listed", shape: { entries: [{ ended: "boolean", extra: "integer" }] }, initial: { entries: [new Entry(false, 0)] } })).toThrow(`$.entries[0]: ${PLAIN_DATA_REFUSAL}`);
  });

  it("refuses class data from a run's write, keeping the original reading and saved file", async () => {
    const { update } = defineActions({ update: action(() => undefined) });
    const recording = recordingWorld();
    const running = mountDeck(onePage(), {  at: MONDAY, world: recording.world, log: () => undefined });
    running.read(work);
    await flush();
    running.perform(update());
    expect(recording.runs).toHaveLength(1);
    const context = recording.runs[0]?.request.context;
    if (context === undefined) throw new Error("The update run must have started.");
    await expect(context.write(work, () => new Entry(true, 7))).rejects.toThrow(`$: ${PLAIN_DATA_REFUSAL}`);
    expect(running.read(work).value).toStrictEqual({ ended: false, extra: 0 });
    expect(recording.saves).toEqual([]);
  });

  it("refuses a nested class patch rather than flattening its observable identity", async () => {
    const nested = defineKeptSource({ name: "nested", shape: { entry: { ended: "boolean", extra: "integer" } }, initial: { entry: { ended: false, extra: 0 } } });
    const { replace } = defineActions({ replace: action(() => undefined, { expect: () => nested.patch(() => ({ entry: new Entry(true, 7) })) }) });
    const deck = oneKey(key({ read: (view) => view.data(nested).value?.entry, show: (value) => label(value instanceof Entry ? "instance" : "plain") }));
    const recording = recordingWorld();
    const logs: string[] = [];
    const running = mountDeck(deck, {  at: MONDAY, world: recording.world, log: (line) => logs.push(line) });
    await flush();
    running.perform(replace());
    await flush();
    expect(running.key(0, 0).texts).toEqual(["plain"]);
    expect(recording.runs).toEqual([]);
    expect(running.read(nested).value).toStrictEqual({ entry: { ended: false, extra: 0 } });
    expect(logs).toEqual([`replace was not performed: nested: a write outside its shape was refused: $.entry: ${PLAIN_DATA_REFUSAL}`]);
  });

  it("refuses a class list item from a press before running it", async () => {
    const listed = defineKeptSource({ name: "listed", shape: { rows: [{ ended: "boolean", extra: "integer" }] }, initial: { rows: [] } });
    const { add } = defineActions({ add: action(() => undefined, { expect: () => listed.patch(() => ({ rows: [new Entry(true, 5)] })) }) });
    const recording = recordingWorld();
    const logs: string[] = [];
    const running = mountDeck(onePage(), {  at: MONDAY, world: recording.world, log: (line) => logs.push(line) });
    running.read(listed);
    await flush();
    running.perform(add());
    await flush();
    expect(recording.runs).toEqual([]);
    expect(recording.saves).toEqual([]);
    expect(running.read(listed).value).toEqual({ rows: [] });
    expect(logs).toEqual([`add was not performed: listed: a write outside its shape was refused: $.rows[0]: ${PLAIN_DATA_REFUSAL}`]);
  });

  it.each(["nested", "list"] as const)("refuses a class in a run write's %s position", async (position) => {
    const combined = defineKeptSource({ name: "combined", shape: { entry: { ended: "boolean", extra: "integer" }, rows: [{ ended: "boolean", extra: "integer" }] }, initial: { entry: { ended: false, extra: 0 }, rows: [] } });
    const { update } = defineActions({ update: action(() => undefined) });
    const recording = recordingWorld();
    const running = mountDeck(onePage(), {  at: MONDAY, world: recording.world, log: () => undefined });
    running.read(combined);
    await flush();
    running.perform(update());
    const context = recording.runs[0]?.request.context;
    if (context === undefined) throw new Error("The update run must be open.");
    await expect(context.write(combined, (data) => position === "nested" ? { ...data, entry: new Entry(true, 5) } : { ...data, rows: [new Entry(true, 5)] })).rejects.toThrow(`${position === "nested" ? "$.entry" : "$.rows[0]"}: ${PLAIN_DATA_REFUSAL}`);
    expect(recording.saves).toEqual([]);
    expect(running.read(combined).value).toEqual({ entry: { ended: false, extra: 0 }, rows: [] });
  });

  it("refuses an invalid Date at the kept press without starting or saving it", async () => {
    const dated = defineKeptSource({ name: "dated", shape: { at: "date" }, initial: { at: new Date(MONDAY) } });
    const { invalidDate } = defineActions({ invalidDate: action(() => undefined, { expect: () => dated.patch(() => ({ at: new Date("nope") })) }) });
    const recording = recordingWorld();
    const logs: string[] = [];
    const running = mountDeck(onePage(), {  at: MONDAY, world: recording.world, log: (line) => logs.push(line) });
    running.read(dated);
    await flush();
    running.perform(invalidDate());
    await flush();
    expect(recording.runs).toEqual([]);
    expect(recording.saves).toEqual([]);
    expect(running.read(dated).value).toEqual({ at: MONDAY });
    expect(logs).toEqual(["invalidDate was not performed: dated: a write outside its shape was refused: $.at: expected a date, got Date(invalid)"]);
  });

  it.each([false, true])("a refused class seed leaves the same field take-back with a restart %s", async (restart) => {
    const { seed } = defineActions({ seed: action(() => undefined, { expect: () => work.patch(() => new Entry(true, 5)) }) });
    const recording = recordingWorld();
    const logs: string[] = [];
    let running = mountDeck(onePage(), {  at: MONDAY, world: recording.world, log: (line) => logs.push(line) });
    running.read(work);
    await flush();
    running.perform(seed());
    await flush();
    expect(recording.saves).toEqual([]);
    expect(recording.runs).toEqual([]);
    expect(logs).toEqual([`seed was not performed: work: a write outside its shape was refused: $: ${PLAIN_DATA_REFUSAL}`]);
    if (restart) {
      running.stop();
      running = mountDeck(onePage(), {  at: MONDAY, world: recording.world, log: () => undefined });
      running.read(work);
      await flush();
    }
    expect(recording.keptReads.get("work")).toBe(restart ? 2 : 1);
    expect(running.read(work).value).toStrictEqual({ ended: false, extra: 0 });
    running.perform(end());
    running.perform(annotate(7));
    recording.runs.find(({ request }) => request.action === "annotate")?.work();
    await flush();
    recording.runs.find(({ request }) => request.action === "end")?.fail("ending failed");
    await flush();
    expect(running.read(work).value).toStrictEqual({ ended: false, extra: 7 });
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["end", "annotate"]);
    expect(recording.stored.get("work")).toEqual({ ended: false, extra: 7 });
  });

  it.each([false, true])("treats null-prototype whole records as plain when a later write is %s", async (laterWrite) => {
    const initial = { ended: false, extra: 0 };
    Object.setPrototypeOf(initial, null);
    const entry = defineKeptSource({ name: "entry", shape: { ended: "boolean", extra: "integer" }, initial });
    const { finish, update } = defineActions({
      finish: action(() => undefined, { expect: () => entry.patch((data) => {
        const written = { ...data, ended: true };
        Object.setPrototypeOf(written, null);
        return written;
      }) }),
      update: action(() => undefined, { expect: () => entry.patch((data) => {
        const written = { ...data, extra: 7 };
        Object.setPrototypeOf(written, null);
        return written;
      }) }),
    });
    const recording = recordingWorld();
    const running = mountDeck(onePage(), {  at: MONDAY, world: recording.world, log: () => undefined });
    running.read(entry);
    await flush();
    running.perform(finish());
    if (laterWrite) {
      running.perform(update());
      recording.runs[1]?.work();
    }
    recording.runs[0]?.fail("ending failed");
    await flush();
    const restored = running.read(entry).value;
    expect(restored).toEqual({ ended: false, extra: laterWrite ? 7 : 0 });
    if (restored === undefined) throw new Error("The kept record must be loaded.");
    expect(Object.getPrototypeOf(restored)).toBeNull();
    expect("toString" in restored).toBe(false);
  });

  it("takes back an added empty __proto__ own field instead of reading the prototype", async () => {
    const reserved = defineKeptSource({ name: "reserved", shape: { "__proto__?": { "note?": "string" }, extra: "integer" }, initial: { ["__proto__"]: undefined, extra: 0 } });
    const { add } = defineActions({ add: action(() => undefined, { expect: () => reserved.patch((data) => {
      const written = { ...data };
      Object.defineProperty(written, "__proto__", { value: {}, enumerable: true, configurable: true, writable: true });
      return written;
    }) }) });
    const recording = recordingWorld();
    recording.stored.set("reserved", { extra: 0 });
    const running = mountDeck(onePage(), {  at: MONDAY, world: recording.world, log: () => undefined });
    running.read(reserved);
    await flush();
    running.perform(add());
    expect(running.read(reserved).value).toStrictEqual({ ["__proto__"]: {}, extra: 0 });
    recording.runs[0]?.fail("addition failed");
    await flush();
    expect(running.read(reserved).value).toStrictEqual({ extra: 0 });
    expect(recording.stored.get("reserved")).toStrictEqual({ extra: 0 });
  });

  it("keeps a later empty __proto__ field when the failed press removed another value", async () => {
    const reserved = defineKeptSource({ name: "reserved", shape: { "__proto__?": { "note?": "string" }, extra: "integer" }, initial: { ["__proto__"]: { note: "before" }, extra: 0 } });
    const { remove, replace } = defineActions({
      remove: action(() => undefined, { expect: () => reserved.patch((data) => {
        const written = { ...data };
        Reflect.deleteProperty(written, "__proto__");
        return written;
      }) }),
      replace: action(() => undefined, { expect: () => reserved.patch((data) => {
        const written = { ...data };
        Object.defineProperty(written, "__proto__", { value: {}, enumerable: true, configurable: true, writable: true });
        return written;
      }) }),
    });
    const recording = recordingWorld();
    const running = mountDeck(onePage(), {  at: MONDAY, world: recording.world, log: () => undefined });
    running.read(reserved);
    await flush();
    running.perform(remove());
    running.perform(replace());
    recording.runs[1]?.work();
    await flush();
    expect(running.read(reserved).value).toStrictEqual({ ["__proto__"]: {}, extra: 0 });
    recording.runs[0]?.fail("removal failed");
    await flush();
    expect(running.read(reserved).value).toStrictEqual({ ["__proto__"]: {}, extra: 0 });
    expect(recording.stored.get("reserved")).toStrictEqual({ ["__proto__"]: {}, extra: 0 });
  });

  it("restores a removed optional __proto__ field as its own data property", async () => {
    const reserved = defineKeptSource({ name: "reserved", shape: { "__proto__?": { ended: "boolean" }, extra: "integer" }, initial: { ["__proto__"]: { ended: false }, extra: 0 } });
    const { remove, update } = defineActions({
      remove: action(() => undefined, { expect: () => reserved.patch((data) => {
        // The shape allows absence as well as undefined for this field.
        const removed = { ...data };
        Reflect.deleteProperty(removed, "__proto__");
        return removed;
      }) }),
      update: action(() => undefined, { expect: () => reserved.patch((data) => ({ ...data, extra: 7 })) }),
    });
    const recording = recordingWorld();
    const running = mountDeck(onePage(), {  at: MONDAY, world: recording.world, log: () => undefined });
    running.read(reserved);
    await flush();
    running.perform(remove());
    running.perform(update());
    recording.runs[1]?.work();
    recording.runs[0]?.fail("removal failed");
    await flush();
    expect(running.read(reserved).value).toStrictEqual({ ["__proto__"]: { ended: false }, extra: 7 });
    expect(recording.stored.get("reserved")).toStrictEqual({ ["__proto__"]: { ended: false }, extra: 7 });
  });

  it("plans an exclusive press against the same take-back that supersession applies", async () => {
    const { finish, next } = defineActions({ exclusive: true }, {
      finish: action(() => undefined, { expect: () => work.patch((data) => ({ ...data, ended: true })) }),
      next: action(() => undefined, { expect: () => work.patch((data) => ({ ...data, extra: data.extra + (data.ended ? 100 : 1) })) }),
    });
    const recording = recordingWorld();
    const running = mountDeck(onePage(), {  at: MONDAY, world: recording.world });
    running.read(work);
    await flush();
    running.perform(finish());
    running.perform(annotate(7));
    recording.runs[1]?.work();
    await flush();
    running.perform(next());
    await flush();
    expect(running.read(work).value).toEqual({ ended: false, extra: 8 });
    expect(recording.runs[0]?.request.context.signal.aborted).toBe(true);
  });
});

/**
 * Owed work can inspect the saved end marker after a failure or restart.
 * These checks deliver the end action explicitly: scheduling it from a
 * due moment belongs to the separate due-work contract, not this fixture.
 */
describe("kept end markers across later writes and restart", () => {
  /** A past end lets the proposed due predicate decide from the resulting data alone. */
  const END = new Date("2026-11-02T18:05:00.000Z");
  const AT = new Date("2026-11-02T18:30:00.000Z");

  it.each([
    ["annotation", false], ["annotation", true],
    ["same field", false], ["same field", true],
  ] as const)("keeps the right end marker after a later %s, with restart %s", async (later, restart) => {
    const focus = defineKeptSource({ name: "focus", shape: { endsAt: "date", "ended?": "boolean", extra: "integer" }, initial: { endsAt: END, ended: undefined, extra: 0 } });
    // The later action is independent, so its success must not cancel the
    // pending end before the failure comparison can inspect the two writes.
    const { endFocus, annotate, reviseEnd } = defineActions({
      endFocus: action<{ readonly late: boolean }>(() => undefined, { expect: () => focus.patch((data) => ({ ...data, ended: true })) }),
      annotate: action<number>(() => undefined, { expect: (extra) => focus.patch((data) => ({ ...data, extra })) }),
      reviseEnd: action<boolean>(() => undefined, { expect: (ended) => focus.patch((data) => ({ ...data, ended })) }),
    });
    const recording = recordingWorld();
    recording.stored.set("focus", { endsAt: END.toISOString(), extra: 0 });
    const logs: string[] = [];
    const first = mountDeck(onePage(), {  at: AT, world: recording.world, log: (line) => logs.push(line) });
    first.read(focus);
    await flush();
    first.perform(endFocus({ late: true }));
    await flush();
    first.perform(later === "annotation" ? annotate(7) : reviseEnd(false));
    recording.runs[1]?.work();
    await flush();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["endFocus", later === "annotation" ? "annotate" : "reviseEnd"]);
    expect(first.read(focus).value).toStrictEqual(later === "annotation" ? { endsAt: END, ended: true, extra: 7 } : { endsAt: END, ended: false, extra: 0 });
    const savesBeforeFailure = recording.saves.length;
    recording.runs[0]?.fail("the Shortcut failed");
    await flush();
    const beforeRestart = first.read(focus).value;
    const expected = later === "annotation" ? { endsAt: END, extra: 7 } : { endsAt: END, ended: false, extra: 0 };
    if (restart) {
      first.stop();
      const second = mountDeck(onePage(), {  at: AT, world: recording.world, log: (line) => logs.push(line) });
      second.read(focus);
      await flush();
      expect(second.read(focus)).toMatchObject({ value: expected, expected: false, stale: false });
      expect(second.read(focus).value).toStrictEqual(expected);
      second.stop();
    } else first.stop();
    expect(beforeRestart).toStrictEqual(expected);
    expect(recording.stored.get("focus")).toStrictEqual({ ...expected, endsAt: END.toISOString() });
    expect(recording.keptReads.get("focus")).toBe(restart ? 2 : 1);
    if (later === "same field") expect(recording.saves).toHaveLength(savesBeforeFailure);
    expect(logs).toEqual(["endFocus failed: the Shortcut failed"]);
  });

  it("restarts with an open end still kept and ignores its later failure", async () => {
    const recording = recordingWorld();
    const logs: string[] = [];
    const first = mountDeck(onePage(), {  at: AT, world: recording.world, log: (line) => logs.push(line) });
    first.read(work);
    await flush();
    first.perform(end());
    await flush();
    first.perform(annotate(7));
    recording.runs[1]?.work();
    await flush();
    expect(first.read(work)).toMatchObject({ value: { ended: true, extra: 7 }, expected: true });
    const savesBeforeStop = [...recording.saves];
    first.stop();
    const second = mountDeck(onePage(), {  at: AT, world: recording.world, log: (line) => logs.push(line) });
    second.read(work);
    await flush();
    expect(second.read(work)).toMatchObject({ value: { ended: true, extra: 7 }, expected: false, stale: false });
    expect(recording.keptReads.get("work")).toBe(2);
    expect(recording.saves).toEqual(savesBeforeStop);
    expect(logs).toEqual([]);
    recording.runs[0]?.fail("ending failed after stop");
    await flush();
    expect(second.read(work)).toMatchObject({ value: { ended: true, extra: 7 }, expected: false });
    expect(recording.saves).toEqual(savesBeforeStop);
    expect(logs).toEqual([]);
    second.stop();
  });
});
