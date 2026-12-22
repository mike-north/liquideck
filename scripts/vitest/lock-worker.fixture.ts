/** A controllable lock contender for cross-process lock tests. */
import { createRequire, syncBuiltinESMExports } from "node:module";
import { existsSync, writeFileSync } from "node:fs";

const [lock = "", mode = "", marker = "", release = ""] = process.argv.slice(2);
const require = createRequire(import.meta.url);
const fs = require("node:fs") as typeof import("node:fs");
const read = fs.readdirSync;
const rename = fs.renameSync;
let paused = false;

// Stop at an observable filesystem boundary, before the contender proceeds.
fs.readdirSync = ((...args: Parameters<typeof read>) => {
  const entries = read(...args);
  const names: readonly unknown[] = entries;
  if (!paused && mode === "inspect" && String(args[0]) === lock && names.some((entry) => typeof entry === "string" && entry.startsWith("owner-2147483646-"))) {
    paused = true;
    writeFileSync(marker, "observed");
    process.kill(process.pid, "SIGSTOP");
  }
  return entries;
}) as typeof read;
fs.renameSync = (from, to) => {
  rename(from, to);
  if (!paused && mode === "published" && String(to) === lock) {
    paused = true;
    writeFileSync(marker, "published");
    process.kill(process.pid, "SIGSTOP");
  }
};
syncBuiltinESMExports();

const { withLock } = await import("./build-lock.ts");
await withLock(lock, async () => {
  writeFileSync(marker, "entered");
  while (release !== "" && !existsSync(release)) await new Promise((done) => setTimeout(done, 10));
});
