/**
 * Tests for the build lock: holders run one at a time, a thrown action
 * releases it, and a lock left by a dead process is taken over.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

import { withLock } from "./build-lock.ts";

import { TemporaryDirectories } from "./temp-dirs.ts";

/** Roots made by this test file and removed at teardown. */
const temporary = new TemporaryDirectories();
afterEach(async () => { await temporary.removeAll(); });

/** A fresh lock path in a temporary directory. */
function lockPath(): string {
  return join(temporary.makeSync(join(tmpdir(), "liquideck-lock-")), "lock");
}

/** A contender in its own process, so it can be stopped at a filesystem boundary. */
function contender(lock: string, mode: string, marker: string, release = ""): ChildProcess {
  return spawn(process.execPath, [fileURLToPath(new URL("./lock-worker.fixture.ts", import.meta.url)), lock, mode, marker, release], { stdio: "ignore" });
}

/** Wait a bounded time for a fixture to publish an event. */
async function waitFor(predicate: () => boolean): Promise<void> {
  const deadline = Date.now() + 2000;
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error("Timed out waiting for lock fixture");
    await new Promise((done) => setTimeout(done, 10));
  }
}

describe("withLock", () => {
  it("runs concurrent holders one at a time", async () => {
    const lock = lockPath();
    let inside = 0;
    let overlap = false;
    const hold = () =>
      withLock(lock, async () => {
        inside += 1;
        overlap ||= inside > 1;
        await new Promise((done) => setTimeout(done, 30));
        inside -= 1;
      });
    await Promise.all([hold(), hold(), hold()]);
    expect(overlap).toBe(false);
  });

  it("releases the lock when the action throws", async () => {
    const lock = lockPath();
    await expect(withLock(lock, () => { throw new Error("boom"); })).rejects.toThrow("boom");
    await expect(withLock(lock, () => "again")).resolves.toBe("again");
  });

  it("takes over a lock whose holder has died", async () => {
    const lock = lockPath();
    mkdirSync(lock);
    writeFileSync(join(lock, "owner-2147483646-dead"), ""); // no process has this id
    await expect(withLock(lock, () => "ran")).resolves.toBe("ran");
  });

  it("does not reclaim a replacement after inspecting a dead owner", async () => {
    const lock = lockPath();
    mkdirSync(lock);
    writeFileSync(join(lock, "owner-2147483646-dead"), "");
    const firstMarker = `${lock}.first`;
    const secondMarker = `${lock}.second`;
    const release = `${lock}.release`;
    const first = contender(lock, "inspect", firstMarker);
    let second: ChildProcess | undefined;
    try {
      await waitFor(() => existsSync(firstMarker));
      second = contender(lock, "hold", secondMarker, release);
      await waitFor(() => existsSync(secondMarker));
      first.kill("SIGCONT");
      await new Promise((done) => setTimeout(done, 300));
      expect(readFileSync(firstMarker, "utf8")).toBe("observed");
      writeFileSync(release, "release");
      await waitFor(() => readFileSync(firstMarker, "utf8") === "entered");
    } finally {
      first.kill("SIGKILL");
      second?.kill("SIGKILL");
    }
  });

  it("recovers when the acquiring process dies immediately after publication", async () => {
    const lock = lockPath();
    const marker = `${lock}.published`;
    const first = contender(lock, "published", marker);
    try {
      await waitFor(() => existsSync(marker));
      first.kill("SIGKILL");
      await new Promise((done) => first.once("exit", done));
      await expect(withLock(lock, () => "recovered")).resolves.toBe("recovered");
    } finally {
      first.kill("SIGKILL");
    }
  });

  it("bounds a wait for an unrecognized lock and explains recovery", async () => {
    const lock = lockPath();
    mkdirSync(lock);
    await expect(withLock(lock, () => "unreachable", 150)).rejects.toThrow(lock);
  });

  it("identifies a live-looking owner at the deadline without removing it", async () => {
    const lock = lockPath();
    const owner = `owner-${String(process.pid)}-g${String(process.pid)}-reused`;
    mkdirSync(lock);
    writeFileSync(join(lock, owner), "");
    const result = await withLock(lock, () => "unreachable", 150).then(() => "no error", (error: unknown) => error instanceof Error ? error.message : String(error));
    expect(result).toContain(lock);
    expect(result).toContain(owner);
    expect(result).toContain("may still be running");
    expect(result).toContain("no test run or build in this checkout is active");
    expect(existsSync(join(lock, owner))).toBe(true);
  });
});
