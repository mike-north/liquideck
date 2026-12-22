/**
 * The audio output's volume, 0 to 100, and the action that sets it.
 *
 * Volume is the world's, not the deck's: the source reads it back, and
 * setting it says what it expects the volume to become, so the dial that
 * turns it shows the new level at once and turns on from it. Both are
 * stand-ins over a level kept here, until a client for the real audio
 * device replaces them; setting the level logs it.
 */
import { action, defineActions, defineSource } from "@liquideck/core";

let level = 50;

/** The output volume, fetched every 5 s. */
export const audio = defineSource({
  name: "audio",
  cadenceMs: 5_000,
  shape: { volume: "integer" },
  fetch: () => Promise.resolve({ volume: level }),
});

export const { setVolume } = defineActions({
  /** Set the output volume, 0 to 100. */
  setVolume: action(
    (volume: number) => {
      level = volume;
      console.log(`audio: volume ${String(volume)}`);
    },
    { expect: (volume) => audio.patch(() => ({ volume })) },
  ),
});
