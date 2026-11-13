/**
 * The curator's source/action tests deliberately load focus with live.read
 * before advancing. There is no reading control in this deck; pictures
 * belong to focus.test.ts. Actions are recorded without touching the world.
 */
import { defineDeck, page, STREAM_DECK_PLUS_XL } from "@liquideck/core";
import { serving, startDeck } from "@liquideck/testing";
import { describe, expect, it } from "vitest";
import { endFocus, focus, pauseFocus, startFocus } from "../src/sources/focus.js";

const END = new Date("2026-11-02T11:05");
const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [])] });
const running = [serving(focus, { endsAt: END, pausedLeftMs: undefined, ended: undefined })];

describe("the focus source's due end", () => {
  it("performs the end after a source read and a worked start", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T11:00" });
    await live.read(focus);
    await live.perform(startFocus({ endsAt: END }));
    await live.workRun(startFocus);
    await live.advance(5 * 60_000);
    expect(live.fired).toEqual([{ action: "startFocus", payload: { endsAt: END } }, { action: "endFocus" }]);
    expect((await live.read(focus)).value).toMatchObject({ endsAt: END, ended: true });
    expect(live.logged).toEqual([]);
  });

  it("logs the busy skip when the start is left open and never performs that end later", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T11:00" });
    await live.read(focus);
    await live.perform(startFocus({ endsAt: END }));
    await live.advance(5 * 60_000);
    expect(live.fired).toEqual([{ action: "startFocus", payload: { endsAt: END } }]);
    expect(live.logged).toEqual([`focus: what was due at ${END.toISOString()} was not performed: its exclusive group was busy`]);
    await live.workRun(startFocus);
    await live.advance(30_000);
    expect(live.fired).toHaveLength(1);
  });

  it("reports a failed end without retrying during advance or after restart", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T11:00", data: running });
    await live.read(focus);
    await live.advance(5 * 60_000);
    await live.failRun(endFocus, "the end could not finish");
    await live.advance(60 * 60_000);
    expect(live.fired).toEqual([{ action: "endFocus" }]);
    expect((await live.read(focus)).value).toEqual({ endsAt: END });
    expect(live.logged).toEqual([
      "endFocus failed: the end could not finish",
      `focus: what was due at ${END.toISOString()} was not performed: endFocus failed: the end could not finish`,
    ]);
    const restarted = await startDeck(deck, { at: "2026-11-02T12:30", data: running });
    await restarted.read(focus);
    expect(restarted.fired).toEqual([]);
    expect(restarted.logged).toEqual([]);
  });

  it("cancels the pending end when paused before its moment", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T11:00" });
    await live.read(focus);
    await live.perform(startFocus({ endsAt: END }));
    await live.perform(pauseFocus(5 * 60_000));
    await live.advance(60 * 60_000);
    expect(live.fired.map(({ action }) => action)).toEqual(["startFocus", "pauseFocus"]);
  });

  it("performs no past end after a source read at startup", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T11:30", data: running });
    await live.read(focus);
    expect(live.fired).toEqual([]);
    expect(live.logged).toEqual([]);
  });
});
