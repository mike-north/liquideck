/**
 * Staging the `.sdPlugin` folder: what every pack writes before the user's
 * code goes in.
 *
 * A pack assembles the folder the Stream Deck app installs (manifest,
 * images, the touch-strip slice layout, the deck's profile, and `bin/` for
 * the bundled code) and zips it as the `.streamDeckPlugin` the app installs
 * with one `open`. The parts that are the same for every deck live here; a
 * pack adds the bundled code, and the manifest and profile once it has
 * described the deck.
 */

import { readFileSync } from "node:fs";
import { lstat, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { STREAM_DECK_PLUS_XL, deviceFacts } from "@liquideck/core";
import { zipSync } from "fflate";

import { hasCode } from "../live/error-code.js";
import { atomicWrite } from "../live/live-folder.js";
import { IMAGES, PLUGIN_ARCHIVE_NAME, PLUGIN_UUID, PROFILES_DIR, SLICE_LAYOUT_PATH, buildSliceLayout, manifestVersion } from "../manifest.js";
import { KEY_ICON_SVG, pluginIconPng } from "./images.js";

/** This package's own manifest, read at pack time so the version is never stale. */
export function packageVersion(): string {
  const manifest = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as {
    version?: unknown;
  };
  if (typeof manifest.version !== "string") {
    throw new Error("The plugin package has no version.");
  }
  return manifest.version;
}

/**
 * A `require` for the bundle, so CommonJS dependencies of the SDK that probe
 * for optional native modules inside `try` keep working under ESM.
 */
export const REQUIRE_SHIM = 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);';

/** Every file under a directory, as paths relative to it. */
export async function filesUnder(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries.filter((entry) => entry.isFile()).map((entry) => relative(dir, join(entry.parentPath, entry.name)));
}

/** A staged `.sdPlugin` folder, ready for the bundled code. */
export interface Stage {
  /** The folder, `<outDir>/<PLUGIN_UUID>.sdPlugin`. */
  readonly dir: string;
  /** The manifest version, for the manifest and the profile the pack writes. */
  readonly version: string;
}

/**
 * Write a fresh `.sdPlugin` folder with everything that is the same for
 * every deck: the slice layout, the images, `bin/package.json` and an empty
 * profiles folder. The bundled code, the manifest and the profile are the
 * pack's to add.
 *
 * @param outDir - Where the folder goes; a previous one there is removed.
 * @param build - The manifest's build number.
 * @returns The staged folder.
 */
export async function stagePlugin(outDir: string, build: number): Promise<Stage> {
  const version = manifestVersion(packageVersion(), build);
  const dir = join(outDir, `${PLUGIN_UUID}.sdPlugin`);

  await rm(dir, { recursive: true, force: true });
  await mkdir(join(dir, "bin"), { recursive: true });
  await mkdir(join(dir, "imgs"), { recursive: true });
  await mkdir(join(dir, "layouts"), { recursive: true });
  await mkdir(join(dir, PROFILES_DIR), { recursive: true });

  // The slice is the same size on every deck with a strip, so the layout is
  // written once from the + XL's facts.
  const { sliceWidth, sliceHeight } = deviceFacts(STREAM_DECK_PLUS_XL).strip;
  await writeFile(join(dir, SLICE_LAYOUT_PATH), JSON.stringify(buildSliceLayout(sliceWidth, sliceHeight), null, 2));
  await writeFile(join(dir, `${IMAGES.plugin}.png`), pluginIconPng(288));
  await writeFile(join(dir, `${IMAGES.plugin}@2x.png`), pluginIconPng(576));
  await writeFile(join(dir, `${IMAGES.category}.svg`), KEY_ICON_SVG);
  await writeFile(join(dir, `${IMAGES.key}.svg`), KEY_ICON_SVG);
  await writeFile(join(dir, "bin", "package.json"), JSON.stringify({ type: "module" }));
  return { dir, version };
}

/** Carry forward an existing regular archive's access bits. Links and special files have no archive permissions to inherit. */
async function existingArchiveMode(path: string): Promise<number | undefined> {
  const entry = await lstat(path).catch((error: unknown) => {
    if (hasCode(error, "ENOENT")) return undefined;
    throw error;
  });
  if (entry?.isFile() !== true) return undefined;
  const mode = entry.mode & 0o777;
  // A rename is allowed by the parent directory even when the destination file is read-only.
  if ((mode & 0o222) === 0) throw new Error('The installable archive is read-only: "' + path + '".');
  return mode;
}

/**
 * Zip the staged folder as the `.streamDeckPlugin`, with the folder as the
 * ZIP's root entry. Publish the complete ZIP at the fixed install path,
 * preserving a writable archive's access permissions and leaving read-only archives intact.
 *
 * @param stage - The staged folder, with the bundled code in it.
 * @param outDir - Where the zip goes.
 * @returns The zip's path.
 */
export async function zipStage(stage: Stage, outDir: string): Promise<string> {
  const entries: Record<string, Uint8Array> = {};
  for (const path of await filesUnder(stage.dir)) {
    entries[`${PLUGIN_UUID}.sdPlugin/${path}`] = new Uint8Array(await readFile(join(stage.dir, path)));
  }
  const pluginFile = join(outDir, PLUGIN_ARCHIVE_NAME);
  const contents = zipSync(entries);
  await atomicWrite(pluginFile, contents, await existingArchiveMode(pluginFile));
  return pluginFile;
}
