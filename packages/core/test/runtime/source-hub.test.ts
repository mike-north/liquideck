/** Public mount behavior when callbacks re-enter source discovery or delivery. */
import { describe, expect, it } from "vitest";
import { action, defineActions, defineFeed, defineSource, mountDeck, type Reading, type World } from "../../src/index.js";
import { MONDAY, flush, later, onePage, recordingWorld } from "./helpers.js";

describe("source callbacks that re-enter the deck", () => {
  it("logs poll recovery before retiring the expected change and publishing the report", async () => {
    const recording = recordingWorld();
    const source = defineSource({ name: "counter", cadenceMs: 1_000, shape: { n: "integer" }, fetch: () => Promise.resolve({ n: 0 }) });
    const fetches: PromiseWithResolvers<unknown>[] = [];
    const world: World = {
      ...recording.world,
      fetch: () => {
        const fetch = Promise.withResolvers<unknown>();
        fetches.push(fetch);
        return fetch.promise;
      },
    };
    const { increment } = defineActions({
      increment: action(() => undefined, { expect: () => source.patch(({ n }) => ({ n: n + 1 })) }),
    });
    const logged: { line: string; reading: Reading<{ n: number }> }[] = [];
    const running = mountDeck(onePage(), { at: MONDAY, world, log: line => {
      logged.push({ line, reading: running.read(source) });
    } });
    try {
      running.read(source);
      await flush();
      fetches[0]?.resolve({ n: 10 });
      await flush();
      running.perform(increment());
      recording.runs[0]?.work();
      await flush();

      running.advanceTo(later(1_000));
      fetches[1]?.reject(new Error("offline"));
      await flush();
      running.advanceTo(later(2_000));
      fetches[2]?.resolve({ n: 20 });
      await flush();

      const previous = { value: { n: 11 }, stale: true, expected: true, missingSecret: undefined };
      expect(logged).toEqual([
        { line: "counter: offline", reading: previous },
        { line: "counter: recovered", reading: previous },
      ]);
      expect(running.read(source)).toEqual({ value: { n: 20 }, stale: false, expected: false, missingSecret: undefined });
      expect(running.handover.openRuns).toBe(0);
    } finally {
      running.stop();
    }
  });

  it("ignores an aborted feed's emit and starts a source discovered during replug in discovery order", async () => {
    const events: string[] = [];
    const feed = defineFeed({ name: "events", keep: 2, shape: { n: "integer" }, connect: () => Promise.resolve() });
    const late = defineSource({ name: "late", shape: { n: "integer" }, fetch: () => Promise.resolve({ n: 0 }) });
    let emit: ((event: unknown) => void) | undefined;
    const world: World = {
      ...recordingWorld().world,
      connect(_source, connection) {
        const first = emit === undefined;
        emit = connection.emit;
        events.push("connect");
        return new Promise(resolve => {
          connection.signal.addEventListener("abort", () => {
            if (first) {
              events.push("abort first connection");
              connection.emit({ n: 99 });
              running.read(late);
            }
            resolve();
          }, { once: true });
        });
      },
      fetch() {
        events.push("fetch");
        return Promise.resolve({ n: 2 });
      },
    };
    const running = mountDeck(onePage(), { at: MONDAY, world });
    try {
      running.read(feed);
      await flush();
      emit?.({ n: 1 });

      running.replugged();
      expect(events).toEqual(["connect", "abort first connection", "connect", "fetch"]);
      await flush();
      expect(running.read(feed).value).toEqual([{ n: 1, at: MONDAY, seq: 1 }]);
      expect(running.read(late).value).toEqual({ n: 2 });
      expect(events).toHaveLength(4);
    } finally {
      running.stop();
    }
  });

  it("applies an overlay appended during a read and propagates its original thrown error", async () => {
    const recording = recordingWorld();
    const source = defineSource({ name: "counter", shape: { n: "integer" }, fetch: () => Promise.resolve({ n: 0 }) });
    const calls: number[] = [];
    const failure = new RangeError("cannot project this reading");
    const { second } = defineActions({ second: action(() => undefined, { expect: () => source.patch(({ n }) => {
      calls.push(n);
      throw failure;
    }) }) });
    let appended = false;
    const { first } = defineActions({ first: action(() => undefined, { expect: () => source.patch(({ n }) => {
      calls.push(n);
      if (!appended) {
        appended = true;
        running.perform(second());
      }
      return { n: n + 1 };
    }) }) });
    const running = mountDeck(onePage(), { at: MONDAY, world: recording.world, log: () => undefined });
    try {
      running.read(source);
      await flush();
      recording.answer(source, { n: 5 });
      await flush();
      running.perform(first());

      expect(() => running.read(source)).toThrow(failure);
      expect(calls).toEqual([5, 6]);
      expect(recording.runs.map(run => run.request.action)).toEqual(["first", "second"]);
      recording.runs[0]?.fail("first refused");
      recording.runs[1]?.fail("second refused");
      await flush();
      expect(running.read(source)).toEqual({ value: { n: 5 }, stale: false, expected: false, missingSecret: undefined });
      expect(running.handover.openRuns).toBe(0);
    } finally {
      running.stop();
    }
  });
});
