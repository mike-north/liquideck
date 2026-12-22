/**
 * The deck: its pages, and which key sits where on the Stream Deck + XL.
 *
 * One page with the counter on the top-left key and the overdue count
 * beside it. To move a key, change where it is placed here; this is the
 * only module that places keys.
 */
import { STREAM_DECK_PLUS_XL, at, defineDeck, page } from "@liquideck/core";

import { counter } from "./keys/counter.js";
import { overdueCount } from "./keys/overdue-count.js";

/**
 * The deck: the counter on the top-left key of its one page, the overdue
 * count on the key to its right.
 */
export default defineDeck({
  device: STREAM_DECK_PLUS_XL,
  pages: [page("Home", [at(0, 0, counter()), at(0, 1, overdueCount())])],
});
