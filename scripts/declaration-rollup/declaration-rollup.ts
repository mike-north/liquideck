/**
 * The declaration-rollup rule: a published package ships exactly one
 * declaration file per entry point, the API Extractor rollup that entry's
 * `exports` `types` names, so consumers never see stray internal
 * declarations.
 */

/** Suffixes that mark a TypeScript declaration file in a packed tarball. */
const DECLARATION_SUFFIXES = [".d.ts", ".d.mts", ".d.cts"];

/**
 * Find declaration files in a packed tarball that are not one of the rollups.
 *
 * @param files - Paths of the files in the tarball, relative to the package root.
 * @param rollupPaths - Each entry point's rollup, relative to the package root, for example `dist/index.d.ts`.
 * @returns Paths of every stray declaration file; empty when the rule holds.
 */
export function findStrayDeclarations(files: readonly string[], rollupPaths: readonly string[]): string[] {
  return files.filter(
    (file) => !rollupPaths.includes(file) && DECLARATION_SUFFIXES.some((suffix) => file.endsWith(suffix)),
  );
}

/** One entry of a package's `exports`: a conditions object, or a path for an entry with no `types`. */
export type ExportEntry = string | { readonly types?: string };

/**
 * The rollup each entry point names: every `exports` entry's `types`, without its leading `./`.
 *
 * @param exports - The package's `exports` field.
 * @returns The rollup paths, in the order the entries are written.
 */
export function rollupPathsOf(exports: Readonly<Record<string, ExportEntry>>): string[] {
  return Object.values(exports).flatMap((entry) => (typeof entry === "object" && entry.types !== undefined ? [entry.types.replace(/^\.\//, "")] : []));
}
