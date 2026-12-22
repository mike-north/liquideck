/**
 * The profile layout: which slots of each profile page carry the plugin's
 * action.
 *
 * A profile is how LiquiDeck takes over a deck. The Stream Deck app only
 * places actions where a profile says, so the profile has one page per page
 * of the deck, in the deck's order, and on each the plugin's action at
 * every key of the grid and every physical dial. Unused owned cells draw
 * blank, and a touch anywhere on the strip is the deck's. Each action
 * carries its physical page index; the running deck maps that index to its
 * current logical page name, so names never bind the profile.
 *
 * This module decides that layout once. The plugin's profile generator
 * writes it in the app's file format, and the emulated app shows its slots,
 * so the two cannot place slots differently.
 */

import type { DeckDescription, DeviceFacts, DialNumber } from "@liquideck/core";

import type { SlotCoordinates } from "./app.js";

/**
 * One physical page of the installed profile: its index and the slots
 * carrying the plugin's action. Logical page names belong to the deck.
 *
 * @public
 */
export interface ProfilePage {
  /**
   * The physical page's zero-based integer position in `ProfileLayout.pages`.
   * Every action on this page carries it; the running deck resolves its
   * current logical page name from the same position in its own pages.
   */
  readonly index: number;
  /** The keys carrying the action, row by row from the top left. */
  readonly keys: readonly SlotCoordinates[];
  /** The dials carrying the action, left to right; none only for a device with no physical dials. */
  readonly dials: readonly DialNumber[];
}

/**
 * A deck's profile, as far as the Stream Deck app places the plugin's
 * action on it.
 *
 * @public
 */
export interface ProfileLayout {
  /** The device the profile is laid out for: the deck's. */
  readonly device: DeviceFacts;
  /** One page per page of the deck, in the deck's order: a page's index here is its index in the profile. */
  readonly pages: readonly ProfilePage[];
}

/**
 * Lay out a deck's profile: one page per deck page, in the deck's order,
 * each placing the plugin's action on every key of the device's grid, and on
 * every physical dial, including when the deck uses no dial or strip layer.
 *
 * Every page, its keys and its dials are frozen, as are the layout and its
 * list of pages, and no two pages share a value, so nothing a reader does
 * to one page reaches another. `device` is the deck's own facts, passed
 * through as core gives them.
 *
 * @param deck - The deck, as {@link @liquideck/core#describeDeck} describes it.
 * @returns The profile's pages and the slots each places the plugin's action on.
 *
 * @public
 */
export function profileLayout(deck: DeckDescription): ProfileLayout {
  const { device } = deck;
  /** Every key of the grid, row by row from the top left, as fresh values for one page. */
  const keys = (): readonly SlotCoordinates[] => {
    const placed: SlotCoordinates[] = [];
    for (let row = 0; row < device.keys.rows; row += 1) {
      for (let column = 0; column < device.keys.columns; column += 1) placed.push(Object.freeze({ row, column }));
    }
    return Object.freeze(placed);
  };
  /** The dials carrying the action, as a fresh array for one page. */
  const dials = (): readonly DialNumber[] => Object.freeze(([1, 2, 3, 4, 5, 6] as const).filter((dial) => dial <= device.dials));
  const pages = deck.pages.map((_, index): ProfilePage => Object.freeze({ index, keys: keys(), dials: dials() }));
  return Object.freeze({ device, pages: Object.freeze(pages) });
}
