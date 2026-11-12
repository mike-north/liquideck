/**
 * The Leave key: it shows the meeting mode, and a tap leaves the call and,
 * once leaving has worked, ends the mode and plays a chime.
 */
import { key } from "@liquideck/core";
import type { Node } from "@liquideck/core";

import { chime, leave } from "../sources/meeting.js";
import { mode } from "../state/mode.js";

/** A tree that shows one string. */
const label = (text: string): Node => ({ type: "text", x: 72, y: 72, children: [text] });

/** The Leave key. */
export const leaveKey = key({ read: (view) => view.state(mode), show: label, tap: leave().whenWorked([mode.end(), chime()]) });
