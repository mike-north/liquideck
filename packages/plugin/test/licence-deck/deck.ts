/** A minimal deck that includes a module carrying a licence notice. */
import { STREAM_DECK_PLUS_XL, defineDeck, page } from "@liquideck/core";
import { profilePage } from "./notice.js";

export default defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page(profilePage, [])] });
