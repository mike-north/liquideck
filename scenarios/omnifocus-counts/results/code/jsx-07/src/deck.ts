/**
 * The deck: one page, Forecast, with the three OmniFocus counts on the top
 * row of the Stream Deck + XL. To move a key, change where it is placed here;
 * this is the only module that places keys.
 */
import { STREAM_DECK_PLUS_XL, across, defineDeck, page } from "@liquideck/core";

import { forecastKey } from "./keys/forecast.js";

export default defineDeck({
  device: STREAM_DECK_PLUS_XL,
  pages: [page("Home", [across(0, 0, [forecastKey("pastDue"), forecastKey("dueToday"), forecastKey("dueSoon")])])],
});
