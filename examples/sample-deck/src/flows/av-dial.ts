/**
 * The AV dial: turning it adjusts the volume until it is pressed, then the
 * brightness; pressed again, the volume. Its strip slice shows the mode and
 * the value. Written under the candidate shape as first drafted: the two
 * levels are children whose state the flow holds and forwards to by hand.
 */
import { defineFlow } from "@liquideck/core";
import type { FlowEvent } from "@liquideck/core";

const MODES = ["volume", "brightness"] as const;
type Mode = (typeof MODES)[number];

/** A level from 0 to 100 that a dial tick moves by one: the child reducer. */
const level = {
  onEvent: (value: number, event: FlowEvent) => (event.type === "rotate" ? Math.max(0, Math.min(100, value + event.ticks)) : value),
};

export const avDial = defineFlow({
  actions: MODES,
  initialState: { mode: "volume" as Mode, volume: 50, brightness: 80 },
  onEvent: (state, event, act) => {
    if (event.type === "press") {
      return { ...state, mode: state.mode === "volume" ? ("brightness" as const) : ("volume" as const) };
    }
    const value = level.onEvent(state[state.mode], event);
    if (value !== state[state.mode]) {
      act[state.mode](value);
    }
    return { ...state, [state.mode]: value };
  },
  surface: (state) => ({ strip: { type: "text", text: `${state.mode}\n${String(state[state.mode])}` } }),
});
