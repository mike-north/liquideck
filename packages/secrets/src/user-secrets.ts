/**
 * The user's secret store: where a secret a source declares lives.
 *
 * One file per secret, named by the secret, in `.config/liquideck/secrets/`
 * under the user's home folder. The place is chosen so that a secret is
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

import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import type { SecretStore } from "@liquideck/core";

/**
 * A secret's name as a file name: core's rule for a secret's name, letters
 * and digits starting with a letter, which also keeps every name inside
 * the store's folder.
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

/** The file a secret is kept in, once its name is known to be one. */
function fileOf(name: string): string {
  if (!SECRET_NAME.test(name)) {
    throw new RangeError(`${JSON.stringify(name)} is not a secret's name: a secret's name is letters and digits, starting with a letter.`);
  }
  return join(secretsFolder(), name);
}

/**
 * The user's secret store: one file per secret under
 * `~/.config/liquideck/secrets/`, outside every project, the folder and
 * each file readable by the user only.
 *
 * `read` reads the file afresh on every call, so a secret stored while the
 * deck runs is used from the next refresh. It trims surrounding whitespace,
 * resolves `undefined` for a missing or empty file, and rejects with a
 * `RangeError` for a name that is not 1 to 64 letters and digits starting
 * with a letter. `howToStore` gives the command that stores it from the
 * clipboard, `pbpaste | pnpm exec liquideck-secrets set <name>`.
 *
 * The plugin and the dev run read it for the sources a layout names. A
 * test reads it only by handing it in, as `secretStore: userSecrets`.
 *
 * @public
 */
export const userSecrets: SecretStore = {
  async read(name) {
    let value: string;
    try {
      value = await readFile(fileOf(name), "utf8");
    } catch (error: unknown) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") {
        return undefined;
      }
      throw error;
    }
    const trimmed = value.trim();
    return trimmed === "" ? undefined : trimmed;
  },

  howToStore(name) {
    return `Copy it, then run \`pbpaste | pnpm exec liquideck-secrets set ${name}\` in the deck's project.`;
  },
};

/**
 * Store a secret in the user's store, replacing any value stored under its
 * name, readable by the user only. Surrounding whitespace, such as the
 * newline a pipe adds, is dropped.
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
  await mkdir(secretsFolder(), { recursive: true, mode: 0o700 });
  await chmod(secretsFolder(), 0o700);
  await writeFile(file, `${trimmed}\n`, { mode: 0o600 });
  await chmod(file, 0o600);
}
