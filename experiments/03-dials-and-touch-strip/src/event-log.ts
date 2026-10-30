/**
 * Append-only JSON Lines log of everything the probe observes.
 *
 * One line per event: wall-clock and monotonic timestamps, the delta since the
 * previous logged event (for tick-rate analysis), and the event's full
 * payload as received from Stream Deck. The file lives in the experiment
 * folder (two levels above the plugin's `bin/`), so it is committed as
 * evidence; it is NOT under the gitignored `*.log` / `logs` patterns.
 */
import { appendFileSync, realpathSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Resolved through the `streamdeck link` symlink so the file lands in the repo, not in the app's plugin folder. */
const binDir = dirname(realpathSync(fileURLToPath(import.meta.url)));
export const EVENT_LOG_PATH = resolve(binDir, "..", "..", "events.jsonl");

let previousMono: number | undefined;

/** Appends one event; `kind` is the SDK event name, `payload` whatever the SDK handed us. */
export function logEvent(kind: string, payload: unknown): void {
	const mono = performance.now();
	const entry = {
		t: new Date().toISOString(),
		mono: Number(mono.toFixed(3)),
		dtMs: previousMono === undefined ? null : Number((mono - previousMono).toFixed(3)),
		kind,
		payload,
	};
	previousMono = mono;
	appendFileSync(EVENT_LOG_PATH, JSON.stringify(entry) + "\n");
}
