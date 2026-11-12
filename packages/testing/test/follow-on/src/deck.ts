/** The deck: one page with the Leave key in its corner. */
import { STREAM_DECK_PLUS_XL, at, defineDeck, page } from "@liquideck/core";

import { leaveKey } from "./keys/leave.js";

export default defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("meeting", [at(0, 0, leaveKey)])] });
