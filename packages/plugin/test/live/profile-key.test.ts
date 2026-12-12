/** Physical profile dependencies exclude logical page names and strip usage. */
import { expect, it } from "vitest";
import { parseShellConfig, profileDifference, type ProfileKey } from "../../src/live/live-folder.js";

const installed: ProfileKey = { deviceType: 13, pageCount: 2, name: "Deck" };
it.each([
  [{ deviceType: 1 }, /device/],
  [{ pageCount: 3 }, /adds.*pages/],
  [{ pageCount: 1 }, /removes.*pages/],
  [{ name: "Other" }, /profile name/],
] as const)("names the profile change %j", (change, reason) => {
  expect(profileDifference(installed, { ...installed, ...change })).toMatch(reason);
});
it("same-count names, order and dial use are code-only dependencies", () => { expect(profileDifference(installed, { ...installed })).toBeUndefined(); });
it("never accepts a name-based profile key under the index contract", () => {
  const old = { deviceType: 13, pages: ["Home", "Work"], dials: false, name: "Deck" };
  // Metadata is untrusted JSON; a forged new protocol must not turn old settings into index settings.
  expect(profileDifference(old as unknown as ProfileKey, installed)).toMatch(/reinstall/);
});

it.each([
  { deviceType: 13, pageCount: 0, name: "Sentinel" },
  { deviceType: 13, pageCount: -1, name: "Sentinel" },
  { deviceType: 13, pageCount: 1.5, name: "Sentinel" },
  { deviceType: 13, pageCount: "3", name: "Sentinel" },
  { deviceType: 1.5, pageCount: 3, name: "Sentinel" },
  { deviceType: 13, pageCount: 3, name: 7 },
  undefined, null, [],
])("refuses at startup shell configuration whose profile key is malformed %j", profileKey => {
  expect(() => parseShellConfig({ folder: "/live", profileKey })).toThrow(/bin\/live\.json.*pack and install the deck again/);
});
it("refuses shell configuration without a folder, and a configuration that is not an object", () => {
  expect(() => parseShellConfig({ profileKey: installed })).toThrow(/bin\/live\.json/);
  expect(() => parseShellConfig(null)).toThrow(/bin\/live\.json/);
});
it("names the invalid profile configuration and the recovery", () => {
  expect(() => parseShellConfig({ folder: "/live", profileKey: { ...installed, pageCount: -1 } })).toThrow(/profileKey.*positive page count.*pack and install/);
});
it("accepts a well-formed configuration unchanged", () => {
  expect(parseShellConfig({ folder: "/live", profileKey: installed })).toEqual({ folder: "/live", profileKey: installed });
});
