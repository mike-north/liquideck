/**
 * The deck: Work, Home and Tasks, the dials and the strip. Placements say
 * where each key sits; the cascade is a container over Work row 2, which
 * covers the launchers while it shows.
 */
import { STREAM_DECK_PLUS_XL, across, at, defineDeck, page } from "@liquideck/core";
import { perColumn } from "./keys/grid/per-column.js";
import { allClaude, sessionKey } from "./keys/claude.js";
import { focusDial, focusKey } from "./keys/focus.js";
import { gaugeDial } from "./keys/gauge.js";
import { launchers } from "./keys/launchers.js";
import { goveeKnob, lightKey } from "./keys/lights.js";
import { cascadeRow, quickEntryKey, ring } from "./keys/omnifocus.js";
import { toHome, toTasks, toWork } from "./keys/pages.js";
import { clockKey, nightKey } from "./keys/time.js";
import { toast } from "./keys/toast.js";
import { LIGHTS } from "./sources/govee.js";
import { style } from "./style.js";

/** Saturday and Sunday start on Home. */
function isWeekend(now: Date): boolean {
  return now.getDay() === 0 || now.getDay() === 6;
}

const work = page("work", [
  across(0, 0, [sessionKey(0), sessionKey(1), sessionKey(2), sessionKey(3), allClaude(), ring("pastDue"), ring("dueToday"), ring("dueSoon"), quickEntryKey]),
  across(1, 0, launchers),
  at(1, 0, cascadeRow),
  across(3, 4, [toTasks, focusKey, clockKey, lightKey("desk"), toHome]),
]);

const home = page("home", [
  across(0, 0, LIGHTS.map(({ id }) => lightKey(id))),
  across(3, 1, [nightKey, clockKey]),
  across(3, 4, [allClaude(), ring("dueToday")]),
  at(3, 8, toWork),
]);

const tasks = page("tasks", [perColumn, at(3, 8, toWork)]);

export default defineDeck({
  device: STREAM_DECK_PLUS_XL,
  pages: [work, home, tasks],
  start: (now) => (isWeekend(now) ? "home" : "work"),
  dials: { 1: gaugeDial(), 3: goveeKnob, 6: focusDial },
  strip: toast,
  style,
});
