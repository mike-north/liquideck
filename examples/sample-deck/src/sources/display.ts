/**
 * The display's brightness, 0 to 100, and the action that sets it.
 *
 * Brightness is the world's, not the deck's: the source reads it back, and
 * setting it says what it expects the brightness to become, so the dial
 * that turns it shows the new level at once and turns on from it. Both are
 * stand-ins over a level kept here, until a client for the real display
 * replaces them; setting the level logs it.
 */
import { action, defineActions, defineSource } from "@liquideck/core";

let level = 80;

/** The display's brightness, fetched every 5 s. */
export const display = defineSource({
  name: "display",
  cadenceMs: 5_000,
  shape: { brightness: "integer" },
  fetch: () => Promise.resolve({ brightness: level }),
});

export const { setBrightness } = defineActions({
  /** Set the display's brightness, 0 to 100. */
  setBrightness: action(
    (brightness: number) => {
      level = brightness;
      console.log(`display: brightness ${String(brightness)}`);
    },
    { expect: (brightness) => display.patch(() => ({ brightness })) },
  ),
});
