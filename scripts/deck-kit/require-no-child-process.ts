/** Enforce the Node permission boundary before Vitest loads any example imports. */
import { strict as assert } from "node:assert";
import nodeProcess from "node:process";

// Check permission state first so an unguarded worker fails before even the harmless probe can run.
const allowed = Object.hasOwn(nodeProcess, "permission") ? nodeProcess.permission.has("child") : undefined;
assert.equal(allowed, false, "Deck-kit examples require Node to deny child processes before loading source.");

/** Only a Node permission denial proves the worker is contained. */
const denied = { code: "ERR_ACCESS_DENIED", permission: "ChildProcess" };
assert.throws(() => globalThis.process.getBuiltinModule("node:child_process").execFile("/usr/bin/true"), denied);
assert.throws(() => nodeProcess.getBuiltinModule("node:child_process").execFile("/usr/bin/true"), denied);
