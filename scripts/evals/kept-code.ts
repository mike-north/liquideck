/**
 * The code a run was scored on, kept beside its results file.
 *
 * A run's directory is temporary, so once it is gone nothing else shows the
 * code the results describe, and a later ticket can only approximate it. The
 * scorer therefore copies the two directories the agent's work lives in,
 * `project/src` and `project/test`, to `results/code/<run>/`, where `<run>`
 * is the results file's name without `.json`, the way `results/grades/<run>.json`
 * sits beside its results file.
 *
 * Only those two directories are copied, never the project as a whole, so no
 * manifest, lockfile, configuration or installed dependency is committed by
 * accident, and a kept copy holds no `package.json` for the workspace's tools
 * to take for a package. Installed dependencies and build output are left out
 * of the copy wherever they sit under the two directories. The copy is code
 * to read and quote; it does not belong to the workspace and is not built,
 * linted, type-checked or tested by it.
 *
 * Kept code is committed and pushed, so a kept file holds only what the
 * agent wrote in the project, never what lies outside it. A symbolic link
 * is not followed and not kept, wherever it points, and nor is a file with
 * more than one link, whose contents are some other path's too. A file
 * over {@link MAX_KEPT_FILE_BYTES}, or one that would take the copy over
 * {@link MAX_KEPT_BYTES}, is left out, as is anything that is neither a
 * file nor a directory. Each one left out is named with why.
 */

import { constants } from "node:fs";
import { lstat, mkdir, open, readdir, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

import { IGNORED_DIRS } from "../fixtures/workdir.ts";
import type { RunPaths, RunRecord } from "./run-dir.ts";
import { assertCompletedSubject } from "./subject-end.ts";

/** The directories of a run's project that are kept, relative to the project. */
export const KEPT_DIRS = ["src", "test"] as const;

/** The directory under `results/` that holds every run's kept code. */
export const KEPT_CODE_DIR = "code";

/** The largest file kept, in bytes: far above any module a run has written (the largest kept so far is about 5 KB). */
export const MAX_KEPT_FILE_BYTES = 128 * 1024;

/** The most a run's kept code may hold, in bytes (every run's kept so far is about 50 KB in all). */
export const MAX_KEPT_BYTES = 1024 * 1024;

/** Something of the project that was not kept, and why. */
export interface LeftOut {
  /** Its path, relative to the project, with `/` separators. */
  readonly path: string;
  /** Why it was left out. */
  readonly why: string;
}

/** What {@link keepCode} kept. */
export interface KeptCode {
  /** Where the copy is. */
  readonly dir: string;
  /** Which of {@link KEPT_DIRS} it holds. */
  readonly kept: readonly string[];
  /** What under them was not kept, and why. */
  readonly leftOut: readonly LeftOut[];
}

/**
 * Where a run's kept code goes.
 *
 * @param resultsFile - The run's results file, `results/<run>.json`.
 * @returns `results/code/<run>/`, beside the results file.
 */
export function keptCodeDir(resultsFile: string): string {
  return join(dirname(resultsFile), KEPT_CODE_DIR, basename(resultsFile, ".json"));
}

/**
 * Read a file of the project only as itself: opened without following a
 * link, and only when it is a regular file with one link, read through the
 * descriptor that was checked.
 *
 * @returns Its contents, or why it is left out.
 */
async function ownContents(file: string, room: number): Promise<Buffer | string> {
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const entry = await handle.stat();
    if (!entry.isFile()) {
      return "not a regular file";
    }
    if (entry.nlink > 1) {
      return `a file with ${String(entry.nlink)} links, whose contents are another path's too`;
    }
    if (entry.size > MAX_KEPT_FILE_BYTES) {
      return `${String(entry.size)} bytes, over the ${String(MAX_KEPT_FILE_BYTES)} kept of one file`;
    }
    if (entry.size > room) {
      return `${String(entry.size)} bytes, which would take the kept code over ${String(MAX_KEPT_BYTES)}`;
    }
    return await handle.readFile();
  } finally {
    await handle.close();
  }
}

/**
 * Keep a copy of the code a run was scored on, replacing any earlier copy of
 * the same run so the kept code is the project as last scored.
 *
 * @param paths - The run.
 * @param record - The recorded subject that the scorer admitted.
 * @param resultsFile - The run's results file.
 * @returns Where the copy is, which of {@link KEPT_DIRS} it holds, and what was left out.
 * @throws Error when the project has none of them, since there would be no
 * code to keep.
 */
export async function keepCode(paths: RunPaths, record: RunRecord, resultsFile: string): Promise<KeptCode> {
  await assertCompletedSubject(paths, record);
  const dir = keptCodeDir(resultsFile);
  const leftOut: LeftOut[] = [];
  const present: string[] = [];
  for (const name of KEPT_DIRS) {
    const entry = await lstat(join(paths.project, name)).catch(() => undefined);
    if (entry?.isDirectory() === true) {
      present.push(name);
    } else if (entry !== undefined) {
      leftOut.push({ path: name, why: entry.isSymbolicLink() ? "a symbolic link, not followed" : "not a directory" });
    }
  }
  if (present.length === 0) {
    throw new Error(`${paths.project} has no ${KEPT_DIRS.join(" or ")} directory, so there is no code to keep.`);
  }
  // Keep bounded bytes in memory until the source still passes admission after the read.
  const copied = new Map<string, Buffer | null>();
  let total = 0;
  const keep = async (relative: string): Promise<void> => {
    copied.set(relative, null);
    const entries = await readdir(join(paths.project, relative), { withFileTypes: true });
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const path = `${relative}/${entry.name}`;
      if (entry.isDirectory()) {
        if (!IGNORED_DIRS.includes(entry.name)) {
          await keep(path);
        }
      } else if (entry.isSymbolicLink()) {
        leftOut.push({ path, why: "a symbolic link, not followed" });
      } else if (!entry.isFile()) {
        leftOut.push({ path, why: "neither a file nor a directory" });
      } else {
        const contents = await ownContents(join(paths.project, path), MAX_KEPT_BYTES - total);
        if (typeof contents === "string") {
          leftOut.push({ path, why: contents });
        } else {
          total += contents.length;
          copied.set(path, contents);
        }
      }
    }
  };
  for (const name of present) {
    await keep(name);
  }
  await assertCompletedSubject(paths, record);
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  for (const [path, contents] of copied) {
    if (contents === null) {
      await mkdir(join(dir, path), { recursive: true });
    } else {
      await writeFile(join(dir, path), contents);
    }
  }
  return { dir, kept: present, leftOut };
}
