/** Diagnostic names for unnamed definitions: the author's file and line. */

/** A stack frame may name a module by its URL's encoded path or by the plain file path. */
function spellings(moduleUrl: string): string[] {
  const { pathname } = new URL(moduleUrl);
  try {
    return [pathname, decodeURIComponent(pathname)];
  } catch {
    // A path that is not valid encoding has no second spelling, and a name must not stop a definition.
    return [pathname];
  }
}

/**
 * Locate the caller outside both this helper and the definition's module.
 *
 * @param definerUrl - The module defining the value.
 * @param fallback - The name to use when the stack has no usable call site.
 * @returns A compact file and line, without its absolute directory.
 *
 * @internal
 */
export function callerLocation(definerUrl: string, fallback: string): string {
  const excluded = [import.meta.url, definerUrl].flatMap(spellings);
  const outside = (new Error().stack ?? "").split("\n").slice(1).find(line => !excluded.some(file => line.includes(file)));
  const match = outside?.match(/\(?([^()\s]+:\d+):\d+\)?\s*$/);
  return match?.[1]?.split("/").slice(-2).join("/") ?? fallback;
}
