/** Startup builds use a completion record only after all build stages succeed. */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, it } from "vitest";

import { withLock } from "./build-lock.ts";
import { ensureBuilt, focusedBuild, prepareTestRun } from "./ensure-built.ts";
import { buildInventory } from "./needs-build.ts";
import { TemporaryDirectories } from "./temp-dirs.ts";

const temporary = new TemporaryDirectories();
afterEach(async () => { await temporary.removeAll(); });
let root: string;
let packages: string;
let record: string;
let lock: string;

/** Make a single package without touching workspace output. */
beforeEach(() => {
  root = temporary.makeSync(join(tmpdir(), "liquideck-startup-"));
  packages = join(root, "packages");
  const dir = join(packages, "a");
  mkdirSync(join(dir, "src"), { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "a", exports: { ".": "./dist/index.js" } }));
  writeFileSync(join(dir, "src/index.ts"), "source");
  record = join(root, "complete.json");
  lock = join(root, "build.lock");
});

/** A fake build that emits the package's output. */
function emit(): void {
  mkdirSync(join(packages, "a/dist"), { recursive: true });
  writeFileSync(join(packages, "a/dist/index.js"), "built");
}

/** Start the same build decision in a separate process. */
function starter(mode: string): ChildProcess {
  return spawn(process.execPath, [fileURLToPath(new URL("./startup-worker.fixture.ts", import.meta.url)), root, mode], { stdio: "ignore" });
}

/** Await a child exit without missing an already delivered exit event. */
async function exited(child: ChildProcess): Promise<number | null> {
  if (child.exitCode !== null) return child.exitCode;
  return await new Promise((resolve) => child.once("exit", resolve));
}

/** Bound fixture synchronization so a broken startup does not hang a test. */
async function waitFor(predicate: () => boolean): Promise<void> {
  const deadline = Date.now() + 3000;
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error("Timed out waiting for startup fixture");
    await new Promise((done) => setTimeout(done, 10));
  }
}

it("lets two concurrent processes share one build", async () => {
  const first = starter("first");
  const second = starter("second");
  try {
    expect(await Promise.all([exited(first), exited(second)])).toEqual([0, 0]);
    expect(readFileSync(join(root, "builds"), "utf8").trim().split("\n")).toHaveLength(1);
  } finally {
    first.kill("SIGKILL");
    second.kill("SIGKILL");
  }
});

it("makes a second process rebuild after the first fails after emission", async () => {
  const first = starter("fail");
  let second: ChildProcess | undefined;
  try {
    await waitFor(() => existsSync(join(root, "emitted")));
    second = starter("second");
    await new Promise((done) => setTimeout(done, 200));
    expect(readFileSync(join(root, "builds"), "utf8")).toBe("fail\n");
    writeFileSync(join(root, "continue"), "continue");
    expect(await exited(first)).toBe(1);
    expect(await exited(second)).toBe(0);
    expect(readFileSync(join(root, "builds"), "utf8")).toBe("fail\nsecond\n");
  } finally {
    first.kill("SIGKILL");
    second?.kill("SIGKILL");
  }
});

it("does not overlap a surviving build stage when its startup process is killed", async () => {
  const first = starter("orphan");
  let second: ChildProcess | undefined;
  try {
    await waitFor(() => existsSync(join(root, "emitted")));
    const firstExit = new Promise<void>((resolve) => first.once("exit", () => { resolve(); }));
    first.kill("SIGKILL");
    await firstExit;
    const owner = readdirSync(lock)[0] ?? "";
    expect(owner).toMatch(/^owner-\d+-g\d+-/);
    await expect(withLock(lock, () => "unreachable", 150)).rejects.toThrow(owner);
    second = starter("second");
    await new Promise((done) => setTimeout(done, 300));
    expect(readFileSync(join(root, "builds"), "utf8")).toBe("orphan\n");
    writeFileSync(join(root, "continue"), "continue");
    await waitFor(() => existsSync(join(root, "orphan-finished")));
    expect(await exited(second)).toBe(0);
    expect(readFileSync(join(root, "builds"), "utf8")).toBe("orphan\nsecond\n");
  } finally {
    writeFileSync(join(root, "continue"), "continue");
    await waitFor(() => existsSync(join(root, "orphan-finished")));
    first.kill("SIGKILL");
    second?.kill("SIGKILL");
  }
});

it("builds only once for concurrent starters", async () => {
  let builds = 0;
  const build = async (): Promise<void> => {
    builds += 1;
    await new Promise((done) => setTimeout(done, 100));
    emit();
  };
  await Promise.all([ensureBuilt(packages, [], lock, record, build), ensureBuilt(packages, [], lock, record, build)]);
  expect(builds).toBe(1);
});

it("rebuilds output recorded by a gate that could skip input validation", async () => {
  const output = join(packages, "a/dist/index.js");
  emit();
  // The old gate could pair output from edited source with the restored source's inventory.
  writeFileSync(output, "built from edited source");
  writeFileSync(record, JSON.stringify(buildInventory(packages, [])));

  await ensureBuilt(packages, [], lock, record, emit);

  expect(readFileSync(output, "utf8")).toBe("built");
});

it("starts with an ignored output directory left by a removed package", async () => {
  mkdirSync(join(packages, "old/dist"), { recursive: true });
  writeFileSync(join(packages, "old/dist/old.js"), "leftover");
  let builds = 0;
  await ensureBuilt(packages, [], lock, record, () => { builds += 1; emit(); });
  await ensureBuilt(packages, [], lock, record, () => { builds += 1; emit(); });
  expect(builds).toBe(1);
  expect(existsSync(join(packages, "a/dist/index.js"))).toBe(true);
  expect(existsSync(join(packages, "old/dist/old.js"))).toBe(true);
});

it("preserves the preparation error if releasing the lock also fails", async () => {
  const original = new Error("preparation failed");
  const result = await prepareTestRun(lock, () => {
    writeFileSync(join(lock, "unexpected"), "");
    throw original;
  }).then(() => undefined, (error: unknown) => error);
  expect(result).toBeInstanceOf(AggregateError);
  if (!(result instanceof AggregateError)) throw new Error("Expected both failures");
  expect(result.message).toMatch(/preparation failed[\s\S]*ownership changed/);
  expect(result.errors).toContain(original);
});

it("does not reuse emitted output when a build fails after emitting it", async () => {
  let finish: (() => void) | undefined;
  let emitted: (() => void) | undefined;
  const ready = new Promise<void>((resolve) => { emitted = resolve; });
  const gate = new Promise<void>((resolve) => { finish = resolve; });
  const first = ensureBuilt(packages, [], lock, record, async () => {
    emit();
    emitted?.();
    await gate;
    throw new Error("validation failed");
  });
  await ready;
  let secondBuilt = false;
  const second = ensureBuilt(packages, [], lock, record, () => { secondBuilt = true; emit(); });
  await new Promise((done) => setTimeout(done, 100));
  expect(secondBuilt).toBe(false);
  finish?.();
  await expect(first).rejects.toThrow("validation failed");
  await second;
  expect(secondBuilt).toBe(true);
  expect(existsSync(record)).toBe(true);
});

it("cleans obsolete output before rebuilding after a source disappears", async () => {
  const source = join(packages, "a/src/old.ts");
  writeFileSync(source, "old");
  await ensureBuilt(packages, [], lock, record, () => { emit(); writeFileSync(join(packages, "a/dist/old.js"), "old"); });
  rmSync(source);
  await ensureBuilt(packages, [], lock, record, emit);
  expect(existsSync(join(packages, "a/dist/old.js"))).toBe(false);
});

it("invalidates the workspace record and excludes startup during a focused build", async () => {
  await ensureBuilt(packages, [], lock, record, emit);
  let entered: (() => void) | undefined;
  let release: (() => void) | undefined;
  const started = new Promise<void>((resolve) => { entered = resolve; });
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const focused = focusedBuild(lock, record, async () => {
    expect(existsSync(record)).toBe(false);
    entered?.();
    await gate;
  });
  await started;
  let rebuilt = false;
  const startup = ensureBuilt(packages, [], lock, record, () => { rebuilt = true; emit(); });
  await new Promise((done) => setTimeout(done, 100));
  expect(rebuilt).toBe(false);
  release?.();
  await Promise.all([focused, startup]);
  expect(rebuilt).toBe(true);
});

it("keeps builds out until the test run releases its output", async () => {
  const release = await prepareTestRun(lock, () => { emit(); });
  let rebuilding = false;
  const build = focusedBuild(lock, record, () => { rebuilding = true; });
  try {
    await new Promise((done) => setTimeout(done, 250));
    expect(rebuilding).toBe(false);
  } finally {
    release();
  }
  await build;
  expect(rebuilding).toBe(true);
});

it("bounds a build that does not finish and keeps its lock while its group lives", async () => {
  const operation = withLock(lock, async (holder) => {
    await holder.run(process.execPath, [fileURLToPath(new URL("./orphan-build.fixture.ts", import.meta.url)), root]);
  }, 150).then(() => "success", (error: unknown) => error instanceof Error ? error.message : String(error));
  try {
    await waitFor(() => existsSync(join(root, "emitted")));
    const outcome = await Promise.race([operation, new Promise<string>((resolve) => setTimeout(() => { resolve("unbounded"); }, 500))]);
    expect(outcome).not.toBe("unbounded");
    expect(outcome).toContain("exceeded the wait");
    expect(outcome).toContain("retaining lock");
    expect(outcome).toContain(lock);
    expect(existsSync(lock)).toBe(true);
  } finally {
    writeFileSync(join(root, "continue"), "continue");
    await waitFor(() => existsSync(join(root, "orphan-finished")));
    await operation;
  }
});
