/**
 * Pack the stable SDK shell and the deck's installed profile, and publish the
 * first immutable live build beside them. The shell embeds the absolute live
 * folder; all future code replacements stay in that project, never in the
 * app's installed copy. An explicit pack selects its first build; a refused
 * push only prepares the installable, leaving selection to the new shell.
 */

import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { DeckDescription } from "@liquideck/core";
import { build } from "esbuild";

import { buildDeck, type DeckBuild } from "../live/build-deck.js";
import { writeCurrent, writeJson, type ShellConfig } from "../live/live-folder.js";
import { claimProducer } from "../live/producer-claim.js";

import { KEY_ACTION_NAME, KEY_ACTION_UUID, PLUGIN_NAME, PLUGIN_UUID, buildManifest, profilePath } from "../manifest.js";
import { generateDeckProfile } from "../deck-profile.js";
import { safeFileName } from "../file-name.js";
import { REQUIRE_SHIM, stagePlugin, zipStage } from "./stage.js";

/**
 * What to pack.
 */
export interface PackDeckOptions {
  /** Absolute path of the user project's deck module, TypeScript or JavaScript, JSX or not. */
  readonly deckModule: string;
  /** The directory the files are written to; created if missing. */
  readonly outDir: string;
  /** The profile's name, as the app lists it; its file inside the plugin is named after it. */
  readonly profileName: string;
  /**
   * The manifest's build number, the fourth part of its version.
   *
   * Defaults to the pack time in whole seconds since the Unix epoch, so each
   * pack carries a higher version than the last and the Stream Deck app
   * offers to update an installed copy instead of refusing it as already
   * installed. A test passes a fixed number.
   */
  readonly build?: number;
}

/**
 * Where pack put things.
 */
export interface PackDeckResult {
  /** The assembled `.sdPlugin` folder, left in place for inspection. */
  readonly stageDir: string;
  /** The `.streamDeckPlugin` to `open`, which installs the plugin and its profile. */
  readonly pluginFile: string;
  /**
   * The profile's path inside the `.sdPlugin` folder, without its
   * `.streamDeckProfile` extension, as the manifest declares it.
   */
  readonly profilePath: string;
  /** The deck as the profile was generated from it. */
  readonly deck: DeckDescription;
}

/** The compiled shell entry, bundled independently of core and the deck. */
const RUNTIME_ENTRY = fileURLToPath(new URL("../plugin.js", import.meta.url));

/** Pack could not acquire the shared output. The CLI reports the claim's diagnostic as exit 3.
 * @internal
 */
export class PackBusyError extends Error {}

/**
 * Pack a deck into an installable plugin that carries its profile.
 * Its complete live build stays pinned until packing and selection finish.
 * The producer claim protects the shared stage, archive and selection from
 * other packs and from pushes awaiting a response or preparing a reinstall.
 *
 * @param options - The deck module, output directory and profile name.
 * @returns The paths written and the deck's description.
 * @throws {@link PackBusyError} when the output is owned or its owner cannot be checked.
 * @throws Error when the module's default export is not a deck made by `defineDeck`, or the deck has no pages.
 */
export async function packDeck(options: PackDeckOptions): Promise<PackDeckResult> {
  const live = await buildDeck(options);
  try {
    const claim = claimProducer(live.folder);
    if ("busy" in claim) throw new PackBusyError(claim.busy);
    try {
      const result = await packInstallable(options, live);
      // An explicit selection supersedes any request left by a previous push.
      // Holding the claim means no push still owns that request.
      await rm(join(live.folder, "request.json"), { force: true });
      await writeCurrent(live.folder, live.id);
      return result;
    } finally { claim.release(); }
  } finally { await live.release(); }
}

/**
 * Assemble an installable for a complete build without selecting it. Push
 * uses this after a refusal: only the newly installed shell may select a
 * build incompatible with the shell still running.
 * The caller must hold the producer claim through archive creation.
 *
 * @param options - The output directory, profile name and optional manifest build number.
 * @param live - The complete immutable build whose profile is packed.
 * @returns The staged shell, installable and profile description.
 * @internal
 */
export async function packInstallable(options: PackDeckOptions, live: DeckBuild): Promise<PackDeckResult> {
  const stage = await stagePlugin(options.outDir, options.build ?? Math.floor(Date.now() / 1000));
  const bin = join(stage.dir, "bin");

  const deck = live.deck;
  const shellConfig: ShellConfig = { folder: live.folder, profileKey: live.profileKey };
  await writeJson(join(bin, "live.json"), shellConfig);
  await build({
    entryPoints: [RUNTIME_ENTRY], outfile: join(bin, "plugin.js"),
    bundle: true, platform: "node", format: "esm", target: "node24",
    banner: { js: REQUIRE_SHIM }, legalComments: "eof", logLevel: "silent",
  });

  const profile = profilePath(safeFileName(options.profileName));
  await writeFile(
    join(stage.dir, `${profile}.streamDeckProfile`),
    generateDeckProfile({
      deck,
      name: options.profileName,
      plugin: { uuid: PLUGIN_UUID, name: PLUGIN_NAME, version: stage.version, actionUuid: KEY_ACTION_UUID, actionName: KEY_ACTION_NAME },
    }),
  );
  await writeFile(join(stage.dir, "manifest.json"), JSON.stringify(buildManifest(stage.version, { path: profile, deviceType: deck.device.type }), null, 2));
  const pluginFile = await zipStage(stage, options.outDir);

  return { stageDir: stage.dir, pluginFile, profilePath: profile, deck };
}
