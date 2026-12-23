/** Reminder sweeps consume eligible moments at admission and preserve skipped reminders. */
import { defineDeck, page, STREAM_DECK_PLUS_XL } from "@liquideck/core";
import { serving, startDeck } from "@liquideck/testing";
import { expect, it } from "vitest";
import { remind, reminders } from "../src/sources/reminders.js";

it("sweeps every reminder at an on-time exact moment between beats", async () => {
  const start = "2026-11-02T10:00:00";
  const beganAt = new Date(start).getTime();
  const selected = new Date(beganAt + 1010);
  const future = { id: "future", at: new Date(beganAt + 1020) };
  const deck = defineDeck({
    device: STREAM_DECK_PLUS_XL,
    dueSources: [reminders],
    pages: [page("home", [])],
  });
  const live = await startDeck(deck, {
    at: start,
    data: [serving(reminders, { items: [{ id: "first", at: selected }, { id: "second", at: selected }, future] })],
  });

  // The admission beat is +1000 ms, but both items at +1010 ms are already owed.
  await live.advance(1010);
  expect(live.fired.map(({ payload }) => payload)).toEqual(["first", "second"]);
  await live.workRun(remind);
  await live.workRun(remind);
  expect((await live.read(reminders)).value?.items).toEqual([future]);
});

it("sweeps reminders sharing a late start without replaying a skipped reminder", async () => {
  const start = "2026-11-02T10:00:00";
  const beganAt = new Date(start).getTime();
  /** Keep reminder times relative to the same local clock as the test deck. */
  const at = (ms: number): Date => new Date(beganAt + ms);
  const a = { id: "a", at: at(1000) };
  const b = { id: "b", at: at(2000) };
  const c = { id: "c", at: at(4010) };
  const d = { id: "d", at: at(6000) };
  const e = { id: "e", at: d.at };
  const deck = defineDeck({
    device: STREAM_DECK_PLUS_XL,
    dueSources: [reminders],
    pages: [page("home", [])],
  });
  const live = await startDeck(deck, {
    at: start,
    data: [serving(reminders, { items: [a, b, c, d, e] })],
  });

  // B catches up after A. C elapses while that catching-up piece is open.
  await live.advance(1000);
  await live.advance(2000);
  await live.workRun(remind);
  expect(live.fired.map(({ payload }) => payload)).toEqual(["a", "b"]);
  await live.advance(2000);
  await live.workRun(remind);
  expect(live.logged).toContain(
    `reminders: what was due at ${c.at.toISOString()} was not performed: it elapsed while the work before it was catching up`,
  );

  await live.advance(1500);
  expect(live.fired.map(({ payload }) => payload)).toEqual(["a", "b", "d", "e"]);
  expect(live.logged).toContain(
    `reminders: what was due at ${d.at.toISOString()}: remind began late, at ${at(6500).toISOString()}`,
  );
  await live.workRun(remind);
  await live.workRun(remind);
  expect((await live.read(reminders)).value?.items).toEqual([c]);
});
