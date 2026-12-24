/**
 * The test deck: a deck started headless at a local time, driven through
 * the same contract a device drives, on a recording world. Every expected
 * value here is written from the package's documented contract
 * (`src/index.ts`) and the model's words: a tap is a key down and up, a
 * hold has the hold threshold pass on the deck clock between them, every
 * action is recorded and none runs, a run stays open with its expected
 * change laid over the data until the test settles it, a source reads as
 * `undefined` until the test serves it, and the deck sees what the test
 * serves at its next fetch, as it would from a real world.
 *
 * @see ../src/index.ts
 */
import { HOLD_MS, STREAM_DECK, STREAM_DECK_PLUS_XL, action, at, defineActions, defineDeck, defineFeed, defineKeptSource, defineSource, dial, key, page, showPage, state, stripLayer } from "@liquideck/core";
import type { Node, Reading, Stamped } from "@liquideck/core";
import { describe, expect, it } from "vitest";

import { serving, startDeck } from "../src/index.js";

/** The local time every deck here starts at: a Monday morning. */
const AT = "2026-11-02T10:40";

/** A tree that shows one string, as a key or a slice might. */
const label = (text: string): Node => ({ type: "text", x: 72, y: 72, children: [text] });

/** A polled source: how many tasks are overdue. */
const counts = defineSource({ name: "counts", shape: { overdue: "integer" }, fetch: () => Promise.resolve({ overdue: 0 }) });

/** A feed: pings, the last three kept. */
const pings = defineFeed({ name: "pings", shape: { n: "integer" }, keep: 3, connect: () => new Promise(() => undefined) });

/** What the actions would do to the world if they ran; stays empty, since the test deck records runs and never performs them. */
const completed: string[] = [];

const { complete, nudge } = defineActions({
  /** Completes a task, and expects one fewer overdue until the source reports again. */
  complete: action((id: string) => { completed.push(id); }, { expect: () => counts.patch((data) => ({ overdue: data.overdue - 1 })) }),
  /** Carries nothing and expects nothing. */
  nudge: action(() => undefined),
});

/** An exclusive group of one: a run of `restart` aborts the open run before it, as a timer started again must. */
const { restart } = defineActions({ exclusive: true }, { restart: action(() => undefined) });

/** How a reading of the counts is written on a key: the count, then whether it is stale or expected. */
const overdueText = (reading: Reading<{ readonly overdue: number }>): string =>
  reading.value === undefined ? "…" : `${String(reading.value.overdue)}${reading.stale ? " stale" : ""}${reading.expected ? " expected" : ""}`;

/** The overdue count: a tap completes a task, a hold nudges. */
const overdue = key({ read: (view) => view.data(counts), show: (reading) => label(overdueText(reading)), tap: complete("task-1"), hold: nudge() });

/** A counter with a count of its own. */
function counter() {
  const count = state({ initial: 0, on: { add: (taps: number) => taps + 1 } });
  return key({ read: (view) => view.state(count), show: (taps) => label(String(taps)), tap: count.add() });
}

/** How many pings are kept: a feed's data is the kept events, so it is an empty list, never undefined, from the start. */
const lastPing = key({
  read: (view) => view.data(pings),
  show: (reading: Reading<readonly Stamped<{ readonly n: number }>[]>) =>
    label(reading.value === undefined ? "no pings" : `${String(reading.value.length)} pings${reading.stale ? " stale" : ""}`),
});

/** A key whose tap shows the second page. */
const goSecond = key({ show: () => label("go"), tap: showPage("second") });

/** A toast that shows for one second of the deck clock after its tap. */
function toast() {
  const shownAt = state<Date | undefined, { show: (_: Date | undefined, message: { readonly now: Date }) => Date }>({
    initial: undefined,
    on: { show: (_, message) => message.now },
    expires: (at) => (at === undefined ? undefined : new Date(at.getTime() + 1000)),
  });
  return key({ read: (view) => view.state(shownAt), show: (at) => label(at === undefined ? "quiet" : "toast"), tap: shownAt.show() });
}

/** A level a dial turns, presses to reset, and whose slice a touch names. */
function level() {
  const value = state({ initial: 5, on: { by: (level: number, message: { readonly payload: number }) => level + message.payload, reset: () => 5 } });
  return dial({
    read: (view) => view.state(value),
    show: (it) => label(`level ${String(it)}`),
    turn: (ticks) => value.by(ticks),
    press: value.reset(),
    hold: nudge(),
    tap: complete("touched"),
  });
}

/** A strip layer that draws only while a message was shown, and whose tap nudges. */
function banner() {
  const shown = state({ initial: false, on: { show: () => true, hide: () => false } });
  return {
    layer: stripLayer({ read: (view) => view.state(shown), show: (it) => (it ? label("banner") : null), tap: nudge() }),
    show: key({ show: () => label("show"), tap: shown.show() }),
  };
}

/** The deck every test starts: the overdue count and a counter on the first page, a toast and the page key, a dial and the strip. */
function deck() {
  const strip = banner();
  return defineDeck({
    device: STREAM_DECK_PLUS_XL,
    pages: [page("first", [at(0, 0, overdue), at(0, 1, counter()), at(0, 2, goSecond), at(0, 3, toast()), at(0, 4, lastPing), at(0, 5, strip.show)]), page("second", [at(1, 1, counter())])],
    dials: { 2: level() },
    strip: strip.layer,
  });
}

describe("starting the test deck", () => {
  it("shows the result of ten successive served reads on return", async () => {
    const sources = Array.from({ length: 10 }, (_, i) => defineSource({ name: `chain${String(i)}`, shape: { n: "integer" }, fetch: () => Promise.resolve({ n: 1 }) }));
    const chain = key({ read: (view) => {
      for (const source of sources) if (view.data(source).value === undefined) return "loading";
      return "ready";
    }, show: label });
    const live = await startDeck(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("first", [at(0, 0, chain)])] }), { at: AT, data: sources.map((source) => serving(source, { n: 1 })) });
    expect(live.key(0, 0).texts).toEqual(["ready"]);
  });

  it("refuses data for a feed discovered after a served read", async () => {
    const later = key({ read: (view) => view.data(counts).value === undefined ? "loading" : String(view.data(pings).value?.length), show: label });
    const definition = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("first", [at(0, 0, later)])] });
    await expect(startDeck(definition, { at: AT, data: [serving(counts, { overdue: 1 }), serving(pings, [])] })).rejects.toThrow(/pings is a feed/);
  });

  it("reports the source when drawing keeps producing work", async () => {
    let sequence = 0;
    const endless = key({ read: (view) => {
      const source = defineKeptSource({ name: `endless${String(sequence++)}`, shape: { n: "integer" }, initial: { n: 0 } });
      return view.data(source).value?.n;
    }, show: (value) => label(String(value)) });
    const definition = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("first", [at(0, 0, endless)])] });
    await expect(startDeck(definition, { at: AT })).rejects.toThrow(/settle.*endless/i);
  });

  it("starts at a local time, ISO without a zone, and refuses any other", async () => {
    const live = await startDeck(deck(), { at: AT });
    expect(live.page).toBe("first");
    await expect(startDeck(deck(), { at: "2026-11-02T10:40Z" })).rejects.toThrow(RangeError);
    await expect(startDeck(deck(), { at: "yesterday" })).rejects.toThrow(RangeError);
  });

  it("serves the data each source is given from the start; a polled source nothing served reads undefined, a feed reads no events", async () => {
    const served = await startDeck(deck(), { at: AT, data: [serving(counts, { overdue: 3 })] });
    expect(served.key(0, 0).texts).toEqual(["3"]);
    const bare = await startDeck(deck(), { at: AT });
    expect(bare.key(0, 0).texts).toEqual(["…"]);
    expect(bare.key(0, 4).texts).toEqual(["0 pings"]);
  });

  it("reads data outside a source's shape as a failed fetch: stale, keeping the last data", async () => {
    const live = await startDeck(deck(), { at: AT, data: [serving(counts, { overdue: 2 })] });
    await live.serve(counts, { overdue: "many" as unknown as number });
    await live.advance(30_000);
    expect(live.key(0, 0).texts).toEqual(["2 stale"]);
  });

  it("rejects a feed given data to serve, since a feed's data is the events emitted to it", async () => {
    await expect(startDeck(deck(), { at: AT, data: [serving(pings, [])] })).rejects.toThrow(TypeError);
  });
});

describe("a key", () => {
  it("shows its tree and the text in it, read when asked", async () => {
    const live = await startDeck(deck(), { at: AT });
    const counterKey = live.key(0, 1);
    expect(counterKey.shows).toEqual(label("0"));
    await counterKey.tap();
    expect(counterKey.shows).toEqual(label("1"));
    expect(counterKey.texts).toEqual(["1"]);
  });

  it("tap fires the tap, hold fires the hold, and both are recorded without running", async () => {
    const live = await startDeck(deck(), { at: AT, data: [serving(counts, { overdue: 2 })] });
    await live.key(0, 0).tap();
    await live.key(0, 0).hold();
    expect(live.fired).toEqual([{ action: "complete", payload: "task-1" }, { action: "nudge" }]);
    expect(completed).toEqual([]);
  });

  it("hold passes the hold threshold on the deck clock", async () => {
    const live = await startDeck(deck(), { at: AT });
    await live.key(0, 3).tap();
    expect(live.key(0, 3).texts).toEqual(["toast"]);
    await live.advance(HOLD_MS);
    expect(live.key(0, 3).texts).toEqual(["toast"]);
  });
});

describe("a run and its expected change", () => {
  it("lays the expected change over the data while the run is open", async () => {
    const live = await startDeck(deck(), { at: AT, data: [serving(counts, { overdue: 2 })] });
    await live.key(0, 0).tap();
    expect(live.key(0, 0).texts).toEqual(["1 expected"]);
  });

  it("serve settles the run as worked, and the deck shows what the source reports at its next fetch", async () => {
    const live = await startDeck(deck(), { at: AT, data: [serving(counts, { overdue: 2 })] });
    await live.key(0, 0).tap();
    await live.serve(counts, { overdue: 1 });
    // The deck has not fetched since the run worked, so the expected change still lies over the data.
    expect(live.key(0, 0).texts).toEqual(["1 expected"]);
    expect(live.fired).toEqual([{ action: "complete", payload: "task-1" }]);
    // The source's cadence is the default, 30 s.
    await live.advance(30_000);
    expect(live.key(0, 0).texts).toEqual(["1"]);
  });

  it("serve answers at once a fetch still open: one of a source nothing served yet", async () => {
    const live = await startDeck(deck(), { at: AT });
    expect(live.key(0, 0).texts).toEqual(["…"]);
    await live.serve(counts, { overdue: 4 });
    expect(live.key(0, 0).texts).toEqual(["4"]);
  });

  it("failRun drops the expected change, and rejects when no run of the action is open", async () => {
    const live = await startDeck(deck(), { at: AT, data: [serving(counts, { overdue: 2 })] });
    await live.key(0, 0).tap();
    await live.failRun(complete, "the app refused");
    expect(live.key(0, 0).texts).toEqual(["2"]);
    await expect(live.failRun(complete, "again")).rejects.toThrow(/complete/);
  });

  it("workRun works a run that expects no change, and its follow-on is performed", async () => {
    const live = await startDeck(deck(), { at: AT, data: [serving(counts, { overdue: 2 })] });
    await live.perform(nudge().whenWorked(complete("task-2")));
    expect(live.fired).toEqual([{ action: "nudge" }]);
    await live.workRun(nudge);
    expect(live.fired).toEqual([{ action: "nudge" }, { action: "complete", payload: "task-2" }]);
  });

  it("workRun resolves once what the follow-on set off has settled: a key the follow-on's message turns to a source the deck had not fetched shows what is served", async () => {
    // Bug: workRun settled before the run's outcome reached the deck, so a source the follow-on brought into view was fetched only after workRun resolved, and the key still showed "…".
    const tally = defineSource({ name: "tally", shape: { n: "integer" }, fetch: () => Promise.resolve({ n: 0 }) });
    const shown = state({ initial: false, on: { show: () => true } });
    const tallyKey = key({
      read: (view) => (view.state(shown) ? view.data(tally).value?.n : "hidden"),
      show: (n) => label(n === undefined ? "…" : String(n)),
    });
    const live = await startDeck(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("first", [at(0, 0, tallyKey)])] }), { at: AT, data: [serving(tally, { n: 7 })] });
    await live.perform(nudge().whenWorked(shown.show()));
    expect(live.key(0, 0).texts).toEqual(["hidden"]);
    await live.workRun(nudge);
    expect(live.key(0, 0).texts).toEqual(["7"]);
  });

  it("workRun resolves when the deck refuses the follow-on, and logs it as the follow-on's", async () => {
    const { strict } = defineActions({ strict: action(() => undefined, { expect: () => { throw new Error("expect refused"); } }) });
    const live = await startDeck(deck(), { at: AT, data: [serving(counts, { overdue: 2 })] });
    await live.perform(nudge().whenWorked(strict()));
    await expect(live.workRun(nudge)).resolves.toBeUndefined();
    expect(live.fired).toEqual([{ action: "nudge" }]);
    expect(live.logged).toEqual(["the follow-on of nudge: expect refused"]);
  });

  it("workRun resolves when a message of the follow-on has a handler that throws, and logs it as the follow-on's", async () => {
    const broken = state({ initial: 0, on: { bump: (): number => { throw new Error("the handler broke"); } } });
    const live = await startDeck(deck(), { at: AT, data: [serving(counts, { overdue: 2 })] });
    await live.perform(nudge().whenWorked(broken.bump()));
    await expect(live.workRun(nudge)).resolves.toBeUndefined();
    expect(live.logged).toEqual(["the follow-on of nudge: the handler broke"]);
  });

  it("workRun leaves the expected change laid over the data until the source's next fetch", async () => {
    const live = await startDeck(deck(), { at: AT, data: [serving(counts, { overdue: 2 })] });
    await live.key(0, 0).tap();
    await live.workRun(complete);
    expect(live.key(0, 0).texts).toEqual(["1 expected"]);
    // The source's cadence is the default, 30 s; the world still serves 2.
    await live.advance(30_000);
    expect(live.key(0, 0).texts).toEqual(["2"]);
  });

  it("workRun rejects when no run of the action is open: none started, or the one there was has worked", async () => {
    const live = await startDeck(deck(), { at: AT, data: [serving(counts, { overdue: 2 })] });
    await expect(live.workRun(nudge)).rejects.toThrow("No run of nudge is open to work.");
    await live.key(0, 0).hold();
    await live.workRun(nudge);
    await expect(live.workRun(nudge)).rejects.toThrow("No run of nudge is open to work.");
  });

  it("workRun works the oldest open run of the action first", async () => {
    const live = await startDeck(deck(), { at: AT, data: [serving(counts, { overdue: 2 })] });
    await live.perform(nudge().whenWorked(complete("first")));
    await live.perform(nudge().whenWorked(complete("second")));
    await live.workRun(nudge);
    expect(live.fired).toEqual([{ action: "nudge" }, { action: "nudge" }, { action: "complete", payload: "first" }]);
    await live.workRun(nudge);
    expect(live.fired.at(-1)).toEqual({ action: "complete", payload: "second" });
  });

  it("workRun skips a run the deck aborted, working the run that superseded it", async () => {
    const live = await startDeck(deck(), { at: AT, data: [serving(counts, { overdue: 2 })] });
    await live.perform(restart().whenWorked(complete("superseded")));
    await live.perform(restart().whenWorked(complete("latest")));
    await live.workRun(restart);
    expect(live.fired).toEqual([{ action: "restart" }, { action: "restart" }, { action: "complete", payload: "latest" }]);
    await expect(live.workRun(restart)).rejects.toThrow("No run of restart is open to work.");
  });

  it("failRun fails the oldest open run of the action first", async () => {
    const live = await startDeck(deck(), { at: AT, data: [serving(counts, { overdue: 2 })] });
    await live.perform(nudge().whenWorked(complete("first")));
    await live.perform(nudge().whenWorked(complete("second")));
    await live.failRun(nudge, "the app refused");
    await live.workRun(nudge);
    expect(live.fired.at(-1)).toEqual({ action: "complete", payload: "second" });
    expect(live.fired.filter((each) => each.action === "complete")).toHaveLength(1);
  });

  it("failRun skips a run the deck aborted, failing the run that superseded it", async () => {
    const live = await startDeck(deck(), { at: AT, data: [serving(counts, { overdue: 2 })] });
    await live.perform(restart());
    await live.perform(restart());
    await live.failRun(restart, "the timer refused");
    expect(live.logged).toEqual(["restart failed: the timer refused"]);
    await expect(live.failRun(restart, "again")).rejects.toThrow(/restart/);
  });

  it("fail fails the source's fetches until it is served again: stale at the next fetch, keeping its data", async () => {
    const live = await startDeck(deck(), { at: AT, data: [serving(counts, { overdue: 2 })] });
    await live.fail(counts, "not running");
    expect(live.key(0, 0).texts).toEqual(["2"]);
    await live.advance(30_000);
    expect(live.key(0, 0).texts).toEqual(["2 stale"]);
    await live.advance(30_000);
    expect(live.key(0, 0).texts).toEqual(["2 stale"]);
    await live.serve(counts, { overdue: 4 });
    await live.replug();
    expect(live.key(0, 0).texts).toEqual(["4"]);
  });
});

describe("a feed", () => {
  it("emit delivers events over the connection; disconnect marks it stale until the deck connects again a second later", async () => {
    const live = await startDeck(deck(), { at: AT });
    await live.emit(pings, { n: 1 });
    await live.emit(pings, { n: 2 });
    expect(live.key(0, 4).texts).toEqual(["2 pings"]);
    await live.disconnect(pings);
    expect(live.key(0, 4).texts).toEqual(["2 pings stale"]);
    await live.emit(pings, { n: 3 });
    expect(live.key(0, 4).texts).toEqual(["2 pings stale"]);
    await live.advance(1_000);
    expect(live.key(0, 4).texts).toEqual(["3 pings"]);
  });

  /** A feed no key of the deck reads, so the test deck has not learnt it is a feed. */
  const unreadFeed = defineFeed({ name: "unreadFeed", shape: { n: "integer" }, keep: 3, connect: () => new Promise(() => undefined) });
  /** What a connected feed nothing was emitted to reads. */
  const noEvents = { value: [], stale: false, expected: false, missingSecret: undefined };

  it("does not refuse serve for a feed nothing has read yet, and the data served is never shown", async () => {
    const live = await startDeck(deck(), { at: AT });
    await live.serve(unreadFeed, [{ n: 1, at: new Date(AT), seq: 1 }]);
    expect(await live.read(unreadFeed)).toEqual(noEvents);
    await live.advance(60_000);
    expect(await live.read(unreadFeed)).toEqual(noEvents);
  });

  it("does not refuse fail for a feed nothing has read yet, and the feed is not marked stale", async () => {
    const live = await startDeck(deck(), { at: AT });
    await live.fail(unreadFeed, "the feed is down");
    expect(await live.read(unreadFeed)).toEqual(noEvents);
    await live.advance(60_000);
    expect(await live.read(unreadFeed)).toEqual(noEvents);
  });

  it("refuses to serve or fail a feed, and to emit to or disconnect a polled source, by rejecting", async () => {
    const live = await startDeck(deck(), { at: AT, data: [serving(counts, { overdue: 2 })] });
    await expect(live.serve(pings, [])).rejects.toThrow(TypeError);
    await expect(live.fail(pings, "down")).rejects.toThrow(TypeError);
    const polledAsFeed = counts as unknown as typeof pings;
    await expect(live.emit(polledAsFeed, { n: 1 })).rejects.toThrow(TypeError);
    await expect(live.disconnect(polledAsFeed)).rejects.toThrow(TypeError);
    expect(live.key(0, 0).texts).toEqual(["2"]);
  });
});

describe("the clock", () => {
  it("advance moves the deck clock, and an expiry happens on the way", async () => {
    const live = await startDeck(deck(), { at: AT });
    await live.key(0, 3).tap();
    expect(live.key(0, 3).texts).toEqual(["toast"]);
    await live.advance(999);
    expect(live.key(0, 3).texts).toEqual(["toast"]);
    await live.advance(1);
    expect(live.key(0, 3).texts).toEqual(["quiet"]);
  });
});

describe("pages", () => {
  it("a press that shows a page shows it, and flipTo follows the device", async () => {
    const live = await startDeck(deck(), { at: AT });
    await live.key(0, 2).tap();
    expect(live.page).toBe("second");
    expect(live.key(1, 1).texts).toEqual(["0"]);
    await live.flipTo("first");
    expect(live.page).toBe("first");
  });

  it("refuses to flip to a page the deck lacks, by rejecting rather than throwing", async () => {
    const live = await startDeck(deck(), { at: AT });
    let flipping: Promise<void> | undefined;
    expect(() => { flipping = live.flipTo("third"); }).not.toThrow();
    await expect(flipping).rejects.toThrow(/third/);
    expect(live.page).toBe("first");
  });
});

describe("a dial and the strip", () => {
  it("turn is clockwise positive, press and hold are told apart, and the slice shows the dial", async () => {
    const live = await startDeck(deck(), { at: AT });
    expect(live.dial(2).texts).toEqual(["level 5"]);
    await live.dial(2).turn(3);
    expect(live.dial(2).shows).toEqual(label("level 8"));
    await live.dial(2).turn(-1);
    expect(live.dial(2).texts).toEqual(["level 7"]);
    await live.dial(2).press();
    expect(live.dial(2).texts).toEqual(["level 5"]);
    await live.dial(2).hold();
    expect(live.fired).toEqual([{ action: "nudge" }]);
  });

  it("a touch reaches the dial while the strip layer draws nothing, and the layer while it draws", async () => {
    const live = await startDeck(deck(), { at: AT });
    expect(live.strip.shows).toBeNull();
    expect(live.strip.texts).toEqual([]);
    await live.dial(2).tap();
    expect(live.fired).toEqual([{ action: "complete", payload: "touched" }]);
    await live.key(0, 5).tap();
    expect(live.strip.shows).toEqual(label("banner"));
    expect(live.strip.texts).toEqual(["banner"]);
    await live.strip.tap();
    expect(live.fired).toEqual([{ action: "complete", payload: "touched" }, { action: "nudge" }]);
  });
});

describe("a replug", () => {
  it("fetches again at once, answered with what the test served last, and keeps UI state", async () => {
    const live = await startDeck(deck(), { at: AT, data: [serving(counts, { overdue: 2 })] });
    await live.key(0, 1).tap();
    await live.replug();
    expect(live.key(0, 0).texts).toEqual(["2"]);
    await live.serve(counts, { overdue: 5 });
    await live.replug();
    expect(live.key(0, 0).texts).toEqual(["5"]);
    expect(live.key(0, 1).texts).toEqual(["1"]);
  });
});

describe("what the deck logged (#132)", () => {
  it("keeps each line the deck logged, in order: a source's failure once per reason, a failed run, and a recovery", async () => {
    const live = await startDeck(deck(), { at: AT, data: [serving(counts, { overdue: 2 })] });
    expect(live.logged).toEqual([]);

    await live.serve(counts, { overdue: "many" as unknown as number });
    await live.advance(30_000);
    await live.advance(30_000);
    await live.key(0, 0).tap();
    await live.failRun(complete, "the app refused");
    await live.serve(counts, { overdue: 1 });
    await live.advance(30_000);

    expect(live.logged).toHaveLength(3);
    expect(live.logged[0]).toMatch(/^counts: fetched data outside its shape: .*overdue/);
    expect(live.logged.slice(1)).toEqual(["complete failed: the app refused", "counts: recovered"]);
  });
});

describe("a missing secret (#122)", () => {
  /** Tasks fetched with an API key. */
  const keyed = defineSource({ name: "keyed", secrets: ["tasksApiKey"], shape: { overdue: "integer" }, fetch: () => Promise.resolve({ overdue: 0 }) });
  /** Pushes received with a token. */
  const tokened = defineFeed({ name: "tokened", secrets: ["pushToken"], shape: { n: "integer" }, keep: 3, connect: () => new Promise(() => undefined) });
  const { call } = defineActions({ secrets: ["tasksApiKey"] }, { call: action(() => undefined) });

  /** How a key shows a reading: the secret it is missing, or the data. */
  const shown = (reading: Reading<unknown>): string => (reading.missingSecret === undefined ? (reading.stale ? "stale" : "fresh") : `store ${reading.missingSecret.name}`);
  const keyedDeck = () =>
    defineDeck({
      device: STREAM_DECK_PLUS_XL,
      pages: [
        page("first", [
          at(0, 0, key({ read: (view) => view.data(keyed), show: (reading) => label(shown(reading)), tap: call() })),
          at(0, 1, key({ read: (view) => view.data(tokened), show: (reading) => label(shown(reading)) })),
          at(0, 2, key({ read: (view) => view.data(counts), show: (reading) => label(shown(reading)) })),
        ]),
      ],
    });

  it("fails what declares a missing secret, whatever it was served, and puts the secret on its reading", async () => {
    const live = await startDeck(keyedDeck(), { at: AT, data: [serving(keyed, { overdue: 2 }), serving(counts, { overdue: 1 })], missingSecrets: ["tasksApiKey", "pushToken"] });

    expect(live.key(0, 0).texts).toEqual(["store tasksApiKey"]);
    expect(live.key(0, 1).texts).toEqual(["store pushToken"]);
    expect(live.key(0, 2).texts).toEqual(["fresh"]);
    expect(live.logged).toContain('keyed: keyed needs the secret "tasksApiKey", which is not stored. The test deck was started with it in missingSecrets.');
  });

  it("never delivers the data a source with a missing secret was served: its reading has no value and is stale", async () => {
    const readings: Reading<unknown>[] = [];
    const reads = defineDeck({
      device: STREAM_DECK_PLUS_XL,
      pages: [page("first", [at(0, 0, key({ read: (view) => view.data(keyed), show: (reading) => { readings.push(reading); return label("x"); } }))])],
    });
    const live = await startDeck(reads, { at: AT, data: [serving(keyed, { overdue: 2 })], missingSecrets: ["tasksApiKey"] });
    expect(live.key(0, 0).texts).toEqual(["x"]); // drawing the key is what reads the source

    expect(readings.every((reading) => reading.value === undefined)).toBe(true);
    expect(readings.at(-1)?.stale).toBe(true);
  });

  it("fires a run whose group declares a missing secret, and fails it at once", async () => {
    const live = await startDeck(keyedDeck(), { at: AT, missingSecrets: ["tasksApiKey"] });
    await live.key(0, 0).tap();

    expect(live.fired).toEqual([{ action: "call" }]);
    expect(live.logged).toContain('call failed: call needs the secret "tasksApiKey", which is not stored. The test deck was started with it in missingSecrets.');
    await expect(live.failRun(call, "again")).rejects.toThrow(/call/);
  });

  it("counts every secret as stored when none is named missing", async () => {
    const live = await startDeck(keyedDeck(), { at: AT, data: [serving(keyed, { overdue: 2 })] });
    expect(live.key(0, 0).texts).toEqual(["fresh"]);
    expect(live.key(0, 1).texts).toEqual(["fresh"]);
  });
});

describe("logged, read as a copy", () => {
  it("gives each read its own list, so a test holding one does not see it change", async () => {
    const live = await startDeck(deck(), { at: AT, data: [serving(counts, { overdue: 2 })] });
    const before = live.logged;
    await live.fail(counts, "not running");
    await live.advance(30_000);
    expect(before).toEqual([]);
    expect(live.logged).toEqual(["counts: not running"]);
  });
});

describe("several missing secrets", () => {
  it("names the first a source declares, whatever order missingSecrets lists them in", async () => {
    const twoKeys = defineSource({ name: "twoKeys", secrets: ["accountId", "apiKey"], shape: { n: "integer" }, fetch: () => Promise.resolve({ n: 0 }) });
    const shows = key({ read: (view) => view.data(twoKeys), show: (reading) => label(reading.missingSecret?.name ?? "none") });
    const live = await startDeck(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, shows)])] }), { at: AT, missingSecrets: ["apiKey", "accountId"] });
    expect(live.key(0, 0).texts).toEqual(["accountId"]);
  });
});

describe("reading a source and performing effects without a key", () => {
  /** A source no key of the deck reads: the curator's own. */
  const unread = defineSource({ name: "unread", shape: { n: "integer" }, fetch: () => Promise.resolve({ n: 0 }) });
  /** An action no key of the deck fires. */
  const { unpressed } = defineActions({ unpressed: action((id: string) => { completed.push(id); }, { expect: () => counts.patch((data) => ({ overdue: data.overdue + 1 })) }) });

  it("reads back what a source was served, one no key of the page reads", async () => {
    const live = await startDeck(deck(), { at: AT, data: [serving(unread, { n: 4 })] });
    expect(await live.read(unread)).toEqual({ value: { n: 4 }, stale: false, expected: false, missingSecret: undefined });
  });

  it("reads a source nothing served as undefined, not stale", async () => {
    const live = await startDeck(deck(), { at: AT });
    expect(await live.read(unread)).toEqual({ value: undefined, stale: false, expected: false, missingSecret: undefined });
  });

  it("reads what serve gave after the start", async () => {
    const live = await startDeck(deck(), { at: AT });
    await live.serve(unread, { n: 9 });
    await live.advance(30_000);
    expect((await live.read(unread)).value).toEqual({ n: 9 });
  });

  it("reads stale, keeping the data, after fail and a cadence", async () => {
    const live = await startDeck(deck(), { at: AT, data: [serving(unread, { n: 4 })] });
    await live.read(unread);
    await live.fail(unread, "down");
    await live.advance(30_000);
    expect(await live.read(unread)).toMatchObject({ value: { n: 4 }, stale: true });
  });

  it("reads the same as the key that reads the source", async () => {
    const live = await startDeck(deck(), { at: AT, data: [serving(counts, { overdue: 3 })] });
    expect((await live.read(counts)).value).toEqual({ overdue: 3 });
    expect(live.key(0, 0).texts).toEqual(["3"]);
  });

  it("reads the secret a source lacks", async () => {
    const keyed = defineSource({ name: "keyed-unread", secrets: ["tasksApiKey"], shape: { n: "integer" }, fetch: () => Promise.resolve({ n: 0 }) });
    const live = await startDeck(deck(), { at: AT, data: [serving(keyed, { n: 1 })], missingSecrets: ["tasksApiKey"] });
    const reading = await live.read(keyed);
    expect(reading.value).toBeUndefined();
    expect(reading.stale).toBe(true);
    expect(reading.missingSecret?.name).toBe("tasksApiKey");
  });

  it("reads a feed's kept events", async () => {
    const live = await startDeck(deck(), { at: AT });
    await live.emit(pings, { n: 1 });
    expect((await live.read(pings)).value?.map((event) => event.n)).toEqual([1]);
  });

  it("performs effects with no key, recorded in fired as a press records them", async () => {
    const live = await startDeck(deck(), { at: AT });
    await live.perform([unpressed("a"), nudge()]);
    expect(live.fired).toEqual([{ action: "unpressed", payload: "a" }, { action: "nudge" }]);
    expect(completed).not.toContain("a");
  });

  it("lays the performed action's expected change over the data until the source reports again", async () => {
    const live = await startDeck(deck(), { at: AT, data: [serving(counts, { overdue: 3 })] });
    await live.perform(unpressed("a"));
    expect(await live.read(counts)).toMatchObject({ value: { overdue: 4 }, expected: true });
    await live.serve(counts, { overdue: 4 });
    await live.advance(30_000);
    expect(await live.read(counts)).toMatchObject({ value: { overdue: 4 }, expected: false });
  });

  it("lets failRun fail a performed run, dropping its expected change", async () => {
    const live = await startDeck(deck(), { at: AT, data: [serving(counts, { overdue: 3 })] });
    await live.perform(unpressed("a"));
    await live.failRun(unpressed, "refused");
    expect((await live.read(counts)).expected).toBe(false);
    expect(live.logged).toContain("unpressed failed: refused");
  });

  it("performs the effects of a press the same as the press does", async () => {
    const pressed = await startDeck(deck(), { at: AT, data: [serving(counts, { overdue: 3 })] });
    await pressed.key(0, 0).tap();
    const performed = await startDeck(deck(), { at: AT, data: [serving(counts, { overdue: 3 })] });
    await performed.perform(complete("task-1"));
    expect(performed.fired).toEqual(pressed.fired);
    expect(await performed.read(counts)).toEqual(await pressed.read(counts));
  });

  it("shows a page, as a press does", async () => {
    const live = await startDeck(deck(), { at: AT });
    await live.perform(showPage("second"));
    expect(live.page).toBe("second");
  });

  it("rejects a page the deck lacks, and a different action with a name the deck already fires, performing none", async () => {
    const live = await startDeck(deck(), { at: AT });
    await expect(live.perform(showPage("nowhere"))).rejects.toThrow('shows the page "nowhere", but no page has that name');
    const impostor = defineActions({ complete: action<string>(() => undefined) }).complete;
    await live.key(0, 0).tap();
    await expect(live.perform([nudge(), impostor("x")])).rejects.toThrow("different action with that name");
    expect(live.fired).toEqual([{ action: "complete", payload: "task-1" }]);
  });

  // Bug (#257): an unknown page was refused when its effect's turn came, after the effects before it had run.
  it("rejects an action then a page the deck lacks with nothing in fired", async () => {
    const live = await startDeck(deck(), { at: AT });
    await expect(live.perform([nudge(), showPage("nowhere")])).rejects.toThrow("The mount's perform shows the page");
    expect(live.fired).toEqual([]);
    expect(live.page).toBe("first");
  });

  it("connects and reads a feed no key reads", async () => {
    const quiet = defineFeed({ name: "quiet", shape: { n: "integer" }, keep: 3, connect: () => new Promise(() => undefined) });
    const live = await startDeck(deck(), { at: AT });
    expect((await live.read(quiet)).value).toEqual([]);
    await live.emit(quiet, { n: 5 });
    expect((await live.read(quiet)).value?.map((event) => event.n)).toEqual([5]);
  });

  it("rejects reading a source whose name another source of the deck has", async () => {
    const twin = defineSource({ name: "unread", shape: { n: "integer" }, fetch: () => Promise.resolve({ n: 1 }) });
    const live = await startDeck(deck(), { at: AT });
    await live.read(unread);
    await expect(live.read(twin)).rejects.toThrow('Two sources or feeds are named "unread"');
  });

  it("settles a perform: a message makes a key start reading a served source, and the key shows its data", async () => {
    const start = state({ initial: false, on: { go: () => true } });
    const reader = key({ read: (view) => (view.state(start) ? view.data(unread) : undefined), show: (reading) => label(reading?.value === undefined ? "idle" : String(reading.value.n)) });
    const live = await startDeck(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("first", [at(0, 0, reader)])] }), { at: AT, data: [serving(unread, { n: 4 })] });
    expect(live.key(0, 0).texts).toEqual(["idle"]);
    await live.perform(start.go());
    expect(live.key(0, 0).texts).toEqual(["4"]);
  });

  it("performs a message, changing UI state a key shows", async () => {
    const taps = state({ initial: 0, on: { add: (n: number) => n + 1 } });
    const shown = key({ read: (view) => view.state(taps), show: (n) => label(String(n)) });
    const live = await startDeck(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("first", [at(0, 0, shown)])] }), { at: AT });
    expect(live.key(0, 0).texts).toEqual(["0"]);
    await live.perform(taps.add());
    expect(live.key(0, 0).texts).toEqual(["1"]);
  });
});

describe("a release reads what the control showed at down", () => {
  /** A mic: whether it is live. */
  const mic = defineSource({ name: "mic", shape: { live: "boolean" }, fetch: () => Promise.resolve({ live: false }) });
  const { goLive, heard } = defineActions({
    /** Makes the mic live, and expects it live until the mic reports again. */
    goLive: action(() => undefined, { expect: () => mic.patch(() => ({ live: true })) }),
    /** Records what a press was handed, as its payload. */
    heard: action<string>(() => undefined),
  });

  /** A reading of the mic as a word. */
  const micWord = (reading: Reading<{ readonly live: boolean }>): string => (reading.value === undefined ? "unknown" : reading.value.live ? "live" : "muted");

  /** A key whose down makes the mic live, changing the data its own read takes; its tap, hold and up record what they were handed. */
  const talk = key({
    read: (view) => view.data(mic),
    show: (reading) => label(micWord(reading)),
    down: (reading) => (reading.value?.live === true ? [] : goLive()),
    tap: (reading) => heard(`tap ${micWord(reading)}`),
    hold: (reading) => heard(`hold ${micWord(reading)}`),
    up: (reading) => heard(`up ${micWord(reading)}`),
  });

  const talkDeck = () => defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("first", [at(0, 0, talk)])] });

  it("gives tap and up the reading from down, though the down's own action changed the data", async () => {
    const live = await startDeck(talkDeck(), { at: AT, data: [serving(mic, { live: false })] });
    await live.key(0, 0).tap();
    expect(live.key(0, 0).texts).toEqual(["live"]);
    expect(live.fired).toEqual([{ action: "goLive" }, { action: "heard", payload: "tap muted" }, { action: "heard", payload: "up muted" }]);
  });

  it("gives hold and up the reading from down, though the down's own action changed the data", async () => {
    const live = await startDeck(talkDeck(), { at: AT, data: [serving(mic, { live: false })] });
    await live.key(0, 0).hold();
    expect(live.fired).toEqual([{ action: "goLive" }, { action: "heard", payload: "hold muted" }, { action: "heard", payload: "up muted" }]);
  });

  it("gives a key whose down changed nothing what it read, as before", async () => {
    const live = await startDeck(talkDeck(), { at: AT, data: [serving(mic, { live: true })] });
    await live.key(0, 0).tap();
    await live.key(0, 0).hold();
    expect(live.fired).toEqual([
      { action: "heard", payload: "tap live" },
      { action: "heard", payload: "up live" },
      { action: "heard", payload: "hold live" },
      { action: "heard", payload: "up live" },
    ]);
  });

  it("gives a key with no down what it read, when its data did not change between down and up", async () => {
    const plain = key({ read: (view) => view.data(mic), show: (reading) => label(micWord(reading)), tap: (reading) => heard(`tap ${micWord(reading)}`), hold: (reading) => heard(`hold ${micWord(reading)}`) });
    const live = await startDeck(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("first", [at(0, 0, plain)])] }), { at: AT, data: [serving(mic, { live: true })] });
    await live.key(0, 0).tap();
    await live.key(0, 0).hold();
    expect(live.fired).toEqual([{ action: "heard", payload: "tap live" }, { action: "heard", payload: "hold live" }]);
  });

  it("gives a dial's press the reading from down, and its hold the reading from down though what it reads expired during the hold", async () => {
    /** Armed for a tenth of a second after the key's tap: shorter than a hold. */
    const armed = state<Date | undefined, { arm: (_: Date | undefined, message: { readonly now: Date }) => Date }>({
      initial: undefined,
      on: { arm: (_, message) => message.now },
      expires: (at) => (at === undefined ? undefined : new Date(at.getTime() + 100)),
    });
    const arm = key({ show: () => label("arm"), tap: armed.arm() });
    const fire = dial({
      read: (view) => (view.state(armed) === undefined ? "safe" : "armed"),
      show: (it) => label(it),
      press: (it) => heard(`press ${it}`),
      hold: (it) => heard(`hold ${it}`),
    });
    const live = await startDeck(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("first", [at(0, 0, arm)])], dials: { 1: fire } }), { at: AT });
    await live.key(0, 0).tap();
    await live.dial(1).press();
    await live.dial(1).hold();
    expect(live.dial(1).texts).toEqual(["safe"]);
    await live.key(0, 0).tap();
    await live.dial(1).hold();
    expect(live.fired).toEqual([
      { action: "heard", payload: "press armed" },
      { action: "heard", payload: "hold armed" },
      { action: "heard", payload: "hold armed" },
    ]);
  });
});

describe("moving to a source's next fetch", () => {
  /**
   * The deck's cadence for a source that names none, 30 s, as
   * `SourceSpec.cadenceMs` documents. Only the tests that pin where the
   * clock stops use it; the proving tests never name a cadence.
   */
  const DEFAULT_CADENCE_MS = 30_000;

  /** A source that names its own cadence, shorter than the default: lit while the lamp is on. */
  const lamp = defineSource({ name: "lamp", cadenceMs: 5_000, shape: { on: "boolean" }, fetch: () => Promise.resolve({ on: false }) });
  /** A source that names a cadence longer than the default. */
  const backlog = defineSource({ name: "backlog", cadenceMs: 120_000, shape: { n: "integer" }, fetch: () => Promise.resolve({ n: 0 }) });
  /**
   * A source fetched one millisecond after a default-cadence source
   * answered at the same moment: it is fetched only if the clock moves
   * past that source's next fetch, so it shows where the clock stopped.
   */
  const justAfter = defineSource({ name: "justAfter", cadenceMs: DEFAULT_CADENCE_MS + 1, shape: { n: "integer" }, fetch: () => Promise.resolve({ n: 0 }) });
  /** A source fetched every quarter second, sooner than a dropped feed connects again. */
  const blink = defineSource({ name: "blink", cadenceMs: 250, shape: { n: "integer" }, fetch: () => Promise.resolve({ n: 0 }) });

  /** A source's count on a key, "…" before it first answers. */
  const countKey = (source: typeof backlog) => key({ read: (view) => view.data(source), show: ({ value }) => label(value === undefined ? "…" : String(value.n)) });
  /** The lamp's state on a key. */
  const lampKey = key({ read: (view) => view.data(lamp), show: ({ value, stale }) => label(`${value === undefined ? "…" : value.on ? "on" : "off"}${stale ? " stale" : ""}`) });

  /** The overdue count, the lamp, the backlog and the source fetched just after the default cadence, side by side: four sources on four schedules. */
  const fourSources = () =>
    defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("first", [at(0, 0, overdue), at(0, 1, lampKey), at(0, 2, countKey(backlog)), at(0, 3, countKey(justAfter))])] });

  const start = () =>
    startDeck(fourSources(), { at: AT, data: [serving(counts, { overdue: 2 }), serving(lamp, { on: false }), serving(backlog, { n: 7 }), serving(justAfter, { n: 1 })] });

  /** What a call rejected with, so a test can check its class and its whole message. */
  const rejectionOf = async (promise: Promise<unknown>): Promise<unknown> => promise.then(() => undefined, (error: unknown) => error);

  it("shows what a source with the default cadence was served, at its next fetch and not before", async () => {
    const live = await start();
    await live.serve(counts, { overdue: 5 });
    expect(live.key(0, 0).texts).toEqual(["2"]);

    await live.advanceToNextFetch(counts);
    expect(live.key(0, 0).texts).toEqual(["5"]);
  });

  it("shows what a source with its own cadence was served, at its own next fetch, before the others' fetches", async () => {
    const live = await start();
    await live.serve(lamp, { on: true });
    await live.serve(counts, { overdue: 5 });
    await live.serve(backlog, { n: 8 });

    await live.advanceToNextFetch(lamp);
    expect(live.key(0, 1).texts).toEqual(["on"]);
    // Neither of the other sources has been fetched again yet: the lamp's fetch comes first.
    expect(live.key(0, 0).texts).toEqual(["2"]);
    expect(live.key(0, 2).texts).toEqual(["7"]);
  });

  it("stops the clock exactly at the fetch: a fetch due one millisecond later has not happened", async () => {
    const live = await start();
    await live.serve(counts, { overdue: 5 });
    await live.serve(justAfter, { n: 2 });

    await live.advanceToNextFetch(counts);
    expect(live.key(0, 0).texts).toEqual(["5"]);
    expect(live.key(0, 3).texts).toEqual(["1"]);

    await live.advance(1);
    expect(live.key(0, 3).texts).toEqual(["2"]);
  });

  it("reaches the scheduled fetch after the clock already moved part of the way, not a cadence from now", async () => {
    const live = await start();
    // A hold moves the clock HOLD_MS past the moment every source answered.
    await live.key(0, 0).hold();
    await live.serve(counts, { overdue: 5 });
    await live.serve(justAfter, { n: 2 });

    await live.advanceToNextFetch(counts);
    expect(live.key(0, 0).texts).toEqual(["5"]);
    // A cadence from now would have passed the fetch due one millisecond after the scheduled one.
    expect(live.key(0, 3).texts).toEqual(["1"]);
  });

  it("stops at the fetch, so a source with a longer cadence than others leaves them fetched on the way", async () => {
    const live = await start();
    await live.serve(counts, { overdue: 5 });
    await live.serve(backlog, { n: 8 });

    await live.advanceToNextFetch(backlog);
    expect(live.key(0, 2).texts).toEqual(["8"]);
    expect(live.key(0, 0).texts).toEqual(["5"]);
  });

  it("reaches each next fetch in turn", async () => {
    const live = await start();
    await live.serve(counts, { overdue: 5 });
    await live.advanceToNextFetch(counts);
    await live.serve(counts, { overdue: 6 });
    expect(live.key(0, 0).texts).toEqual(["5"]);

    await live.advanceToNextFetch(counts);
    expect(live.key(0, 0).texts).toEqual(["6"]);
  });

  it("shows a failure at the next fetch: stale, keeping the data", async () => {
    const live = await start();
    await live.fail(lamp, "the lamp is unplugged");

    await live.advanceToNextFetch(lamp);
    expect(live.key(0, 1).texts).toEqual(["off stale"]);
    expect(live.logged).toEqual(["lamp: the lamp is unplugged"]);
  });

  it("does not do what a replug does: no other source is fetched, no dropped feed connects again, and UI state stays", async () => {
    const live = await startDeck(
      defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("first", [at(0, 0, countKey(blink)), at(0, 1, countKey(backlog)), at(0, 2, lastPing), at(0, 3, counter())])] }),
      { at: AT, data: [serving(blink, { n: 1 }), serving(backlog, { n: 7 })] },
    );
    await live.key(0, 3).tap();
    await live.disconnect(pings);
    expect(live.key(0, 2).texts).toEqual(["0 pings stale"]);
    await live.serve(blink, { n: 2 });
    await live.serve(backlog, { n: 8 });

    await live.advanceToNextFetch(blink);
    expect(live.key(0, 0).texts).toEqual(["2"]);
    expect(live.key(0, 1).texts).toEqual(["7"]);
    expect(live.key(0, 2).texts).toEqual(["0 pings stale"]);
    expect(live.key(0, 3).texts).toEqual(["1"]);
  });

  it("rejects, with an Error, a source whose fetch is still open because nothing served it", async () => {
    const live = await startDeck(fourSources(), { at: AT, data: [serving(lamp, { on: false }), serving(backlog, { n: 7 }), serving(justAfter, { n: 1 })] });
    expect(live.key(0, 0).texts).toEqual(["…"]);

    const error = await rejectionOf(live.advanceToNextFetch(counts));
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(TypeError);
    expect((error as Error).message).toBe("counts has no fetch scheduled: its fetch is still open, since nothing served it. Serve it, and the open fetch answers at once.");
  });

  /** What the test deck says of a source or feed nothing in the deck has read. */
  const unreadMessage = (name: string) =>
    `${name} has no fetch scheduled: nothing in the deck has read it yet. A polled source is fetched once a key or read reads it; a feed is connected instead, and has no fetch to move to.`;

  it("rejects, with an Error, a polled source nothing in the deck has read; once read, its fetch can be reached", async () => {
    const live = await start();
    const unread = defineSource({ name: "unread", shape: { n: "integer" }, fetch: () => Promise.resolve({ n: 0 }) });

    const error = await rejectionOf(live.advanceToNextFetch(unread));
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(TypeError);
    expect((error as Error).message).toBe(unreadMessage("unread"));

    await live.serve(unread, { n: 1 });
    await live.read(unread);
    await live.serve(unread, { n: 2 });
    await live.advanceToNextFetch(unread);
    expect((await live.read(unread)).value).toEqual({ n: 2 });
  });

  it("rejects a feed nothing has read with the same Error, and with a TypeError once the deck has connected it", async () => {
    const live = await start();
    const unreadFeed = defineFeed({ name: "unreadFeed", shape: { n: "integer" }, keep: 1, connect: () => new Promise(() => undefined) });

    const before = await rejectionOf(live.advanceToNextFetch(unreadFeed));
    expect(before).toBeInstanceOf(Error);
    expect(before).not.toBeInstanceOf(TypeError);
    expect((before as Error).message).toBe(unreadMessage("unreadFeed"));

    await live.read(unreadFeed);
    const after = await rejectionOf(live.advanceToNextFetch(unreadFeed));
    expect(after).toBeInstanceOf(TypeError);
    expect((after as Error).message).toBe("unreadFeed is a feed, so it is connected rather than fetched; emit its events, or disconnect it.");
  });
});


it("runs a 15-key deck on the test surface", async () => {
  const deck = defineDeck({ device: STREAM_DECK, pages: [page("home", [at(2, 4, counter())])] });
  const live = await startDeck(deck, { at: AT });
  expect(live.key(2, 4).texts).toEqual(["0"]);
  await live.key(2, 4).tap();
  expect(live.key(2, 4).texts).toEqual(["1"]);
});
