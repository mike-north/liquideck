/**
 * The deck: Work and Tasks, dial 6 and the strip. Work has the three rings
 * and the focus and Night keys on row 0, and the cascade over row 1 while a
 * ring has it open; Tasks has the grid, one armed state per column.
 */
import { STREAM_DECK_PLUS_XL, across, at, defineDeck, page } from "@liquideck/core";
import { cascadeRow } from "./keys/cascade.js";
import { focusDial, focusKey } from "./keys/focus.js";
import { perColumn } from "./keys/grid.js";
import { nightKey } from "./keys/night.js";
import { goTo } from "./keys/pages.js";
import { ring } from "./keys/rings.js";
import { toast } from "./keys/toast.js";
import { focus } from "./sources/focus.js";
import { style } from "./style.js";

const work = page("work", [
  across(0, 0, [ring("pastDue"), ring("dueToday"), ring("dueSoon"), focusKey, nightKey]),
  at(1, 0, cascadeRow),
  at(3, 8, goTo("tasks")),
]);

const tasks = page("tasks", [perColumn, at(3, 8, goTo("work"))]);

export default defineDeck({
  device: STREAM_DECK_PLUS_XL,
  pages: [work, tasks],
  dueSources: [focus],
  dials: { 6: focusDial },
  strip: toast,
  style,
});
