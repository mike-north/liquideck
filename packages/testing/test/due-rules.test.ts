/**
 * The due-work rules as a deck's own tests observe them. A startup test
 * checks fired before read: read itself discovers a kept source, and must
 * not supply the control that the deck was meant to have.
 */
import { action, at as put, defineActions, defineDeck, defineKeptSource, key, page, showPage, state, STREAM_DECK_PLUS_XL, type DueWork, type KeptSource, type View } from "@liquideck/core";
import { describe, expect, it } from "vitest";

import { serving, startDeck } from "../src/index.js";

/** UTC moments keep the owed period and the late line independent of the host's time zone. */
const ZERO = new Date("2026-11-02T18:00");
const at = (minute: number): Date => new Date(ZERO.getTime() + minute * 60_000);
const late = (minute: number, clock: number): string => `work: what was due at ${at(minute).toISOString()} was performed late, at ${at(clock).toISOString()}`;
const reading = (...sources: readonly KeptSource<unknown>[]) => defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [put(0, 0, key({ read: (view: View) => sources.map((source) => view.data(source)), show: () => null }))])] });

/** One end and a press that can change an unrelated field or restore the same owed moment. */
function ending() {
  const work = defineKeptSource({ name: "work", shape: { ended: "boolean", extra: "integer" }, initial: { ended: false, extra: 0 }, due: (data): DueWork | undefined => data.ended ? undefined : { at: ZERO, perform: () => end() } });
  const { end, reset } = defineActions({
    end: action(() => undefined, { expect: () => work.patch((data) => ({ ...data, ended: true })) }),
    reset: action(() => undefined, { expect: () => work.patch((data) => ({ ...data, ended: false })) }),
  });
  return { work, end, reset, deck: reading(work) };
}

describe("Due work ends through its action's expected change.", () => {
  it("finds the end through the control and keeps it before its recorded run works", async () => {
    const { work, deck } = ending();
    const live = await startDeck(deck, { at: "2026-11-02T18:25", data: [serving(work, { ended: false, extra: 0 })] });
    expect(live.fired).toEqual([{ action: "end" }]);
    expect((await live.read(work)).value).toEqual({ ended: true, extra: 0 });
    expect(live.logged).toEqual([late(0, 25)]);
  });
});

describe("A kept source has one piece of due work open at a time.", () => {
  for (const exclusive of [true, false]) {
    for (const entry of ["restart", "advance"] as const) {
      it(`exposes each period's effects only after the preceding work ends (${entry}, exclusive=${String(exclusive)})`, async () => {
        const count = state({ initial: 0, on: { step: (value) => value + 1 } });
        const work = defineKeptSource({ name: "work", shape: { at: "date" }, initial: { at: ZERO }, due: ({ at: moment }): DueWork => ({ at: moment, perform: () => [tick(moment), count.step(), showPage(moment.getTime() === at(10).getTime() ? "p" : "q")] }) });
        const { tick } = defineActions({ exclusive }, { tick: action<Date>(() => undefined, { expect: (moment) => work.patch(() => ({ at: new Date(moment.getTime() + 600_000) })) }) });
        const control = () => key({ read: (view: View) => ({ source: view.data(work), count: view.state(count) }), show: ({ count: value }) => ({ type: "text" as const, x: 72, y: 72, children: [String(value)] }) });
        const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [put(0, 0, control())]), page("q", [put(0, 0, control())])] });
        const live = await startDeck(deck, { at: entry === "restart" ? "2026-11-02T18:25" : "2026-11-02T17:55", data: [serving(work, { at: ZERO })] });
        if (entry === "advance") await live.advance(30 * 60_000);
        for (let period = 0; period < 3; period += 1) {
          expect(live.fired).toEqual([0, 10, 20].slice(0, period + 1).map((minute) => ({ action: "tick", payload: at(minute) })));
          expect((await live.read(work)).value).toEqual({ at: at((period + 1) * 10) });
          expect(live.page).toBe(period === 1 ? "p" : "q");
          expect(live.key(0, 0).texts).toEqual([String(period + 1)]);
          expect(live.logged).toEqual([0, 10, 20].slice(0, period + 1).map((minute) => late(minute, 25)));
          // What is kept belongs to this period, not to prepared successors.
          await live.serve(work, { at: at((period + 1) * 10) });
        }
        expect(live.fired).toEqual([0, 10, 20].map((minute) => ({ action: "tick", payload: at(minute) })));
      });
    }
  }
});

describe("Only an earlier press that changes the due moment invalidates a run.", () => {
  it("does not inherit a press made before a follow-on existed", async () => {
    const note = defineKeptSource({ name: "note", shape: { n: "integer" }, initial: { n: 0 } });
    const work = defineKeptSource({ name: "work", shape: { ended: "boolean", extra: "integer" }, initial: { ended: false, extra: 0 }, due: (data): DueWork | undefined => data.ended ? undefined : { at: ZERO, perform: () => end().whenWorked(record()) } });
    const { end, record, press } = defineActions({
      end: action(() => undefined, { expect: () => work.patch((data) => ({ ...data, ended: true })) }),
      record: action(() => undefined, { expect: () => note.patch(() => ({ n: 1 })) }),
      press: action(() => undefined, { expect: () => work.patch((data) => ({ ...data, extra: 7 })) }),
    });
    const live = await startDeck(reading(work, note), { at: "2026-11-02T18:25", data: [] });
    expect(live.fired).toEqual([{ action: "end" }]);
    await live.perform(press());
    await live.workRun(end);
    expect(live.fired).toEqual([{ action: "end" }, { action: "press" }, { action: "record" }]);
    await live.workRun(record);
    await live.workRun(press);
    expect((await live.read(work)).value).toEqual({ ended: true, extra: 7 });
    expect((await live.read(note)).value).toEqual({ n: 1 });
    expect(live.logged).toEqual([late(0, 25)]);
  });
});

describe("Failed due ends follow ordinary action rollback.", () => {
  it("records the failed end again only when the deck starts with the owed data", async () => {
    const { work, end, deck } = ending();
    const live = await startDeck(deck, { at: "2026-11-02T18:25", data: [] });
    expect(live.fired).toEqual([{ action: "end" }]);
    await live.failRun(end, "end refused");
    await live.advance(60 * 60_000);
    expect(live.fired).toEqual([{ action: "end" }]);
    expect((await live.read(work)).value).toEqual({ ended: false, extra: 0 });
    expect(live.logged).toEqual([late(0, 25), "end failed: end refused", `work: what was due at ${ZERO.toISOString()} was not performed: end failed: end refused`]);
    const restarted = await startDeck(deck, { at: "2026-11-02T19:25", data: [serving(work, { ended: false, extra: 0 })] });
    expect(restarted.fired).toEqual([{ action: "end" }]);
    expect((await restarted.read(work)).value).toEqual({ ended: true, extra: 0 });
  });
});
describe("ordinary source writes during a due run", () => {
  it("reports the failure even when an ordinary recorded write leaves no work due", async () => {
    const { work, end, deck } = ending();
    const { annotate } = defineActions({ annotate: action(() => undefined, { expect: () => work.patch((data) => ({ ...data, extra: 7 })) }) });
    const live = await startDeck(deck, { at: "2026-11-02T18:25", data: [] });
    await live.perform(annotate());
    await live.workRun(annotate);
    await live.failRun(end, "end refused");
    await live.advance(60 * 60_000);
    expect(live.fired).toEqual([{ action: "end" }, { action: "annotate" }]);
    expect((await live.read(work)).value).toEqual({ ended: true, extra: 7 });
    expect(live.logged).toEqual([late(0, 25), "end failed: end refused", `work: what was due at ${ZERO.toISOString()} was not performed: end failed: end refused`]);
    const restarted = await startDeck(deck, { at: "2026-11-02T19:25", data: [serving(work, { ended: true, extra: 7 })] });
    expect(restarted.fired).toEqual([]);
    expect((await restarted.read(work)).value).toEqual({ ended: true, extra: 7 });
    expect(restarted.logged).toEqual([]);
  });
});

describe("Successful work is not repeated at its moment.", () => {
  it("does not repeat a completed moment after an advance and a press restore the owed data", async () => {
    const { work, end, reset, deck } = ending();
    const live = await startDeck(deck, { at: "2026-11-02T18:25", data: [] });
    expect(live.fired).toEqual([{ action: "end" }]);
    await live.workRun(end);
    await live.advance(5 * 60_000);
    await live.perform(reset());
    expect(live.fired).toEqual([{ action: "end" }, { action: "reset" }]);
    expect((await live.read(work)).value).toEqual({ ended: false, extra: 0 });
    expect(live.logged).toEqual([late(0, 25), `work: what is due at ${ZERO.toISOString()} was performed already; it is performed again when the deck next starts`]);
  });
});
