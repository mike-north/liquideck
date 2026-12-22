import { defineDeck, STREAM_DECK_PLUS_XL } from "@liquideck/core";

/** A deck with no pages, which no installed profile can describe; pack must refuse it. */
export default defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [] });
