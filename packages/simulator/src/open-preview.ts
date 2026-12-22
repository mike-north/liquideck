/** Open a macOS preview with browser state appropriate to its access to secrets. */

import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { PREVIEW_DIRECTORY_PREFIX } from "./private-store-files.js";

/** Use a known browser that supports a separate user-data directory for each process. */
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

/**
 * A URL with a credential requires an isolated browser. The default
 * browser can receive only the empty-store preview, whose URL is public.
 *
 * @param url - The loopback preview URL with a private fragment.
 * @internal
 */
export async function openPreview(url: URL): Promise<void> {
  if (process.env["BROWSER"] === "none") {
    return;
  }
  if (url.hash !== "") {
    await openIsolatedPreview(url);
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const child = spawn("/usr/bin/open", [url.href], { stdio: "ignore" });
    child.once("error", reject);
    child.once("close", (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error("Could not open the simulator in the default browser."));
      }
    });
  });
}

/**
 * A new Chrome profile has no service workers or other state for the loopback
 * origin, even if another service previously owned that exact address. Only
 * the OS user can read the launch document and the browser's on-disk state.
 */
async function openIsolatedPreview(url: URL): Promise<void> {
  // The system's sticky temp directory prevents another account from
  // replacing our private directory, even with an unsafe TMPDIR in the shell.
  const directory = await mkdtemp(join("/tmp", PREVIEW_DIRECTORY_PREFIX));
  try {
    const launcher = join(directory, "preview.html");
    const target = JSON.stringify(url.href).replaceAll("<", "\\u003c");
    await writeFile(launcher, `<!doctype html><meta charset="utf-8"><script>location.replace(${target})</script>`, { flag: "wx", mode: 0o600 });
    await new Promise<void>((resolve, reject) => {
      let launched = false;
      // The new profile selects a separate instance. Incognito keeps browsing
      // state in memory, and direct routing keeps the preview off system proxies.
      const child = spawn(CHROME, [
        `--user-data-dir=${join(directory, "profile")}`,
        "--incognito",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-extensions",
        "--no-proxy-server",
        pathToFileURL(launcher).href,
      ], { stdio: "ignore" });
      child.once("error", reject);
      child.once("spawn", () => {
        launched = true;
        child.unref();
        resolve();
      });
      child.once("close", (code) => {
        void rm(directory, { recursive: true, force: true }).catch(() => undefined);
        if (launched && code !== 0) {
          console.warn("The simulator's isolated Google Chrome process closed unexpectedly. Open the printed address for a preview without stored secrets, or restart the simulator to try Chrome again.");
        }
      });
    });
  } catch (error: unknown) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}
