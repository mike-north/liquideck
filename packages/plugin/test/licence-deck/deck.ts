/** A minimal deck retaining its module notice and the AFM notice through core's text fitting. */
import { STREAM_DECK_PLUS_XL, Words, at, defineDeck, key, page } from "@liquideck/core";
import { profilePage } from "./notice.js";

export default defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page(profilePage, [at(0, 0, key({ show: () => Words({ text: "Notice" }) }))])] });
