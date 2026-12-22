/**
 * The profile generator writes the `.streamDeckProfile` format a Stream Deck
 * app 7.6 export has, as recorded in `findings/05-generated-profile.md`,
 * with one page per page of the deck and the plugin's action at every key
 * and, every physical dial, each carrying its
 * physical page index in its settings. The expected values below are written from
 * that note and the surface contract, not read back from the generator.
 *
 * @see ../../../findings/05-generated-profile.md
 */
import { STREAM_DECK_PLUS_XL, deviceFacts } from "@liquideck/core";
import { at, defineDeck, describeDeck, dial, key, page, stripLayer } from "@liquideck/core";
import { unzipSync } from "fflate";
import { describe, expect, it } from "vitest";

import { profileLayout } from "@liquideck/stream-deck-app";

import { deckProfileFiles, generateDeckProfile } from "../src/deck-profile.js";
import type { DeckProfileOptions } from "../src/deck-profile.js";

/** A UUID source that hands out a fixed sequence, so paths are predictable. */
function fixedUuids(): () => string {
  let n = 0;
  return () => {
    n += 1;
    return `${String(n).padStart(8, "0")}-aaaa-bbbb-cccc-dddddddddddd`;
  };
}

const blank = () => key({ show: () => null });

const twoPages = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("work", []), page("home", [])] });
const withDial = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [])], dials: { 3: dial({ show: () => null }) } });
const withLayer = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [])], strip: stripLayer({ show: () => null }) });

const plugin = { uuid: "com.liquideck.plugin", name: "LiquiDeck", version: "0.0.0.0", actionUuid: "com.liquideck.plugin.key", actionName: "Key" };

const options = (deck: Parameters<typeof describeDeck>[0]): DeckProfileOptions => ({ deck: describeDeck(deck), name: "Sample deck", plugin, uuid: fixedUuids() });

const PROFILE_DIR = "Profiles/00000001-AAAA-BBBB-CCCC-DDDDDDDDDDDD.sdProfile";
const pageDir = (n: number) => `${PROFILE_DIR}/Profiles/${String(n).padStart(8, "0")}-AAAA-BBBB-CCCC-DDDDDDDDDDDD`;

/** A file from the generated profile, parsed. */
function json(files: ReadonlyMap<string, string>, path: string): unknown {
  const text = files.get(path);
  expect(text, `${path} is in the profile`).toBeDefined();
  return JSON.parse(text ?? "") as unknown;
}

interface PageManifest {
  readonly Controllers: readonly { readonly Type: string; readonly Actions: Record<string, { readonly ActionID: string; readonly Settings: unknown; readonly UUID: string; readonly Plugin: unknown }> | null }[];
}

describe("deckProfileFiles", () => {
  const files = deckProfileFiles(options(twoPages));

  it("lays out package.json beside one upper-case .sdProfile tree with one page per page of the deck and a default page", () => {
    // The profile takes the first id, then one per page in the deck's order, then the default page.
    expect([...files.keys()].sort()).toEqual(
      ["package.json", `${PROFILE_DIR}/manifest.json`, `${pageDir(2)}/manifest.json`, `${pageDir(3)}/manifest.json`, `${pageDir(4)}/manifest.json`].sort(),
    );
  });

  it("writes package.json with the + XL model and the plugin as required", () => {
    expect(json(files, "package.json")).toEqual({
      AppVersion: "7.6.0.23012",
      DeviceModel: "20GBX9901",
      DeviceSettings: null,
      FormatVersion: 1,
      OSType: "macOS",
      OSVersion: "27.2.0",
      RequiredPlugins: ["com.liquideck.plugin"],
    });
  });

  it("writes the profile manifest naming the profile, with the pages in the deck's order and a blank default page", () => {
    expect(json(files, `${PROFILE_DIR}/manifest.json`)).toEqual({
      Device: { Model: "20GBX9901" },
      Name: "Sample deck",
      Pages: {
        Current: "00000000-0000-0000-0000-000000000000",
        Default: "00000004-aaaa-bbbb-cccc-dddddddddddd",
        Pages: ["00000002-aaaa-bbbb-cccc-dddddddddddd", "00000003-aaaa-bbbb-cccc-dddddddddddd"],
      },
      Version: "3.0",
    });
  });

  it("places the plugin's action at every key of the grid on each page, carrying the physical page index in settings, and on every physical dial", () => {
    const { keys } = deviceFacts(STREAM_DECK_PLUS_XL);
    for (const [index, pageIndex] of [[2, 0], [3, 1]] as const) {
      const manifest = json(files, `${pageDir(index)}/manifest.json`) as PageManifest;
      const keypad = manifest.Controllers.find((controller) => controller.Type === "Keypad");
      const encoder = manifest.Controllers.find((controller) => controller.Type === "Encoder");
      expect(Object.keys(keypad?.Actions ?? {})).toHaveLength(keys.rows * keys.columns);
      expect(keypad?.Actions?.["8,3"]).toMatchObject({ UUID: "com.liquideck.plugin.key", Settings: { pageIndex }, Plugin: { UUID: "com.liquideck.plugin", Version: "0.0.0.0" } });
      expect(Object.keys(encoder?.Actions ?? {})).toHaveLength(6);
      for (const controller of manifest.Controllers) {
        for (const action of Object.values(controller.Actions ?? {})) expect(action.Settings).toEqual({ pageIndex, profileKey: { deviceType: 13, pageCount: 2, name: "Sample deck" } });
      }
    }
  });

  it("places the action on every dial when the deck places one dial, or a strip layer", () => {
    for (const deck of [withDial, withLayer]) {
      const manifest = json(deckProfileFiles(options(deck)), `${pageDir(2)}/manifest.json`) as PageManifest;
      const encoder = manifest.Controllers.find((controller) => controller.Type === "Encoder");
      expect(Object.keys(encoder?.Actions ?? {}).sort()).toEqual(["0,0", "1,0", "2,0", "3,0", "4,0", "5,0"]);
      expect(encoder?.Actions?.["5,0"]).toMatchObject({ Settings: { pageIndex: 0 } });
    }
  });

  it("leaves the default page blank", () => {
    expect(json(files, `${pageDir(4)}/manifest.json`)).toEqual({
      Controllers: [
        { Type: "Keypad", Actions: null },
        { Type: "Encoder", Actions: null },
      ],
      Icon: "",
      Name: "",
    });
  });

  it("gives every placement its own lower-case ActionID", () => {
    const manifest = json(files, `${pageDir(2)}/manifest.json`) as PageManifest;
    const ids = Object.values(manifest.Controllers[0]?.Actions ?? {}).map((action) => action.ActionID);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.every((id) => id === id.toLowerCase())).toBe(true);
  });
});

describe("generateDeckProfile", () => {
  it("zips the same files, byte for byte", () => {
    const files = deckProfileFiles(options(twoPages));
    const zipped = unzipSync(generateDeckProfile(options(twoPages)));
    expect(Object.keys(zipped).sort()).toEqual([...files.keys()].sort());
    for (const [path, text] of files) {
      expect(new TextDecoder().decode(zipped[path])).toBe(text);
    }
  });

  it("places a deck with one empty page: a blank deck still takes the whole device", () => {
    const files = deckProfileFiles(options(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, blank())])] })));
    expect(files.size).toBe(4);
  });
});

/**
 * The slots each page of the files places the plugin's action on, with the
 * page name each carries, read as the Stream Deck app reads them: the page
 * list in the profile's manifest, then each page's manifest.
 */
function placedSlots(files: ReadonlyMap<string, string>): { index: number; keys: { row: number; column: number }[]; dials: number[]; settings: unknown[] }[] {
  const profile = json(files, `${PROFILE_DIR}/manifest.json`) as { Pages: { Pages: string[] } };
  return profile.Pages.Pages.map((id) => {
    const manifest = json(files, `${PROFILE_DIR}/Profiles/${id.toUpperCase()}/manifest.json`) as PageManifest;
    const keys: { row: number; column: number }[] = [];
    const dials: number[] = [];
    const settings: unknown[] = [];
    for (const controller of manifest.Controllers) {
      for (const [where, placed] of Object.entries(controller.Actions ?? {})) {
        if (placed.UUID !== plugin.actionUuid) continue;
        const [column = -1, row = -1] = where.split(",").map(Number);
        if (controller.Type === "Keypad") keys.push({ row, column });
        else dials.push(column + 1);
        settings.push(placed.Settings);
      }
    }
    const indices = new Set(settings.map((value) => (value as { pageIndex?: unknown }).pageIndex));
    return { index: indices.size === 1 ? Number([...indices][0]) : -1, keys, dials, settings };
  });
}

describe("the files and the profile layout", () => {
  it("place exactly the slots profileLayout lays out, each carrying its page's name, so the emulated app shows what the device would", () => {
    for (const deck of [twoPages, withDial, withLayer]) {
      const description = describeDeck(deck);
      const placed = placedSlots(deckProfileFiles(options(deck)));
      const laidOut = profileLayout(description).pages;
      expect(placed.map((page) => page.index)).toEqual(laidOut.map((page) => page.index));
      placed.forEach((page, index) => {
        expect(page.keys).toEqual(laidOut[index]?.keys);
        expect(page.dials).toEqual(laidOut[index]?.dials);
        expect(page.settings.every((value) => JSON.stringify(value) === JSON.stringify({ pageIndex: page.index, profileKey: { deviceType: description.device.type, pageCount: description.pages.length, name: "Sample deck" } }))).toBe(true);
      });
    }
  });
});

it("emits no encoder actions for zero physical dials", () => {
  const description = describeDeck(twoPages);
  const files = deckProfileFiles({ ...options(twoPages), deck: { ...description, device: { ...description.device, dials: 0 } } });
  const manifest = json(files, `${pageDir(2)}/manifest.json`) as PageManifest;
  expect(manifest.Controllers.find(controller => controller.Type === "Encoder")?.Actions).toBeNull();
});
