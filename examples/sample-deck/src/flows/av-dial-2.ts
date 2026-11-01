/**
 * The AV dial, second shape: the two levels are children the runtime holds;
 * the flow's own state is only which one the dial is turning. A press flips
 * it; the strip shows the mode and the active level.
 */
import { defineFlow, defineReducer } from "@liquideck/core";

/** A level from 0 to 100 that a dial tick moves by one, told to its sink on each change. */
const level = (start: number) =>
  defineReducer({
    actions: ["set"],
    initialState: start,
    onEvent: (value, event, act) => {
      if (event.type !== "rotate") return value;
      const next = Math.max(0, Math.min(100, value + event.ticks));
      act.set(next);
      return next;
    },
  });

export const avDial2 = defineFlow({
  children: { volume: level(50), brightness: level(80) },
  initialState: "volume" as "volume" | "brightness",
  onEvent: (mode, event) => (event.type === "press" ? (mode === "volume" ? "brightness" : "volume") : mode),
  route: (mode) => mode,
  surface: (mode, levels) => ({ strip: { type: "text", text: `${mode}\n${String(levels[mode])}` } }),
});
