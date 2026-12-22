/** Carries a complete diagnostic across a failure reported through the world. */
import { renderDiagnostic, type Diagnostic } from "./diagnostic.js";

/** Only errors created here carry a diagnostic for the mount to render. */
const diagnostics = new WeakMap<object, Diagnostic>();

/** Keep the error's message complete if a world forwards only its text. */
export function diagnosticError(value: Diagnostic, protect: (text: string) => string = text => text): Error {
  const error = new Error(protect(renderDiagnostic(value, text => text, false)));
  diagnostics.set(error, value);
  return error;
}

/** Recover the diagnostic by identity, even when a world has changed the error's properties. */
export function diagnosticOf(error: unknown): Diagnostic | undefined {
  return typeof error === "object" && error !== null ? diagnostics.get(error) : undefined;
}
