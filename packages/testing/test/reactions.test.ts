/**
 * The test deck observes the same entries as a mounted deck, recording each
 * action in fired without running it. The expectations are the design's.
 */
import { STREAM_DECK_PLUS_XL, action, at, defineActions, defineDeck, defineSource, key, page, reaction, state } from "@liquideck/core";
import { expect, it } from "vitest";
import { serving, startDeck } from "../src/index.js";

const AT = "2026-11-02T11:27";
/** Calendar mode, with no real fetch in this test world. */
const calendar = defineSource({ name: "calendar", shape: { on: "boolean" }, cadenceMs: 1_000, fetch: () => Promise.resolve({ on: false }) });
const { lights } = defineActions({ lights: action(() => { throw new Error("The test deck must never run this action."); }) });
/** The controls live on work; the reaction is listed for the entire deck. */
const deck = defineDeck({
  device: STREAM_DECK_PLUS_XL, pages: [page("home", []), page("work", [at(0, 0, key({ show: () => null }))])],
  reactions: [reaction({ read: (view) => view.data(calendar).value?.on ? "meeting" : undefined, enter: lights() })],
});

it("records served entries on a hidden page, once across redraw, stale data and replug", async () => {
  const live = await startDeck(deck, { at: AT, data: [serving(calendar, { on: false })] });
  await live.serve(calendar, { on: true });
  await live.advanceToNextFetch(calendar);
  expect(live.fired).toEqual([{ action: "lights" }]);
  await live.advance(1_000);
  await live.fail(calendar, "offline");
  await live.replug();
  expect(live.page).toBe("home");
  expect(live.fired).toEqual([{ action: "lights" }]);
});

it("takes an unserved source's first report as a starting point", async () => {
  const live = await startDeck(deck, { at: AT });
  await live.serve(calendar, { on: true });
  expect(live.fired).toEqual([]);
});

it("takes data found at each start as a starting point", async () => {
  for (let restart = 0; restart < 3; restart += 1) {
    const live = await startDeck(deck, { at: AT, data: [serving(calendar, { on: true })] });
    expect(live.fired).toEqual([]);
  }
});

it("reacts at the end of advance, not at expiry steps along the walk", async () => {
  const transient = state({ initial: false, on: { start: () => true }, expires: () => new Date("2026-11-02T11:27:01") });
  const on = key({ show: () => null, tap: transient.start() });
  const timed = defineDeck({
    device: STREAM_DECK_PLUS_XL, pages: [page("home", [at(0, 0, on)])],
    reactions: [reaction({ read: (view) => {
      const ms = view.now.getTime() - new Date(AT).getTime();
      return ms >= 1_000 && ms < 2_000 ? "meeting" : undefined;
    }, enter: lights() })],
  });
  const skipped = await startDeck(timed, { at: AT });
  await skipped.key(0, 0).tap();
  await skipped.advance(3_000);
  expect(skipped.fired).toEqual([]);
  const entered = await startDeck(timed, { at: AT });
  await entered.advance(1_500);
  expect(entered.fired).toEqual([{ action: "lights" }]);
});
