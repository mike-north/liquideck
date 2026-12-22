/**
 * Validate that a packed package carries each script's map and that every map
 * holds its original sources, so a debugger never has to look anywhere else.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * Find packed JavaScript shipped without its map. The TypeScript build writes
 * each map beside its script under the script's name plus `.map`, so a missing
 * neighbor means a debugger cannot follow that script to its source.
 *
 * @param packedFiles - File paths relative to the package root in the tarball.
 * @returns Scripts whose adjacent map is not in the tarball.
 * @internal
 */
export function findUnmappedScripts(packedFiles: ReadonlySet<string>): string[] {
  return [...packedFiles].filter((path) => /\.[cm]?js$/.test(path) && !packedFiles.has(`${path}.map`));
}

/**
 * Find sources a debugger cannot read from the map itself. Only an inline string
 * at the matching index supplies a source. A reference to a file, packed or not,
 * is rejected, so the check never has to judge how a reference would resolve.
 *
 * @param mapPath - Map path relative to the package root in the tarball.
 * @param map - Parsed JSON from the packed map.
 * @returns Source references without embedded content.
 * @throws If the map is not a flat map. An indexed map keeps its sources in
 * sections that this rule does not read, and the build emits none.
 * @internal
 */
export function findSourcesWithoutContent(mapPath: string, map: unknown): string[] {
  if (typeof map === "object" && map !== null && "sections" in map) {
    throw new Error(`${mapPath} is an indexed map, and only flat maps are accepted.`);
  }
  if (typeof map !== "object" || map === null || !("sources" in map) || !Array.isArray(map.sources) ||
    !map.sources.every((source: unknown): source is string => typeof source === "string")) {
    throw new Error(`${mapPath} has no valid sources list.`);
  }

  const contents = "sourcesContent" in map && Array.isArray(map.sourcesContent) ? map.sourcesContent : [];
  return map.sources.filter((_source, index) => typeof contents[index] !== "string");
}

/**
 * Judge an unpacked package's maps. Packed files other than a map are never read,
 * so no file beside a map can stand in for content the map lacks.
 *
 * @param packageDir - Folder holding the unpacked package.
 * @param packedFiles - File paths relative to the package root in the tarball.
 * @returns One message for each script without a map and each map without its sources.
 * @internal
 */
export async function findMapProblems(packageDir: string, packedFiles: readonly string[]): Promise<string[]> {
  const problems = findUnmappedScripts(new Set(packedFiles)).map(
    (script) => `${script} ships without its map ${script}.map.`,
  );
  for (const mapPath of packedFiles.filter((path) => path.endsWith(".map"))) {
    const map: unknown = JSON.parse(await readFile(join(packageDir, mapPath), "utf8"));
    const missing = findSourcesWithoutContent(mapPath, map);
    if (missing.length > 0) {
      problems.push(`${mapPath} does not embed ${missing.join(", ")}.`);
    }
  }
  return problems;
}
