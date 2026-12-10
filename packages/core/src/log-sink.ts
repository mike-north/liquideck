/**
 * Protect runtime output from declared secret values read from the store,
 * in raw and JSON-escaped form. Each sink retains values seen during the
 * mount while late work can still report, even after the mount stops.
 * Values never obtained from the store and other encodings are outside this
 * boundary.
 */
import { scrubberOf } from "./source-client.js";
import type { SecretRecorder } from "./secret-recorder.js";
import { renderProtectedDiagnostic, type Diagnostic } from "./diagnostic.js";

/** An output waits for its own pending secret reads. */
interface QueuedLine {
  readonly pending: Set<object>;
  write(): void;
}

/** The only runtime writer, including its best-effort error fallback. */
export function logSink(options: { readonly log?: (line: string) => void }): { write(line: string | Diagnostic): void; report(error: unknown): void; record: SecretRecorder; hold(): () => void; values(): Readonly<Record<string, string>> } {
  const values: Record<string, string> = Object.create(null) as Record<string, string>;
  const record: SecretRecorder = (name, value) => {
    if (value === undefined || value === "") return;
    if (Object.values(values).includes(value)) return;
    let label = name;
    while (Object.hasOwn(values, label)) label += "_";
    values[label] = value;
  };
  const scrub = () => scrubberOf(values);
  const report = (error: unknown) => {
    try {
      const detail = error instanceof Error ? error.stack ?? error.message : String(error);
      console.error(scrub().text(`Deck callback failed: ${detail}`));
    } catch { /* The error sink is best effort. */ }
  };
  /** A line waits for reads already in flight, not for reads begun later. */
  const holds = new Set<object>();
  let draining = false;
  const queue: QueuedLine[] = [];
  const drain = (submitted?: QueuedLine) => {
    if (draining) return;
    draining = true;
    try {
      for (;;) {
        const next = queue[0];
        if (next === undefined || next.pending.size > 0) break;
        queue.shift();
        try { next.write(); }
        catch (error) {
          // A synchronous formatter still belongs to its caller's operation.
          // A deferred or reentrant write has already returned to its caller.
          if (next === submitted) throw error;
          report(error);
        }
      }
    } finally { draining = false; }
  };
  return {
    values: () => values,
    write(line) {
      const submitted: QueuedLine = { pending: new Set(holds), write: () => {
        const matcher = scrub();
        const safe = typeof line === "string" ? matcher.text(line) : renderProtectedDiagnostic(line, matcher);
        try { (options.log ?? console.error)(safe); }
        catch (error) {
          if (safe.includes(": what was due at ") || safe.includes(": what is due could not be worked out: ")) {
            try { console.error(scrub().text(`${safe.split(":")[0] ?? "deck"}: due work reporting failed: ${error instanceof Error ? error.message : String(error)}`)); } catch { /* The error sink is best effort. */ }
          } else report(error);
        }
      } };
      queue.push(submitted);
      drain(submitted);
    },
    report(error) {
      queue.push({ pending: new Set(holds), write: () => { report(error); } });
      drain();
    },
    hold() {
      const hold = {};
      holds.add(hold);
      return () => {
        if (!holds.delete(hold)) return;
        for (const line of queue) line.pending.delete(hold);
        drain();
      };
    },
    record,
  };
}
