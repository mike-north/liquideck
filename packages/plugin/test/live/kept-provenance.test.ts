/** File-backed uncertainty: late old replacements, confirmation, and subsequent storage outcomes. */
import { noSecrets } from "@liquideck/core";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { action, defineActions, defineKeptSource, key, liveWorld, mountDeck, STREAM_DECK_PLUS_XL, at, defineDeck, page } from "@liquideck/core";
import { afterEach, expect, it, vi } from "vitest";
import { deckLog, routeConsole } from "../../src/deck-console.js";
import { keptFiles } from "../../src/live/kept-files.js";

/** Gate the actual old rename; successor replacements and reads remain real filesystem operations. */
const gate = vi.hoisted(() => ({ next: false, fail: false, entered: (): void => undefined, resume: Promise.resolve() }));
vi.mock("node:fs/promises", async importOriginal => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return { ...actual, rename: async (...args: Parameters<typeof actual.rename>) => {
    if (gate.fail) { gate.fail = false; throw new Error("disk full"); }
    if (gate.next) { gate.next = false; gate.entered(); await gate.resume; }
    return actual.rename(...args);
  } };
});
const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => { gate.next = false; gate.fail = false; for (const stop of cleanup.splice(0).reverse()) await stop(); });

/** Ordinary timer data, with no due definition or automatic external call. */
const focus = defineKeptSource({ name: "focus", shape: { endsAt: "integer" }, initial: { endsAt: 0 } });
const { snooze } = defineActions({ snooze: action<number>(() => undefined, { expect: endsAt => focus.patch(() => ({ endsAt })) }) });
const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, key({ read: view => view.data(focus), show: () => ({ type: "text", x: 0, y: 0, children: ["timer"] }) }))])] });

/** Wait for the runtime to observe a promised save, without sleeping for a deadline. */
async function ready(assertion: () => void | Promise<void>): Promise<void> {
  await expect.poll(async () => { await assertion(); return true; }).toBe(true);
}

it("warns with the source name when late release invalidates a potentially overwritten save", async () => {
  const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const { log, write } = deckLog(logger);
  const restore = routeConsole(console, write);
  const saves: string[] = [];
  const running = mountDeck(deck, {  at: new Date(0), log, world: liveWorld({ secrets: noSecrets, kept: {
    read: () => Promise.resolve('{"endsAt":10}'),
    write: (_name, text) => { saves.push(text); return Promise.resolve(); },
  } }) });
  try {
    running.handover.receiveKeptReceipt("unknown");
    await ready(() => { expect(running.read(focus).value).toEqual({ endsAt: 10 }); });
    running.perform(snooze(40));
    await ready(() => { expect(running.handover.retirement.pending).toBe(false); });
    expect(logger.warn).not.toHaveBeenCalled();
    // Confirmation cannot certify that this successful save survived the old
    // writer. Its warning must reach the normal deck logger, not only debug.
    running.handover.invalidateKeptReceipt();
    expect(logger.warn).toHaveBeenCalledWith("focus: a previous build may have overwritten this source's saved data; held data was not resaved; check the saved value and redo the change if needed");
    expect(running.read(focus).value).toEqual({ endsAt: 40 });
    expect(saves).toEqual(['{"endsAt":40}']);
  } finally {
    running.stop();
    restore();
  }
});

it.each(["works", "fails"] as const)("does not invent repair after an old save overwrites a newer snooze; the later save %s", async outcome => {
  const root = await mkdtemp(join(tmpdir(), "kept-provenance-"));
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  const oldFiles = keptFiles(root);
  oldFiles.hold(true);
  await oldFiles.storage.write("focus", '{"endsAt":10}');
  const old = mountDeck(deck, {  at: new Date(0), world: liveWorld({ secrets: noSecrets, kept: oldFiles.storage }) });
  cleanup.push(async () => { old.stop(); await oldFiles.release(); });
  await ready(() => { expect(old.read(focus).value).toEqual({ endsAt: 10 }); });
  const entered = Promise.withResolvers<undefined>();
  const release = Promise.withResolvers<undefined>();
  gate.entered = () => { entered.resolve(undefined); }; gate.resume = release.promise; gate.next = true;
  cleanup.push(() => { release.resolve(undefined); return Promise.resolve(); });
  old.perform(snooze(20));
  await entered.promise;
  old.handover.retire(); old.stop();
  const oldReleased = oldFiles.release();
  const nextFiles = keptFiles(root);
  const successor = mountDeck(deck, {  at: new Date(0), world: liveWorld({ secrets: noSecrets, kept: nextFiles.storage }), log: () => undefined });
  cleanup.push(async () => { successor.stop(); await nextFiles.release(); });
  // The host's bounded release was unconfirmed: leave the old temporary file
  // intact and associate no revision with this successor's loaded data.
  successor.handover.receiveKeptReceipt("unknown"); nextFiles.hold(false);
  await ready(() => { expect(successor.read(focus).value).toEqual({ endsAt: 10 }); });
  successor.perform(snooze(40));
  const file = join(root, "focus.json");
  await ready(async () => { expect(await readFile(file, "utf8")).toBe('{"endsAt":40}'); });
  release.resolve(undefined); await oldReleased;
  expect(await readFile(file, "utf8")).toBe('{"endsAt":20}');
  // Late confirmation invalidates pre-confirmation evidence, without choosing
  // held memory as an automatic repair over the final physical file.
  successor.handover.invalidateKeptReceipt();
  expect(successor.read(focus).value).toEqual({ endsAt: 40 });
  expect(await readFile(file, "utf8")).toBe('{"endsAt":20}');
  gate.fail = outcome === "fails";
  successor.perform(snooze(50));
  await ready(() => { expect(successor.handover.retirement.pending).toBe(false); });
  const final = outcome === "works" ? 50 : 20;
  expect(await readFile(file, "utf8")).toBe(JSON.stringify({ endsAt: final }));
  successor.stop(); await nextFiles.release();
  const restartFiles = keptFiles(root); restartFiles.hold(true);
  const restarted = mountDeck(deck, {  at: new Date(0), world: liveWorld({ secrets: noSecrets, kept: restartFiles.storage }) });
  cleanup.push(async () => { restarted.stop(); await restartFiles.release(); });
  await ready(() => { expect(restarted.read(focus).value).toEqual({ endsAt: final }); });
});
