/**
 * The deck: its one page, and which control sits where on the Stream
 * Deck + XL.
 *
 * Row 0 holds the counter, the toggle, the attention key and the overdue
 * key. Row 1 holds the task cascade's home key at column 3, with a counter
 * and a toggle of their own beneath the row it opens (columns 4 to 8).
 * Row 2 holds the three OmniFocus rings. The AV dial is dial 1. To move a
 * control, change where it is placed here; this is the only module that
 * places controls.
 */
import { STREAM_DECK_PLUS_XL, across, at, defineDeck, page } from "@liquideck/core";

import { attention } from "./keys/attention.js";
import { avDial } from "./keys/av-dial.js";
import { cascadeHome, cascadeRow } from "./keys/cascade.js";
import { counter } from "./keys/counter.js";
import { overdueCount } from "./keys/overdue-count.js";
import { ring } from "./keys/rings.js";
import { toggle } from "./keys/toggle.js";

const home = page("Home", [
  across(0, 0, [counter(), toggle(), attention(), overdueCount()]),
  at(1, 3, cascadeHome),
  across(1, 4, [counter(), toggle()]),
  at(1, 4, cascadeRow),
  across(2, 0, [ring("pastDue"), ring("dueToday"), ring("dueSoon")]),
]);

export default defineDeck({
  device: STREAM_DECK_PLUS_XL,
  pages: [home],
  dials: { 1: avDial() },
});
