/**
 * The AV dial: a turn sets the volume, or the display's brightness, and a
 * press switches between the two. Its slice of the strip names what a turn
 * sets and shows its level, as words and a bar.
 *
 * The levels are the world's (../sources/audio.ts and display.ts): a turn
 * sets the level one step a tick from the one the dial reads, which already
 * has the last turn's expected change laid over it, so quick turns add up.
 * Which level a turn goes to is UI state the dial owns: `avDial()` makes
 * it, starting on volume.
 */
import { Lines, dial, state, step } from "@liquideck/core";
import type { Dial } from "@liquideck/core";

import { audio, setVolume } from "../sources/audio.js";
import { display, setBrightness } from "../sources/display.js";

/** What a turn sets. */
type Mode = "volume" | "brightness";

/** A new dial turns the volume. */
const FIRST_MODE: Mode = "volume";

/** A level moves 1 a tick, from 0 to 100. */
const LEVEL = { by: 1, min: 0, max: 100 } as const;

/** The dial that sets the volume or the brightness, with its own mode. */
export function avDial(): Dial {
  const mode = state({ initial: FIRST_MODE, on: { switch: (current: Mode): Mode => (current === "volume" ? "brightness" : "volume") } });
  return dial({
    read: (view) => {
      const current = view.state(mode);
      return { mode: current, level: current === "volume" ? view.data(audio).value?.volume : view.data(display).value?.brightness };
    },
    show: ({ mode: current, level }) =>
      level === undefined ? <Lines lines={[current, "…"]} /> : <Lines lines={[current, String(level)]} bar={level / 100} />,
    turn: (ticks, { mode: current, level }) => {
      if (level === undefined) return undefined;
      const next = step(level, ticks, LEVEL);
      return current === "volume" ? setVolume(next) : setBrightness(next);
    },
    press: mode.switch(),
  });
}
