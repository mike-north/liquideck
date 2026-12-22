/**
 * The profile layout places the plugin's action where the deck draws: at
 * every key of the grid on each page, in the deck's order, and on every
 * physical dial, including a deck with no dial or strip layer
 * (`findings/05-generated-profile.md`, `findings/08-device-checks.md`).
 */
import { STREAM_DECK_PLUS_XL, at, defineDeck, describeDeck, dial, key, page, stripLayer } from "@liquideck/core";
import { describe, expect, it } from "vitest";

import { profileLayout, type SlotCoordinates } from "../src/index.js";

const blank = () => key({ show: () => null });

describe("profileLayout", () => {
  it("has one page per page of the deck, in the deck's order, identified by physical index", () => {
    const layout = profileLayout(describeDeck(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("work", []), page("home", []), page("tasks", [])] })));
    expect(layout.pages.map((profilePage) => profilePage.index)).toEqual([0, 1, 2]);
    expect(layout.device.type).toBe(STREAM_DECK_PLUS_XL);
  });

  it("places every key of the + XL's 9 by 4 grid, row by row, on a page that places one key", () => {
    const [only] = profileLayout(describeDeck(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, blank())])] }))).pages;
    expect(only?.keys).toHaveLength(36);
    expect(only?.keys[0]).toEqual({ row: 0, column: 0 });
    expect(only?.keys[8]).toEqual({ row: 0, column: 8 });
    expect(only?.keys[9]).toEqual({ row: 1, column: 0 });
    expect(only?.keys[35]).toEqual({ row: 3, column: 8 });
  });

  it("places every physical dial even without a dial or strip layer", () => {
    const [only] = profileLayout(describeDeck(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [])] }))).pages;
    expect(only?.dials).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("places all six dials when the deck places one dial, or a strip layer", () => {
    const withDial = profileLayout(describeDeck(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [])], dials: { 4: dial({ show: () => null }) } })));
    const withStrip = profileLayout(describeDeck(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [])], strip: stripLayer({ show: () => null }) })));
    expect(withDial.pages[0]?.dials).toEqual([1, 2, 3, 4, 5, 6]);
    expect(withStrip.pages[0]?.dials).toEqual([1, 2, 3, 4, 5, 6]);
  });

  // Regression: every page once shared one `keys` and one `dials` array, so a
  // change a reader made to one page's slots showed on every page.
  it("gives each page slots of its own, frozen, so a write to one page cannot reach another", () => {
    const layout = profileLayout(describeDeck(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("work", []), page("home", [])], strip: stripLayer({ show: () => null }) })));
    const [work, home] = layout.pages;
    expect(work?.keys).not.toBe(home?.keys);
    expect(work?.keys[0]).not.toBe(home?.keys[0]);
    expect(work?.dials).not.toBe(home?.dials);
    expect(Object.isFrozen(layout)).toBe(true);
    expect(Object.isFrozen(layout.pages)).toBe(true);
    expect(Object.isFrozen(work)).toBe(true);
    expect(Object.isFrozen(work?.keys)).toBe(true);
    expect(Object.isFrozen(work?.keys[0])).toBe(true);
    expect(Object.isFrozen(work?.dials)).toBe(true);
    expect(() => (work?.keys as SlotCoordinates[]).push({ row: 9, column: 9 })).toThrow(TypeError);
    expect(home?.keys).toHaveLength(36);
  });
});

it("leaves zero-dial devices with no dial slots", () => {
  // A geometry sentinel exercises layout without adding unsupported devices to core.
  const description = describeDeck(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [])] }));
  expect(profileLayout({ ...description, device: { ...description.device, dials: 0 } }).pages[0]?.dials).toEqual([]);
});
