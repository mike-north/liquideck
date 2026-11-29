/**
 * Where the plugin keeps a deck's kept sources, and who may write there.
 *
 * Each kept source is one JSON file,
 * `~/.local/state/liquideck/<profile name>/<file name>.json`, outside the
 * project and its `dist/`, so a restart, a reinstall or a clean build loads
 * what was kept. The file name is the kept source's name with each capital
 * letter written as `_` and the letter in lower case (and `_` as `__`), so
 * names that differ only by case, which are two kept sources, never share a
 * file on a volume that ignores case. Ordinary lower-case profile names keep
 * their folders; other names are escaped exactly in lower-case ASCII. A
 * renamed profile starts every kept source from
 * its `initial` in a new folder and leaves the old one on disk. The path is
 * fixed under the home folder the environment names, and does not follow
 * `$XDG_STATE_HOME`, because the plugin runs with the Stream Deck app's
 * environment rather than the user's shell. When the environment names no
 * absolute home folder there is no folder: every read and write is refused
 * with the reason, so the deck's kept sources read as unavailable and
 * nothing is written anywhere.
 *
 * During a push, the predecessor retains file access while its accepted work
 * and core-coalesced saves drain within the host's retirement deadline. The
 * candidate's reads wait for `hold`. At release, core is stopped first, this
 * store refuses new writes, and issued saves settle before it answers. The
 * worker then reports the serialized revisions for the successor's reads.
 * A bounded unconfirmed release can permit an old write to land later; the
 * shell reports that exposure and withholds trustworthy profile provenance.
 * Temporary files are swept only after confirmed revocation: an unconfirmed
 * writer may still own a temporary file needed by its issued save.
 */
import { lstat, mkdir, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import type { KeptStore } from "@liquideck/core";

import { safeFileName } from "../file-name.js";
import { hasCode } from "./error-code.js";
import { atomicWrite, readOptional } from "./live-folder.js";

/**
 * The folder a profile's kept data lives in.
 *
 * @param home - The user's home folder, from `userHome`.
 * @param profileName - The deck's profile name, as the Stream Deck app lists
 * it. A lower-case name left unchanged by the old folder reduction stays
 * unchanged. The default macOS file system ignores case, so at most one of
 * `deck` and `Deck` can retain its spelling: capitals use the escaped form.
 * All other names start with `~`, which cannot occur in an unchanged old
 * name. Within them, lower-case ASCII letters, digits and hyphens stay;
 * other UTF-16 code units become `_` plus four lower-case hex digits.
 * Escaping `_` makes decoding unambiguous, including lone surrogates and
 * normalization differences. The two naming sets are disjoint, and neither
 * has capitals, so different exact names stay distinct when ignoring case.
 * @returns `<home>/.local/state/liquideck/<profile name>`.
 *
 * @internal
 */
export function keptFolder(home: string, profileName: string): string {
  const unchanged = oldFolderName(profileName) === profileName && !/[A-Z]/.test(profileName);
  const name = unchanged ? profileName : `~${profileName.replace(/[^a-z0-9-]/g, character => `_${character.charCodeAt(0).toString(16).padStart(4, "0")}`)}`;
  // Both forms are ASCII. Reject before I/O: an absent parent directory can
  // otherwise make an over-long component look like an ordinary missing save.
  if (name.length > 255) throw new Error("The kept-data folder name exceeds 255 bytes; choose a shorter profile name.");
  return join(home, ".local", "state", "liquideck", name);
}

/** Exact profile identity used to detect data requiring manual recovery. @internal */
export interface KeptProfile {
  /** Absolute home used by this worker's kept store. */
  readonly home: string;
  /** Exact name checked by the shell against the build. */
  readonly profileName: string;
}

/** Whether a path exists; permissions and other inspection failures are never treated as absence. */
async function exists(path: string): Promise<boolean> {
  try { await lstat(path); return true; }
  catch (error) {
    if (hasCode(error, "ENOENT")) return false;
    throw error;
  }
}

/** The pre-release packer's reduction, including its special handling of dot-only names. */
function oldFolderName(profileName: string): string {
  const name = safeFileName(profileName);
  return name === "." || name === ".." ? "liquideck" : name;
}

/**
 * An established exact-name folder owns this profile's data. Before one
 * exists, an exactly spelled entry at the former reduced name requires a
 * choice: recover its values or start fresh without disturbing its owner.
 * Directory entries preserve spelling even when path lookup ignores case;
 * a live `deck` must never be mistaken for an old `Deck` folder.
 * Only metadata inside LiquiDeck's state directory is inspected.
 */
async function refuseOldFolder(folder: string, profile: KeptProfile): Promise<void> {
  const state = join(profile.home, ".local", "state", "liquideck");
  const oldName = oldFolderName(profile.profileName);
  const legacy = join(state, oldName);
  if (legacy === folder || await exists(folder)) return;
  let entries: string[];
  try { entries = await readdir(state); }
  catch (error) {
    if (hasCode(error, "ENOENT")) return;
    throw error;
  }
  if (!entries.includes(oldName)) return;
  throw new Error(`Kept data exists at ${legacy}; this profile's folder ${folder} does not exist. The old folder may belong to another profile. Create the new folder empty to start from initial values, or move the old data only after confirming ownership.`);
}

/**
 * A worker's kept-data files: the storage its live world reads and writes,
 * and the hand-over the shell drives.
 *
 * @internal
 */
export interface KeptFiles {
  /** The storage to give `liveWorld`, one `<file name>.json` file per name, named by {@link keptFileStem}. */
  readonly storage: KeptStore;
  /**
   * This worker's build is now the committed one: once any stray temporary
   * files of a save cut short are removed, reads proceed and writes are saved.
   * @param sweepFiles - False when revocation is unconfirmed: temporary files
   * may still belong to an old issued save and must not be deleted.
   */
  hold(sweepFiles: boolean): void;
  /**
   * Retirement and its core drain ended: refuse writes from now on, then resolve
   * once the saves already under way have finished.
   */
  release(): Promise<void>;
}

/**
 * Why a released build's write is refused; its deck logs it as `<name>: could not be kept: <why>`.
 *
 * @internal
 */
export const RELEASED = "another build of the deck holds its kept data now";

/**
 * The file name, without `.json`, that a kept-data name is kept under: each
 * capital letter A to Z becomes `_` and the letter in lower case, and `_`
 * becomes `__`; every other character stays. So `focus` stays `focus`,
 * `Focus` becomes `_focus` and `lightsTimer` becomes `lights_timer`.
 *
 * Two different names never get one file name, even on a volume that
 * ignores case: the result has no capital letters, and reading it back is
 * unambiguous (`__` is `_`, and `_` before a letter is that letter as a
 * capital). It covers every name `KeptStore` is given: a kept source's
 * name, which has no `_`, and that name with `.set-aside` after it.
 *
 * @param name - A kept-data name, as `KeptStore` is given it.
 * @returns The file name for it, without `.json`.
 *
 * @internal
 */
export function keptFileStem(name: string): string {
  return name.replace(/[A-Z_]/g, (character) => (character === "_" ? "__" : `_${character.toLowerCase()}`));
}

/** Whether a file in a kept-data folder is a save's temporary file, `<file name>.json.<id>.tmp`. */
const SAVE_IN_PROGRESS = /\.json\.[^/]+\.tmp$/;

/**
 * Kept-data files in a folder, unheld until `hold`.
 *
 * @param folder - The profile's folder, from {@link keptFolder}; it is made
 * at the first save. Or why there is none, such as the error
 * `userHome` throws: then every read and write is refused with it,
 * and nothing is written.
 * @param profile - Exact identity for detecting old data that needs manual
 * recovery; omitted for a store already given its final folder.
 * @returns The storage and its hand-over.
 *
 * @internal
 */
export function keptFiles(folder: string | Error, profile?: KeptProfile): KeptFiles {
  let state: "waiting" | "holding" | "released" = "waiting";
  let markReady: () => void = () => undefined;
  /** Settles once the folder may be used: after `hold` has removed stray temporary files, or at a `release` that came first. */
  const ready = new Promise<void>((resolve) => { markReady = resolve; });
  const saving = new Set<Promise<void>>();
  /** The folder, or the reason there is none, thrown. */
  const located = (): string => {
    if (folder instanceof Error) throw folder;
    return folder;
  };
  const fileOf = (name: string): string => join(located(), `${keptFileStem(name)}.json`);
  /** Successful admission is permanent for this holder; failed checks retry after manual recovery. */
  let checked: Promise<void> | undefined;
  /** Concurrent reads share one ownership decision without making a refusal permanent. */
  const checkFolder = (): Promise<void> => {
    checked ??= (profile === undefined ? Promise.resolve() : refuseOldFolder(located(), profile)).catch((error: unknown) => {
      checked = undefined;
      throw error;
    });
    return checked;
  };

  const storage: KeptStore = {
    // Waiting loads already share the hand-over barrier. A released owner has
    // no authority to initiate additional attempts after a read has failed.
    canRetryRead: () => state !== "released",
    async read(name) {
      // A known location failure is independent of file ownership. Report it
      // immediately, including during core's read-before-write retry.
      if (folder instanceof Error) throw folder;
      await ready;
      await checkFolder();
      return readOptional(fileOf(name));
    },
    async write(name, text) {
      if (folder instanceof Error) throw folder;
      if (state === "waiting") await ready;
      if (state === "released") throw new Error(RELEASED);
      // Under way from here, so a release waits for it, even while the
      // folder is still being cleared of stray temporary files.
      const save = ready.then(async () => {
        await checkFolder();
        const file = fileOf(name);
        await mkdir(located(), { recursive: true });
        await atomicWrite(file, text);
      });
      saving.add(save);
      try { await save; }
      finally { saving.delete(save); }
    },
  };

  return {
    storage,
    hold(sweepFiles: boolean) {
      if (state !== "waiting") return;
      state = "holding";
      // A predecessor stopped mid-save leaves its temporary file; only the
      // holder writes here, so any such file is stray once it is handed over.
      if (sweepFiles) void sweep(folder).then(markReady, markReady);
      else markReady();
    },
    async release() {
      const held = state !== "waiting";
      state = "released";
      if (!held) markReady();
      else await ready;
      await Promise.allSettled([...saving]);
    },
  };
}

/** Remove the stray temporary files of saves cut short in a kept-data folder; a folder that does not exist yet has none. */
async function sweep(folder: string | Error): Promise<void> {
  if (folder instanceof Error) return;
  let names: string[];
  try { names = await readdir(folder); }
  catch { return; }
  await Promise.allSettled(names.filter((name) => SAVE_IN_PROGRESS.test(name)).map((name) => rm(join(folder, name), { force: true })));
}
