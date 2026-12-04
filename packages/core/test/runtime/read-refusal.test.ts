/** A failed kept load records the adapter's reason independently of read availability. */
import { describe, expect, it } from "vitest";

import { action, defineActions, defineKeptSource, defineUndo, mountDeck } from "../../src/index.js";
import { flush, MONDAY, onePage, recordingWorld } from "./helpers.js";

/** A class field can shadow Error.prototype.message without supplying text. */
class StorageError extends Error {
  override message!: string;
}

describe("kept load refusals", () => {
  it.each([
    { kind: "undefined Error.message", failure: new StorageError(), stale: false, logReason: "undefined", readReason: "it has not loaded" },
    { kind: "null Error.message", failure: Object.defineProperty(new StorageError(), "message", { value: null }), stale: true, logReason: "null", readReason: "it has not loaded" },
    { kind: "numeric Error.message", failure: Object.defineProperty(new StorageError(), "message", { value: 42 }), stale: true, logReason: "42", readReason: "42" },
    { kind: "unprintable Error.message", failure: Object.defineProperty(new StorageError(), "message", { value: { toString() { throw new Error("cannot print failure"); } } }),
      stale: true, logReason: "<unprintable value>", readReason: "<unprintable value>" },
    { kind: "bare undefined rejection", failure: undefined, stale: true, logReason: "undefined", readReason: "undefined" },
    { kind: "bare null rejection", failure: null, stale: true, logReason: "null", readReason: "null" },
  ])("reports $kind while rejecting a kept read", async ({ failure, stale, logReason, readReason }) => {
    const note = defineKeptSource({ name: "note", shape: { n: "integer" }, initial: { n: 0 } });
    const { go } = defineActions({ go: action(() => undefined) });
    const recording = recordingWorld();
    const lines: string[] = [];
    const running = mountDeck(onePage(), { at: MONDAY, log: line => lines.push(line), world: {
      ...recording.world,
      load: () => {
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- Storage adapters can reject with a bare value.
        return Promise.reject(failure);
      },
      canRetryLoad: () => false,
    } });
    try {
      running.perform(go());
      const context = recording.runs[0]?.request.context;
      if (context === undefined) throw new Error("Expected the reader to dispatch");
      const reading = context.read(note);
      await expect(reading).rejects.toBeInstanceOf(Error);
      await expect(reading).rejects.toThrow(new Error(`note could not be read: ${readReason}`));
      expect(running.read(note)).toMatchObject({ value: undefined, stale });
      expect(lines).toEqual([`note: could not be read: ${logReason}`]);
    } finally { running.stop(); }
  });

  it("refuses an undo command waiting on a protected load whose error has no message", async () => {
    const slot = defineUndo({ name: "light", shape: {}, start: () => undefined, undo: () => undefined });
    const recording = recordingWorld();
    const load = Promise.withResolvers<unknown>();
    const lines: string[] = [];
    const running = mountDeck(onePage(), { at: MONDAY, log: line => lines.push(line), world: {
      ...recording.world, load: () => load.promise,
    } });
    try {
      running.perform(slot.undo("owed"));
      load.reject(new StorageError());
      await flush();

      expect(lines).toEqual([
        "light: could not be read: undefined",
        "light.undo failed: light could not be read: it has not loaded",
      ]);
      expect(running.read(slot.source).stale).toBe(false);
      expect(recording.runs).toEqual([]);
      expect(recording.saves).toEqual([]);
    } finally { running.stop(); }
  });
});
