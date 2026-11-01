/**
 * The deck: which button sits on which key of the Stream Deck + XL, which
 * source feeds which button, and (SPIKE) which flow owns which dial and
 * which region of keys.
 */
import { STREAM_DECK_PLUS_XL, defineLayout } from "@liquideck/core";

import { attention } from "./buttons/attention.js";
import { counter } from "./buttons/counter.js";
import { overdueCount } from "./buttons/overdue-count.js";
import { toggle } from "./buttons/toggle.js";
import { avDial } from "./flows/av-dial.js";
import { avDial2 } from "./flows/av-dial-2.js";
import { taskCascade } from "./flows/task-cascade.js";
import { setBrightness, setVolume } from "./sources/mock-av.js";
import { completeTask, taskList } from "./sources/mock-tasks.js";
import { taskCounts } from "./sources/task-counts.js";

export default defineLayout({
  device: STREAM_DECK_PLUS_XL,
  keys: [
    { slot: { row: 0, column: 0 }, button: counter },
    { slot: { row: 0, column: 1 }, button: toggle },
    { slot: { row: 0, column: 2 }, button: attention },
    { slot: { row: 0, column: 3 }, button: overdueCount, source: taskCounts },
    // Keys under the cascade's row, so giving the row back can be seen to keep their state.
    { slot: { row: 1, column: 4 }, button: counter },
    { slot: { row: 1, column: 5 }, button: toggle },
    { slot: { row: 1, column: 6 }, button: attention },
  ],
  flows: [
    { flow: avDial, dial: 0, actions: { volume: setVolume, brightness: setBrightness } },
    { flow: avDial2, dial: 1, actions: { volume: { set: setVolume }, brightness: { set: setBrightness } } },
    {
      flow: taskCascade,
      region: { rows: [0, 1], columns: [4, 8] },
      source: taskList,
      actions: { complete: completeTask },
    },
  ],
});
