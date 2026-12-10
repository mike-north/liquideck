/** The host owns one retirement deadline and distinct release/termination cleanup bounds. */
import { noSecrets } from "@liquideck/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STREAM_DECK_PLUS_XL, defineDeck, page, mountDeck, liveWorld } from "@liquideck/core";
import { DeckWorker, type ShellOptions } from "../../src/live/shell.js";
import type { FromWorker, ToWorker } from "../../src/live/protocol.js";

/** A reachable worker can independently stall saves, release, history or native termination. */
const control = vi.hoisted(() => ({
  pending: false, saving: false, history: true, release: true, join: true,
  sends: [] as ToWorker[], reports: [] as Extract<FromWorker, { readonly type: "openRuns" }>[], withholdReport: false, emit: vi.fn<(message: FromWorker) => void>(),
  terminate: vi.fn(),
}));
vi.mock("node:worker_threads", async () => {
  const { EventEmitter } = await import("node:events");
  return { Worker: class extends EventEmitter {
    constructor() { super(); control.emit.mockImplementation(message => { this.emit("message", message); }); }
    postMessage(message: ToWorker): void {
      control.sends.push(message);
      if (message.type === "retire" && control.history) control.emit({ type: "retired", history: mountDeck(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [])] }), {  at: new Date(0), world: liveWorld({ secrets: noSecrets }) }).handover.retire() });
      if (message.type === "openRuns") {
        const report: Extract<FromWorker, { readonly type: "openRuns" }> = { type: "openRuns", id: message.id, count: 0, pending: control.pending, saving: control.saving };
        control.reports.push(report);
        if (!control.withholdReport) control.emit(report);
      }
      if (message.type === "release" && control.release) control.emit({ type: "released", receipt: "unknown" });
      if (message.type === "stop") control.emit({ type: "stopped" });
    }
    terminate(): Promise<number> {
      control.terminate();
      return control.join ? Promise.resolve(0) : new Promise(() => undefined);
    }
  } };
});

beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(0);
  Object.assign(control, { pending: false, saving: false, history: true, release: true, join: true, sends: [], reports: [], withholdReport: false });
  control.terminate.mockClear(); control.emit.mockClear();
});
afterEach(() => { vi.useRealTimers(); });

/** No filesystem, SDK or native thread participates in these clock-boundary tests. */
function worker() {
  const logs: string[] = [];
  const options: ShellOptions = { folder: "/private/tmp/unused", profileKey: { name: "ordinary", deviceType: 13, pageCount: 1 }, log: line => { logs.push(line); } };
  const deck = new DeckWorker("/private/tmp/unused-worker", options, () => ({ HOME: "/private/tmp/unused-home" }), () => undefined, () => undefined);
  control.emit({ type: "mounted" });
  return { deck, logs, shutdown: new AbortController() };
}

it("preserves the original SDK error when replay output fails", async () => {
  const { deck, shutdown } = worker();
  const failure = new TypeError("Image refused");
  const send = vi.fn<() => Promise<void>>().mockRejectedValue(failure);
  await expect(deck.output(send, shutdown.signal)).rejects.toBe(failure);
});

it("reports an SDK rejection with no reason as an error with the stringified reason", async () => {
  const { deck, shutdown } = worker();
  const send = vi.fn<() => Promise<void>>().mockRejectedValue(undefined);
  await expect(deck.output(send, shutdown.signal)).rejects.toStrictEqual(new Error("undefined"));
});

// Every timing boundary runs twenty times with the same controlled clock.
describe.each(Array.from({ length: 20 }, (_, index) => index + 1))("retirement clock repetition %i", () => {
  it("finishes early only after the covering save settles, even with zero executions", async () => {
    const { deck, shutdown } = worker();
    control.pending = true; control.saving = true;
    await deck.retire(shutdown.signal);
    let ended = false;
    const settling = deck.settle(shutdown.signal).then(() => { ended = true; });
    await vi.advanceTimersByTimeAsync(600);
    expect(ended).toBe(false);
    control.pending = false; control.saving = false;
    await vi.advanceTimersByTimeAsync(10);
    await settling;
    expect(ended).toBe(true);
    expect(Date.now()).toBe(610);
  });

  it("uses only the time remaining after the first retire request, without a second grace", async () => {
    const { deck, logs, shutdown } = worker();
    control.pending = true; control.saving = true;
    await deck.retire(shutdown.signal);
    await vi.advanceTimersByTimeAsync(700);
    let ended = false;
    const settling = deck.settle(shutdown.signal).then(() => { ended = true; });
    await vi.advanceTimersByTimeAsync(299);
    expect(ended).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await settling;
    expect(ended).toBe(true);
    expect(logs.filter(line => line === "kept data: save drain reached the retirement deadline; some accepted changes may not have been saved")).toHaveLength(1);
  });

  it("does not restart retirement for a duplicate retire request", async () => {
    const { deck, shutdown } = worker();
    control.pending = true; control.saving = true;
    await deck.retire(shutdown.signal);
    await vi.advanceTimersByTimeAsync(700);
    await deck.retire(shutdown.signal);
    let ended = false;
    const settling = deck.settle(shutdown.signal).then(() => { ended = true; });
    await vi.advanceTimersByTimeAsync(299);
    expect(ended).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(ended).toBe(true);
    expect(control.sends.filter(message => message.type === "retire")).toEqual([{ type: "retire" }]);
    await settling;
  });

  it("finishes when a later report settles accepted work and covering saves", async () => {
    const { deck, logs, shutdown } = worker();
    control.pending = true; control.saving = true;
    await deck.retire(shutdown.signal);
    let ended = false;
    const settling = deck.settle(shutdown.signal).then(() => { ended = true; });
    await vi.advanceTimersByTimeAsync(400);
    expect(ended).toBe(false);
    control.pending = false; control.saving = false;
    await vi.advanceTimersByTimeAsync(10);
    await settling;
    expect(ended).toBe(true);
    expect(logs).toEqual([]);
    expect(Date.now()).toBe(410);
  });

  it("does not use a save-free sample to certify later unconfirmed accepted work", async () => {
    const { deck, logs, shutdown } = worker();
    control.pending = true; control.saving = false;
    await deck.retire(shutdown.signal);
    const settling = deck.settle(shutdown.signal);
    await vi.advanceTimersByTimeAsync(989);
    const lastDelivered = control.reports.at(-1);
    expect(lastDelivered).toMatchObject({ pending: true, saving: false });
    // The worker's next report has a new save, but never reaches the host.
    // Unsettled accepted work cannot certify that the older sample stayed true.
    control.saving = true; control.withholdReport = true;
    await vi.advanceTimersByTimeAsync(1);
    const unanswered = control.reports.at(-1);
    expect(unanswered).toMatchObject({ pending: true, saving: true });
    expect(unanswered?.id).toBeGreaterThan(lastDelivered?.id ?? 0);
    expect(control.emit).not.toHaveBeenCalledWith(unanswered);
    await vi.advanceTimersByTimeAsync(10);
    await settling;
    expect(logs).toContain("kept data: save drain reached the retirement deadline; some accepted changes may not have been saved");
  });

  it("bounds an unanswered release at two seconds without claiming revocation", async () => {
    const { deck } = worker();
    control.release = false;
    let done = false;
    const release = deck.release().then(() => { done = true; });
    await vi.advanceTimersByTimeAsync(1_999);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await release;
    expect(done).toBe(true);
    expect(deck.filesRevoked).toBe(false);
  });

  it("does not treat worker failure as release or shorten the two-second unconfirmed bound", async () => {
    const { deck } = worker();
    control.release = false;
    let done = false;
    const release = deck.release().then(() => { done = true; });
    control.emit({ type: "failed", reason: "unreachable writer" });
    await vi.advanceTimersByTimeAsync(1_999);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await release;
    expect(done).toBe(true);
    expect(deck.filesRevoked).toBe(false);
  });

  it("keeps a failed ten-second native join owned and unconfirmed on a later stop", async () => {
    const { deck } = worker();
    control.join = false;
    const first = expect(deck.stop()).rejects.toThrow("did not terminate within 10 seconds");
    await vi.advanceTimersByTimeAsync(10_000);
    await first;
    expect(deck.filesRevoked).toBe(false);
    const second = expect(deck.stop()).rejects.toThrow("did not terminate within 10 seconds");
    await vi.advanceTimersByTimeAsync(10_000);
    await second;
    expect(control.terminate).toHaveBeenCalledTimes(1);
  });

  it("shares stop acknowledgement across concurrent native joins without adding cleanup time", async () => {
    const { deck } = worker();
    control.join = false;
    const first = expect(deck.stop()).rejects.toThrow("did not terminate within 10 seconds");
    const second = expect(deck.stop()).rejects.toThrow("did not terminate within 10 seconds");
    await vi.advanceTimersByTimeAsync(10_000);
    await Promise.all([first, second]);
    expect(control.sends.filter(message => message.type === "stop")).toHaveLength(1);
    expect(control.terminate).toHaveBeenCalledTimes(1);
  });

  it("retains confirmed release evidence despite an unrelated failed native join", async () => {
    const { deck } = worker();
    await deck.release();
    expect(deck.filesRevoked).toBe(true);
    control.join = false;
    const stopped = expect(deck.stop()).rejects.toThrow("did not terminate within 10 seconds");
    await vi.advanceTimersByTimeAsync(10_000);
    await stopped;
    expect(deck.filesRevoked).toBe(true);
  });
});
