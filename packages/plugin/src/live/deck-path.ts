/**
 * The `PATH` a deck's code runs with.
 *
 * The Stream Deck app starts the plugin with only the four system
 * directories. A deck's fetches, actions and anything they spawn should find
 * the user's command-line tools by name, so the shell gives each deck worker a
 * fixed list instead: the system directories first, then the usual user tool
 * directories. The list is fixed, not read from the user's login shell, and
 * directories that do not exist stay in it.
 */
import { join } from "node:path";

import { userHome } from "./user-home.js";

/** The directories the app itself provides. They come first, so a system binary wins over a same-named user one. */
const SYSTEM_DIRECTORIES: readonly string[] = ["/usr/bin", "/bin", "/usr/sbin", "/sbin"];

/**
 * The user tool directories for a home folder, in search order: Homebrew, the
 * traditional local prefix, then the user's own `~/.local/bin` and
 * `~/.cargo/bin`. With no home folder the last two are left out, since a
 * relative entry would be resolved against the worker's working directory.
 */
function userToolDirectories(home: string | undefined): readonly string[] {
  const shared = ["/opt/homebrew/bin", "/usr/local/bin"];
  return home === undefined ? shared : [...shared, join(home, ".local/bin"), join(home, ".cargo/bin")];
}

/**
 * The `PATH` value a deck receives.
 *
 * @param home - The user's home folder, from `userHome`, or `undefined` when
 * the environment names none; the directories under it are left out then.
 * @param toolDirectories - Replaces the user tool directories; only tests pass it.
 * @internal
 */
export function deckPath(home: string | undefined, toolDirectories: readonly string[] = userToolDirectories(home)): string {
  return [...SYSTEM_DIRECTORIES, ...toolDirectories].join(":");
}

/**
 * The environment for a deck worker: the given environment (the app's own
 * when absent) with `PATH` replaced by the deck's. The user directories on
 * that `PATH` sit under the home folder of the environment's `HOME`, by the
 * plugin's one home rule (`userHome`). `HOME` itself is passed through, never
 * set.
 *
 * When `HOME` is missing, empty or relative, the home directories are left
 * out of `PATH` and `refused` is told why. There is no fallback to the
 * operating system's home folder: a run given a temporary environment must
 * never reach the real one. A `PATH` without the user's tool directories
 * degrades a deck's tools, which is why this refuses softly where the kept
 * store and the secret store refuse outright.
 *
 * @param refused - Told the reason when `HOME` names no home folder.
 *
 * @internal
 */
export function deckEnvironment(base: NodeJS.ProcessEnv | undefined, toolDirectories?: readonly string[], refused?: (reason: string) => void): NodeJS.ProcessEnv {
  const env = base ?? process.env;
  let home: string | undefined;
  try { home = userHome(env); }
  catch (error) { refused?.(`${error instanceof Error ? error.message : String(error)} The deck's PATH leaves out the directories under the home folder.`); }
  return { ...env, PATH: deckPath(home, toolDirectories) };
}
