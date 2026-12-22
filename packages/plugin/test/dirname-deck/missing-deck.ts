/**
 * A deck that imports a CommonJS dependency whose data file beside it is
 * absent, for the pack test: describing the deck evaluates the dependency, so
 * the build fails with the missing file's path.
 */
import { STREAM_DECK_PLUS_XL, at, defineDeck, key, page } from "@liquideck/core";
// @ts-expect-error The fixture dependency is plain CommonJS with no types.
import reader from "./vendor-missing/reader.cjs";

/** Never reached: the dependency throws when the deck is evaluated. */
export const marker = reader as { beside: string };

const label = key({ read: () => marker.beside, show: (text: string) => ({ type: "text", x: 72, y: 72, children: [text] }) });

export default defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, label)])] });
