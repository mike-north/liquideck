/**
 * Whether the task cascade is open over row 1. The deck's, because the
 * cascade's home key opens and closes it and the cascade's own keys close
 * it. It is UI state: closing the row changes nothing in the world.
 */
import { state } from "@liquideck/core";

export const cascade = state({
  initial: false,
  on: {
    toggle: (open: boolean) => !open,
    close: () => false,
  },
});
