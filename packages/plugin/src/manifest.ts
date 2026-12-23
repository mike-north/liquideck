/**
 * The plugin's identity and its Stream Deck manifest.
 *
 * The Stream Deck app knows a plugin by the `manifest.json` in its
 * `.sdPlugin` folder: who it is, which actions it offers, what to run. The
 * identifiers here are the ones the app, the profile generator and the
 * runtime must all agree on, so they live in one place. The manifest itself
 * is built, not committed, so its version is always the package's, plus a
 * build number that rises with every pack.
 *
 * Images are named without an extension, as the app requires; the pack step
 * writes the files the names point at.
 */

import type { DeviceType as AppDeviceType, Manifest } from "@elgato/streamdeck";
import { STREAM_DECK, STREAM_DECK_PLUS_XL, type DeviceType } from "@liquideck/core";

/** The plugin's UUID, in the reverse-DNS form the app requires. */
export const PLUGIN_UUID = "com.liquideck.plugin";

/** The plugin's name as the app shows it. */
export const PLUGIN_NAME = "LiquiDeck";

/**
 * The UUID of the plugin's one action: a slot the user project's layout
 * fills, on a key or on a dial.
 *
 * A profile places this action on every key and dial the layout uses; the
 * runtime routes a key's presses to the button placed there and a dial's
 * turns and presses to the flow placed there. The UUID keeps its original
 * name from when the action served keys alone, so profiles made then still
 * resolve.
 */
export const KEY_ACTION_UUID = `${PLUGIN_UUID}.key`;

/** The action's name as the app shows it in its action list. */
export const KEY_ACTION_NAME = "Key";

/**
 * The path, inside the `.sdPlugin` folder, of the touch-strip layout the
 * action uses on a dial: one pixmap filling the slice.
 */
export const SLICE_LAYOUT_PATH = "layouts/slice.json";

/**
 * The key of the slice layout's one item. A `setFeedback` under this key
 * replaces the whole slice image.
 */
export const SLICE_IMAGE_KEY = "image";

/**
 * Build the touch-strip layout a dial's slice is drawn with: one pixmap
 * item covering the slice exactly. An item past the slice edge makes the
 * app drop the whole layout silently (`findings/03-dials-and-touch-strip.md`),
 * so the rect is the slice's own size and nothing else is placed.
 *
 * @param sliceWidth - The slice's width, in pixels.
 * @param sliceHeight - The slice's height, in pixels.
 * @returns The layout, ready to be written as JSON at {@link SLICE_LAYOUT_PATH}.
 */
export function buildSliceLayout(sliceWidth: number, sliceHeight: number): { readonly id: string; readonly items: readonly unknown[] } {
  return {
    id: "liquideck-slice",
    items: [{ key: SLICE_IMAGE_KEY, type: "pixmap", rect: [0, 0, sliceWidth, sliceHeight], zOrder: 0 }],
  };
}

/**
 * The folder, inside the `.sdPlugin` folder, that holds the deck's profile.
 */
export const PROFILES_DIR = "profiles";

/**
 * The deck's profile as the manifest declares it, which is what lets the
 * plugin move the device between the profile's pages.
 *
 * The app's `switchToProfile` reaches only a profile its plugin declares; a
 * profile the user imported by hand is out of its reach
 * (`findings/08-device-checks.md`).
 */
export interface DeclaredProfile {
  /**
   * The profile's path inside the `.sdPlugin` folder, without the
   * `.streamDeckProfile` extension, as the manifest's `Profiles[].Name` and
   * `switchToProfile` both take it; from {@link profilePath}.
   */
  readonly path: string;
  /** The type number of the device the profile is laid out for. */
  readonly deviceType: DeviceType;
}

/**
 * The app's device type for each device core knows, as a manifest's
 * `Profiles[].DeviceType` takes it. Core's numbers are the app's own, so
 * this only types them as the SDK's enum; a device added to core needs
 * its entry here.
 *
 * The SDK is imported for its types alone. Loading it installs an
 * `uncaughtException` listener that logs to a `logs/` folder in the current
 * directory and keeps the process alive, so a command that loaded it would
 * hide its own errors and exit 0.
 */
const APP_DEVICE_TYPES: Readonly<Record<DeviceType, AppDeviceType>> = {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-enum-assignment -- naming the enum member would load the SDK; the compiler still refuses a number the enum lacks.
  [STREAM_DECK]: STREAM_DECK,
  // eslint-disable-next-line @typescript-eslint/no-unsafe-enum-assignment -- see the enum mapping above.
  [STREAM_DECK_PLUS_XL]: STREAM_DECK_PLUS_XL,
};

/**
 * The path, inside the `.sdPlugin` folder and without its extension, of the
 * profile with a given file name.
 *
 * @param fileName - The profile's file name, without extension; a name safe
 * on disk, such as `safeFileName` makes.
 * @returns The path, for example `profiles/Whole deck`.
 */
export function profilePath(fileName: string): string {
  return `${PROFILES_DIR}/${fileName}`;
}

/**
 * The profile a manifest declares: the one the plugin switches the device's
 * pages in.
 *
 * The running plugin reads it from its own `manifest.json`, so it switches
 * by exactly the name the app installed the profile under.
 *
 * @param manifest - The manifest, as {@link buildManifest} built it.
 * @returns The profile's path, as `switchToProfile` takes it.
 * @throws Error when the manifest declares no profile, or more than one.
 */
export function declaredProfilePath(manifest: Manifest): string {
  const profiles = manifest.Profiles ?? [];
  const [only] = profiles;
  if (only === undefined || profiles.length > 1) {
    throw new Error(`The manifest declares ${String(profiles.length)} profiles; a LiquiDeck plugin declares exactly one, its deck's.`);
  }
  return only.Name;
}

/** The path, inside the `.sdPlugin` folder, of the script the app runs. */
export const CODE_PATH = "bin/plugin.js";

/** Image names in the manifest, without extension, relative to the `.sdPlugin` folder. */
export const IMAGES = {
  /** The plugin's icon in the app's preferences; must be a PNG. */
  plugin: "imgs/plugin",
  /** The icon beside the plugin's group in the app's action list. */
  category: "imgs/category",
  /** The key action's icon in the action list, and its default key image. */
  key: "imgs/key",
} as const;

/**
 * Turn a package version and a build number into the four-part form the
 * manifest requires.
 *
 * The app wants `{major}.{minor}.{patch}.{build}`. The first three parts
 * are the package's; a prerelease suffix is dropped. The build number tells
 * two packs of the same package version apart: the app refuses to install a
 * plugin whose version it already has, and offers to update when it sees a
 * higher one, so every pack must carry a build number above the last. The
 * pack step uses the pack time for that.
 *
 * @param packageVersion - A semantic version such as `0.3.1` or `0.3.1-next.2`.
 * @param build - The build number: a non-negative integer.
 * @returns The four-part version, for example `0.3.1.1761900000`.
 */
export function manifestVersion(packageVersion: string, build: number): string {
  const [core] = packageVersion.split("-");
  const parts = (core ?? "").split(".");
  if (parts.length !== 3 || parts.some((part) => !/^(0|[1-9]\d*)$/.test(part))) {
    throw new Error(`Package version ${packageVersion} is not a three-part semantic version.`);
  }
  if (!Number.isInteger(build) || build < 0) {
    throw new Error(`Build number ${String(build)} is not a non-negative integer.`);
  }
  return `${parts.join(".")}.${String(build)}`;
}

/**
 * Build the plugin's manifest.
 *
 * The manifest declares the deck's profile so that it installs with the
 * plugin (`AutoInstall`), the app moves the device onto it when it does
 * (`DontAutoSwitchWhenInstalled` false), and the plugin can switch the
 * device between its pages.
 *
 * @param version - The manifest version, from {@link manifestVersion}.
 * @param profile - The deck's profile, which the pack writes into the folder at its path.
 * @returns The manifest, ready to be written as `manifest.json`.
 */
export function buildManifest(version: string, profile: DeclaredProfile): Manifest {
  return {
    Name: PLUGIN_NAME,
    Version: version,
    Author: "LiquiDeck",
    Description: "A Stream Deck plugin where your agent owns your deck.",
    Category: PLUGIN_NAME,
    CategoryIcon: IMAGES.category,
    Icon: IMAGES.plugin,
    UUID: PLUGIN_UUID,
    CodePath: CODE_PATH,
    SDKVersion: 3,
    Software: { MinimumVersion: "7.1" },
    OS: [{ Platform: "mac", MinimumVersion: "12" }],
    Nodejs: { Version: "24" },
    Actions: [
      {
        Name: KEY_ACTION_NAME,
        UUID: KEY_ACTION_UUID,
        Icon: IMAGES.key,
        Tooltip: "A key or dial your agent's layout fills.",
        Controllers: ["Keypad", "Encoder"],
        Encoder: {
          layout: SLICE_LAYOUT_PATH,
          TriggerDescription: { Rotate: "Adjust", Push: "Switch" },
        },
        States: [{ Image: IMAGES.key }],
        SupportedInMultiActions: false,
        UserTitleEnabled: false,
      },
    ],
    Profiles: [{ Name: profile.path, DeviceType: APP_DEVICE_TYPES[profile.deviceType], AutoInstall: true, DontAutoSwitchWhenInstalled: false }],
  };
}
