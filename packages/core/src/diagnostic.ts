/** Captured diagnostic text and the display rules applied after protection. */

/** A part retains complete text; only a value part has a display limit. */
export interface DiagnosticPart {
  readonly text: string;
  readonly format?: (safe: string) => string;
  /** Quoted values expose only their encoded contents to a standalone protector. */
  readonly quoted?: boolean;
}

/** A diagnostic can be composed without losing the boundaries of its values. */
export interface Diagnostic {
  readonly parts: readonly DiagnosticPart[];
}

/** Join static text and captured diagnostics without formatting either. */
export function diagnostic(...items: readonly (string | Diagnostic)[]): Diagnostic {
  return { parts: items.flatMap(item => typeof item === "string" ? [{ text: item }] : item.parts) };
}

/** Join diagnostics in their observed order. */
export function joinDiagnostics(items: readonly Diagnostic[], separator: string): Diagnostic {
  const parts: (string | Diagnostic)[] = [];
  for (const item of items) {
    if (parts.length > 0) parts.push(separator);
    parts.push(item);
  }
  return diagnostic(...parts);
}

/** Render for a caller that already knows which complete values need protection. */
export function renderDiagnostic(value: Diagnostic, protect: (text: string) => string, shorten = true): string {
  return value.parts.map(part => {
    const safe = part.format === undefined ? part.text : part.quoted === true ? `"${protect(part.text.slice(1, -1))}"` : protect(part.text);
    return shorten && part.format !== undefined ? part.format(safe) : safe;
  }).join("");
}

/** Protect the complete line before applying value limits, then protect its final text. */
export function renderProtectedDiagnostic(value: Diagnostic, matcher: { text(text: string): string; parts(parts: readonly string[]): readonly string[] }): string {
  const protectedParts = matcher.parts(value.parts.map(part => part.text));
  const formatted = value.parts.map((part, index) => {
    const safe = protectedParts[index] ?? "";
    return part.format === undefined ? safe : part.format(safe);
  }).join("");
  return matcher.text(formatted);
}
