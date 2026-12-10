/**
 * Opening a URL: the action the framework ships ready-made, because a key
 * that opens something is one of the commonest things a deck does. It is
 * an action like any other, made by `defineActions` in a group of its own,
 * so calling it makes a `Do` a press returns, a test deck records it by
 * name and payload without running it, and a failed run reaches the deck's
 * log. Unlike an action a deck makes, it checks its payload when it is
 * called, so a URL it would refuse is caught by a test, which runs no press.
 *
 * It is for macOS, as the deck is. A run asks `/usr/bin/open` (Launch
 * Services) to open the URL; it starts no shell, and the URL is checked
 * first and handed over as one argument, so a value that came from data can
 * never become a command or an option.
 *
 * `node:child_process` is imported when a run starts, not when the module
 * loads, so the package still loads where there is no Node, such as the
 * simulator's page; a run there opens nothing and fails, and the failure is
 * logged.
 */
import { action, defineActions, type Action } from "./actions.js";
import type { ActionDo } from "./types.js";

/**
 * The program that opens: macOS's `open`, by absolute path, so the run does
 * not depend on `PATH`, which the plugin's environment leaves minimal
 * (`findings/04-install-path.md`, "Runtime environment is minimal").
 */
const OPEN = "/usr/bin/open";

/** Why a run opened nothing where there is no process to run `open` with. */
const NO_PROCESS = "there is no process to open it with here (the simulator's page runs no process), so nothing was opened";

/** `execFile` from `node:child_process`, or `undefined` where the module has none, as in a browser. */
async function loadExecFile(): Promise<typeof import("node:child_process").execFile | undefined> {
  try {
    const loaded: Partial<typeof import("node:child_process")> = await import("node:child_process");
    return typeof loaded.execFile === "function" ? loaded.execFile : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Run `/usr/bin/open` with these arguments, with no shell.
 *
 * @param args - The arguments, each already checked.
 * @param signal - Aborts the run when it is superseded or the deck stops.
 * @param what - What is being opened, as the failure names it.
 * @returns Resolves when `open` exits 0; rejects with what it said
 * otherwise, and at once where there is no process to run it with.
 */
async function runOpen(args: readonly string[], signal: AbortSignal, what: string): Promise<void> {
  const execFile = await loadExecFile();
  if (execFile === undefined) throw new Error(`could not open ${what}: ${NO_PROCESS}.`);
  await new Promise<void>((resolve, reject) => {
    execFile(OPEN, args, { signal }, (error, _stdout, stderr) => {
      if (error === null) {
        resolve();
        return;
      }
      const said = stderr.trim();
      reject(new Error(`macOS could not open ${what}: ${said === "" ? error.message : said}`));
    });
  });
}

/**
 * The URL as `open` is handed it: parsed, never a file, never something
 * `open` could read as an option.
 *
 * @throws TypeError when the URL has no scheme or is a `file:` URL.
 */
function checkedUrl(url: string): string {
  // `new URL`, not `URL.parse`: it must refuse the same way in every runtime core loads in, older browsers too.
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new TypeError(`${JSON.stringify(url)} is not a URL with a scheme, such as "omnifocus:///forecast".`);
  }
  if (parsed.protocol === "file:") throw new TypeError(`${JSON.stringify(url)} is a file URL; opening a file could run it, so openUrl opens no file.`);
  return parsed.href;
}

const opening = defineActions({
  openUrl: action(async (url: string, { signal }) => {
    // Checked when the `Do` was made; parsed again here for the form `open` is handed.
    const href = checkedUrl(url);
    await runOpen([href], signal, href);
  }),
});

/**
 * An action that opens a URL on the Mac, in the app that handles its
 * scheme: a web page in the browser, `omnifocus:///forecast` in OmniFocus.
 * It is made with {@link (defineActions:1) | defineActions}, and it is
 * fired, failed and logged like any other action: `openUrl(url)` returns an
 * {@link ActionDo}, which a press returns, and it is fired as
 * `{ action: "openUrl", payload: url }`. Unlike an action a deck makes, it
 * checks its payload when it is called, as below.
 *
 * It expects no change of data: it declares no `expect`, so while it runs
 * it lays no expected change over any source's data, no reading is marked
 * `expected` on its account, and no control shows it as pending.
 *
 * The URL is checked when `openUrl(url)` is called: it must be an absolute
 * URL with a scheme, and not a `file:` URL, since opening a file can run
 * it. A press written as a value, such as `hold: openUrl("forecast")`,
 * therefore throws when the module that makes the key loads, so every test
 * that imports the deck fails before the deck starts.
 *
 * A URL that comes whole from data, such as a meeting's link a source
 * reads, is checked when the key is pressed:
 * `tap: ({ link }) => openUrl(link)` throws at the press when `link` has no
 * scheme or is a `file:` URL. The action never starts, so this is not a
 * failed run: the press is refused and none of its effects happen. On the
 * test deck the press rejects with the `TypeError`; on the Mac and in the
 * simulator the deck logs the refused press, such as
 * `A key coming up was refused`, with the error.
 *
 * A URL the deck writes up to a value from data, such as `openTask` in the
 * example, starts with a scheme the deck writes itself, such as
 * `omnifocus:`, so it is never refused for want of one. There the hazard is
 * the value changing which item opens: an id of `../../forecast` written in
 * as it is makes `omnifocus:///task/../../forecast`, which is parsed and
 * opened as `omnifocus:///forecast`, and a `?` or `#` in an id starts a
 * query or a fragment. Encode free-form segment values with `encodeURIComponent`.
 * Encoding leaves complete dot segments as they are, so the URL still
 * resolves `omnifocus:///task/..` to `omnifocus:///`. The example checks the
 * task ID against the SDK's ID alphabet and the URL segment's rules before
 * constructing the URL. The press calls the helper with its selected ID.
 * An invalid ID starts an ordinary failed action, logged as `openTask failed: …`.
 *
 * The action does not depend on `PATH`: its run calls `/usr/bin/open` by
 * that absolute path, so it works wherever the `PATH` is minimal, as it is in
 * the plugin (`findings/04-install-path.md` in LiquiDeck's repository). The URL is handed over as one argument, with no shell, as
 * parsed: a space in a path made of segments, as in
 * `omnifocus:///perspective/Due Soon`, is sent as `%20`, while a URL whose
 * path is not made of segments, such as a `mailto:` URL, keeps the space.
 * The run succeeds when `/usr/bin/open` exits successfully. The app can
 * still fail to resolve the intended item after macOS accepts the URL.
 * A failed command, such as when no app handles the scheme, is logged as
 * `openUrl failed: …`.
 *
 * macOS only, as the deck is. In the simulator nothing opens: the run
 * fails and the deck logs `openUrl failed: …`, in the browser's console.
 * On the test deck nothing runs: the action is recorded in `fired`.
 *
 * Actions are told apart by name, so a deck that defines its own action
 * named `openUrl` cannot also use this one: the deck refuses two different
 * actions with one name. When presses that are values fire both, the deck
 * refuses when it mounts; when a press that is a function fires the
 * second, that press is refused, with none of its effects. A deck that defines its own `openUrl` and never uses this one is
 * fine. Otherwise give the deck's own action another name.
 *
 * @example
 * An app's URLs are the source's knowledge, so they are named in
 * `src/sources/`, beside the app's source, and a key fires them:
 * ```ts
 * // src/sources/omnifocus.ts
 * import { action, defineActions, openUrl } from "@liquideck/core";
 *
 * export const openForecast = () => openUrl("omnifocus:///forecast");
 *
 * // The SDK 0.8.0 ID alphabet includes repeating instances such as ab7XE6LYJBv.0.
 * // Excluding complete dot segments keeps every match unchanged in the URL path.
 * const TASK_URL_ID = /^(?!\.{1,2}$)[A-Za-z0-9._-]+$/u;
 *
 * // Give invalid IDs an action-failure log without requesting a launch.
 * const { openTask: refuseTaskOpen } = defineActions({
 *   openTask: action((id: string) => {
 *     throw new Error(`${JSON.stringify(id)} is not a task id.`);
 *   }),
 * });
 *
 * export const openTask = (id: string) => (TASK_URL_ID.test(id) ? openUrl(`omnifocus:///task/${id}`) : refuseTaskOpen(id));
 *
 * // src/keys/rings.tsx: a ring's hold opens Forecast.
 * hold: openForecast(),
 * // src/keys/cascade.tsx: close the row after the launch command succeeds.
 * tap: () => openTask(task.id).whenWorked(cascade.close()),
 * ```
 *
 * @param url - The URL to open: absolute, with a scheme, not `file:`.
 * @returns The {@link ActionDo} that opens it, for a press to return, with a
 * follow-on if the press gives one (`whenWorked`).
 * @throws TypeError when `url` has no scheme or is a `file:` URL.
 *
 * @public
 */
export const openUrl: Action<string> = Object.assign(
  (url: string): ActionDo => {
    checkedUrl(url);
    return opening.openUrl(url);
  },
  { actionName: opening.openUrl.actionName },
);
