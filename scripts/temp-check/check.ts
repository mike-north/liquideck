/** Run a command in an isolated temporary directory and report unowned leftovers. */
import { spawn } from "node:child_process";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Caches owned by Node, jiti, and the syncpack dependency tool. */
const TOOL_CACHES = new Set(["node-compile-cache", "jiti", "syncpack"]);

const [command, ...args] = process.argv.slice(2);
if (command === undefined) throw new Error("Provide a command to check.");
const root = await mkdtemp(join(tmpdir(), "liquideck-temp-check-"));
try {
  const status = await new Promise<number>((resolve, reject) => {
    const child = spawn(command, args, { stdio: "inherit", env: { ...process.env, TMPDIR: root } });
    child.once("error", reject);
    child.once("exit", (code) => { resolve(code ?? 1); });
  });
  const remaining = (await readdir(root)).filter((name) => !TOOL_CACHES.has(name)).sort();
  if (remaining.length > 0) {
    console.error(`Temporary entries remain:\n${remaining.join("\n")}`);
  }
  process.exitCode = status === 0 && remaining.length > 0 ? 1 : status;
} finally {
  await rm(root, { recursive: true, force: true });
}
