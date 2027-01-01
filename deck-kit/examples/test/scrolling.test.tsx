/** Projections expose complete scrolling text immediately; advancing time preserves the key's declaration. */
import {
  Lines,
  STREAM_DECK_PLUS_XL,
  Words,
  at,
  defineDeck,
  key,
  page,
  projectTree,
} from "@liquideck/core";
import { startDeck } from "@liquideck/testing";
import { expect, it } from "vitest";

import { titleKey, trackDial } from "../src/keys/scrolling.js";

/** The complete title shown on the key and the slice. */
const TITLE = "Cedar Harbor Evening Broadcast from the Northern Headland and the Lighthouse after Midnight";
/** The fitted key label and the slice's second line. */
const ARTIST = "Seabird Quartet";

it("projects complete key and slice text immediately and retains the declared key picture after time advances", async () => {
  const deck = defineDeck({
    device: STREAM_DECK_PLUS_XL,
    pages: [page("music", [at(0, 0, titleKey(TITLE, ARTIST)), at(0, 1, key({ show: () => <Words text={TITLE} label={ARTIST} /> }))])],
    dials: { 1: trackDial([TITLE, ARTIST, "2:14 / 6:08"]) },
  });
  const live = await startDeck(deck, { at: "2026-11-02T10:40" });
  // This title exceeds the default three-line wrap, so scrolling preserves
  // words that the still key has to cut. Assert the live keys in both modes.
  expect(live.key(0, 1).texts[0]).toMatch(/…$/u);
  expect(projectTree(live.key(0, 1).shows).moves).toBeUndefined();
  expect(live.key(0, 0).shows).toEqual(
    <Words text={`${TITLE} · ${ARTIST}`} scroll />,
  );
  expect(live.dial(1).shows).toEqual(
    <Lines lines={[TITLE, ARTIST, "2:14 / 6:08"]} scroll />,
  );
  expect(projectTree(live.key(0, 0).shows).texts).toEqual([`${TITLE} · ${ARTIST}`]);
  expect(projectTree(live.key(0, 0).shows).moves).toBeDefined();
  expect(projectTree(live.dial(1).shows).texts).toEqual([
    TITLE, ARTIST, "2:14 / 6:08",
  ]);
  expect(projectTree(live.dial(1).shows).moves).toBeDefined();
  const before = live.key(0, 0).shows;
  await live.advance(5000);
  expect(live.key(0, 0).shows).toEqual(before);
});

it("keeps a fitting title still on the key and the slice", async () => {
  const deck = defineDeck({
    device: STREAM_DECK_PLUS_XL,
    pages: [page("music", [at(0, 0, titleKey("Tide", "Sam"))])],
    dials: { 1: trackDial(["Tide"]) },
  });
  const live = await startDeck(deck, { at: "2026-11-02T10:40" });
  expect(projectTree(live.key(0, 0).shows)).toMatchObject({
    texts: ["Tide · Sam"],
    moves: undefined,
  });
  expect(projectTree(live.dial(1).shows)).toMatchObject({
    texts: ["Tide"],
    moves: undefined,
  });
});
