/**
 * A user-chosen name reduced to a file name. The packer uses this to name
 * the profile artifact it saves inside the plugin.
 */

/**
 * A file name made from a name: every run of characters other than letters,
 * digits, `.`, `_`, `(`, `)`, space and `-` becomes `-`, surrounding spaces
 * are trimmed, and an empty result becomes `liquideck`.
 *
 * @param name - The name, such as a profile name.
 * @returns A name safe as one path segment's file name, for example
 * `-scope-deck` for `@scope/deck`.
 */
export function safeFileName(name: string): string {
  const safe = name.replaceAll(/[^A-Za-z0-9._() -]+/g, "-").trim();
  return safe === "" ? "liquideck" : safe;
}
