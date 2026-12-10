/** The kept plan uses ordered, shape-checked values without committing cancellation or storage. */
import { describe, expect, it, vi } from "vitest";

import { diagnosticOf } from "../../src/diagnostic-error.js";
import { action, defineActions, defineDeck, defineKeptSource, mountDeck, page, STREAM_DECK_PLUS_XL, type DueWork, type KeptSource } from "../../src/index.js";
import { refusalError, type Refusal } from "../../src/refusal.js";
import { planKeptChanges } from "../../src/runtime.js";
import { schemaFor } from "../../src/schema.js";
import { flush, later, MONDAY, onePage, recordingWorld } from "./helpers.js";

/** A planner source carries held data and the compiled shape used to admit replacements. */
const stateOf = (value: unknown) => ({ value, kept: { internals: { schema: schemaFor({ n: "integer", revision: "integer", "note?": "string" }) } } });

/** Unit cases identify sources by their state and expose the refusal as data. */
const resolveState = (source: ReturnType<typeof stateOf>) => source;
const returnRefusal = (state: ReturnType<typeof stateOf>, refusal: Refusal) => ({ state, refusal });

/** Admission and the original startup checks may each map their own array once. */
class OnceMapped<T> extends Array<T> {
  #mapped = false;

  override map<U>(callback: (value: T, index: number, array: T[]) => U, thisArg?: unknown): U[] {
    if (this.#mapped) throw new Error("the same expectation array was mapped twice");
    this.#mapped = true;
    return super.map(callback, thisArg);
  }
}

describe("planning kept changes", () => {
  it("takes back runs in order and returns only the press's explicit writes", () => {
    const first = stateOf({ n: 2, revision: 5, note: "since the press" });
    const second = stateOf({ n: 2, revision: 0, note: "added" });
    const runs = [
      { takeBacks: [{ state: first, before: { n: 1, revision: 0 }, written: { n: 2, revision: 1 } }] },
      { takeBacks: [
        { state: first, before: { n: 0, revision: 0 }, written: { n: 1, revision: 0 } },
        { state: second, before: { n: 2, revision: 0 }, written: { n: 2, revision: 0, note: "added" } },
      ] },
    ];
    const one = vi.fn<(data: unknown) => unknown>(() => ({ n: -0, revision: 6 }));
    const two = vi.fn<(data: unknown) => unknown>(() => ({ n: 7, revision: 6 }));
    const plan = planKeptChanges({ kind: "press", runs, stateOf: resolveState, ordered: [{ source: first, change: one }, { source: first, change: two }] }, returnRefusal);

    expect(one).toHaveBeenCalledExactlyOnceWith({ n: 0, revision: 5, note: "since the press" });
    expect(two).toHaveBeenCalledExactlyOnceWith({ n: 0, revision: 6 });
    expect(plan).toEqual(new Map([[first, { n: 7, revision: 6 }]]));
    expect(first.value).toEqual({ n: 2, revision: 5, note: "since the press" });
    expect(second.value).toEqual({ n: 2, revision: 0, note: "added" });
  });

  it("advances readiness from a sibling's take-back and records the first input and last result", () => {
    const state = stateOf({ n: 0, revision: 0 });
    const staged = new Map([[state, { n: 2, revision: 4 }]]);
    const takeBacks = [{ state, before: { n: 0, revision: 0 }, written: { n: 2, revision: 0 } }];
    const change = vi.fn<(data: unknown) => unknown>(() => ({ n: 3, revision: 4 }));
    const later = vi.fn<(data: unknown) => unknown>(() => ({ n: 4, revision: 4 }));

    const plan = planKeptChanges({ kind: "readiness", superseded: { takeBacks }, staged, stateOf: resolveState,
      ordered: [{ source: state, change }, { source: state, change: later }] }, returnRefusal);
    expect(plan).toEqual(new Map([[state, { before: { n: 0, revision: 4 }, written: { n: 4, revision: 4 } }]]));
    expect(change).toHaveBeenCalledExactlyOnceWith({ n: 0, revision: 4 });
    expect(later).toHaveBeenCalledExactlyOnceWith({ n: 3, revision: 4 });
    expect(staged.get(state)).toEqual({ n: 4, revision: 4 });
  });

  it("refuses an invalid intermediate change even when the next change would make it valid", () => {
    const first = stateOf({ n: 0, revision: 0 });
    const second = stateOf({ n: 0, revision: 0 });
    const after = vi.fn(() => ({ n: 3, revision: 0 }));
    const plan = planKeptChanges({ kind: "press", runs: [], stateOf: resolveState, ordered: [
      { source: first, change: () => ({ n: 1, revision: 0 }) },
      { source: second, change: () => ({ n: 1.5, revision: 0 }) },
      { source: second, change: after },
    ] }, returnRefusal);

    expect(after).not.toHaveBeenCalled();
    if (!("refusal" in plan)) throw new Error("Expected the intermediate change to be refused");
    expect(plan.state).toBe(second);
    const error = refusalError(plan.refusal);
    expect(error).toBeInstanceOf(Error);
    expect(error.message).toBe("a write outside its shape was refused: $.n: expected an integer, got 1.5");
    expect(diagnosticOf(error)).toBeDefined();
    expect(first.value).toEqual({ n: 0, revision: 0 });
  });

  it("retains the updater's refusal text and stops after that change", () => {
    const state = stateOf({ n: 0, revision: 0 });
    const thrown = Object.defineProperty(new Error(), "message", { value: 42 });
    const after = vi.fn(() => ({ n: 3, revision: 0 }));
    const plan = planKeptChanges({ kind: "press", runs: [], stateOf: resolveState,
      ordered: [{ source: state, change: () => { throw thrown; } }, { source: state, change: after }] }, returnRefusal);

    expect(plan).toEqual({ state, refusal: { refused: "42" } });
    expect(after).not.toHaveBeenCalled();
  });

  it("lets readiness skip a non-record take-back and preserves the dispatch invariant", () => {
    const state = stateOf({ n: 0, revision: 0 });
    const takeBacks = [{ state, before: undefined, written: { n: 0, revision: 0 } }];
    const change = vi.fn<(data: unknown) => unknown>(() => ({ n: 1, revision: 0 }));
    const changes = [{ source: state, change }];

    expect(() => planKeptChanges({ kind: "press", runs: [{ takeBacks }], ordered: changes, stateOf: resolveState }, returnRefusal))
      .toThrow(new TypeError("Kept-source data must be a plain object."));
    expect(change).not.toHaveBeenCalled();
    expect(planKeptChanges({ kind: "readiness", superseded: { takeBacks }, staged: new Map(), ordered: changes, stateOf: resolveState }, returnRefusal))
      .toEqual(new Map([[state, { before: state.value, written: { n: 1, revision: 0 } }]]));
    expect(change).toHaveBeenCalledExactlyOnceWith(state.value);
  });
});

describe("committing a kept plan", () => {
  it.each(["ordinary", "due"] as const)("starts and settles the %s run whose expectation array allows one map per instance", async origin => {
    const moment = later(1000);
    const { change, owed } = defineActions({
      change: action(() => undefined, { expect: () => new OnceMapped(timer.patch(() => ({ n: 1 }))) }),
      owed: action(() => undefined),
    });
    const timer = defineKeptSource({ name: "timer", shape: { n: "integer" }, initial: { n: 0 },
      due: (): DueWork => ({ at: moment, perform: () => origin === "ordinary" ? owed() : change() }) });
    const recording = recordingWorld();
    const running = mountDeck(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], dueSources: [timer] }), {
      at: MONDAY, world: recording.world, log: () => undefined,
    });
    try {
      await flush();
      if (origin === "ordinary") running.perform(change());
      running.advanceTo(moment);
      await flush();
      const [run] = recording.runs;
      expect(recording.runs.map(each => each.request.action)).toEqual(["change"]);
      if (run === undefined) throw new Error("Expected the change to dispatch");
      expect(running.read(timer)).toMatchObject({ value: { n: 1 }, expected: true });
      run.work();
      await flush();

      expect(running.read(timer)).toMatchObject({ value: { n: 1 }, expected: false });
      expect(recording.stored.get("timer")).toEqual({ n: 1 });
      expect(recording.runs.map(each => each.request.action)).toEqual(origin === "ordinary" ? ["change", "owed"] : ["change"]);
    } finally { running.stop(); }
  });

  it.each(["ordinary", "due"] as const)("keeps the %s refusal's order when closing a deck-owned iterator throws", async origin => {
    const moment = later(1000);
    const events: string[] = [];
    const closeError = new Error("expectation iterator could not close");
    /** Closing a partially consumed expectation is observable to the deck. */
    class ObservedPatches<T> extends Array<T> {
      override [Symbol.iterator](): ArrayIterator<T> {
        return Object.defineProperty(super[Symbol.iterator](), "return", { value: () => {
          events.push("closed");
          throw closeError;
        } });
      }
    }
    const { change, owed } = defineActions({
      change: action(() => undefined, { expect: () => new ObservedPatches(timer.patch(() => { throw new Error("declined patch"); })) }),
      owed: action(() => undefined),
    });
    const timer = defineKeptSource({ name: "timer", shape: { n: "integer" }, initial: { n: 0 },
      due: (): DueWork => ({ at: moment, perform: () => origin === "ordinary" ? owed() : change() }) });
    const recording = recordingWorld();
    const running = mountDeck(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], dueSources: [timer] }), {
      at: MONDAY, world: recording.world, log: line => { if (line.includes("was not performed")) events.push(line); },
    });
    try {
      await flush();
      if (origin === "ordinary") expect(() => { running.perform(change()); }).toThrow(closeError);
      running.advanceTo(moment);
      await flush();

      expect(events).toEqual(origin === "ordinary"
        ? ["change was not performed: timer: declined patch", "closed"]
        : ["closed", `timer: what was due at ${moment.toISOString()} was not performed: its effects were refused: timer: declined patch`]);
      expect(recording.runs.map(run => run.request.action)).toEqual(origin === "ordinary" ? ["owed"] : []);
      expect(recording.saves).toEqual([]);
    } finally { running.stop(); }
  });

  it("takes a failed replacement back to the value held after its predecessor's abort callback", async () => {
    const kept = defineKeptSource({ name: "kept", shape: { n: "integer", revision: "integer" }, initial: { n: 0, revision: 0 } });
    const { first, replace } = defineActions({ exclusive: true }, {
      first: action(() => undefined, { expect: () => kept.patch(data => ({ ...data, n: 1 })) }),
      replace: action(() => undefined, { expect: () => kept.patch(data => ({ ...data, n: 2 })) }),
    });
    const { edit } = defineActions({ edit: action(() => undefined) });
    const recording = recordingWorld();
    const running = mountDeck(onePage(), { at: MONDAY, world: recording.world, log: () => undefined });
    try {
      running.read(kept);
      await flush();
      running.perform([edit(), first()]);
      const [editor, predecessor] = recording.runs;
      if (editor === undefined || predecessor === undefined) throw new Error("Expected both runs to start");
      predecessor.request.context.signal.addEventListener("abort", () => {
        void editor.request.context.write(kept, data => ({ ...data, revision: 3 }));
      }, { once: true });

      running.perform(replace());
      expect(running.read(kept).value).toEqual({ n: 2, revision: 0 });
      const replacement = recording.runs[2];
      if (replacement === undefined) throw new Error("Expected the replacement to start");
      replacement.fail("offline");
      await flush();
      expect(running.read(kept).value).toEqual({ n: 0, revision: 3 });
      expect(recording.stored.get("kept")).toEqual({ n: 0, revision: 3 });
    } finally { running.stop(); }
  });

  it.each(["revision", "n"] as const)("preserves the saved outcome when a due log adds a throwing getter on %s", async field => {
    const moment = later(1000);
    const second = defineKeptSource({ name: "second", shape: { n: "integer", revision: "integer" }, initial: { n: 0, revision: 0 } });
    const { due, edit } = defineActions({
      due: action(() => undefined, { expect: () => [first.patch(() => ({ n: 1 })), second.patch(data => ({ ...data, n: 1 }))] }),
      edit: action(() => undefined),
    });
    const first = defineKeptSource({ name: "first", shape: { n: "integer" }, initial: { n: 0 }, due: (): DueWork => ({ at: moment, perform: () => due() }) });
    const recording = recordingWorld();
    const lines: string[] = [];
    const unreadable = vi.fn(() => { throw new Error("the log callback made this field unreadable"); });
    const reporting = vi.spyOn(console, "error").mockImplementation(() => undefined);
    let newer: unknown;
    const running = mountDeck(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], dueSources: [first] }), {
      at: MONDAY, world: recording.world, log: line => {
        lines.push(line);
        if (line.includes("take-back of first:")) {
          const editor = recording.runs.find(run => run.request.action === "edit");
          if (editor === undefined) throw new Error("Expected the editor to start");
          void editor.request.context.write(second, data => ({ ...data, n: 5 }));
          const held = running.read(second).value;
          if (held === undefined) throw new Error("Expected the editor's value to be held");
          newer = held;
          // A log callback can mutate a held object after restoration was planned.
          Object.defineProperty(held, field, { enumerable: true, get: unreadable });
        }
      },
    });
    try {
      running.read(second);
      await flush();
      running.advanceTo(moment);
      running.perform(edit());
      await flush();
      const run = recording.runs.find(run => run.request.action === "due");
      if (run === undefined) throw new Error("Expected due work to start");
      run.fail("offline");
      await flush();

      const prefix = `first: what was due at ${moment.toISOString()}: due failed: offline; take-back of `;
      const takeBack = lines.filter(line => line.includes("take-back of"));
      const firstLine = `${prefix}first: all changed fields restored in memory`;
      expect(newer).toBeDefined();
      if (field === "revision") {
        expect(takeBack).toEqual([firstLine, `${prefix}second: no changed fields restored in memory`]);
        expect(unreadable).not.toHaveBeenCalled();
        expect(reporting).not.toHaveBeenCalled();
        expect(running.read(second)).toMatchObject({ value: { n: 0, revision: 0 }, expected: false });
        expect(recording.stored.get("first")).toEqual({ n: 0 });
        expect(recording.stored.get("second")).toEqual({ n: 0, revision: 0 });
      } else {
        expect(takeBack).toEqual([firstLine]);
        expect(unreadable).toHaveBeenCalledTimes(1);
        expect(reporting).toHaveBeenCalledWith(expect.stringContaining("Deck callback failed: Error: the log callback made this field unreadable"));
        expect(recording.stored.get("second")).toEqual({ n: 5, revision: 0 });
        expect(Object.is(running.read(second).value, newer)).toBe(true);
        expect(recording.stored.get("first")).toEqual({ n: 1 });
        expect(recording.saves.filter(save => save.source === "second")).toHaveLength(2);
      }
    } finally {
      running.stop();
      reporting.mockRestore();
    }
  });
});

/** Target the plan's source-state keys without changing unrelated Map operations. */
function isStateOf(key: unknown, source: KeptSource<unknown>): boolean {
  return typeof key === "object" && key !== null && "source" in key && key.source === source;
}

/* eslint-disable @typescript-eslint/unbound-method -- Keep method identity for restoration and always call originals with an explicit Map receiver. */
const mapGet: (this: Map<unknown, unknown>, key: unknown) => unknown = Map.prototype.get;
const mapHas: (this: Map<unknown, unknown>, key: unknown) => boolean = Map.prototype.has;
const mapKeys: (this: Map<unknown, unknown>) => MapIterator<unknown> = Map.prototype.keys;
const mapValues: (this: Map<unknown, unknown>) => MapIterator<unknown> = Map.prototype.values;
const mapEntries: (this: Map<unknown, unknown>) => MapIterator<[unknown, unknown]> = Map.prototype[Symbol.iterator];
/* eslint-enable @typescript-eslint/unbound-method */

describe("kept plans across deck callbacks", () => {
  it.each(["loaded", "load-deferred"] as const)("keeps and settles the validated %s write after overtaking due work", async timing => {
    const note = defineKeptSource({ name: "note", shape: { n: "integer" }, initial: { n: 0 } });
    const { due, edit } = defineActions({ due: action(() => undefined), edit: action(() => undefined) });
    const moment = later(1000);
    const clock = defineKeptSource({ name: "clock", shape: { n: "integer" }, initial: { n: 0 }, due: (): DueWork => ({ at: moment, perform: () => due() }) });
    const recording = recordingWorld();
    const load = Promise.withResolvers<unknown>();
    const reporting = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const running = mountDeck(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], dueSources: [clock] }), {
      at: MONDAY,
      world: { ...recording.world, load: source => source === note && timing === "load-deferred" ? load.promise : recording.world.load(source) },
      log: () => undefined,
    });
    try {
      await flush();
      running.advanceTo(moment);
      running.perform(edit());
      const [scheduled, editor] = recording.runs;
      if (scheduled === undefined || editor === undefined) throw new Error("Expected both runs to dispatch");
      if (timing === "loaded") await editor.request.context.write(note, () => ({ n: 2 }));
      let dueOutcome = "waiting";
      const parked = scheduled.request.context.write(note, () => ({ n: 99 })).then(() => { dueOutcome = "applied"; }, () => { dueOutcome = "refused"; });
      await flush();
      expect(dueOutcome).toBe("waiting");
      scheduled.request.context.signal.addEventListener("abort", () => {
        Map.prototype.get = function (key: unknown): unknown {
          if (!isStateOf(key, note)) return mapGet.call(this, key);
          if (timing === "load-deferred") throw new Error("the validated write must survive this callback");
          return { n: "outside the shape" };
        };
      }, { once: true });

      let outcome = "pending";
      void editor.request.context.write(note, () => ({ n: 3 })).then(() => { outcome = "applied"; }, () => { outcome = "refused"; });
      if (timing === "load-deferred") load.resolve(undefined);
      await flush();
      await parked;
      Map.prototype.get = mapGet;
      running.stop();
      await flush();

      expect(dueOutcome).toBe("refused");
      expect(scheduled.request.context.signal.aborted).toBe(true);
      expect(outcome).toBe("applied");
      expect(recording.stored.get("note")).toEqual({ n: 3 });
    } finally {
      Map.prototype.get = mapGet;
      running.stop();
      reporting.mockRestore();
    }
  });

  it("keeps a replacement's expectation when its predecessor changes how Map values are enumerated", async () => {
    const note = defineKeptSource({ name: "note", shape: { n: "integer" }, initial: { n: 0 } });
    const { first, replace } = defineActions({ exclusive: true }, {
      first: action(() => undefined, { expect: () => note.patch(() => ({ n: 1 })) }),
      replace: action(() => undefined, { expect: () => note.patch(() => ({ n: 2 })) }),
    });
    const recording = recordingWorld();
    const running = mountDeck(onePage(), { at: MONDAY, world: recording.world });
    try {
      running.read(note);
      await flush();
      running.perform(first());
      const [predecessor] = recording.runs;
      if (predecessor === undefined) throw new Error("Expected the predecessor to dispatch");
      predecessor.request.context.signal.addEventListener("abort", () => {
        Map.prototype.values = function (): MapIterator<unknown> {
          return mapValues.call(isStateOf(mapKeys.call(this).next().value, note) ? new Map() : this);
        };
      }, { once: true });
      running.perform(replace());
      Map.prototype.values = mapValues;
      await flush();

      expect(recording.runs.map(run => run.request.action)).toEqual(["first", "replace"]);
      expect(running.read(note)).toMatchObject({ value: { n: 2 }, expected: true });
      expect(recording.stored.get("note")).toEqual({ n: 2 });
    } finally {
      Map.prototype.values = mapValues;
      running.stop();
    }
  });

  it("takes back a failed run when its failure log changes Map membership tests", async () => {
    const note = defineKeptSource({ name: "note", shape: { n: "integer" }, initial: { n: 0 } });
    const { change } = defineActions({ change: action(() => undefined, { expect: () => note.patch(() => ({ n: 1 })) }) });
    const recording = recordingWorld();
    const reporting = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const running = mountDeck(onePage(), { at: MONDAY, world: recording.world, log: line => {
      if (line !== "change failed: offline") return;
      Map.prototype.has = function (key: unknown): boolean {
        if (!isStateOf(key, note)) return mapHas.call(this, key);
        Map.prototype.has = mapHas;
        throw new Error("take-back must use the captured value");
      };
    } });
    try {
      running.read(note);
      await flush();
      running.perform(change());
      const [run] = recording.runs;
      if (run === undefined) throw new Error("Expected the run to dispatch");
      run.fail("offline");
      await flush();
      Map.prototype.has = mapHas;

      expect(running.read(note)).toMatchObject({ value: { n: 0 }, expected: false });
      expect(recording.stored.get("note")).toEqual({ n: 0 });
    } finally {
      Map.prototype.has = mapHas;
      running.stop();
      reporting.mockRestore();
    }
  });

  it("uses the validated press update without an extra Map lookup after its patch", async () => {
    const note = defineKeptSource({ name: "note", shape: { n: "integer" }, initial: { n: 0 } });
    const { change } = defineActions({ change: action(() => undefined, { expect: () => note.patch(() => {
      Map.prototype.get = function (key: unknown): unknown {
        if (isStateOf(key, note)) throw new Error("extra lookup after the patch");
        return mapGet.call(this, key);
      };
      return { n: 1 };
    }) }) });
    const recording = recordingWorld();
    const running = mountDeck(onePage(), { at: MONDAY, world: recording.world });
    try {
      running.read(note);
      await flush();
      running.perform(change());
      Map.prototype.get = mapGet;
      await flush();

      expect(recording.stored.get("note")).toEqual({ n: 1 });
    } finally {
      Map.prototype.get = mapGet;
      running.stop();
    }
  });

  it("uses a restored press value when a deck callback makes membership truthy", async () => {
    const note = defineKeptSource({ name: "note", shape: { n: "integer" }, initial: { n: 0 } });
    const { first, replace } = defineActions({ exclusive: true }, {
      first: action(() => undefined, { expect: () => note.patch(() => ({ n: 1 })) }),
      replace: action(() => undefined, { expect: () => {
        Object.defineProperty(Map.prototype, "has", { value(this: Map<unknown, unknown>, key: unknown) {
          const present = mapHas.call(this, key);
          return present && isStateOf(key, note) ? 1 : present;
        } });
        return note.patch(data => ({ n: data.n + 2 }));
      } }),
    });
    const recording = recordingWorld();
    const running = mountDeck(onePage(), { at: MONDAY, world: recording.world });
    try {
      running.read(note);
      await flush();
      running.perform(first());
      running.perform(replace());
      Map.prototype.has = mapHas;
      await flush();

      expect(recording.stored.get("note")).toEqual({ n: 2 });
    } finally {
      Map.prototype.has = mapHas;
      running.stop();
    }
  });

  it("carries due readiness forward without enumerating its staged values after a patch", async () => {
    const moment = later(1000);
    let calls = 0;
    const { change } = defineActions({ change: action(() => undefined, { expect: () => note.patch(() => {
      calls += 1;
      if (calls === 1) {
        Map.prototype[Symbol.iterator] = function (): MapIterator<[unknown, unknown]> {
          if (isStateOf(mapKeys.call(this).next().value, note)) throw new Error("extra enumeration after readiness's patch");
          return mapEntries.call(this);
        };
      } else Map.prototype[Symbol.iterator] = mapEntries;
      return { n: 1 };
    }) }) });
    const note = defineKeptSource({ name: "note", shape: { n: "integer" }, initial: { n: 0 }, due: (): DueWork => ({ at: moment, perform: () => change() }) });
    const recording = recordingWorld();
    const running = mountDeck(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], dueSources: [note] }), {
      at: MONDAY, world: recording.world, log: () => undefined,
    });
    try {
      await flush();
      running.advanceTo(moment);
      Map.prototype[Symbol.iterator] = mapEntries;
      await flush();

      expect(recording.runs.map(run => run.request.action)).toEqual(["change"]);
      expect(recording.stored.get("note")).toEqual({ n: 1 });
    } finally {
      Map.prototype[Symbol.iterator] = mapEntries;
      running.stop();
    }
  });
});
