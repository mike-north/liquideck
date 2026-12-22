/**
 * The manifest's version comes from the package plus a build number, in the
 * four-part form the Stream Deck app requires, the manifest names the images the pack step
 * writes, and it declares the deck's one profile, which the running plugin reads back.
 *
 * @see https://docs.elgato.com/streamdeck/sdk/references/manifest
 */
import { describe, expect, it } from "vitest";

import type { Manifest } from "@elgato/streamdeck";
import { STREAM_DECK_PLUS_XL } from "@liquideck/core";
import { OBSERVED_DECLARATION } from "@liquideck/stream-deck-app";

import { IMAGES, KEY_ACTION_UUID, PLUGIN_UUID, buildManifest, declaredProfilePath, manifestVersion, profilePath, SLICE_IMAGE_KEY, SLICE_LAYOUT_PATH, buildSliceLayout } from "../src/manifest.js";

describe("manifestVersion", () => {
  it("appends the build number to a three-part version", () => {
    expect(manifestVersion("0.0.0", 0)).toBe("0.0.0.0");
    expect(manifestVersion("1.12.3", 1761900000)).toBe("1.12.3.1761900000");
  });

  it("drops a prerelease suffix", () => {
    expect(manifestVersion("0.4.0-next.2", 7)).toBe("0.4.0.7");
  });

  it("rejects anything that is not a three-part version", () => {
    expect(() => manifestVersion("1.0", 0)).toThrow();
    expect(() => manifestVersion("1.0.0.0", 0)).toThrow();
    expect(() => manifestVersion("v1.0.0", 0)).toThrow();
    expect(() => manifestVersion("1.01.0", 0)).toThrow();
  });

  it("rejects a build number that is not a non-negative integer", () => {
    expect(() => manifestVersion("1.0.0", -1)).toThrow();
    expect(() => manifestVersion("1.0.0", 1.5)).toThrow();
    expect(() => manifestVersion("1.0.0", Number.NaN)).toThrow();
  });
});

describe("buildManifest", () => {
  const manifest = buildManifest("0.0.0.0", { path: profilePath("Deck"), deviceType: STREAM_DECK_PLUS_XL });

  it("identifies the plugin and its one key action in reverse-DNS form", () => {
    expect(PLUGIN_UUID).toMatch(/^([a-z0-9-]+)(\.[a-z0-9-]+)+$/);
    expect(KEY_ACTION_UUID).toBe(`${PLUGIN_UUID}.key`);
    expect(manifest.UUID).toBe(PLUGIN_UUID);
    expect(manifest.Actions.map((action) => action.UUID)).toEqual([KEY_ACTION_UUID]);
  });

  it("offers the action on keys and dials, with the full-slice layout for the strip", () => {
    expect(manifest.Actions[0]?.Controllers).toEqual(["Keypad", "Encoder"]);
    expect(manifest.Actions[0]?.Encoder?.layout).toBe(SLICE_LAYOUT_PATH);
  });

  it("names images without extensions", () => {
    for (const image of [manifest.Icon, manifest.CategoryIcon, ...manifest.Actions.map((action) => action.Icon)]) {
      expect(image).not.toMatch(/\.(png|svg)$/i);
    }
    expect(manifest.Icon).toBe(IMAGES.plugin);
  });

  it("runs on the app's Node 24 from bin/plugin.js", () => {
    expect(manifest.Nodejs).toEqual({ Version: "24" });
    expect(manifest.CodePath).toBe("bin/plugin.js");
  });
});

describe("the declared profile", () => {
  it("lives in the profiles folder, named without extension", () => {
    expect(profilePath("Whole deck")).toBe("profiles/Whole deck");
  });

  it("installs with the plugin, for the deck's device, and the app moves the device onto it (finding 08)", () => {
    const manifest = buildManifest("0.0.0.0", { path: "profiles/Deck", deviceType: STREAM_DECK_PLUS_XL });
    expect(manifest.Profiles).toEqual([{ Name: "profiles/Deck", DeviceType: 13, AutoInstall: true, DontAutoSwitchWhenInstalled: false }]);
  });

  it("is declared as the emulated app models by default, so tests and the simulator install it as the device does", () => {
    const [declared] = buildManifest("0.0.0.0", { path: "profiles/Deck", deviceType: STREAM_DECK_PLUS_XL }).Profiles ?? [];
    expect(OBSERVED_DECLARATION).toEqual({ installsWithPlugin: declared?.AutoInstall, movesDeviceOnInstall: declared?.DontAutoSwitchWhenInstalled === false });
  });

  it("is read back from the manifest by the path switchToProfile takes", () => {
    expect(declaredProfilePath(buildManifest("0.0.0.0", { path: "profiles/Deck", deviceType: STREAM_DECK_PLUS_XL }))).toBe("profiles/Deck");
  });

  it("is refused from a manifest that declares none, or more than one", () => {
    const manifest = buildManifest("0.0.0.0", { path: "profiles/Deck", deviceType: STREAM_DECK_PLUS_XL });
    expect(() => declaredProfilePath({ ...manifest, Profiles: [] })).toThrow(/declares 0 profiles/);
    const without: Manifest = { ...manifest };
    delete without.Profiles;
    expect(() => declaredProfilePath(without)).toThrow(/declares 0 profiles/);
    expect(() => declaredProfilePath({ ...manifest, Profiles: [...(manifest.Profiles ?? []), ...(manifest.Profiles ?? [])] })).toThrow(/declares 2 profiles/);
  });
});

describe("buildSliceLayout", () => {
  it("places one pixmap covering the slice exactly, under the key setFeedback uses", () => {
    expect(buildSliceLayout(200, 100)).toEqual({
      id: expect.any(String) as unknown,
      items: [{ key: SLICE_IMAGE_KEY, type: "pixmap", rect: [0, 0, 200, 100], zOrder: 0 }],
    });
  });
});
