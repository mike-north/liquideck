/**
 * The deck: its pages, and which key sits where on the Stream Deck + XL.
 *
 * One page with the three due counts across the top row: past due, due today
 * and due soon. To move a key, change where it is placed here; this is the
 * only module that places keys.
 */
import { STREAM_DECK_PLUS_XL, across, defineDeck, page } from "@liquideck/core";

import { dueKey } from "./keys/due.js";

/**
 * The deck: the three due counts on the top row of its one page.
 */
export default defineDeck({
  device: STREAM_DECK_PLUS_XL,
  pages: [page("Home", [across(0, 0, [dueKey("pastDue"), dueKey("dueToday"), dueKey("dueSoon")])])],
});
