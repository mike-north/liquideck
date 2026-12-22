/**
 * A throwaway visual proposal: draw a JSX key on the recording test deck
 * and save its finished picture at a chosen point in the animation.
 * No action runs and no source reaches the world. Replace this small deck
 * with the option being discussed, then discard it after the user decides.
 */
import { writeFile } from "node:fs/promises";
import { Ring, STREAM_DECK_PLUS_XL, at, defineDeck, key, keySvg, page } from "@liquideck/core";
import { startDeck } from "@liquideck/testing";

const prototype = defineDeck({
  device: STREAM_DECK_PLUS_XL,
  pages: [page("Proposal", [at(0, 0, key({
    read: () => undefined,
    show: () => <Ring color="#ff3b30" text="2" label="past due" glow={1} breathe={1200} />,
  }))])],
});
const live = await startDeck(prototype, { at: "2026-11-02T10:40" });
const image = keySvg(live.key(0, 0).shows, new Date("2026-11-02T10:40:00.300"));
await writeFile("proposal.svg", image);
