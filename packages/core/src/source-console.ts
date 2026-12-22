/** Console output for a source used on its own, outside a mounted runtime. */
import type { SourceLogEntry } from "./types.js";

/** Standalone sources report data at debug level and failures with their causes. */
export function logSourceToConsole(entry: SourceLogEntry): void {
  if (entry.event.type === "failure") {
    console.error(`[liquideck] source ${entry.source} failed: ${entry.event.message}`, ...("cause" in entry ? [entry.cause] : []));
  } else {
    console.debug(`[liquideck] source ${entry.source} delivered data`);
  }
}
