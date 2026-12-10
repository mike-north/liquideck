/**
 * The "no 1.0" rule: every LiquiDeck package stays in 0.x until the project owner
 * deliberately cuts 1.0. In 0.x a `major` changeset is the only bump that
 * reaches 1.0.0, so the rule reduces to: no changeset may declare a `major`
 * release for any package.
 */
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

import { parseChangesetFile } from "@changesets/parse";

/** One changeset release that would carry a package to 1.0.0 or above. */
export interface MajorRelease {
  /** The changeset file name, relative to the `.changeset` directory. */
  readonly file: string;
  /** The package the changeset would bump to a new major version. */
  readonly packageName: string;
}

/**
 * Find every `major` release declared across a set of changeset files.
 *
 * @param changesets - Changeset file contents keyed by file name.
 * @returns The offending releases, in file-name order; empty when the rule holds.
 */
export function findMajorReleases(changesets: ReadonlyMap<string, string>): MajorRelease[] {
  const offenders: MajorRelease[] = [];
  for (const [file, contents] of [...changesets].sort(([a], [b]) => a.localeCompare(b))) {
    const { releases } = parseChangesetFile(contents);
    for (const release of releases) {
      if (release.type === "major") {
        offenders.push({ file, packageName: release.name });
      }
    }
  }
  return offenders;
}

/**
 * Read every changeset markdown file in a `.changeset` directory.
 *
 * The directory's `README.md` is documentation, not a changeset, and is skipped.
 *
 * @param changesetDir - Path to the `.changeset` directory.
 * @returns Changeset file contents keyed by file name.
 */
export async function readChangesets(changesetDir: string): Promise<Map<string, string>> {
  const entries = await readdir(changesetDir);
  const changesets = new Map<string, string>();
  for (const entry of entries) {
    if (!entry.endsWith(".md") || entry === "README.md") {
      continue;
    }
    changesets.set(entry, await readFile(join(changesetDir, entry), "utf8"));
  }
  return changesets;
}
