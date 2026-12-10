/** Build once and keep that workspace output reserved for all gate readers. */
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { Writable } from "node:stream";
import { setImmediate } from "node:timers/promises";

import { withLock, type BuildLock } from "./build-lock.ts";
import { BUILD_LOCK, buildWorkspace, CHECK_BUILD_ENV, ROOT } from "./ensure-built.ts";

/** Each parallel branch consumes the full build without emitting package output. */
const CHECKS = [
  "--success", "all", "--names", "packages,workspace,test", "--prefix", "[{name}]",
  "pnpm run check:packages", "pnpm run check:workspace",
];

/** Wait on a private pipe before exec preserves the child's PID and foreground group. */
const START_LAUNCHER = 'IFS= read -r start <&3 && exec 3<&- && exec "$@"';

/** Carry the interrupt across lock acquisition, build and parallel checks. */
const cancellation = new AbortController();

/** The phase's direct child relays signals according to pnpm or concurrently's rules. */
let activeChild: ChildProcess | undefined;

/** Preserve the first interrupt's status. Ctrl-C reaches the foreground child directly. */
function interrupt(signal: NodeJS.Signals): void {
  if (!cancellation.signal.aborted) {
    process.exitCode = signal === "SIGINT" ? 130 : 143;
    cancellation.abort(signal);
  }
  // pnpm can address SIGTERM only to the gate, including after an earlier Ctrl-C.
  if (signal === "SIGTERM") {
    activeChild?.kill(signal);
  }
}
process.on("SIGINT", interrupt);
process.on("SIGTERM", interrupt);

/** Let the next poll dispatch signals queued during a synchronous filesystem operation. */
async function dispatchSignals(): Promise<void> {
  // The first immediate can run in the same turn as the operation that queued it.
  await setImmediate();
  await setImmediate();
  cancellation.signal.throwIfAborted();
}

/** Reserve the output for a foreground launcher before it can start its command. */
async function runCommand(holder: BuildLock, command: string, args: readonly string[]): Promise<void> {
  await dispatchSignals();
  const child = spawn("/bin/sh", ["-c", START_LAUNCHER, "workspace-check", command, ...args], {
    cwd: ROOT, stdio: ["inherit", "inherit", "inherit", "pipe"],
  });
  activeChild = child;
  try {
    const finished = new Promise<void>((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", (code, signal) => {
        if (code === 0) {
          resolve();
        } else {
          reject(new Error(`${command} failed (exit ${String(code)}, signal ${String(signal)}).`));
        }
      });
    });
    const start = child.stdio[3];
    if (child.pid === undefined || !(start instanceof Writable)) {
      start?.destroy();
      await finished;
      throw new Error(`Could not start ${command}.`);
    }
    start.on("error", () => { /* The launcher's exit reports an early shutdown. */ });
    try {
      holder.recordLauncher(child.pid);
    } catch (error) {
      start.destroy();
      await finished.catch(() => { /* Preserve the owner publication error. */ });
      throw error;
    }
    // EOF before this write leaves the shell without permission to run the command.
    start.end("\n");
    await finished;
    cancellation.signal.throwIfAborted();
  } finally {
    activeChild = undefined;
  }
}

try {
  mkdirSync(dirname(BUILD_LOCK), { recursive: true });
  await withLock(BUILD_LOCK, async (holder) => {
    await buildWorkspace(() => runCommand(holder, "pnpm", ["run", "build"]));
    await runCommand(holder, "concurrently", [...CHECKS, `${CHECK_BUILD_ENV}=${holder.token} pnpm run test`]);
  }, undefined, cancellation.signal);
  await dispatchSignals();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(cancellation.signal.aborted ? `Workspace check interrupted by ${String(cancellation.signal.reason)}.` : message);
  process.exitCode ??= 1;
}
