/**
 * Due work on the test deck: a restart is a deck that starts with kept data
 * it did not write, so the restart test is an ordinary deck test. Every
 * expectation comes from `docs/research/owed-work.md`: §5 (the focus timer's
 * tests, written against the design), §4 (late work, failures, what the
 * deck must read) and §8 (`@liquideck/testing`: no new member; `fired` lists
 * due work, `startDeck` past the moment performs it at once, `advance`
 * performs what it passes at the end of the advance).
 *
 * The test deck's clock is local time, so each expected log line names the
 * moment by its ISO form, worked out from the local time here.
 *
 * @see ../../../docs/research/owed-work.md
 */
import { STREAM_DECK_PLUS_XL, action, at, defineActions, defineDeck, defineKeptSource, key, page, type DueWork, type Node } from "@liquideck/core";
import { describe, expect, it } from "vitest";

import { serving, startDeck } from "../src/index.js";

const label = (text: string): Node => ({ type: "text", x: 72, y: 72, children: [text] });

/** More than this after the end, the deck still ends the timer, but plays nothing. */
const LATE_MS = 60_000;

/** The focus timer of §4: its end is due at `endsAt`, unless paused or ended. */
const focus = defineKeptSource({
  name: "focus",
  shape: { "endsAt?": "date", "pausedLeftMs?": "integer", "ended?": "boolean" },
  initial: { endsAt: undefined, pausedLeftMs: undefined, ended: undefined },
  due: ({ endsAt, pausedLeftMs, ended }): DueWork | undefined =>
    endsAt === undefined || pausedLeftMs !== undefined || ended === true
      ? undefined
      : { at: endsAt, perform: (now) => endFocus({ late: now.getTime() - endsAt.getTime() > LATE_MS }) },
});

const { startFocus, pauseFocus, resetFocus, endFocus } = defineActions(
  { exclusive: true },
  {
    startFocus: action<{ readonly endsAt: Date }>(() => undefined, {
      expect: ({ endsAt }) => focus.patch(() => ({ endsAt, pausedLeftMs: undefined, ended: undefined })),
    }),
    pauseFocus: action<number>(() => undefined, {
      expect: (left) => focus.patch(() => ({ endsAt: undefined, pausedLeftMs: Math.round(left), ended: undefined })),
    }),
    resetFocus: action(() => undefined, {
      expect: () => focus.patch(() => ({ endsAt: undefined, pausedLeftMs: undefined, ended: undefined })),
    }),
    endFocus: action<{ readonly late: boolean }>(() => undefined, {
      expect: () => focus.patch((timer) => ({ ...timer, ended: true })),
    }),
  },
);

/** The focus key at (3, 5): a tap starts 25 minutes, or pauses a running timer; a hold resets it. */
const focusKey = key({
  read: (view) => ({ timer: view.data(focus).value, now: view.now }),
  show: () => label("focus"),
  tap: ({ timer, now }) =>
    timer?.endsAt !== undefined && timer.ended !== true
      ? pauseFocus(timer.endsAt.getTime() - now.getTime())
      : startFocus({ endsAt: new Date(now.getTime() + 25 * 60_000) }),
  hold: resetFocus(),
});

const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(3, 5, focusKey)])] });

const END = new Date("2026-11-02T18:05");
const iso = (local: string): string => new Date(local).toISOString();
const runningUntilEnd = [serving(focus, { endsAt: END, pausedLeftMs: undefined, ended: undefined })];

describe("the focus timer's end", () => {
  it("is performed on time when the deck has been running", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T17:40", data: [] });
    await live.key(3, 5).tap();
    expect(live.fired).toEqual([{ action: "startFocus", payload: { endsAt: END } }]);
    await live.advance(25 * 60_000);
    expect(live.fired.at(-1)).toEqual({ action: "endFocus", payload: { late: false } });
    expect(live.logged).toEqual([]);
  });

  it("is performed when the deck starts again before the end", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T17:50", data: runningUntilEnd });
    expect(live.fired).toEqual([]);
    await live.advance(15 * 60_000);
    expect(live.fired).toEqual([{ action: "endFocus", payload: { late: false } }]);
  });

  it("is performed late, without the chime, when the deck starts again after the end", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T18:30", data: runningUntilEnd });
    expect(live.fired).toEqual([{ action: "endFocus", payload: { late: true } }]);
    expect(live.logged).toEqual([`focus: what was due at ${iso("2026-11-02T18:05")} was performed late, at ${iso("2026-11-02T18:30")}`]);
  });

  it("is performed late at the end of an advance that passes it", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T17:50", data: runningUntilEnd });
    await live.advance(40 * 60_000);
    expect(live.fired).toEqual([{ action: "endFocus", payload: { late: true } }]);
    expect(live.logged).toEqual([`focus: what was due at ${iso("2026-11-02T18:05")} was performed late, at ${iso("2026-11-02T18:30")}`]);
  });

  it("is owed no more once performed", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T18:30", data: runningUntilEnd });
    await live.advance(60 * 60_000);
    expect(live.fired).toHaveLength(1);
  });

  it("is not performed for a timer paused before its end", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T17:40", data: [] });
    await live.key(3, 5).tap();
    await live.key(3, 5).tap();
    await live.advance(60 * 60_000);
    expect(live.fired.map(({ action }) => action)).toEqual(["startFocus", "pauseFocus"]);
  });

  it("is not performed for a timer reset before its end", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T17:40", data: [] });
    await live.key(3, 5).tap();
    await live.key(3, 5).hold();
    await live.advance(60 * 60_000);
    expect(live.fired.map(({ action }) => action)).toEqual(["startFocus", "resetFocus"]);
  });

  it("is not performed for a timer kept paused", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T18:30", data: [serving(focus, { endsAt: undefined, pausedLeftMs: 60_000, ended: undefined })] });
    await live.advance(60 * 60_000);
    expect(live.fired).toEqual([]);
  });

  it("stays owed when turning Do Not Disturb off fails, until the deck starts again", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T18:30", data: runningUntilEnd });
    await live.failRun(endFocus, "the Shortcut failed");
    await live.advance(60 * 60_000);
    expect(live.fired).toHaveLength(1);
    expect(live.logged).toContain("endFocus failed: the Shortcut failed");
    expect((await live.read(focus)).value).toEqual({ endsAt: END });
  });
});

describe("a kept source read by a control on a page that is not showing", () => {
  // The deck draws every control of every page when it starts, so the
  // focus key on a page not showing still finds the end.
  it("has its due work found, and performed late, at the start", async () => {
    const twoPages = defineDeck({
      device: STREAM_DECK_PLUS_XL,
      pages: [page("p", [at(0, 0, key({ show: () => label("home") }))]), page("q", [at(3, 5, focusKey)])],
    });
    const live = await startDeck(twoPages, { at: "2026-11-02T18:30", data: runningUntilEnd });
    expect(live.page).toBe("p");
    expect(live.fired).toEqual([{ action: "endFocus", payload: { late: true } }]);
  });
});

describe("a kept source no control reads", () => {
  // The deck finds due work by what its controls read, so this mistake
  // shows in the deck's own restart test: started past the end, nothing fires.
  it("has its due work found by nothing, so a restart test that expects the end fails", async () => {
    const unread = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(3, 5, key({ show: () => label("focus"), tap: startFocus({ endsAt: END }) }))])] });
    const live = await startDeck(unread, { at: "2026-11-02T18:30", data: runningUntilEnd });
    expect(live.fired).toEqual([]);
  });
});
