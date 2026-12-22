/**
 * The profile generator: a deck turned into a `.streamDeckProfile`.
 *
 * A profile is how LiquiDeck takes over a deck. Which slots of which page
 * carry the plugin's action is the profile layout's to decide
 * (`profileLayout` in `@liquideck/stream-deck-app`, which the emulated app
 * shows too); this module writes that layout in the app's file format. Each
 * action carries its physical page index and generated profile key in its
 * settings. The app returns these installed values on appearance, so the shell
 * can distinguish retained profiles from the layout bundled with a newer plugin.
 * The key describes the generated layout, not later manual edits in the app.
 * The pack bundles and declares the profile. Fresh install moves the device
 * onto it; an update can retain an older profile instead. Only compatible
 * installed settings allow drawing and input through the plugin.
 *
 * The file format is the one a Stream Deck app 7.6 export has: a zip
 * holding a `package.json` and one `Profiles/<PROFILE>.sdProfile/` tree
 * with the profile manifest and one manifest per page. Folder names are
 * upper-case UUIDs and the same ids are lower-case inside the manifests.
 * The exported `Device.UUID` is omitted: the profile is for a device model,
 * not for one unit.
 */

import type { DeckDescription } from "@liquideck/core";
import { profileLayout } from "@liquideck/stream-deck-app";
import { zipSync } from "fflate";

import { PAGE_SETTING, PROFILE_KEY_SETTING } from "./elgato.js";
import { profileKeyOf } from "./live/live-folder.js";

/**
 * The plugin a profile's actions belong to, as the profile names it.
 */
export interface ProfilePlugin {
  /** The plugin's manifest UUID; also listed under `RequiredPlugins`. */
  readonly uuid: string;
  /** The plugin's name, as the app shows it. */
  readonly name: string;
  /** The plugin's four-part manifest version. */
  readonly version: string;
  /** The UUID of the action placed on each key and dial. */
  readonly actionUuid: string;
  /** The action's name, as the app shows it. */
  readonly actionName: string;
}

/**
 * What a profile is generated from.
 */
export interface DeckProfileOptions {
  /** The deck, as `describeDeck` describes it. */
  readonly deck: DeckDescription;
  /** The profile's name, as the app lists it. */
  readonly name: string;
  /** The plugin whose action goes on each key and dial. */
  readonly plugin: ProfilePlugin;
  /**
   * The source of fresh UUIDs for the profile, its pages and each placement.
   *
   * Defaults to `crypto.randomUUID`. A test passes its own to get a
   * reproducible file.
   */
  readonly uuid?: () => string;
}

/**
 * The Stream Deck app version whose export format this generator writes.
 *
 * `AppVersion` records which app wrote a profile; the format here is the one
 * that app exports, so the field says so. Imports did not depend on it.
 */
const EXPORT_FORMAT_APP_VERSION = "7.6.0.23012";

/** The host operating system the export format names. */
const EXPORT_FORMAT_OS = { OSType: "macOS", OSVersion: "27.2.0" } as const;

/** The all-zero UUID the app writes for a profile's `Pages.Current`. */
const NO_CURRENT_PAGE = "00000000-0000-0000-0000-000000000000";

/**
 * The key-state appearance the app exported for a plugin action on a key.
 *
 * These are the app's defaults; the plugin draws whole key images, so none
 * of them show, but the app expects the fields to be present.
 */
const KEY_STATE = {
  FontFamily: "",
  FontSize: 12,
  FontStyle: "",
  FontUnderline: false,
  OutlineThickness: 2,
  ShowTitle: true,
  TitleAlignment: "middle",
  TitleColor: "#ffffff",
} as const;

/** One controller's slice of a page manifest. */
interface ControllerManifest {
  readonly Type: "Keypad" | "Encoder";
  /** Placements keyed `"column,row"`, or `null` when the controller is empty. */
  readonly Actions: Record<string, unknown> | null;
}

/**
 * The files of a profile, by path inside the zip, as JSON text.
 *
 * Exposed separately from {@link generateDeckProfile} so a test can assert
 * on the structure without unzipping.
 *
 * @param options - The deck's description, name and plugin.
 * @returns Path to JSON text for every file in the profile.
 */
export function deckProfileFiles(options: DeckProfileOptions): Map<string, string> {
  const uuid = options.uuid ?? (() => crypto.randomUUID());
  const { device } = options.deck;
  /** `Device.Model` and `DeviceModel`, present only when the model string is known. */
  const model = device.profileModel === undefined ? {} : { Model: device.profileModel };
  const deviceModel = device.profileModel === undefined ? {} : { DeviceModel: device.profileModel };
  const profileId = uuid();
  const layout = profileLayout(options.deck);
  const pageIds = layout.pages.map(() => uuid());
  const defaultPageId = uuid();
  const profileKey = profileKeyOf(options.deck, options.name);

  /** One placement of the plugin's action, as the page manifest lists it, carrying the page it is on. */
  const action = (pageIndex: number): Record<string, unknown> => ({
    ActionID: uuid().toLowerCase(),
    LinkedTitle: true,
    Name: options.plugin.actionName,
    Plugin: { Name: options.plugin.name, UUID: options.plugin.uuid, Version: options.plugin.version },
    Resources: null,
    Settings: { [PAGE_SETTING]: pageIndex, [PROFILE_KEY_SETTING]: profileKey },
    State: 0,
    States: [KEY_STATE],
    UUID: options.plugin.actionUuid,
  });

  const page = (controllers: readonly ControllerManifest[]): string => JSON.stringify({ Controllers: controllers, Icon: "", Name: "" });

  const profileDir = `Profiles/${profileId.toUpperCase()}.sdProfile`;
  const files = new Map<string, string>([
    [
      "package.json",
      JSON.stringify({
        AppVersion: EXPORT_FORMAT_APP_VERSION,
        ...deviceModel,
        DeviceSettings: null,
        FormatVersion: 1,
        ...EXPORT_FORMAT_OS,
        RequiredPlugins: [options.plugin.uuid],
      }),
    ],
    [
      `${profileDir}/manifest.json`,
      JSON.stringify({
        Device: model,
        Name: options.name,
        Pages: {
          Current: NO_CURRENT_PAGE,
          Default: defaultPageId.toLowerCase(),
          Pages: pageIds.map((id) => id.toLowerCase()),
        },
        Version: "3.0",
      }),
    ],
  ]);
  layout.pages.forEach((profilePage, index) => {
    const keys: Record<string, unknown> = {};
    for (const { row, column } of profilePage.keys) keys[`${String(column)},${String(row)}`] = action(profilePage.index);
    const encoders: Record<string, unknown> = {};
    for (const dial of profilePage.dials) encoders[`${String(dial - 1)},0`] = action(profilePage.index);
    files.set(
      `${profileDir}/Profiles/${(pageIds[index] ?? "").toUpperCase()}/manifest.json`,
      page([
        { Type: "Keypad", Actions: Object.keys(keys).length === 0 ? null : keys },
        { Type: "Encoder", Actions: Object.keys(encoders).length === 0 ? null : encoders },
      ]),
    );
  });
  files.set(
    `${profileDir}/Profiles/${defaultPageId.toUpperCase()}/manifest.json`,
    page([
      { Type: "Keypad", Actions: null },
      { Type: "Encoder", Actions: null },
    ]),
  );
  return files;
}

/**
 * Generate a `.streamDeckProfile` for a deck.
 *
 * @param options - The deck's description, name and plugin.
 * @returns The zip file's bytes, ready to write to disk.
 */
export function generateDeckProfile(options: DeckProfileOptions): Uint8Array {
  const encoder = new TextEncoder();
  const entries: Record<string, Uint8Array> = {};
  for (const [path, text] of deckProfileFiles(options)) {
    entries[path] = encoder.encode(text);
  }
  return zipSync(entries);
}
