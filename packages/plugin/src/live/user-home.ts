/**
 * The plugin's one rule for where the user's home folder is.
 *
 * The kept-data store and the `PATH` a deck runs with both sit under the home
 * folder, and both take it from here, so they cannot disagree with each other
 * or fall back to the real home folder when a run is given a temporary one.
 * The secret store in `@liquideck/secrets` cannot import from the plugin (the
 * plugin depends on it, not the reverse), so it keeps its own copy of this
 * rule, `secretsFolder` in that package's `user-secrets.ts`. The two copies
 * must stay the same, in what they accept and in their messages; the plugin's
 * `test/home-rule.test.ts` runs one table of cases against both.
 */
import { isAbsolute } from "node:path";

/**
 * The home folder of the environment a deck runs in: its `HOME`.
 *
 * `HOME` is read from the environment given, never from `os.homedir()`: in a
 * worker started with its own environment, `os.homedir()` still names the
 * process's real home folder, so a run under a temporary `HOME` would reach
 * the user's own files.
 *
 * @param env - The environment the deck runs in.
 * @returns The home folder: `HOME`, an absolute path.
 * @throws Error when `HOME` is missing, empty or not an absolute path. The
 * message says which of the three was seen and what to set. There is no home
 * then: no fallback to the real home folder, nor to a folder relative to the
 * working directory.
 *
 * @internal
 */
export function userHome(env: Readonly<Record<string, string | undefined>>): string {
  const home = env["HOME"];
  if (home !== undefined && isAbsolute(home)) return home;
  const seen = home === undefined ? "HOME is not set" : home === "" ? "HOME is empty" : `HOME is the relative path ${JSON.stringify(home)}`;
  throw new Error(`The user's home folder cannot be found: ${seen}. Set HOME to the absolute path of the home folder the deck should use, in the environment the deck runs in.`);
}
