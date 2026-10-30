/**
 * Append-only JSONL evidence log for experiment 02.
 *
 * Every SDK event the plugin receives is written here as one JSON object per
 * line, with a wall-clock timestamp, so the findings note can quote exactly
 * what Stream Deck told the plugin. The file lives in the experiment folder
 * (`experiments/02-slot-and-device-discovery/evidence/events.jsonl`), outside
 * the `.sdPlugin` bundle, because the bundle is reached through a symlink in
 * the Stream Deck plugins folder and we must not write there.
 */
import { appendFileSync, mkdirSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** Resolves the evidence file by following the plugin bundle symlink back to the repo. */
function resolveLogPath(): string {
	// Bundle lives at <plugin>/<uuid>.sdPlugin/bin/plugin.js; realpath undoes the
	// `~/Library/Application Support/.../Plugins/<uuid>.sdPlugin` symlink first.
	const binDir = realpathSync(dirname(fileURLToPath(import.meta.url)));
	const experimentDir = join(binDir, "..", "..", "..");
	const evidenceDir = join(experimentDir, "evidence");
	mkdirSync(evidenceDir, { recursive: true });
	return join(evidenceDir, "events.jsonl");
}

const logPath = resolveLogPath();

/**
 * Records one event. `kind` names the SDK event or lifecycle moment; `data` is
 * the raw payload (serialised as-is, so nothing is lost to summarisation).
 */
export function record(kind: string, data: unknown): void {
	const line = JSON.stringify({ t: new Date().toISOString(), kind, data });
	appendFileSync(logPath, line + "\n");
}

/** Where the evidence is being written; logged once at startup for traceability. */
export const eventLogPath = logPath;
