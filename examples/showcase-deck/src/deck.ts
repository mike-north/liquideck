/**
 * The deck: one page. The top half is the agents, the bottom half the
 * meetings, and the strip the day they share.
 */
import { across, at, columns, defineDeck, page, STREAM_DECK_PLUS_XL } from "@liquideck/core";
import { answers } from "./keys/ask.js";
import { attention } from "./keys/attention.js";
import { joinKey, lateKey, meetingRing, meetingTitle } from "./keys/meeting.js";
import { sessionKey } from "./keys/session.js";
import { overTimeline } from "./keys/strip.js";
import { hourDial } from "./keys/timeline.js";

const today = page("today", [
  columns(0, 0, attention),
  across(0, 3, [sessionKey(0), sessionKey(1), sessionKey(2), sessionKey(3), sessionKey(4), sessionKey(5)]),
  at(1, 3, answers),
  columns(2, 0, meetingRing),
  across(2, 3, [meetingTitle, joinKey, lateKey]),
]);

export default defineDeck({
  device: STREAM_DECK_PLUS_XL,
  pages: [today],
  dials: { 1: hourDial(1), 2: hourDial(2), 3: hourDial(3), 4: hourDial(4), 5: hourDial(5), 6: hourDial(6) },
  strip: overTimeline,
});
