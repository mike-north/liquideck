import { STREAM_DECK, at, defineDeck, key, page } from "@liquideck/core";

export default defineDeck({ device: STREAM_DECK, pages: [page("home", [at(2, 4, key({ show: () => null }))])] });
