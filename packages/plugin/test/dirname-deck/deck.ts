/**
 * A deck that imports a CommonJS dependency which reads a file beside itself
 * through `__dirname`, for the pack test. `marker` exposes what it found.
 */
import { STREAM_DECK_PLUS_XL, at, defineDeck, key, page } from "@liquideck/core";
// @ts-expect-error The fixture dependency is plain CommonJS with no types.
import reader from "./vendor/reader.cjs";


export const marker = reader as { beside: string; ownPath: string };

const label = key({ read: () => marker.beside, show: (text: string) => ({ type: "text", x: 72, y: 72, children: [text] }) });

export default defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, label)])] });
