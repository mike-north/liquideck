/**
 * A source test deliberately discovers owed work through read, without
 * supplying the placed control that a whole-deck restart test must prove.
 * The chime's one-minute boundary belongs to this focus design.
 */
import { at, defineDeck, key, page, STREAM_DECK_PLUS_XL } from "@liquideck/core";
import { serving, startDeck } from "@liquideck/testing";
import { expect, it } from "vitest";
import { focus } from "../src/sources/focus.js";

it("discovers the focus end through a source read and honors the chime cutoff", async () => {
  const end = new Date("2026-11-02T11:05");
  const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, key({ show: () => null }))])] });
  for (const [elapsed, late] of [[59_875, false], [60_000, false], [60_125, true]] as const) {
    const live = await startDeck(deck, { at: "2026-11-02T11:05", data: [serving(focus, { endsAt: end, pausedLeftMs: undefined, ended: undefined })] });
    await live.advance(elapsed);
    expect(live.fired).toEqual([]);
    await live.read(focus);
    expect(live.fired).toEqual([{ action: "endFocus", payload: { late } }]);
    expect(live.logged).toEqual([`focus: what was due at ${end.toISOString()} was performed late, at ${new Date(end.getTime() + elapsed).toISOString()}`]);
  }
});
