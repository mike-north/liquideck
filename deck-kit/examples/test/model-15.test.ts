import { STREAM_DECK, Words, at, defineDeck, key, page, showPage } from "@liquideck/core";
import { startDeck } from "@liquideck/testing";
import { expect, it } from "vitest";

const go = (name: string) => key({ show: () => Words({ text: name }), tap: showPage(name) });
const deck = defineDeck({ device: STREAM_DECK, pages: [
  page("home", [at(2, 4, go("tasks"))]),
  page("tasks", [at(2, 4, go("home"))]),
] });

it("navigates the 15-key deck by key", async () => {
  const live = await startDeck(deck, { at: "2026-11-02T10:40" });
  expect(live.key(2, 4).texts).toEqual(["tasks"]);
  await live.key(2, 4).tap();
  expect(live.page).toBe("tasks");
  await live.key(2, 4).tap();
  expect(live.page).toBe("home");
});
