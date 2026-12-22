/** A declined runtime operation carries one reason across errors and log lines. */
import { diagnostic as composeDiagnostic, renderDiagnostic, type Diagnostic } from "./diagnostic.js";
import { diagnosticError, diagnosticOf } from "./diagnostic-error.js";

/** Complete text for callers, with captured value boundaries for the log when available. */
export interface Refusal {
  /** An absent error message stays absent for callers that depend on its presence. */
  readonly refused: string | undefined;
  readonly diagnostic?: Diagnostic;
}

/** Fallback when an external value cannot supply text for a refusal. */
const UNPRINTABLE_VALUE = "<unprintable value>";

/** A thrown proxy can reject prototype inspection, so test for an error defensively. */
export function isRefusalError(reason: unknown): reason is Error {
  try { return reason instanceof Error; }
  catch { return false; }
}

/** Format a retained reason without letting its conversion interrupt reporting or settlement. */
export function refusalText(value: unknown): string {
  try { return String(value); }
  catch { return UNPRINTABLE_VALUE; }
}

/** Read an error's original message value. Other thrown values supply their text directly. */
export function refusalValue(reason: unknown): unknown {
  try { return isRefusalError(reason) ? reason.message : refusalText(reason); }
  catch { return UNPRINTABLE_VALUE; }
}

/** Capture thrown values for callers that will only use them as text. */
export function refusalMessage(reason: unknown): string {
  return refusalText(refusalValue(reason));
}

/** Keep a thrown value's own text for callers that use it even when the log has a diagnostic. */
export function thrownRefusal(reason: unknown): Refusal {
  const value = refusalValue(reason);
  const refused = value === undefined ? undefined : refusalText(value);
  const diagnostic = diagnosticOf(reason);
  return diagnostic === undefined ? { refused } : { refused, diagnostic };
}

/** Build a refusal from known text, an existing error, or a captured diagnostic. */
export function refusal(reason: string | Error | Diagnostic): Refusal {
  if (typeof reason === "string") return { refused: reason };
  if (reason instanceof Error) return thrownRefusal(reason);
  return { refused: renderDiagnostic(reason, text => text, false), diagnostic: reason };
}

/** An attached diagnostic supplies a log reason without consulting the thrown value's message. */
export function refusalForLog(reason: unknown): Refusal {
  return refusal(diagnosticOf(reason) ?? refusalMessage(reason));
}

/** Add context without collapsing the diagnostic's captured values into plain text. */
export function prefixRefusal(prefix: string, why: Refusal): Refusal {
  const refused = `${prefix}${refusalText(why.refused)}`;
  return why.diagnostic === undefined ? { refused } : { refused, diagnostic: composeDiagnostic(prefix, why.diagnostic) };
}

/** Give the caller the complete message and retain the diagnostic across the error boundary. */
export function refusalError(why: Refusal): Error {
  return why.diagnostic === undefined ? new Error(why.refused) : diagnosticError(why.diagnostic, () => why.refused ?? "");
}

/** Let the log sink protect and format captured values before publishing the line. */
export function logRefusal(log: (line: string | Diagnostic) => void, why: Refusal): void {
  log(why.diagnostic ?? refusalText(why.refused));
}
