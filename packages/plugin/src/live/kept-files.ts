/**
 * Where the plugin keeps a deck's kept sources, and who may write there.
 *
 * Each kept source is one JSON file,
 * `~/.local/state/liquideck-kept/<profile name>/<file name>.json`, outside the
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
 * Earlier plugins used the sibling `liquideck` state root for every profile
 * encoding. This store only lists relevant former directories to decide
 * whether the operator must move a profile. Admission precedes cleanup and all
 * file access, so the plugin never alters a former profile or reads its values.
 *
 * During a push, the predecessor retains file access while its accepted work
 * and core-coalesced saves drain within the host's retirement deadline. The
 * candidate's reads wait for `hold`. At release, core is stopped first, this
 * store refuses new writes, and issued saves settle before it answers. The
 * worker then reports the serialized revisions for the successor's reads.
 * A bounded unconfirmed release still allows ordinary kept data to be used.
 * Protected writes require confirmed release, and protected reads wait for it
 * so the incoming build cannot cache a slot the outgoing build can still edit.
 * Temporary files are swept only after confirmed revocation: an unconfirmed
 * writer may still own a temporary file needed by its issued save.
 */
import { randomUUID } from "node:crypto";
import type { Dirent } from "node:fs";
import { lstat, mkdir, open, readdir, rename, rm } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import type { KeptStore } from "@liquideck/core";

import { safeFileName } from "../file-name.js";
import { atomicWrite, readOptional } from "./live-folder.js";

/** A sibling of the former root, outside every profile path a previous plugin can write. */
const KEPT_ROOT = "liquideck-kept";

/** The common parent of the two kept-data roots under the configured home. */
function stateFolder(home: string): string {
  return join(home, ".local", "state");
}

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
 * @returns `<home>/.local/state/liquideck-kept/<profile name>`.
 *
 * @internal
 */
export function keptFolder(home: string, profileName: string): string {
  const unchanged = oldFolderName(profileName) === profileName && !/[A-Z]/.test(profileName);
  const name = unchanged ? profileName : `~${profileName.replace(/[^a-z0-9-]/g, character => `_${character.charCodeAt(0).toString(16).padStart(4, "0")}`)}`;
  // Both forms are ASCII. Reject before I/O: an absent parent directory can
  // otherwise make an over-long component look like an ordinary missing save.
  if (name.length > 255) throw new Error("The kept-data folder name exceeds 255 bytes; choose a shorter profile name.");
  return join(stateFolder(home), KEPT_ROOT, name);
}

/** Exact profile identity used to detect data requiring manual recovery. @internal */
export interface KeptProfile {
  /** Absolute home used by this worker's kept store. */
  readonly home: string;
  /** Exact name checked by the shell against the build. */
  readonly profileName: string;
}

/** An absent directory has no entries to inspect. Refuse aliases and propagate all other inspection failures. */
async function directoryEntries(path: string): Promise<Dirent[] | undefined> {
  try {
    if (!(await lstat(path)).isDirectory()) {
      throw new Error(`Kept data needs a directory at ${path}. Use a directory in place of any symbolic link or other file.`);
    }
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") { return undefined; }
    throw error;
  }
  return readdir(path, { withFileTypes: true });
}

/**
 * Published ordinary, protected and set-aside values are regular .json
 * files. A staging file still has its temporary suffix. Treat a non-file
 * at a saved name as unavailable, including a link into the former store.
 */
function hasSavedValues(folder: string, entries: readonly Dirent[] | undefined): boolean {
  const values = entries?.filter(entry => entry.name.endsWith(".json")) ?? [];
  for (const entry of values) {
    if (!entry.isFile()) {
      throw new Error(`Kept data needs a regular file at ${join(folder, entry.name)}.`);
    }
  }
  return values.length > 0;
}

/** The pre-release packer's reduction, including its special handling of dot-only names. */
function oldFolderName(profileName: string): string {
  const name = safeFileName(profileName);
  return name === "." || name === ".." ? "liquideck" : name;
}

/**
 * The former exact folder identifies this profile, so its saved values
 * require a move until the destination has saved values. A former reduced
 * name can belong to several profiles. For that older spelling, creating
 * the exact destination is still an explicit choice to start fresh.
 * Match directory entries by spelling even when lookups ignore case.
 */
async function refuseOldFolder(folder: string, profile: KeptProfile): Promise<void> {
  // Check both state roots as directories before admitting a path. A
  // symbolic alias could otherwise put an earlier writer in the new store.
  await directoryEntries(dirname(folder));
  const current = await directoryEntries(folder);
  const formerRoot = join(stateFolder(profile.home), "liquideck");
  const formerNames = await directoryEntries(formerRoot);
  const exact = basename(folder);
  const currentHasSavedValues = hasSavedValues(folder, current);
  for (const name of new Set([exact, oldFolderName(profile.profileName)])) {
    if (formerNames?.some(entry => entry.name === name) !== true) { continue; }
    const former = join(formerRoot, name);
    if (!hasSavedValues(former, await directoryEntries(former))) { continue; }
    const move = `Stop the old plugin and check on the real devices that nothing is waiting to be undone. Create the parent directory ${dirname(folder)}, then move the whole profile folder in one rename to ${folder} while that destination is absent. Then restart.`;
    if (name === exact && !currentHasSavedValues) {
      throw new Error(`Kept data for this profile is still at ${former}. ${move}`);
    }
    if (name !== exact && current === undefined) {
      throw new Error(`Kept data at ${former} may belong to this profile. If you confirm ownership, follow these steps. ${move} If the values belong to another profile, create ${folder} empty to start from initial values.`);
    }
  }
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
   * This worker's build is committed and may use ordinary kept data.
   * @param confirmed - All earlier writers are fenced, so this worker may use
   * protected slots and remove stray files. Otherwise an earlier writer may
   * still own those files.
   */
  hold(confirmed: boolean): void;
  /** Open protected slots after the shell confirms that all earlier writers are fenced. */
  confirmProtectedAccess(): void;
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
 * name, which has no `_`, and that name with `.set-aside` or `.undo` after it.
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

/** The durable store publishes protected slots only through its conditional write. */
const UNDO_SLOT = /^[A-Za-z][A-Za-z0-9]{0,63}\.undo$/;

/** Publish a fully flushed sibling, then flush the directories that make the file reachable. */
async function publishUndo(file: string, text: string, root: string): Promise<void> {
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    const handle = await open(temporary, "wx");
    try {
      await handle.writeFile(text);
      await handle.sync();
    } finally { await handle.close(); }
    await rename(temporary, file);
    for (let directory = dirname(file); ; directory = dirname(directory)) {
      const parent = await open(directory, "r");
      try { await parent.sync(); }
      finally { await parent.close(); }
      if (directory === root || dirname(directory) === directory) break;
    }
  } finally { await rm(temporary, { force: true }); }
}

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
  /** Pending protected reads also settle at release if access never opened. */
  const protectedReady = Promise.withResolvers<undefined>();
  let protectedAccess = false;
  /** Opening authority is permanent for this holder, until it releases writes. */
  const confirmProtectedAccess = () => {
    if (state !== "holding") return;
    protectedAccess = true;
    protectedReady.resolve(undefined);
  };
  const saving = new Set<Promise<void>>();
  /** One conditional publication at a time per slot under this worker's ownership. */
  const undoSaving = new Set<string>();
  /** The folder, or the reason there is none, thrown. */
  const located = (): string => {
    if (folder instanceof Error) throw folder;
    return folder;
  };
  const fileOf = (name: string): string => join(located(), `${keptFileStem(name)}.json`);
  /** A confirmed holder may clear stray saves once its directory has been admitted. */
  let sweepOnAdmission = false;
  /** Successful admission is permanent for this holder; failed checks retry after manual recovery. */
  let checked: Promise<void> | undefined;
  /** Concurrent reads and saves share admission, including cleanup only after a successful check. */
  const checkFolder = (): Promise<void> => {
    checked ??= Promise.resolve().then(async () => {
      if (profile !== undefined) { await refuseOldFolder(located(), profile); }
      if (sweepOnAdmission) { await sweep(folder); }
    }).catch((error: unknown) => {
      checked = undefined;
      throw error;
    });
    return checked;
  };
  /** Both kinds of write hold the existing ownership until publication settles. */
  async function save(name: string, publish: (file: string) => Promise<void>): Promise<void> {
    if (folder instanceof Error) throw folder;
    if (state === "waiting") await ready;
    if (state === "released") throw new Error(RELEASED);
    // Release waits for this even if the folder is still being swept.
    const issued = ready.then(async () => {
      await checkFolder();
      await publish(fileOf(name));
    });
    saving.add(issued);
    try { await issued; }
    finally { saving.delete(issued); }
  }

  /** Production paths descend from the user's existing home, whose entries must also be flushed. */
  let syncRoot = profile?.home;

  const storage: KeptStore = {
    // Waiting loads already share the hand-over barrier. A released owner has
    // no authority to initiate additional attempts after a read has failed.
    canRetryRead: () => state !== "released",
    async read(name) {
      // A known location failure is independent of file ownership. Report it
      // immediately, including during core's read-before-write retry.
      if (folder instanceof Error) throw folder;
      await ready;
      if (UNDO_SLOT.test(name)) {
        await protectedReady.promise;
        if (!protectedAccess) throw new Error(RELEASED);
      }
      await checkFolder();
      return readOptional(fileOf(name));
    },
    async write(name, text) {
      if (UNDO_SLOT.test(name)) throw new Error("a protected undo slot requires a durable write");
      await save(name, async file => {
        await mkdir(located(), { recursive: true });
        await atomicWrite(file, text);
      });
    },
    async writeDurably(name, text, previous) {
      if (!UNDO_SLOT.test(name)) throw new Error("a durable undo save requires a protected slot name");
      if (folder instanceof Error) throw folder;
      if (state === "waiting") await ready;
      if (state === "released") throw new Error(RELEASED);
      if (!protectedAccess) throw new Error("a previous writer still holds the protected undo files");
      await save(name, async file => {
        if (undoSaving.has(name)) throw new Error("the undo slot is already saving");
        undoSaving.add(name);
        try {
          if (await readOptional(file) !== previous) throw new Error("the saved undo slot changed before publication");
          const created = await mkdir(located(), { recursive: true });
          syncRoot ??= dirname(created ?? located());
          await publishUndo(file, text, syncRoot);
        } finally { undoSaving.delete(name); }
      });
    },
  };

  return {
    storage,
    hold(confirmed: boolean) {
      if (state !== "waiting") return;
      state = "holding";
      if (confirmed) {
        sweepOnAdmission = true;
        confirmProtectedAccess();
        // Release shares this barrier even when admission failed.
        void checkFolder().then(markReady, markReady);
      } else markReady();
    },
    confirmProtectedAccess,
    async release() {
      const held = state !== "waiting";
      state = "released";
      protectedReady.resolve(undefined);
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
