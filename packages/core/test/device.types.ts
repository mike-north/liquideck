import { STREAM_DECK, STREAM_DECK_PLUS_XL, defineDeck, stripLayer } from "../src/index.js";

// @ts-expect-error The 15-key model has no dials.
defineDeck({ device: STREAM_DECK, pages: [], dials: {} });
// @ts-expect-error The 15-key model has no touch strip.
defineDeck({ device: STREAM_DECK, pages: [], strip: stripLayer({ show: () => null }) });
defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [], dials: {}, strip: stripLayer({ show: () => null }) });
