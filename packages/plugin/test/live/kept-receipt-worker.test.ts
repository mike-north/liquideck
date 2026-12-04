/** Storage invalidation must survive the worker's asynchronous module load. */
import { noSecrets } from "@liquideck/core";
import type { EventEmitter } from "node:events";
import { STREAM_DECK_PLUS_XL, defineDeck, liveWorld, mountDeck, page, type Deck } from "@liquideck/core";
import { expect, it, vi } from "vitest";
import type { FromWorker, ToWorker } from "../../src/live/protocol.js";

/** Native I/O is unnecessary: a deferred deck module exposes the pre-mount message boundary. */
const control = vi.hoisted(() => ({
  port: undefined as EventEmitter | undefined,
  entered: Promise.withResolvers<undefined>(),
  loaded: Promise.withResolvers<Deck>(),
  sent: [] as FromWorker[], order: [] as string[],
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
    receiveKeptReceipt: control.receive,
    invalidateKeptReceipt: () => { control.invalidate(); control.order.push("invalidated"); },
  },
}) }));

it("applies an invalidation received before mount before delivering the later storage receipt", async () => {
  const importing = import("../../src/live/deck-worker.js");
  await control.entered.promise;
  const port = control.port;
  if (port === undefined) throw new Error("The worker must listen before loading its deck module.");
  port.emit("message", { type: "handover", method: "invalidateKeptReceipt", args: [] } satisfies ToWorker);
  expect(control.invalidate).not.toHaveBeenCalled();
  const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [])] });
  control.loaded.resolve(deck);
  await importing;
  expect(control.sent).not.toContainEqual(expect.objectContaining({ type: "failed" }));
  expect(control.order).toEqual(["invalidated", "mounted"]);
  expect(control.invalidate).toHaveBeenCalledTimes(1);
  const receipt = mountDeck(deck, {  at: new Date(0), world: liveWorld({ secrets: noSecrets }) }).handover.retirement.receipt;
  port.emit("message", { type: "hold", receipt, inherited: true, confirmed: false } satisfies ToWorker);
  expect(control.receive).toHaveBeenCalledWith(receipt);
});
