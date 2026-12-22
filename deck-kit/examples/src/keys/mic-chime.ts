/** A live mic's entry response, beside its control and independent of its page. */
import { reaction } from "@liquideck/core";
import { chime } from "../sources/focus.js";
import { mic } from "../sources/mic.js";

/** Chime once on entering live mic mode, whether a press or reported data enters it. */
export const liveChime = reaction({
  name: "live mic chime",
  read: (view) => (view.data(mic).value?.live ? "live" : undefined),
  enter: chime(),
});
