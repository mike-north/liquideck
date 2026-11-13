/** The source names a future end from kept data, independently of its controls. */
import { at, defineDeck, key, page, STREAM_DECK_PLUS_XL } from "@liquideck/core";
import { serving, startDeck } from "@liquideck/testing";
import { expect, it } from "vitest";
import { focus } from "../src/sources/focus.js";

it("performs the focus end reached after a source read", async () => {
  const end = new Date("2026-11-02T11:05");
  const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, key({ show: () => null }))])] });
  const live = await startDeck(deck, { at: "2026-11-02T11:00", data: [serving(focus, { endsAt: end, pausedLeftMs: undefined, ended: undefined })] });
  await live.read(focus);
  await live.advance(5 * 60_000);
  expect(live.fired).toEqual([{ action: "endFocus" }]);
  expect(live.logged).toEqual([]);
});
