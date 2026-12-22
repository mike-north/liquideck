/**
 * This repository's check of the mic source's write queue: the real action
 * bodies on a fake command runner, in a worker that denies child processes.
 * Not a pattern for a deck's own tests, which use the test deck and never
 * stub Node; `mic.test.tsx` shows those.
 */
import { promisify } from "node:util";
import { STREAM_DECK_PLUS_XL, at, defineDeck, liveWorld, mountDeck, noSecrets, page, showPage } from "@liquideck/core";
import { beforeEach, expect, it, vi } from "vitest";
import { micKey } from "../src/keys/mic.js";
import { goLive, mute } from "../src/sources/mic.js";

/** Promise-based stand-in for the runner used by the microphone source. */
const { run } = vi.hoisted(() => ({ run: vi.fn<(file: string, args: readonly string[]) => Promise<{ stdout: string }>>() }));
vi.mock("node:child_process", () => ({ execFile: Object.assign(() => undefined, { [promisify.custom]: run }) }));

/** The write order observed by the fake Mac, in input-volume units. */
const writes: number[] = [];
/** A command result carries the fake input volume for reads. */
const muted = { stdout: "0\n" };

/** Mount the actual mic key against an in-memory world and an explicit empty secret store. */
function mount() {
  const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("call", [at(0, 0, micKey)]), page("away", [])] });
  return mountDeck(deck, { at: new Date("2026-11-02T18:40:00Z"), world: liveWorld({ secrets: noSecrets }), log: () => undefined });
}

beforeEach(() => { run.mockReset(); writes.length = 0; });

it("orders a cancellation mute behind a slow unmute without waiting for physical up", async () => {
  const unmute = Promise.withResolvers<{ stdout: string }>();
  run.mockImplementation((_file, args) => {
    const script = args[1];
    if (script === "set volume input volume 75") { writes.push(75); return unmute.promise; }
    if (script === "set volume input volume 0") writes.push(0);
    return Promise.resolve(muted);
  });
  const running = mount();
  try {
    running.keyDown(0, 0);
    await vi.waitFor(() => { expect(writes).toEqual([75]); });
    running.perform(showPage("away"));
    expect(running.handover.openRuns).toBe(2);
    await Promise.resolve();
    expect(writes).toEqual([75]);
    unmute.resolve(muted);
    await vi.waitFor(() => { expect(writes).toEqual([75, 0]); });
    running.keyUp(0, 0);
    await vi.waitFor(() => { expect(running.handover.openRuns).toBe(0); });
    expect(writes).toEqual([75, 0]);
  } finally {
    unmute.resolve(muted);
    await vi.waitFor(() => { expect(running.handover.openRuns).toBe(0); });
    running.stop();
  }
});

it("keeps a later mute queued after a failed unmute", async () => {
  const unmute = Promise.withResolvers<{ stdout: string }>();
  run.mockImplementation((_file, args) => {
    const script = args[1];
    if (script === "set volume input volume 75") { writes.push(75); return unmute.promise; }
    if (script === "set volume input volume 0") writes.push(0);
    return Promise.resolve(muted);
  });
  const running = mount();
  try {
    running.perform([goLive(), mute()]);
    await vi.waitFor(() => { expect(writes).toContain(75); });
    expect(writes).toEqual([75]);
    unmute.reject(new Error("fake command failure"));
    await vi.waitFor(() => { expect(writes).toEqual([75, 0]); });
    await vi.waitFor(() => { expect(running.handover.openRuns).toBe(0); });
  } finally {
    unmute.resolve(muted);
    await vi.waitFor(() => { expect(running.handover.openRuns).toBe(0); });
    running.stop();
  }
});
