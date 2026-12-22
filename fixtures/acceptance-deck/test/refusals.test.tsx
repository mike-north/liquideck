/**
 * The two refusals of decision 3, each with an error that names the fix:
 * UI state made while drawing, and one stateful key placed twice.
 *
 * These refusals preserve the boundary between drawing and UI state.
 */
import { STREAM_DECK_PLUS_XL, Words, at, defineDeck, key, page, state } from "@liquideck/core";
import { startDeck } from "@liquideck/testing";
import { describe, expect, it } from "vitest";

describe("refusals", () => {
  it("refuses UI state made while drawing", async () => {
    const drawsState = key({
      show: () => {
        const count = state({ initial: 0, on: {} });
        // The key is refused before it draws: what it would show does not matter.
        // eslint-disable-next-line @typescript-eslint/no-base-to-string
        return <Words text={String(count)} />;
      },
    });
    const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, drawsState)])] });
    await expect(startDeck(deck, { at: "2026-11-02T10:40" })).rejects.toThrow(
      "state(...) was made while drawing the key at p 0,0, so it would be new every frame. Make it in the key's factory, a container's content, or at module scope.",
    );
  });

  it("refuses one key that changes UI state placed at two places", async () => {
    const count = state({ initial: 0, on: { up: (n) => n + 1 } });
    const counter = key({ read: (view) => view.state(count), show: (n) => <Words text={String(n)} />, tap: count.up() });
    const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, counter), at(0, 1, counter)])] });
    await expect(startDeck(deck, { at: "2026-11-02T10:40" })).rejects.toThrow(
      "The key at p 0,0 is also at p 0,1, and its presses change UI state, which the two would share. Call its factory once for each place, or make the state outside and pass it to each.",
    );
  });
});
