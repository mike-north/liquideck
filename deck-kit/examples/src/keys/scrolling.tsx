/** Text controls that keep a long title readable over time on the deck clock. */
import { Lines, Words, dial, key } from "@liquideck/core";

/**
 * A title on one key, with a fitted label beneath. Long titles scroll;
 * short ones stand still. The part owns its reading speed and the dwell at each end.
 *
 * @param title - The complete title.
 * @param artist - The label beneath it.
 * @returns The key showing the title and label.
 */
export function titleKey(title: string, artist: string) {
  return key({ show: () => <Words text={title} label={artist} scroll /> });
}

/**
 * A track's lines on a dial slice. Each line that needs more width scrolls
 * independently; fitting lines keep their place at the shared size.
 *
 * @param lines - The title, artist and progress text in drawing order.
 * @returns The dial showing those lines.
 */
export function trackDial(lines: readonly string[]) {
  return dial({ show: () => <Lines lines={lines} scroll /> });
}
