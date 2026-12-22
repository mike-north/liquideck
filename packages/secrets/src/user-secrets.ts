/**
 * The user's secret store: where a secret a source declares lives.
 *
 * One file per exact secret name in `.config/liquideck/secrets/` under
 * the user's home folder. Filenames encode the name's case so macOS can
 * keep differently cased names apart. The place is chosen so that a secret is
 * stored once and every surface reads it the same way:
 *
 * - it is outside every project, so it is never under version control and
 *   `liquideck-plugin pack`, which copies only the bundled deck and the
 *   plugin's own files, never sees it;
 * - the plugin reaches it in the environment the Stream Deck app gives it,
 *   where `HOME` is set and nothing else from a shell is, with no command
 *   to run and so no `PATH` to need;
 * - it is the user's alone: the folder is readable by the user only, and so
 *   is each file.
 *
 * The macOS Keychain was the other candidate. An item the `security`
 * command stores is readable by that same command without a prompt, so it
 * is no better hidden from the user's other processes than a private file;
 * reading it means running a command from the plugin on every refresh; an
 * item made any other way makes macOS show a permission prompt the user
 * did not expect; and it cannot be tested off a Mac. A store with the same
 * `SecretStore` shape can replace this one without a deck changing a line.
 *
 * The file is read on every refresh, so a secret stored while the deck
 * runs is used from the next one. Storing goes through the command
 * `liquideck-secrets set`, which takes the value from a pipe so it never
 * appears on a command line, in a shell history or in an agent's
 * transcript.
 */

import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, rename, unlink } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";
import type { SecretStore } from "@liquideck/core";

/**
 * Core's rule for a secret's name. Each supported name is 1 to 64 ASCII
 * letters and digits starting with a letter, so it fits in a filename
 * even when encoded at two hex digits per character.
 */
const SECRET_NAME = /^[A-Za-z][A-Za-z0-9]{0,63}$/;

/**
 * The store's folder, under the `HOME` of the environment the code runs in.
 *
 * This is the one place the folder is chosen, and it is private to the
 * module. `HOME` is read from `process.env` rather than `os.homedir()`
 * because a worker thread started with its own environment has that
 * environment's `HOME` in `process.env` while `os.homedir()` still names the
 * process's real home folder; reading the latter would let a run under a
 * temporary `HOME` reach the user's own secrets. The plugin's kept-data
 * store and a deck's `PATH` follow the same rule through
 * `userHome` in the plugin's `live/user-home.ts`. This package cannot import
 * from the plugin, so the rule is a second copy, held to the first by the
 * plugin's `test/home-rule.test.ts`: all of them resolve the same home, or
 * all refuse, with the same messages.
 *
 * @throws Error when `HOME` is missing, empty or not an absolute path. The
 * message says which of the three was seen and what to set. The store has no
 * folder then, and does not fall back to the real home folder or to one
 * relative to the working directory.
 */
function secretsFolder(): string {
  const home = process.env["HOME"];
  if (home !== undefined && isAbsolute(home)) {
    return join(home, ".config", "liquideck", "secrets");
  }
  const seen = home === undefined ? "HOME is not set" : home === "" ? "HOME is empty" : `HOME is the relative path ${JSON.stringify(home)}`;
  throw new Error(`The user's home folder cannot be found: ${seen}. Set HOME to the absolute path of the home folder the deck should use, in the environment the deck runs in.`);
}

/**
 * The file for an exact secret name. Lowercase hex represents each ASCII
 * byte without losing case. The `v1-` prefix keeps this namespace disjoint
 * from every legacy name, which contained only letters and digits.
 */
function fileOf(name: string): string {
  if (!SECRET_NAME.test(name)) {
    throw new RangeError(`${JSON.stringify(name)} is not a secret's name: a secret's name is letters and digits, starting with a letter.`);
  }
  return join(secretsFolder(), `v1-${Buffer.from(name, "ascii").toString("hex")}`);
}

/** Read only the selected entry, without following a final symlink or waiting for a FIFO writer. */
const SECRET_READ_FLAGS = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;

/** A filesystem error reports an absent secret entry only when its code is ENOENT. */
function isAbsent(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

/**
 * Refuse destination links before publication. Replacing a multiply linked
 * entry could make its alias the sole link and expose the old credential
 * under a different name.
 */
async function checkDestination(file: string): Promise<void> {
  try {
    const entry = await lstat(file);
    if (entry.isSymbolicLink()) {
      throw new Error(`Secret file is a symbolic link: ${file}`);
    }
    if (entry.isFile() && entry.nlink > 1) {
      throw new Error(`Secret file has multiple hard links: ${file}`);
    }
  } catch (error: unknown) {
    if (!isAbsent(error)) {
      throw error;
    }
  }
}

/** Remove an unpublished file, or accept that publication moved it away. */
async function removeTemporary(file: string): Promise<void> {
  try {
    await unlink(file);
  } catch (error: unknown) {
    if (!isAbsent(error)) {
      throw error;
    }
  }
}

/**
 * The user's secret store: one file per exact, case-sensitive secret name under
 * `~/.config/liquideck/secrets/`, outside every project, the folder and
 * each file readable by the user only.
 *
 * `read` reads the file afresh on every call, so a secret stored while the
 * deck runs is used from the next refresh. It trims surrounding whitespace
 * and resolves `undefined` for an empty file or a name with no stored value.
 * The store only opens current-format entries. Legacy filenames cannot
 * establish which spelling was stored, so a name with only a legacy file
 * is missing. `read` reads bytes only from a regular file with exactly one
 * link, and rejects an invalid name with a `RangeError`.
 * If a replacement unlinks the opened file before validation, `read` reopens
 * the current name once and validates that handle independently.
 * `howToStore` gives the command that stores the value from the clipboard,
 * `pbpaste | pnpm exec liquideck-secrets set <name>`.
 *
 * The plugin and the dev run read it for the sources a layout names. A
 * test reads it only by handing it in, as `secretStore: userSecrets`.
 *
 * @public
 */
export const userSecrets: SecretStore = {
  async read(name) {
    const file = fileOf(name);
    let canReopen = true;
    try {
      for (;;) {
        const handle = await open(file, SECRET_READ_FLAGS);
        try {
          // Validate the inode that will supply the bytes. A replacement can unlink
          // it before validation, so give the newly published file one chance.
          const entry = await handle.stat();
          if (entry.isFile() && entry.nlink === 0 && canReopen) {
            canReopen = false;
            continue;
          }
          if (!entry.isFile() || entry.nlink !== 1) {
            throw new Error(`Secret file must be a regular file with exactly one link: ${file}`);
          }
          const value = (await handle.readFile("utf8")).trim();
          return value === "" ? undefined : value;
        } finally {
          await handle.close();
        }
      }
    } catch (error: unknown) {
      if (isAbsent(error)) {
        return undefined;
      }
      throw error;
    }
  },

  howToStore(name) {
    return `Copy it, then run \`pbpaste | pnpm exec liquideck-secrets set ${name}\` in the deck's project.`;
  },
};

/**
 * Store a secret in the user's store, replacing the current file for its exact
 * name and leaving any legacy file alone. A symbolic link or a file with
 * multiple hard links blocks replacement. The file is readable by the user
 * only. Surrounding whitespace, such as the newline a pipe adds, is dropped.
 *
 * Only the `liquideck-secrets set` command stores, from a pipe, and the
 * package does not export this: deck code never stores, because a value
 * written in code is a value in the project.
 *
 * @param name - The secret's name, as a source declares it.
 * @param value - The value: one line, not empty.
 * @throws RangeError when the name is not 1 to 64 letters and digits
 * starting with a letter, or the value is empty or more than one line;
 * rejects with the file system's error when the store cannot be written.
 */
export async function storeSecret(name: string, value: string): Promise<void> {
  const file = fileOf(name);
  const trimmed = value.trim();
  if (trimmed === "") {
    throw new RangeError(`The value for ${name} is empty; nothing was stored.`);
  }
  if (/[\r\n]/.test(trimmed)) {
    throw new RangeError(`The value for ${name} is more than one line; nothing was stored.`);
  }
  const folder = dirname(file);
  // Directory links may be part of the user's configuration. A process that
  // can write the user's config directory itself is out of scope: it could
  // already read or replace the credentials.
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const directory = await open(folder, constants.O_RDONLY | constants.O_DIRECTORY);
  try {
    await directory.chmod(0o700);
  } finally {
    await directory.close();
  }
  await checkDestination(file);
  const temporary = join(folder, `.${randomUUID()}`);
  const handle = await open(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  try {
    try {
      await handle.chmod(0o600);
      await handle.writeFile(`${trimmed}\n`, "utf8");
    } finally {
      await handle.close();
    }
    await checkDestination(file);
    await rename(temporary, file);
  } catch (error: unknown) {
    try {
      await removeTemporary(temporary);
    } catch {
      // Preserve the error that prevented publication if cleanup also fails.
    }
    throw error;
  }
}
