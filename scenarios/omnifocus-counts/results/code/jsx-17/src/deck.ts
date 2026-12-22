/**
 * The deck: its pages, and which key sits where on the Stream Deck + XL.
 *
 * One page with the three due-date keys side by side on the top row. To move
 * a key, change where it is placed here; this is the only module that places
 * keys.
 */
import { STREAM_DECK_PLUS_XL, across, defineDeck, page } from "@liquideck/core";

import { due } from "./keys/due.js";

/** The deck: past due, due today and due soon, left to right on row 0. */
export default defineDeck({
  device: STREAM_DECK_PLUS_XL,
  pages: [page("Home", [across(0, 0, [due("pastDue"), due("dueToday"), due("dueSoon")])])],
});
