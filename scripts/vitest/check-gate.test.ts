/** Regression coverage for shared build output at the real `pnpm run check` entry point. */
import { spawn, spawnSync, type ChildProcess, type SpawnSyncReturns } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, expect, it } from "vitest";

import { withLock } from "./build-lock.ts";
import { CHECK_BUILD_ENV, ROOT } from "./ensure-built.ts";
import { TemporaryDirectories } from "./temp-dirs.ts";

/** Each gate has its own workspace, build record and checkout lock. */
const temporary = new TemporaryDirectories();
afterEach(async () => { await temporary.removeAll(); });

/** Keep the real gate and global setup while substituting cheap package commands. */
function fixture(): string {
  const root = temporary.makeSync(join(tmpdir(), "liquideck-check-gate-"));
  const { scripts, packageManager } = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {
    readonly scripts: Readonly<Record<string, string>>;
    readonly packageManager: string;
  };
  writeFileSync(join(root, "package.json"), JSON.stringify({
    private: true, type: "module", packageManager,
    scripts: {
      check: scripts["check"], "check:packages": scripts["check:packages"],
      build: "node scripts/vitest/check-gate.fixture.ts build",
      "check:workspace": "node scripts/vitest/check-gate.fixture.ts workspace",
      test: "node scripts/vitest/check-gate.fixture.ts test",
    },
  }));
  writeFileSync(join(root, "pnpm-workspace.yaml"), "packages:\n  - packages/*\n  - fixtures/*\n");
  cpSync(join(ROOT, "scripts/vitest"), join(root, "scripts/vitest"), { recursive: true });
  // pnpm owns task state in this workspace. Only the installed tools are shared.
  mkdirSync(join(root, "node_modules/.bin"), { recursive: true });
  symlinkSync(join(ROOT, "node_modules/vitest"), join(root, "node_modules/vitest"), "dir");
  symlinkSync(join(ROOT, "node_modules/.bin/concurrently"), join(root, "node_modules/.bin/concurrently"));
  writeFileSync(join(root, "vitest.config.ts"), `export default { test: { globalSetup: ["scripts/vitest/ensure-built.ts"], include: ["probe.test.ts"] } };\n`);
  mkdirSync(join(root, "packages/probe/src"), { recursive: true });
  writeFileSync(join(root, "packages/probe/package.json"), JSON.stringify({
    name: "probe", type: "module", exports: { types: "./dist/value.d.ts", default: "./dist/value.js" },
    scripts: {
      check: "node ../../scripts/vitest/check-gate.fixture.ts packages",
      "check:lint": "node ../../scripts/vitest/check-gate.fixture.ts lint",
      "check:types": "node ../../scripts/vitest/check-gate.fixture.ts types",
    },
  }));
  writeFileSync(join(root, "packages/probe/src/value.js"), "export const value = 'built';\n");
  // User projects can check their standalone test configuration as well as the root suite.
  mkdirSync(join(root, "fixtures/user-project"), { recursive: true });
  writeFileSync(join(root, "fixtures/user-project/package.json"), JSON.stringify({
    name: "probe-user-project", scripts: { check: "pnpm run test", test: "node ../../scripts/vitest/check-gate.fixture.ts project-test" },
  }));
  writeFileSync(join(root, "probe.test.ts"), `
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { expect, it } from "vitest";
import { value } from "./packages/probe/dist/value.js";
it("consumes the first build while the sibling check reads it", () => {
  writeFileSync("test-ran", "");
  expect(existsSync("reader-ready")).toBe(true);
  expect(value).toBe("built");
  expect(readFileSync("builds", "utf8") + readFileSync("packages/probe/dist/value.d.ts", "utf8"))
    .toBe("built\\nexport declare const value: string;\\n");
});\n`);
  return root;
}

/** Run the fixture gate using the same pnpm command a developer uses. */
function check(root: string): SpawnSyncReturns<string> {
  const result = spawnSync("pnpm", ["run", "check"], { cwd: root, encoding: "utf8", timeout: 90_000 });
  if (result.error !== undefined) {
    throw new Error(result.stdout + result.stderr, { cause: result.error });
  }
  return result;
}

/** Put the disposable gate in its own foreground group, away from the test runner. */
function startGate(root: string, preload?: string): ChildProcess {
  const args = preload === undefined ? [] : ["--import", preload];
  return spawn(process.execPath, [...args, "scripts/vitest/check-gate.ts"], {
    cwd: root,
    detached: true,
    env: { ...process.env, PATH: `${join(root, "node_modules/.bin")}:${process.env["PATH"] ?? ""}` },
    stdio: "ignore",
  });
}

/** Wait for a subprocess checkpoint without depending on startup ordering. */
async function waitFor(predicate: () => boolean, checkpoint: string): Promise<void> {
  const deadline = Date.now() + 60_000;
  while (!predicate()) {
    if (Date.now() >= deadline) {
      throw new Error(`Timed out waiting for ${checkpoint}.`);
    }
    await new Promise((done) => setTimeout(done, 10));
  }
}

/** Stop only a disposable process or group if an assertion prevents normal shutdown. */
function stop(pid: number): void {
  try {
    process.kill(pid, "SIGKILL");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") {
      throw error;
    }
  }
}

/** A published fixture PID is gone once the OS no longer recognizes it. */
function hasExited(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") {
      throw error;
    }
    return true;
  }
}

/** Pause the owner inside a filesystem boundary so the signal precedes its next decision. */
function pauseGateAtRename(root: string, suffix: string): string {
  const preload = join(root, "pause-gate.mjs");
  writeFileSync(preload, `
import children from "node:child_process";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
const { renameSync, existsSync, writeFileSync } = fs;
const { spawn } = children;
const delay = new Int32Array(new SharedArrayBuffer(4));
fs.renameSync = (from, to) => {
  if (to.endsWith(${JSON.stringify(suffix)})) {
    writeFileSync("rename-ready", "");
    const deadline = Date.now() + 10_000;
    while (!existsSync("resume-rename")) {
      if (Date.now() >= deadline) throw new Error("The gate test did not release the rename.");
      Atomics.wait(delay, 0, 0, 10);
    }
  }
  renameSync(from, to);
};
children.spawn = (command, args, options) => {
  if (command === "concurrently" || args.includes("concurrently")) {
    writeFileSync("parallel-started", "");
  }
  return spawn(command, args, options);
};
syncBuiltinESMExports();
`);
  return preload;
}

/** Stop the gate before it can record the PID returned by spawn. */
function pauseGateAtSpawn(root: string): string {
  const preload = join(root, "pause-spawn.mjs");
  writeFileSync(preload, `
import children from "node:child_process";
import { renameSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
const { spawn } = children;
children.spawn = (...args) => {
  const child = spawn(...args);
  writeFileSync("launcher-pid.tmp", String(child.pid));
  renameSync("launcher-pid.tmp", "spawned-launcher");
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10_000);
  throw new Error("The gate test did not kill the paused process.");
};
syncBuiltinESMExports();
`);
  return preload;
}

it("shares the first build without rewriting output while checks are reading it", () => {
  const root = fixture();
  const result = check(root);
  expect(result.status, result.stdout + result.stderr).toBe(0);
  const output = spawnSync(process.execPath, ["scripts/vitest/check-gate.fixture.ts", "verify-output"], {
    cwd: root, encoding: "utf8",
  });
  expect(output.status, output.stderr).toBe(0);
  expect(existsSync(join(root, "package-lint-finished"))).toBe(true);
  expect(existsSync(join(root, "package-types-finished"))).toBe(true);
  expect(existsSync(join(root, "project-test-ran")), "The user project's standalone test ran").toBe(true);
  expect(existsSync(join(root, "test-ran"))).toBe(true);
  expect(readFileSync(join(root, "builds"), "utf8")).toBe("built\n");
  expect(existsSync(join(root, "temp/test-build.complete.json"))).toBe(true);
  const token = readFileSync(join(root, "build-lock-token"), "utf8");
  expect(token).not.toBe("no lock");
  expect(readFileSync(join(root, "reader-lock-token"), "utf8")).toBe(token);
}, 95_000);

it("rejects a build made from edited inputs before readers can reuse it", () => {
  const root = fixture();
  const source = join(root, "packages/probe/src/value.js");
  const original = readFileSync(source);
  const edit = join(root, "edit-during-build");
  writeFileSync(edit, "export const value = 'edited';\n");
  // Both gate and plain Vitest readers must see output from the current source.
  writeFileSync(join(root, "probe.test.ts"), `
import { expect, it } from "vitest";
import { value as built } from "./packages/probe/dist/value.js";
import { value as source } from "./packages/probe/src/value.js";
it("uses output built from the current source", () => { expect(built).toBe(source); });
`);

  const gate = check(root);
  expect(readFileSync(join(root, "packages/probe/dist/value.js"), "utf8")).toContain("'edited'");
  const published = existsSync(join(root, "temp/test-build.complete.json"));
  const startedReaders = existsSync(join(root, "reader-ready"));

  // Restoring the pre-build source must not make the rejected output reusable.
  writeFileSync(source, original);
  rmSync(edit);
  // A plain run holds no gate's lock, even when this suite itself runs under the gate.
  const plain = spawnSync(process.execPath, ["node_modules/vitest/vitest.mjs", "run"], {
    cwd: root, encoding: "utf8", timeout: 30_000, env: { ...process.env, [CHECK_BUILD_ENV]: undefined },
  });
  expect(plain.error).toBeUndefined();
  expect({ gateStatus: gate.status, published, startedReaders, plainStatus: plain.status }, gate.stdout + gate.stderr + plain.stdout + plain.stderr)
    .toEqual({ gateStatus: 1, published: false, startedReaders: false, plainStatus: 0 });
  expect(gate.stderr).toContain("Build inputs changed during the build");
  expect(readFileSync(join(root, "builds"), "utf8")).toBe("built\nbuilt\n");
}, 95_000);

it.each([
  { phase: "before the parallel checks", suffix: "/test-build.complete.json", startsChecks: false },
  { phase: "during lock release", suffix: ".released", startsChecks: true },
])("reports an interrupt $phase", async ({ suffix, startsChecks }) => {
  const root = fixture();
  const preload = pauseGateAtRename(root, suffix);
  const gate = startGate(root, preload);
  let exited = false;
  gate.once("exit", () => { exited = true; });
  try {
    await waitFor(() => exited || existsSync(join(root, "rename-ready")), "lock or record rename");
    expect(exited).toBe(false);
    expect(gate.kill("SIGTERM")).toBe(true);
    writeFileSync(join(root, "resume-rename"), "");
    await waitFor(() => exited, "interrupted gate shutdown");
    expect(existsSync(join(root, "parallel-started")), "The gate launched the parallel checks").toBe(startsChecks);
    expect(gate.exitCode).toBe(143);
    expect(existsSync(join(root, "temp/test-build.lock"))).toBe(false);
  } finally {
    if (gate.pid !== undefined) {
      stop(-gate.pid);
    }
  }
}, 95_000);

it("keeps the checkout lock protocol safe when the gate dies before publishing the launcher", async () => {
  const root = fixture();
  const published = join(root, "spawned-launcher");
  writeFileSync(join(root, "node_modules/.bin/pnpm"), "#!/bin/sh\nprintf started > build-started\n", { mode: 0o755 });
  const gate = startGate(root, pauseGateAtSpawn(root));
  const gateExit = new Promise<NodeJS.Signals | null>((resolve) => gate.once("exit", (_code, signal) => { resolve(signal); }));
  try {
    await waitFor(() => gate.exitCode !== null || existsSync(published), "the unpublished launcher PID");
    expect(gate.exitCode).toBeNull();
    const launcher = Number(readFileSync(published, "utf8"));
    expect(launcher).toBeGreaterThan(0);
    expect(gate.kill("SIGKILL")).toBe(true);
    expect(await gateExit).toBe("SIGKILL");
    await waitFor(() => hasExited(launcher), "the unpublished launcher to exit");
    expect(existsSync(join(root, "build-started")), "The unpublished launcher ran the build").toBe(false);
    await expect(withLock(join(root, "temp/test-build.lock"), () => "reclaimed", 1000)).resolves.toBe("reclaimed");
  } finally {
    if (gate.pid !== undefined) {
      stop(-gate.pid);
    }
  }
}, 95_000);

it.each([
  { phase: "build", hold: "hold-build" },
  { phase: "parallel checks", hold: "hold-reader" },
])("keeps the checkout lock after the gate is killed during $phase", async ({ hold }) => {
  const root = fixture();
  const lock = join(root, "temp/test-build.lock");
  const ready = join(root, "phase-ready");
  const release = join(root, "release-phase");
  writeFileSync(join(root, hold), "");
  // Only the gate receives SIGKILL. Its launcher and the held leaf can finish normally.
  const gate = startGate(root);
  let exited = false;
  const gateExit = new Promise<NodeJS.Signals | null>((resolve) => gate.once("exit", (_code, signal) => {
    exited = true;
    resolve(signal);
  }));
  try {
    await waitFor(() => exited || existsSync(ready), "the held phase");
    expect(exited, "The gate exited before its phase was held").toBe(false);
    const leaf = Number(readFileSync(ready, "utf8"));
    expect(leaf).toBeGreaterThan(0);
    expect(gate.kill("SIGKILL")).toBe(true);
    expect(await gateExit).toBe("SIGKILL");
    expect(process.kill(leaf, 0)).toBe(true);

    // Check the acquisition path shared by gate retries, plain tests, and focused runs.
    const entries = readdirSync(lock);
    await expect(withLock(lock, () => "acquired while the old phase was held", 250)).rejects.toThrow("may be stuck");
    expect(readdirSync(lock)).toEqual(entries);

    writeFileSync(release, "");
    await expect(withLock(lock, () => "reclaimed", 10_000)).resolves.toBe("reclaimed");
    expect(existsSync(lock)).toBe(false);
    if (hold === "hold-reader") {
      expect(existsSync(join(root, "test-ran")), "Vitest started under the surviving launcher").toBe(true);
      expect(existsSync(join(root, "reader-finished")), "The old reader finished using unchanged output").toBe(true);
    }
  } finally {
    writeFileSync(release, "");
    if (gate.pid !== undefined) {
      stop(-gate.pid);
    }
  }
}, 95_000);

it.each([
  { phase: "build", signal: "SIGTERM", status: 143, target: "gate" },
  { phase: "workspace", signal: "SIGINT", status: 130, target: "group" },
  { phase: "workspace", signal: "SIGTERM", status: 143, target: "gate" },
] as const)("handles $signal to the $target during $phase", async ({ phase, signal, status, target }) => {
  const root = fixture();
  const lock = join(root, "temp/test-build.lock");
  // pnpm may also forward SIGTERM to its children while responding to SIGINT.
  const received = (): boolean => existsSync(join(root, `received-${signal}`)) || existsSync(join(root, "received-SIGTERM"));
  const release = join(root, "release-phase");
  writeFileSync(join(root, `hold-${phase}`), "");
  const gate = startGate(root);
  let exited = false;
  gate.once("exit", () => { exited = true; });
  const group = gate.pid;
  let leaf: number | undefined;
  try {
    if (group === undefined) {
      throw new Error("The fixture gate did not start.");
    }
    await waitFor(() => exited || existsSync(join(root, "phase-ready")), `${phase} startup`);
    expect(exited, `The gate exited before ${phase} startup`).toBe(false);
    leaf = Number(readFileSync(join(root, "phase-ready"), "utf8"));
    expect(leaf).toBeGreaterThan(0);
    const owner = readdirSync(lock);
    process.kill(target === "group" ? -group : group, signal);
    await waitFor(() => exited || received(), `${signal} delivery`);
    expect(received(), `The gate exited without delivering an interrupt to ${phase}`).toBe(true);
    expect(exited).toBe(false);
    expect(readdirSync(lock)).toEqual(owner);

    writeFileSync(release, "");
    await waitFor(() => exited, "gate shutdown");
    expect(gate.exitCode).toBe(status);
    expect(existsSync(lock)).toBe(false);
    expect(() => process.kill(leaf ?? 0, 0)).toThrow(expect.objectContaining({ code: "ESRCH" }));
    leaf = undefined;
  } finally {
    if (group !== undefined) {
      stop(-group);
    }
    if (leaf !== undefined && leaf > 0) {
      stop(leaf);
    }
  }
}, 95_000);
