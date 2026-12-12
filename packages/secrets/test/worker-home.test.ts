/**
 * The secret store takes its folder from the `HOME` of the environment it
 * runs in. A worker thread started with its own environment is such a
 * place: `os.homedir()` ignores that environment and names the process's
 * real home folder, so a store built on it would reach the user's own
 * secrets from a test that believes it has a temporary home. An empty,
 * relative or missing `HOME` names no folder; the store does not guess one,
 * least of all one relative to the working directory.
 *
 * Every test uses a temporary home folder and a sentinel value, and drives
 * the store only through `userSecrets.read`. The probe's name is not one any
 * real secret has, so a store that resolved the real home folder would find
 * nothing there; no real secret is ever read.
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { userSecrets } from "../src/user-secrets.js";

/** A value no real secret looks like. */
const SENTINEL = "SENTINEL_SECRET_302";

/** A secret's name no real secret has, so reading it from a real home folder finds nothing. */
const PROBE = "worker302Probe";

/** The built store, which a worker loads as a deck's worker does (`pnpm test` builds it first). */
const STORE = new URL("../dist/user-secrets.js", import.meta.url).href;

/** What the worker saw: its own `HOME` against `os.homedir()`, and what the store read or refused with. */
interface Found {
  home: string | null;
  osHomedir: string;
  value?: string | null;
  error?: string;
}

/** Run the built store in a worker whose environment is exactly `env`. */
function inWorker(env: Record<string, string>): Promise<Found> {
  const code = `
    const { parentPort, workerData } = require("node:worker_threads");
    const { homedir } = require("node:os");
    import(workerData.store).then(async (store) => {
      const seen = { home: process.env.HOME ?? null, osHomedir: homedir() };
      try {
        parentPort.postMessage({ ...seen, value: (await store.userSecrets.read(workerData.probe)) ?? null });
      } catch (error) {
        parentPort.postMessage({ ...seen, error: String(error) });
      }
    });`;
  return new Promise((resolve, reject) => {
    const worker = new Worker(code, { eval: true, env, workerData: { store: STORE, probe: PROBE } });
    worker.once("message", (found: Found) => { resolve(found); void worker.terminate(); });
    worker.once("error", reject);
  });
}

let home: string;
const realHome = process.env["HOME"];

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "liquideck-worker-home-"));
});

afterEach(async () => {
  process.env["HOME"] = realHome;
  await rm(home, { recursive: true, force: true });
});

describe("the secret store in a worker started with its own environment", () => {
  it("reads the sentinel stored under that environment's HOME, though the worker's os.homedir() names the process's home", async () => {
    await mkdir(join(home, ".config", "liquideck", "secrets"), { recursive: true });
    // Seed the current-format file without changing the parent process's HOME.
    await writeFile(join(home, ".config", "liquideck", "secrets", `v1-${Buffer.from(PROBE, "ascii").toString("hex")}`), `${SENTINEL}\n`);

    const found = await inWorker({ HOME: home });

    // The premise of the bug: the worker's HOME and its os.homedir() differ.
    expect(found.home).toBe(home);
    expect(found.osHomedir).not.toBe(home);
    expect(found.error).toBeUndefined();
    expect(found.value).toBe(SENTINEL);
  });
});

describe("a HOME that names no folder", () => {
  it.each([
    ["empty", "", /HOME is empty/],
    ["relative", "relative/home", /HOME is the relative path "relative\/home"/],
  ])("refuses an %s HOME, saying which it saw and what to set", async (_label, value, seen) => {
    process.env["HOME"] = value;
    await expect(userSecrets.read(PROBE)).rejects.toThrow(seen);
    await expect(userSecrets.read(PROBE)).rejects.toThrow(/Set HOME to the absolute path/);
  });

  it("refuses a missing HOME rather than falling back to the process's real home folder", async () => {
    delete process.env["HOME"];
    await expect(userSecrets.read(PROBE)).rejects.toThrow(/HOME is not set/);
  });

  it("refuses in a worker whose environment has an empty HOME", async () => {
    const found = await inWorker({ HOME: "" });

    expect(found.error).toMatch(/HOME is empty/);
    expect(found.value).toBeUndefined();
  });
});
