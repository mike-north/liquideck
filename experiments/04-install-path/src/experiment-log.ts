import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Where this experiment keeps the evidence its plugin process writes at runtime.
 *
 * The plugin runs from wherever the Stream Deck app installed it, not from this repo, so the path
 * is baked in at build time. The folder is committed as evidence alongside the findings note.
 * Throwaway: a real plugin would never hardcode a developer's checkout path.
 */
export const RUNTIME_LOG_DIR =
	"/Users/mnorth/Development/liquideck/.claude/worktrees/admiring-maxwell-40cd1d/experiments/04-install-path/runtime-logs";

/**
 * Environment variables whose values are safe and interesting to record verbatim. Every other
 * variable is recorded by name only, so a token that happened to be in the launching environment
 * never lands in a committed file.
 */
const VALUE_ALLOWLIST = new Set([
	"PATH",
	"HOME",
	"SHELL",
	"USER",
	"LOGNAME",
	"LANG",
	"LC_ALL",
	"TMPDIR",
	"PWD",
	"XPC_SERVICE_NAME",
	"XPC_FLAGS",
	"__CFBundleIdentifier",
	"__CF_USER_TEXT_ENCODING",
	"NODE_ENV",
	"NODE_OPTIONS",
	"NODE_PATH",
	"ELECTRON_RUN_AS_NODE",
	"SHLVL",
	"TERM",
	"TERM_PROGRAM",
	"COMMAND_MODE",
	"SSH_AUTH_SOCK",
	"HOMEBREW_PREFIX",
]);

/** A timestamp safe for use in a file name. */
function stamp(): string {
	return new Date().toISOString().replace(/[:.]/g, "-");
}

/**
 * Snapshot of what the plugin process looks like from the inside: the Node binary that is running
 * it, its arguments, working directory, and the environment it inherited from the Stream Deck app.
 * Values outside {@link VALUE_ALLOWLIST} are redacted to their presence.
 */
export function writeEnvironmentSnapshot(): string {
	mkdirSync(RUNTIME_LOG_DIR, { recursive: true });
	const env: Record<string, string | "<redacted>"> = {};
	for (const key of Object.keys(process.env).sort()) {
		env[key] = VALUE_ALLOWLIST.has(key) ? (process.env[key] ?? "") : "<redacted>";
	}
	const snapshot = {
		capturedAt: new Date().toISOString(),
		execPath: process.execPath,
		nodeVersion: process.version,
		argv: process.argv,
		execArgv: process.execArgv,
		cwd: process.cwd(),
		pid: process.pid,
		ppid: process.ppid,
		platform: process.platform,
		arch: process.arch,
		uid: process.getuid?.(),
		pathEntries: (process.env.PATH ?? "").split(":"),
		env,
	};
	const file = join(RUNTIME_LOG_DIR, `env-${stamp()}.json`);
	writeFileSync(file, JSON.stringify(snapshot, null, 2) + "\n");
	return file;
}

/** Appends one line to the experiment's deep-link log; each line is a self-contained JSON record. */
export function appendDeepLinkRecord(record: Record<string, unknown>): void {
	mkdirSync(RUNTIME_LOG_DIR, { recursive: true });
	appendFileSync(
		join(RUNTIME_LOG_DIR, "deeplinks.jsonl"),
		JSON.stringify({ receivedAt: new Date().toISOString(), ...record }) + "\n",
	);
}
