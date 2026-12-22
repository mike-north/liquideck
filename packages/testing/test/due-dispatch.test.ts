/** Deck-author proofs observe the pure selection without executing any action body. */
import { describe, expect, it } from "vitest";
import { action, defineActions, defineDeck, defineKeptSource, defineSource, page, STREAM_DECK_PLUS_XL, type DueWork } from "@liquideck/core";
import { serving, startDeck } from "../src/index.js";

describe.each(Array.from({ length: 20 }, (_, index) => index + 1))("recorded due work repetition %i", () => {
it("workRun does not execute an acknowledgement, while a saved acknowledged record owes no work", async () => {
  let writes = 0;
  const owed = defineKeptSource({ name: "owed", shape: { at: "date", done: "boolean" }, initial: { at: new Date("2026-11-12T18:30"), done: false }, due: (data): DueWork | undefined => data.done ? undefined : { at: data.at, perform: () => end() } });
  const { end } = defineActions({ end: action(async (_payload, { write }) => { writes += 1; await write(owed, data => ({ ...data, done: true })); }) });
  const definition = defineDeck({ device: STREAM_DECK_PLUS_XL, dueSources: [owed], pages: [page("home", [])] });
  const unchanged = await startDeck(definition, { at: "2026-11-12T18:50" }); await unchanged.workRun(end);
  expect(writes).toBe(0); expect((await unchanged.read(owed)).value?.done).toBe(false);
  expect(unchanged.logged.some(line => line.includes("is still due after its actions settled"))).toBe(true);
  const acknowledged = await startDeck(definition, { at: "2026-11-12T18:50", data: [serving(owed, { at: new Date("2026-11-12T18:30"), done: true })] });
  expect(acknowledged.fired).toEqual([]); expect(writes).toBe(0);
});
it("selects only the late ending from a loaded record, and workRun records its acknowledgement", async () => {
  let bodies = 0;
  const focus = defineKeptSource({ name: "focus", shape: { "end?": "date", ended: "boolean" }, initial: { end: undefined, ended: false },
    due: (data): DueWork | undefined => {
      const endAt = data.end;
      return endAt === undefined || data.ended ? undefined : { at: endAt, perform: now => now.getTime() > endAt.getTime() + 1000 ? end() : [chime(), end()] };
    } });
  const { end, chime, acknowledge } = defineActions({ end: action(() => { bodies += 1; }), chime: action(() => { bodies += 1; }), acknowledge: action(() => undefined, { expect: () => focus.patch(data => ({ ...data, ended: true })) }) });
  const definition = defineDeck({ device: STREAM_DECK_PLUS_XL, dueSources: [focus], pages: [page("home", [])] });
  const deck = await startDeck(definition, { at: "2026-11-12T18:50", data: [serving(focus, { end: new Date("2026-11-12T18:30"), ended: false })] });
  expect(deck.fired).toEqual([{ action: "end" }]); expect(bodies).toBe(0);
  await deck.workRun(end); expect(bodies).toBe(0);
  await deck.perform(acknowledge()); expect((await deck.read(focus)).value?.ended).toBe(true);
});

it("restarts an unchanged late no-op record once per mount", async () => {
  const owed = defineKeptSource({ name: "owed", shape: { at: "date" }, initial: { at: new Date("2026-11-12T18:30") }, due: (data): DueWork => ({ at: data.at, perform: () => undefined }) });
  const definition = defineDeck({ device: STREAM_DECK_PLUS_XL, dueSources: [owed], pages: [page("home", [])] });
  for (let mount = 0; mount < 2; mount += 1) {
    const deck = await startDeck(definition, { at: "2026-11-12T18:50" }); await deck.advance(60000);
    expect(deck.fired).toEqual([]); expect(deck.logged.filter(line => line.includes("selected no effects"))).toHaveLength(1);
  }
});

it("refuses an unlisted due source in initial and later serving while ordinary unused data stays lazy", async () => {
  const owed = defineKeptSource({ name: "owed", shape: { at: "date" }, initial: { at: new Date("2026-11-12T18:30") }, due: (data): DueWork => ({ at: data.at, perform: () => undefined }) });
  const definition = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])] });
  await expect(startDeck(definition, { at: "2026-11-12T18:50", data: [serving(owed, { at: new Date("2026-11-12T18:30") })] })).rejects.toThrow("dueSources");
  const lazy = defineSource({ name: "lazy", shape: { n: "integer" }, fetch: () => Promise.resolve({ n: 0 }) });
  const deck = await startDeck(definition, { at: "2026-11-12T18:50", data: [serving(lazy, { n: 1 })] });
  await expect(deck.advanceToNextFetch(lazy)).rejects.toThrow("no fetch scheduled");
  await deck.serve(lazy, { n: 2 });
  await expect(deck.advanceToNextFetch(lazy)).rejects.toThrow("no fetch scheduled");
  await expect(deck.serve(owed, { at: new Date("2026-11-12T18:30") })).rejects.toThrow("dueSources");
});

});
