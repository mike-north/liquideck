/**
 * The deck: its pages, and which key sits where on the Stream Deck + XL.
 *
 * One page with the three OmniFocus number tiles side by side on row 0: past
 * due, due today, due soon. This is the only module that places keys.
 */
import { STREAM_DECK_PLUS_XL, across, defineDeck, page } from "@liquideck/core";

import { tile } from "./keys/tiles.js";

export default defineDeck({
  device: STREAM_DECK_PLUS_XL,
  pages: [page("Home", [across(0, 0, [tile("pastDue"), tile("dueToday"), tile("dueSoon")])])],
});
