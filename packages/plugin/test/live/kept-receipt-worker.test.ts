/** The worker forwards history and kept-data evidence across the mount boundary. */
import { noSecrets } from "@liquideck/core";
import type { EventEmitter } from "node:events";
import { STREAM_DECK_PLUS_XL, defineDeck, liveWorld, mountDeck, page, type Deck, type Handover } from "@liquideck/core";
import { expect, it, vi } from "vitest";
import type { FromWorker, ToWorker } from "../../src/live/protocol.js";

/** Native I/O is unnecessary: a deferred deck module exposes the pre-mount message boundary. */
const control = vi.hoisted(() => ({
  port: undefined as EventEmitter | undefined,
  entered: Promise.withResolvers<undefined>(),
  loaded: Promise.withResolvers<Deck>(),
  sent: [] as FromWorker[], order: [] as string[],
  commit: vi.fn<Handover["commit"]>(),
  commitWithoutHistory: vi.fn<Handover["commitWithoutHistory"]>(),
  retire: vi.fn<Handover["retire"]>(),
  receive: vi.fn(),
  invalidate: vi.fn(),
}));
vi.mock("node:worker_threads", async () => {
  const { EventEmitter } = await import("node:events");
  class Port extends EventEmitter {
    postMessage(message: FromWorker): void {
      control.sent.push(message);
      if (message.type === "mounted") control.order.push("mounted");
    }
  }
  const parentPort = new Port(); control.port = parentPort;
  return { parentPort, workerData: { profileName: "ordinary", clock: new SharedArrayBuffer(16) } };
});
vi.mock("../../src/deck-console.js", () => ({ routeConsole: () => undefined }));
vi.mock("../../src/deck-module.js", () => ({ loadDeckModule: () => {
  control.entered.resolve(undefined);
  return control.loaded.promise;
} }));
vi.mock("@liquideck/stream-deck-app", async importOriginal => ({ ...await importOriginal<typeof import("@liquideck/stream-deck-app")>(), hostDeck: () => ({
  handover: {
    commit: control.commit,
    commitWithoutHistory: control.commitWithoutHistory,
    retire: control.retire,
    receiveKeptReceipt: control.receive,
    invalidateKeptReceipt: () => { control.invalidate(); control.order.push("invalidated"); },
  },
}) }));

it("honors pre-mount invalidation and forwards the installed shell's hand-over messages", async () => {
  const importing = import("../../src/live/deck-worker.js");
  await control.entered.promise;
  const port = control.port;
  if (port === undefined) throw new Error("The worker must listen before loading its deck module.");
  port.emit("message", { type: "invalidateKeptReceipt" } satisfies ToWorker);
  expect(control.invalidate).not.toHaveBeenCalled();
  const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [])] });
  control.loaded.resolve(deck);
  await importing;
  expect(control.sent).not.toContainEqual(expect.objectContaining({ type: "failed" }));
  expect(control.order).toEqual(["invalidated", "mounted"]);
  expect(control.invalidate).toHaveBeenCalledTimes(1);
  const predecessor = mountDeck(deck, {  at: new Date(0), world: liveWorld({ secrets: noSecrets }) });
  try {
    const history = predecessor.handover.retire();
    const receipt = predecessor.handover.retirement.receipt;
    port.emit("message", { type: "hold", receipt, inherited: true, confirmed: false } satisfies ToWorker);
    expect(control.receive).toHaveBeenCalledWith(receipt);

    control.retire.mockReturnValue(history);
    const calls = [
      { type: "commit", history },
      { type: "commit", history: undefined },
      { type: "commitWithoutHistory", cause: "timeout" },
      { type: "retire" },
      { type: "invalidateKeptReceipt" },
    ] satisfies ToWorker[];
    for (const call of calls) port.emit("message", call);
    expect(control.commit.mock.calls[0]?.[0]).toBe(history);
    expect(control.commit).toHaveBeenNthCalledWith(2, undefined);
    expect(control.commit).toHaveBeenCalledTimes(2);
    expect(control.commitWithoutHistory).toHaveBeenCalledExactlyOnceWith("timeout");
    expect(control.retire).toHaveBeenCalledExactlyOnceWith();
    expect(control.sent).toContainEqual({ type: "retired", history });
    expect(control.invalidate).toHaveBeenCalledTimes(2);
  } finally { predecessor.stop(); }
});
