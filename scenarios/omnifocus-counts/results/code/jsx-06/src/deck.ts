/**
 * The deck: its pages, and which key sits where on the Stream Deck + XL.
 *
 * One page with the three OmniFocus number tiles on the top row. To move a
 * key, change where it is placed here; this is the only module that places keys.
 */
import { STREAM_DECK_PLUS_XL, across, defineDeck, page } from "@liquideck/core";

import { tile } from "./keys/tiles.js";

export default defineDeck({
  device: STREAM_DECK_PLUS_XL,
  pages: [page("Home", [across(0, 0, [tile("pastDue"), tile("dueToday"), tile("dueSoon")])])],
});
