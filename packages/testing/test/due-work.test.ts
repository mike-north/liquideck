/** TestDeck records on-time opportunities and exposes their lost-moment diagnostics. */
import { action, at, defineActions, defineDeck, defineKeptSource, key, page, STREAM_DECK_PLUS_XL, type DueWork } from "@liquideck/core";
import { describe, expect, it } from "vitest";
import { serving, startDeck } from "../src/index.js";

const END = new Date("2026-11-02T11:05");
const focus = defineKeptSource({ name: "focus", shape: { ended: "boolean" }, initial: { ended: false }, due: ({ ended }): DueWork | undefined => ended ? undefined : { at: END, perform: () => end() } });
const { end, press } = defineActions({ exclusive: true }, { end: action(() => undefined, { expect: () => focus.patch(() => ({ ended: true })) }), press: action(() => undefined) });
const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, key({ read: (v) => v.data(focus), show: () => null, tap: press() }))])] });

describe("on-time due work on TestDeck", () => {
  it("records work equal to the beat-aligned startup clock without an advance", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T11:05", data: [] });
    expect(live.fired).toEqual([{ action: "end" }]);
    expect(live.logged).toEqual([]);
  });
  it("records an end reached by a clock jump at the endpoint", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T11:00", data: [] });
    await live.advance(20 * 60_000);
    expect(live.fired).toEqual([{ action: "end" }]);
    expect(live.logged).toEqual([]);
  });
  it("records one failed end with ordinary rollback and no retry", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T11:00", data: [] });
    await live.advance(5 * 60_000);
    await live.failRun(end, "cannot end");
    expect((await live.read(focus)).value).toEqual({ ended: false });
    await live.advance(60_000);
    expect(live.fired).toEqual([{ action: "end" }]);
    expect(live.logged).toEqual(["end failed: cannot end", `focus: what was due at ${END.toISOString()} was not performed: end failed: cannot end`]);
  });
  it("records a busy skip without aborting or holding the press", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T11:00", data: [] });
    await live.key(0, 0).tap();
    await live.advance(5 * 60_000);
    expect(live.fired).toEqual([{ action: "press" }]);
    expect(live.logged).toEqual([`focus: what was due at ${END.toISOString()} was not performed: its exclusive group was busy`]);
    await live.workRun(press);
    await live.advance(60_000);
    expect(live.fired).toHaveLength(1);
  });
  it("does not recover a past moment when starting with kept data", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T11:30", data: [serving(focus, { ended: false })] });
    expect(live.fired).toEqual([]);
    await live.advance(60_000);
    expect(live.fired).toEqual([]);
    expect(live.logged).toEqual([]);
  });
});
