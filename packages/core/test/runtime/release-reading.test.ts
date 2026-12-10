/**
 * A release decides from what the control showed when it went down. A key's
 * `tap`, `hold`, `up` and `end`, and a dial's `press`, `hold` and `end`, are given what
 * `read` returned at the down, not a read at the release: that is the
 * picture the user pressed. Whatever changes the data between the down and
 * the release (the key's own `down`, a fetch that lands, a message), the
 * release still gets the down's reading. The view a press is handed is the
 * view at the release.
 *
 * A release belongs to its accepted down on the same page and placement.
 * A page change or a container hiding a held key ends that press early.
 * An up whose down found nothing or already ended performs nothing.
 *
 * The runtime's own side of this, on a recording world: here a fetch lands
 * between a down and its release, which the test deck cannot arrange. The
 * test deck's side (a key whose `down` changes its own data) is in the
 * testing package.
 *
 * @see ../../src/controls.ts (`KeySpec`, `DialSpec`)
 */
import { describe, expect, expectTypeOf, it, vi } from "vitest";

import { HOLD_MS, STREAM_DECK_PLUS_XL, action, at, container, defineActions, defineDeck, defineSource, dial, key, mountDeck, page, reaction, showPage, state, type Deck, type Key, type Message, type Reading } from "../../src/index.js";
import { MONDAY, flush, label, recordingWorld, type RecordingWorld } from "./helpers.js";

/** A polled source: one number, fetched every 30 s by default. */
const level = defineSource({ name: "level", shape: { n: "integer" }, fetch: () => Promise.resolve({ n: 0 }) });

/** Records what a press was handed, as its payload. */
const { saw } = defineActions({ saw: action<string>(() => undefined) });

/** A reading of the level as a word: its number, or `none` before the first data. */
const word = (reading: Reading<{ readonly n: number }>): string => (reading.value === undefined ? "none" : String(reading.value.n));

/** What each `saw` recorded, in order. */
const seen = (world: RecordingWorld): unknown[] => world.runs.filter((run) => run.request.action === "saw").map((run) => run.request.payload);

/** A key that reads the level, and whose tap, hold and up each record what they were handed. */
const levelKey = key({
  read: (view) => view.data(level),
  show: (reading) => label(word(reading)),
  tap: (reading) => saw(`tap ${word(reading)}`),
  hold: (reading) => saw(`hold ${word(reading)}`),
  up: (reading) => saw(`up ${word(reading)}`),
});

/** A dial that reads the level, and whose press and hold each record what they were handed. */
const levelDial = dial({
  read: (view) => view.data(level),
  show: (reading) => label(word(reading)),
  press: (reading) => saw(`press ${word(reading)}`),
  hold: (reading) => saw(`hold ${word(reading)}`),
});

const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, levelKey)])], dials: { 1: levelDial } });

/** Mount the deck on a recording world; the first fetch of the level stays open until the test answers it. */
function mount(of: Deck = deck) {
  const world = recordingWorld();
  const running = mountDeck(of, {  at: MONDAY, world: world.world });
  return { running, world };
}

/** Mount the deck and answer its first fetch with `n`. */
async function mountedAt(n: number) {
  const mounted = mount();
  mounted.world.answer(level, { n });
  await flush();
  return mounted;
}

/** Move the deck clock on by a number of milliseconds. */
const advance = (running: ReturnType<typeof mount>["running"], ms: number) => { running.advanceTo(new Date(running.clock.getTime() + ms)); };

describe("ending a press", () => {
  it.each(["key", "dial"] as const)("checks a %s's value end for unknown pages at mount", (kind) => {
    const spec = { show: () => label("control"), end: showPage("missing") };
    const pages = [page("p", kind === "key" ? [at(0, 0, key(spec))] : [])];
    const dials = kind === "dial" ? { 1: dial(spec) } : {};
    expect(() => mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages, dials }))).toThrow('shows the page "missing", but no page has that name');
  });

  it("refuses to share a key whose end can change placement-owned UI state", () => {
    const shared = key({ show: () => label("shared"), end: () => saw("end") });
    const pages = [page("p", [at(0, 0, shared)]), page("q", [at(0, 0, shared)])];
    expect(() => mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages }))).toThrow("its presses are functions, so they may change UI state");
  });

  it("ends a matched release after the normal gesture and ignores every orphan up", async () => {
    const { running, world } = await mountedAt(4);
    const control = key({ show: () => label("key"), tap: saw("tap"), up: saw("up"), end: (reason: string) => saw(`key ${reason}`) });
    const knob = dial({ show: () => label("dial"), hold: saw("hold"), end: (reason: string) => saw(`dial ${reason}`) });
    const mounted = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, control)])], dials: { 1: knob } }));
    running.keyUp(0, 0);
    running.dialUp(1);
    mounted.running.keyDown(0, 0);
    mounted.running.keyUp(0, 0);
    mounted.running.dialDown(1);
    advance(mounted.running, HOLD_MS);
    mounted.running.dialUp(1);
    mounted.running.keyUp(0, 0);
    mounted.running.dialUp(1);
    expect(seen(world)).toEqual([]);
    expect(seen(mounted.world)).toEqual(["tap", "up", "key released", "hold", "dial released"]);
  });

  it("ends both presses on a page change even when the same controls are on the next page", () => {
    const control = key({ show: () => label("key"), down: saw("live"), tap: saw("tap"), end: saw("key ended") });
    const knob = dial({ show: () => label("dial"), press: saw("press"), end: (reason: string) => saw(`dial ${reason}`) });
    const { running, world } = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, control)]), page("q", [at(0, 0, control)])], dials: { 1: knob } }));
    running.keyDown(0, 0);
    running.dialDown(1);
    running.perform(showPage("p"));
    expect(seen(world)).toEqual(["live"]);
    running.perform(showPage("q"));
    expect(seen(world)).toEqual(["live", "key ended", "dial cancelled"]);
    running.perform(showPage("p"));
    running.keyUp(0, 0);
    running.dialUp(1);
    expect(seen(world)).toEqual(["live", "key ended", "dial cancelled"]);
  });

  it.each(["closed", "another item", "another key", "empty cell"])("ends a key when its cell changes to %s, while a redraw preserves it", async (loss) => {
    const mode = state({ initial: "mic", on: { change: () => loss } });
    const mic = key({
      read: view => view.data(level), show: reading => label(word(reading)), down: saw("live"), tap: saw("tap"), up: saw("up"),
      end: (reason: string, reading: Reading<{ readonly n: number }>) => saw(`mic ${reason} ${word(reading)}`),
    });
    const other = key({ show: () => label("other"), tap: saw("other tap"), end: () => saw("other end") });
    const menu = container({
      area: { rows: 1, columns: 2 },
      shows: view => view.state(mode) === "closed" ? undefined : view.state(mode) === "another item" ? "other" : "mic",
      content: item => view => {
        // The data changes the layout calculation and the mic's drawing, without replacing the mic.
        const reading = view.data(level);
        const current = view.state(mode);
        if (current === "empty cell") return [];
        if (item === "other" || current === "another key") return [other];
        return reading.value?.n === 3 ? [mic, other] : [mic];
      },
    });
    const { running, world } = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, other), at(0, 0, menu)])] }));
    running.keyDown(0, 0);
    world.answer(level, { n: 3 });
    await flush();
    expect(running.key(0, 0).texts).toEqual(["3"]);
    expect(seen(world)).toEqual(["live"]);
    running.perform(mode.change());
    expect(seen(world)).toEqual(["live", "mic cancelled none"]);
    running.keyUp(0, 0);
    expect(seen(world)).toEqual(["live", "mic cancelled none"]);
  });

  it("ends a key at the clock beat that removes it even without drawing or release", () => {
    const start = MONDAY.getTime();
    const control = key({ show: () => label("mic"), end: (reason: string) => saw(reason) });
    const menu = container({ area: { rows: 1, columns: 1 }, shows: () => "mic", content: () => view => view.now.getTime() === start ? [control] : [] });
    const { running, world } = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, menu)])] }));
    running.keyDown(0, 0);
    const due = running.nextDue();
    expect(due).toBeDefined();
    if (due === undefined) throw new Error("A held cell reading the clock needs a wake-up.");
    running.advanceTo(due);
    expect(seen(world)).toEqual(["cancelled"]);
  });

  it("ends a key when a source report closes its container before a draw or up", async () => {
    const control = key({ show: () => label("mic"), down: saw("live"), end: saw("mute") });
    const menu = container({
      area: { rows: 1, columns: 1 },
      shows: view => view.data(level).value?.n === 0 ? undefined : "mic",
      content: () => [control],
    });
    const { running, world } = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, menu)])] }));
    running.keyDown(0, 0);
    world.answer(level, { n: 0 });
    await flush();
    expect(seen(world)).toEqual(["live", "mute"]);
  });

  it("ends the old press even when opening the replacement showing fails", () => {
    const showing = state({ initial: "mic", on: { replace: () => "replacement" } });
    const control = key({
      read: () => "original reading", show: () => label("mic"), down: saw("live"), tap: saw("tap"),
      end: (reason, reading) => saw(`${reason}: ${reading}`),
    });
    const panel = container({
      area: { rows: 1, columns: 1 },
      shows: view => view.state(showing),
      content: item => {
        if (item === "replacement") throw new Error("cannot build replacement");
        return [control];
      },
    });
    const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, panel)])] });
    const { running, world } = mount(deck);
    const report = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      running.keyDown(0, 0);
      running.perform(showing.replace());
      expect(report).toHaveBeenCalledWith(expect.stringContaining("cannot build replacement"));
      expect(seen(world)).toEqual(["live", "cancelled: original reading"]);
      running.keyUp(0, 0);
      expect(seen(world)).toEqual(["live", "cancelled: original reading"]);
    } finally {
      report.mockRestore();
    }
  });

  it("settles a press hidden by a reaction before the next reaction pass", () => {
    const requested = state({ initial: false, on: { close: () => true } });
    const visible = state({ initial: true, on: { hide: () => false } });
    const ended = state({ initial: false, on: { cancel: () => true } });
    const control = key({
      show: () => label("mic"), down: saw("live"), tap: saw("tap"),
      end: reason => [saw(reason), ended.cancel()],
    });
    const panel = container({
      area: { rows: 1, columns: 1 },
      shows: view => view.state(visible) ? "mic" : undefined,
      content: () => [control],
    });
    const { running, world } = mount(defineDeck({
      device: STREAM_DECK_PLUS_XL,
      pages: [page("p", [at(0, 0, panel)])],
      reactions: [
        // The observer has already passed when the second reaction hides the key.
        reaction({ read: view => view.state(visible) ? undefined : view.state(ended) ? "after cleanup" : "before cleanup", enter: saw }),
        reaction({ read: view => view.state(requested) ? "close" : undefined, enter: visible.hide() }),
      ],
    }));
    running.keyDown(0, 0);
    running.perform(requested.close());
    expect(seen(world)).toEqual(["live", "cancelled", "after cleanup"]);
    running.keyUp(0, 0);
    expect(seen(world)).toEqual(["live", "cancelled", "after cleanup"]);
  });

  it("ends a key when its container closes even if another cell cannot resolve its showing", () => {
    const closed = state({ initial: false, on: { close: () => true } });
    const control = key({ show: () => label("mic"), down: saw("live"), end: saw("mute") });
    const unrelated = container({
      area: { rows: 1, columns: 1 },
      shows: view => {
        if (view.state(closed)) throw new Error("cannot show the other cell");
        return undefined;
      },
      content: () => [],
    });
    const panel = container({
      area: { rows: 1, columns: 1 },
      shows: view => view.state(closed) ? undefined : "mic",
      content: () => [control],
    });
    const pages = [page("p", [at(0, 0, unrelated), at(0, 1, panel)])];
    const { running, world } = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages }));
    running.keyDown(0, 1);
    running.perform(closed.close());
    expect(seen(world)).toEqual(["live", "mute"]);
    running.keyUp(0, 1);
    expect(seen(world)).toEqual(["live", "mute"]);
  });

  it("runs the end even when the matched release throws", () => {
    const control = key({ show: () => label("key"), tap: () => { throw new Error("refused tap"); }, end: (reason: string) => saw(reason) });
    const { running, world } = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, control)])] }));
    running.keyDown(0, 0);
    expect(() => { running.keyUp(0, 0); }).toThrow("refused tap");
    expect(seen(world)).toEqual(["released"]);
  });

  it("reads up after tap and uses the handler selected by the tap", () => {
    let tapped = false;
    const reads: boolean[] = [];
    const control = key({
      show: () => label("key"),
      tap: () => { tapped = true; return saw("tap"); },
      get up() { reads.push(tapped); return saw(tapped ? "new up" : "old up"); },
      end: reason => saw(reason),
    });
    const { running, world } = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, control)])] }));
    running.keyDown(0, 0);
    reads.length = 0;
    running.keyUp(0, 0);
    expect(reads).toEqual([true]);
    expect(seen(world)).toEqual(["tap", "new up", "released"]);
  });

  it("reads an up-only handler once to check its presence and again to perform it", () => {
    let reads = 0;
    const control = key({ show: () => label("key"), get up() { reads += 1; return saw(`up ${String(reads)}`); } });
    const { running, world } = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, control)])] }));
    running.keyDown(0, 0);
    reads = 0;
    running.keyUp(0, 0);
    expect(reads).toBe(2);
    expect(seen(world)).toEqual(["up 2"]);
  });

  it("runs tap and end when the release's up getter throws", () => {
    const failure = new Error("cannot read up");
    let releasing = false;
    const control = key({
      show: () => label("key"), tap: saw("tap"),
      get up() {
        if (releasing) throw failure;
        return saw("up");
      },
      end: reason => saw(reason),
    });
    const { running, world } = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, control)])] }));
    running.keyDown(0, 0);
    releasing = true;
    expect(() => { running.keyUp(0, 0); }).toThrow(failure);
    expect(seen(world)).toEqual(["tap", "released"]);
    running.keyUp(0, 0);
    expect(seen(world)).toEqual(["tap", "released"]);
  });
});

describe("a key's release, when a fetch lands between its down and its release", () => {
  it("gives tap and up what the key read at down, before the first data arrived", async () => {
    const { running, world } = mount();
    running.keyDown(0, 0);
    world.answer(level, { n: 3 });
    await flush();
    expect(running.key(0, 0).texts).toEqual(["3"]);
    running.keyUp(0, 0);
    expect(seen(world)).toEqual(["tap none", "up none"]);
  });

  it("gives hold and up what the key read at down, though the fetch during the hold changed the data", async () => {
    const { running, world } = await mountedAt(1);
    running.keyDown(0, 0);
    // The level's cadence is the default 30 s, longer than a hold, so the hold lasts until the next fetch.
    advance(running, 30_000);
    world.answer(level, { n: 2 });
    await flush();
    expect(running.key(0, 0).texts).toEqual(["2"]);
    running.keyUp(0, 0);
    expect(seen(world)).toEqual(["hold 1", "up 1"]);
  });

  it("reads afresh at the next down, so the next press sees the new data", async () => {
    const { running, world } = mount();
    running.keyDown(0, 0);
    world.answer(level, { n: 3 });
    await flush();
    running.keyUp(0, 0);
    running.keyDown(0, 0);
    running.keyUp(0, 0);
    expect(seen(world)).toEqual(["tap none", "up none", "tap 3", "up 3"]);
  });
});

describe("a dial's release, when a fetch lands between its down and its release", () => {
  it("keeps the mounted dialDown method void while accepting the press", () => {
    const { running, world } = mount();
    expectTypeOf<typeof running.dialDown>().returns.toBeVoid();
    const dialDown: (number: 1) => unknown = running.dialDown.bind(running);
    expect(dialDown(1)).toBeUndefined();
    running.dialUp(1);
    expect(seen(world)).toEqual(["press none"]);
  });

  it("gives press what the dial read at down", async () => {
    const { running, world } = mount();
    running.dialDown(1);
    world.answer(level, { n: 4 });
    await flush();
    expect(running.dial(1).texts).toEqual(["4"]);
    running.dialUp(1);
    expect(seen(world)).toEqual(["press none"]);
  });

  it("gives hold what the dial read at down", async () => {
    const { running, world } = await mountedAt(1);
    running.dialDown(1);
    advance(running, 30_000);
    world.answer(level, { n: 5 });
    await flush();
    running.dialUp(1);
    expect(seen(world)).toEqual(["hold 1"]);
  });
});

describe("a release after a message changed what the control reads", () => {
  it("looks up the ordinary dial once at release and uses its down reading", () => {
    const reads: string[] = [];
    let current = dial({ read: () => { reads.push("read original"); return "original"; }, show: () => label("original"), press: saw("old press") });
    const { running, world } = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [])], dials: {
      get 1() { reads.push("lookup 1"); return current; },
    } }));
    reads.length = 0;
    running.dialDown(1);
    current = dial({ read: () => { reads.push("read replacement"); return "replacement"; }, show: () => label("replacement"), press: reading => saw(`new press: ${reading}`) });
    running.dialUp(1);
    expect(reads).toEqual(["lookup 1", "read original", "lookup 1"]);
    expect(seen(world)).toEqual(["new press: original"]);
  });

  it("gives the dial's press what it read at down, not the message's new state", () => {
    const count = state({ initial: 0, on: { add: (n: number) => n + 1 } });
    const counted = dial({ read: (view) => view.state(count), show: (n) => label(String(n)), press: (n) => saw(`press ${String(n)}`) });
    const { running, world } = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [])], dials: { 2: counted } }));
    running.dialDown(2);
    running.perform(count.add());
    expect(running.dial(2).texts).toEqual(["1"]);
    running.dialUp(2);
    expect(seen(world)).toEqual(["press 0"]);
  });
});

describe("a release whose place holds another key than at its down", () => {
  it("performs nothing when the placed key's down showed a page with another key there, which the user never pressed", () => {
    const pressed = key({ read: () => "first's reading", show: () => label("go"), down: showPage("second"), tap: (it) => saw(it), up: (it) => saw(`up ${it}`) });
    const other = key({ read: () => "second's reading", show: () => label("danger"), tap: (it) => saw(it), up: (it) => saw(`up ${it}`) });
    const { running, world } = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("first", [at(0, 0, pressed)]), page("second", [at(0, 0, other)])] }));
    running.keyDown(0, 0);
    expect(running.page).toBe("second");
    running.keyUp(0, 0);
    expect(seen(world)).toEqual([]);
    // The next press is of the key there now.
    running.keyDown(0, 0);
    running.keyUp(0, 0);
    expect(seen(world)).toEqual(["second's reading", "up second's reading"]);
  });

  it("performs neither a tap nor a hold of the other key when the press is held past a hold", () => {
    const pressed = key({ read: () => "first's reading", show: () => label("go"), down: showPage("second"), tap: (it) => saw(`tap ${it}`), hold: (it) => saw(`hold ${it}`) });
    const other = key({ read: () => "second's reading", show: () => label("danger"), tap: (it) => saw(`tap ${it}`), hold: (it) => saw(`hold ${it}`) });
    const { running, world } = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("first", [at(0, 0, pressed)]), page("second", [at(0, 0, other)])] }));
    running.keyDown(0, 0);
    advance(running, HOLD_MS);
    running.keyUp(0, 0);
    expect(seen(world)).toEqual([]);
  });
});

describe("a release where a container's showing and a key placed beneath it changed places since the down", () => {
  it("performs nothing when a contained key's down uncovered a placed key", () => {
    const open = state({ initial: true, on: { close: () => false } });
    const closing = key({ read: () => "closing's reading", show: () => label("close"), down: open.close(), tap: (it) => saw(it) });
    const menu = container({ area: { rows: 1, columns: 1 }, shows: (view) => (view.state(open) ? "menu" : undefined), content: () => [closing] });
    const beneath = key({ read: () => "beneath's reading", show: () => label("beneath"), tap: (it) => saw(it) });
    const { running, world } = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, beneath), at(0, 0, menu)])] }));
    running.keyDown(0, 0);
    expect(running.key(0, 0).texts).toEqual(["beneath"]);
    running.keyUp(0, 0);
    expect(seen(world)).toEqual([]);
  });

  it("performs nothing when the placed key's down opened a container over it", () => {
    const open = state({ initial: false, on: { open: () => true } });
    const opening = key({ read: () => "opening's reading", show: () => label("open"), down: open.open(), tap: (it) => saw(it) });
    const choice = key({ read: () => "choice's reading", show: () => label("choice"), tap: (it) => saw(it) });
    const menu = container({ area: { rows: 1, columns: 1 }, shows: (view) => (view.state(open) ? "menu" : undefined), content: () => [choice] });
    const { running, world } = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, opening), at(0, 0, menu)])] }));
    running.keyDown(0, 0);
    expect(running.key(0, 0).texts).toEqual(["choice"]);
    running.keyUp(0, 0);
    expect(seen(world)).toEqual([]);
  });
});

describe("a release on another control than its down, when the down found nothing to press", () => {
  /** A key that reads the level, whose tap and up record what they were handed: an item a list lays once its data arrives. */
  const item = key({ read: (view) => view.data(level), show: (reading) => label(word(reading)), tap: (reading) => saw(`tap ${word(reading)}`), up: (reading) => saw(`up ${word(reading)}`) });

  it("performs nothing when the press was on an empty place and a list that hides itself while loading showed an item there before the release", async () => {
    const list = container({ area: { rows: 1, columns: 1 }, shows: (view) => (view.data(level).value === undefined ? undefined : "list"), content: () => [item] });
    const { running, world } = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, list)])] }));
    running.keyDown(0, 0);
    world.answer(level, { n: 3 });
    await flush();
    expect(running.key(0, 0).texts).toEqual(["3"]);
    running.keyUp(0, 0);
    expect(seen(world)).toEqual([]);
  });

  it("performs nothing when the press was on a placed key with nothing to press and a fetch opened a container over it before the release", async () => {
    const display = key({ show: () => label("display") });
    const list = container({ area: { rows: 1, columns: 1 }, shows: (view) => (view.data(level).value === undefined ? undefined : "list"), content: () => [item] });
    const { running, world } = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, display), at(0, 0, list)])] }));
    running.keyDown(0, 0);
    world.answer(level, { n: 3 });
    await flush();
    expect(running.key(0, 0).texts).toEqual(["3"]);
    running.keyUp(0, 0);
    expect(seen(world)).toEqual([]);
  });

  it("performs nothing when the press was on a contained key with nothing to press and a page with a placed key there was shown before the release", () => {
    const display = key({ show: () => label("display") });
    const box = container({ area: { rows: 1, columns: 1 }, shows: () => "box", content: () => [display] });
    const placed = key({ read: () => "placed's reading", show: () => label("placed"), tap: (it) => saw(it), up: (it) => saw(`up ${it}`) });
    const { running, world } = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("first", [at(0, 0, box)]), page("second", [at(0, 0, placed)])] }));
    running.keyDown(0, 0);
    running.perform(showPage("second"));
    running.keyUp(0, 0);
    expect(seen(world)).toEqual([]);
  });

  it("performs nothing when the press was on a cell a showing left empty and a message closed the container over a placed key", () => {
    const open = state({ initial: true, on: { close: () => false } });
    const menu = container({ area: { rows: 1, columns: 1 }, shows: (view) => (view.state(open) ? "menu" : undefined), content: () => [] });
    const beneath = key({ read: () => "beneath's reading", show: () => label("beneath"), tap: (it) => saw(it), up: (it) => saw(`up ${it}`) });
    const { running, world } = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, beneath), at(0, 0, menu)])] }));
    running.keyDown(0, 0);
    running.perform(open.close());
    expect(running.key(0, 0).texts).toEqual(["beneath"]);
    running.keyUp(0, 0);
    expect(seen(world)).toEqual([]);
  });

  it("performs nothing when the press was on a contained key with nothing to press and a message closed the container over a placed key", () => {
    const open = state({ initial: true, on: { close: () => false } });
    const display = key({ show: () => label("display") });
    const menu = container({ area: { rows: 1, columns: 1 }, shows: (view) => (view.state(open) ? "menu" : undefined), content: () => [display] });
    const beneath = key({ read: () => "beneath's reading", show: () => label("beneath"), tap: (it) => saw(it), up: (it) => saw(`up ${it}`) });
    const { running, world } = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, beneath), at(0, 0, menu)])] }));
    running.keyDown(0, 0);
    running.perform(open.close());
    running.keyUp(0, 0);
    expect(seen(world)).toEqual([]);
  });
});

describe("a release where nothing sits since the down", () => {
  it("does nothing when a message closed the contained key's container just before the release", () => {
    const open = state({ initial: true, on: { close: () => false } });
    const choice = key({ read: () => "choice's reading", show: () => label("choice"), tap: (it) => saw(it), up: (it) => saw(`up ${it}`) });
    const menu = container({ area: { rows: 1, columns: 1 }, shows: (view) => (view.state(open) ? "menu" : undefined), content: () => [choice] });
    const { running, world } = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, menu)])] }));
    running.keyDown(0, 0);
    running.perform(open.close());
    running.keyUp(0, 0);
    expect(seen(world)).toEqual([]);
  });

  it("does nothing when a contained key's down closed its container with nothing placed beneath", () => {
    const open = state({ initial: true, on: { close: () => false } });
    const closing = key({ read: () => "closing's reading", show: () => label("close"), down: open.close(), tap: (it) => saw(it), up: (it) => saw(`up ${it}`) });
    const menu = container({ area: { rows: 1, columns: 1 }, shows: (view) => (view.state(open) ? "menu" : undefined), content: () => [closing] });
    const { running, world } = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, menu)])] }));
    running.keyDown(0, 0);
    expect(running.key(0, 0).texts).toEqual([]);
    running.keyUp(0, 0);
    expect(seen(world)).toEqual([]);
  });

  it("does nothing when a contained key's down showed a page with nothing at that place", () => {
    const leaving = key({ read: () => "leaving's reading", show: () => label("go"), down: showPage("empty"), tap: (it) => saw(it), up: (it) => saw(`up ${it}`) });
    const box = container({ area: { rows: 1, columns: 1 }, shows: () => "box", content: () => [leaving] });
    const { running, world } = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, box)]), page("empty", [])] }));
    running.keyDown(0, 0);
    expect(running.page).toBe("empty");
    running.keyUp(0, 0);
    expect(seen(world)).toEqual([]);
  });

  it("does nothing when a placed key's down showed a page with nothing at that place", () => {
    const leaving = key({ read: () => "leaving's reading", show: () => label("go"), down: showPage("empty"), tap: (it) => saw(it), up: (it) => saw(`up ${it}`) });
    const { running, world } = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, leaving)]), page("empty", [])] }));
    running.keyDown(0, 0);
    running.keyUp(0, 0);
    expect(seen(world)).toEqual([]);
  });
});

describe("a release with no down", () => {
  it("does not press a key a container just revealed", () => {
    const open = state({ initial: false, on: { open: () => true } });
    const choice = key({ read: () => "choice's reading", show: () => label("choice"), tap: (it) => saw(it) });
    const menu = container({ area: { rows: 1, columns: 1 }, shows: (view) => (view.state(open) ? "menu" : undefined), content: () => [choice] });
    const { running, world } = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, menu)])] }));
    running.perform(open.open());
    running.keyUp(0, 0);
    expect(seen(world)).toEqual([]);
  });

  it("does not tap a key or press a dial even when both have data", async () => {
    const { running, world } = await mountedAt(6);
    running.keyUp(0, 0);
    running.dialUp(1);
    expect(seen(world)).toEqual([]);
  });

  it("does not repeat an earlier press after a fetch", async () => {
    const { running, world } = mount();
    running.keyDown(0, 0);
    running.keyUp(0, 0);
    world.answer(level, { n: 7 });
    await flush();
    advance(running, HOLD_MS);
    running.keyUp(0, 0);
    expect(seen(world)).toEqual(["tap none", "up none"]);
  });
});

describe("a key with no down, whose data did not change between its down and its release", () => {
  it("gives tap, hold and up what it read, as at any moment of the press", async () => {
    const { running, world } = await mountedAt(8);
    running.keyDown(0, 0);
    running.keyUp(0, 0);
    running.keyDown(0, 0);
    advance(running, HOLD_MS);
    running.keyUp(0, 0);
    expect(seen(world)).toEqual(["tap 8", "up 8", "hold 8", "up 8"]);
  });
});


describe("a key a container builds from the view, whose keys are built anew when what they read changes", () => {
  /** A container over 0,0 that always shows one item, and builds its key from the level each time the level changes. */
  const levelRow = (keyFor: (reading: Reading<{ readonly n: number }>) => Key) =>
    container({ area: { rows: 1, columns: 1 }, shows: () => "level", content: () => (view) => [keyFor(view.data(level))] });

  /** A key built from a reading the container took, as a list's keys are built from their items. */
  const builtFrom = (reading: Reading<{ readonly n: number }>) =>
    key({ read: () => reading, show: (it) => label(word(it)), tap: (it) => saw(`tap ${word(it)}`), up: (it) => saw(`up ${word(it)}`) });

  it("gives tap and up what the key read at down, though a fetch landing before the release built the key anew", async () => {
    const { running, world } = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, levelRow(builtFrom))])] }));
    running.keyDown(0, 0);
    world.answer(level, { n: 3 });
    await flush();
    expect(running.key(0, 0).texts).toEqual(["3"]);
    running.keyUp(0, 0);
    expect(seen(world)).toEqual(["tap none", "up none"]);
  });

  it("gives tap what the key read at down, though the key's own down changed what the container reads", () => {
    const live = state({ initial: false, on: { goLive: () => true } });
    const talk = container({
      area: { rows: 1, columns: 1 },
      shows: () => "mic",
      content: () => (view) => {
        const now = view.state(live);
        return [key({ read: () => now, show: (it) => label(it ? "live" : "muted"), down: (it) => (it ? [] : live.goLive()), tap: (it) => saw(`tap ${it ? "live" : "muted"}`) })];
      },
    });
    const { running, world } = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, talk)])] }));
    running.keyDown(0, 0);
    expect(running.key(0, 0).texts).toEqual(["live"]);
    running.keyUp(0, 0);
    expect(seen(world)).toEqual(["tap muted"]);
  });

  it("ends the original press when its down causes the container to build another key", () => {
    const live = state({ initial: false, on: { goLive: () => true } });
    const talk = container({
      area: { rows: 1, columns: 1 },
      shows: () => "mic",
      content: () => (view) => {
        const shown = view.state(live) ? "live" : "muted";
        return [key({ read: (now) => now.state(live), show: () => label(shown), down: (it) => (it ? [] : live.goLive()), tap: (it) => saw(`tap ${it ? "live" : "muted"}`), end: (reason, it) => saw(`${reason} ${it ? "live" : "muted"}`) })];
      },
    });
    const { running, world } = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, talk)])] }));
    running.keyDown(0, 0);
    expect(seen(world)).toEqual(["cancelled muted"]);
    expect(running.key(0, 0).texts).toEqual(["live"]);
    running.keyUp(0, 0);
    expect(seen(world)).toEqual(["cancelled muted"]);
  });

  it("gives the pressed key's tap what its read of the view returned at down, though the content laid another key there since", () => {
    const editing = state({ initial: false, on: { edit: () => true } });
    const viewing = key({ read: (view) => view.state(editing), show: () => label("view"), down: editing.edit(), tap: (it) => saw(`view tap ${it ? "editing" : "viewing"}`) });
    const edit = key({ read: () => "edit's reading", show: () => label("edit"), tap: (it) => saw(it) });
    const note = container({ area: { rows: 1, columns: 1 }, shows: () => "note", content: () => (view) => [view.state(editing) ? edit : viewing] });
    const { running, world } = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, note)])] }));
    running.keyDown(0, 0);
    expect(running.key(0, 0).texts).toEqual(["edit"]);
    running.keyUp(0, 0);
    expect(seen(world)).toEqual(["view tap viewing"]);
  });

  it("performs nothing when the container shows another item by the release, since that is another showing", () => {
    const shown = state({ initial: "first", on: { next: () => "second" } });
    const turns = container({
      area: { rows: 1, columns: 1 },
      shows: (view) => view.state(shown),
      content: (item) => [key({ read: () => `${item}'s reading`, show: () => label(item), down: item === "first" ? shown.next() : [], tap: (it) => saw(it) })],
    });
    const { running, world } = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, turns)])] }));
    running.keyDown(0, 0);
    expect(running.key(0, 0).texts).toEqual(["second"]);
    running.keyUp(0, 0);
    expect(seen(world)).toEqual([]);
  });

  it("finishes the press of the key pressed, on its own reading, when its down made the content lay another key there", () => {
    const editing = state({ initial: false, on: { edit: () => true } });
    const viewing = key({ read: () => 42, show: () => label("view"), down: editing.edit(), tap: (n) => saw(`view tap ${String(n)}`), up: (n) => saw(`view up ${String(n)}`) });
    const edit = key({ read: () => ({ title: "draft" }), show: () => label("edit"), tap: (it) => saw(`edit tap ${it.title.toUpperCase()}`), up: (it) => saw(`edit up ${it.title}`) });
    const note = container({ area: { rows: 1, columns: 1 }, shows: () => "note", content: () => (view) => [view.state(editing) ? edit : viewing] });
    const { running, world } = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, note)])] }));
    running.keyDown(0, 0);
    expect(running.key(0, 0).texts).toEqual(["edit"]);
    running.keyUp(0, 0);
    expect(seen(world)).toEqual(["view tap 42", "view up 42"]);
    // The next press is the key the container lays now, on its own reading.
    running.keyDown(0, 0);
    running.keyUp(0, 0);
    expect(seen(world)).toEqual(["view tap 42", "view up 42", "edit tap DRAFT", "edit up draft"]);
  });

  it("finishes the press of the key pressed when its down left the content no key at that place", () => {
    const gone = state({ initial: false, on: { go: () => true } });
    const leaving = key({ read: () => "leaving's reading", show: () => label("leaving"), down: gone.go(), tap: (it) => saw(it) });
    const shrinking = container({ area: { rows: 1, columns: 1 }, shows: () => "list", content: () => (view) => (view.state(gone) ? [] : [leaving]) });
    const { running, world } = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, shrinking)])] }));
    running.keyDown(0, 0);
    expect(running.key(0, 0).texts).toEqual([]);
    running.keyUp(0, 0);
    expect(seen(world)).toEqual(["leaving's reading"]);
  });

  it("refuses an ordinary key release when its showing's content throws", () => {
    const broken = state({ initial: false, on: { break: () => true, repair: () => false } });
    const control = key({ show: () => label("key"), tap: saw("tap"), up: saw("up") });
    const panel = container({
      area: { rows: 1, columns: 1 },
      shows: () => "panel",
      content: () => view => {
        if (view.state(broken)) throw new Error("cannot lay out the panel");
        return [control];
      },
    });
    const { running, world } = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, panel)])] }));
    running.keyDown(0, 0);
    running.perform(broken.break());
    expect(() => { running.keyUp(0, 0); }).toThrow("cannot lay out the panel");
    running.perform(broken.repair());
    running.keyUp(0, 0);
    expect(seen(world)).toEqual([]);
  });

  it("reads both containers in layout order when an ordinary held key releases", () => {
    const reads: string[] = [];
    const showing = state({ initial: "held", on: { change: () => "other" } });
    const control = key({ show: () => label("key"), tap: saw("tap") });
    const containerAt = (name: string) => container({
      area: { rows: 1, columns: 1 },
      shows: view => { reads.push(name); return view.state(showing); },
      content: () => [control],
    });
    const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, containerAt("first")), at(0, 1, containerAt("second"))])] });
    const { running, world } = mount(deck);
    running.keyDown(0, 1);
    reads.length = 0;
    running.perform(showing.change());
    expect.soft(reads).toEqual([]);
    running.keyUp(0, 1);
    expect(reads).toEqual(["first", "second"]);
    expect(seen(world)).toEqual([]);
  });

  it("does nothing at the release when the key pressed has nothing to press, though the content laid a key with a tap there since", () => {
    const armed = state({ initial: false, on: { arm: () => true } });
    const display = key({ read: () => "display's reading", show: () => label("display") });
    const fire = key({ read: () => "fire's reading", show: () => label("fire"), tap: (it) => saw(`tap ${it}`), up: (it) => saw(`up ${it}`) });
    const panel = container({ area: { rows: 1, columns: 1 }, shows: () => "panel", content: () => (view) => [view.state(armed) ? fire : display] });
    const { running, world } = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, panel)])] }));
    running.keyDown(0, 0);
    running.perform(armed.arm());
    expect(running.key(0, 0).texts).toEqual(["fire"]);
    running.keyUp(0, 0);
    expect(seen(world)).toEqual([]);
    // The next press is of the key laid there now.
    running.keyDown(0, 0);
    running.keyUp(0, 0);
    expect(seen(world)).toEqual(["tap fire's reading", "up fire's reading"]);
  });

  it("does nothing at the release of a press on a cell the showing left empty, though a fetch laid a key there since", async () => {
    const item = key({ read: (view) => view.data(level), show: (reading) => label(word(reading)), tap: (reading) => saw(`tap ${word(reading)}`), up: (reading) => saw(`up ${word(reading)}`) });
    const list = container({ area: { rows: 1, columns: 1 }, shows: () => "list", content: () => (view) => (view.data(level).value === undefined ? [] : [item]) });
    const { running, world } = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, list)])] }));
    running.keyDown(0, 0);
    world.answer(level, { n: 3 });
    await flush();
    expect(running.key(0, 0).texts).toEqual(["3"]);
    running.keyUp(0, 0);
    expect(seen(world)).toEqual([]);
  });

  it("performs nothing when another page's container, showing the same item, sits there by the release", async () => {
    const twoPages = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("first", [at(0, 0, levelRow(builtFrom))]), page("second", [at(0, 0, levelRow(builtFrom))])] });
    const { running, world } = mount(twoPages);
    running.keyDown(0, 0);
    world.answer(level, { n: 3 });
    await flush();
    running.perform(showPage("second"));
    running.keyUp(0, 0);
    expect(seen(world)).toEqual([]);
  });

  it("counts one container placed on two pages as two controls, so a release on the other page performs nothing", async () => {
    const row = levelRow(builtFrom);
    const { running, world } = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("first", [at(0, 0, row)]), page("second", [at(0, 0, row)])] }));
    running.keyDown(0, 0);
    world.answer(level, { n: 3 });
    await flush();
    running.perform(showPage("second"));
    running.keyUp(0, 0);
    expect(seen(world)).toEqual([]);
  });

  it("performs nothing when the container closed and showed the same item again by the release, since that is another showing", () => {
    const open = state({ initial: true, on: { close: () => false, reopen: () => true } });
    let showings = 0;
    const reopening = container({
      area: { rows: 1, columns: 1 },
      shows: (view) => (view.state(open) ? "a" : undefined),
      content: (item) => {
        showings += 1;
        const showing = showings;
        return [key({ read: () => `showing ${String(showing)} of ${item}`, show: () => label(`showing ${String(showing)}`), tap: (it) => saw(it) })];
      },
    });
    const { running, world } = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, reopening)])] }));
    running.keyDown(0, 0);
    running.perform(open.close());
    expect(running.key(0, 0).texts).toEqual([]);
    running.perform(open.reopen());
    expect(running.key(0, 0).texts).toEqual(["showing 2"]);
    running.keyUp(0, 0);
    expect(seen(world)).toEqual([]);
  });
});

describe("a press whose read throws at the down", () => {
  /** A read that works until the test breaks it, so the deck draws and the press then fails to read. */
  const breakable = () => {
    const at = { broken: false };
    const read = () => {
      if (at.broken) throw new Error("no reading");
      return "ok";
    };
    return { at, read };
  };

  it("is refused once, at the down: a key with only a tap does nothing at its release", () => {
    const { at: reading, read } = breakable();
    const { running, world } = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, key({ read, show: () => label("k"), tap: (it) => saw(it), up: (it) => saw(it) }))])] }));
    reading.broken = true;
    expect(() => { running.keyDown(0, 0); }).toThrow("no reading");
    expect(() => { running.keyUp(0, 0); }).not.toThrow();
    expect(seen(world)).toEqual([]);
  });

  it("is refused once, at the down: a dial does nothing at its release", () => {
    const { at: reading, read } = breakable();
    const { running, world } = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [])], dials: { 3: dial({ read, show: () => label("d"), press: (it) => saw(it) }) } }));
    reading.broken = true;
    expect(() => { running.dialDown(3); }).toThrow("no reading");
    expect(() => { running.dialUp(3); }).not.toThrow();
    expect(seen(world)).toEqual([]);
  });

  it("does not stop the next press, which reads afresh at its own down", () => {
    const { at: reading, read } = breakable();
    const { running, world } = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, key({ read, show: () => label("k"), tap: (it) => saw(it) }))])] }));
    reading.broken = true;
    expect(() => { running.keyDown(0, 0); }).toThrow("no reading");
    running.keyUp(0, 0);
    reading.broken = false;
    running.keyDown(0, 0);
    running.keyUp(0, 0);
    expect(seen(world)).toEqual(["ok"]);
  });

  it("stays refused where another key sits by the release, which performs nothing", () => {
    const { at: reading, read } = breakable();
    const refusing = key({ read, show: () => label("k"), tap: (it) => saw(it) });
    const other = key({ read: () => "other's reading", show: () => label("other"), tap: (it) => saw(it), up: (it) => saw(`up ${it}`) });
    const { running, world } = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("first", [at(0, 0, refusing)]), page("second", [at(0, 0, other)])] }));
    reading.broken = true;
    expect(() => { running.keyDown(0, 0); }).toThrow("no reading");
    running.perform(showPage("second"));
    running.keyUp(0, 0);
    expect(seen(world)).toEqual([]);
  });

  it("stays refused at the release though the read works again by then, while the key shows what it reads now", () => {
    const fault = state({ initial: false, on: { set: (_: boolean, { payload }: Message<boolean>) => payload } });
    const faulty = key({
      read: (view) => {
        if (view.state(fault)) throw new Error("no reading");
        return "ok";
      },
      show: (it) => label(it),
      tap: (it) => saw(it),
      up: (it) => saw(`up ${it}`),
    });
    const { running, world } = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, faulty)])] }));
    running.perform(fault.set(true));
    expect(() => { running.keyDown(0, 0); }).toThrow("no reading");
    running.perform(fault.set(false));
    expect(running.key(0, 0).texts).toEqual(["ok"]);
    running.keyUp(0, 0);
    expect(seen(world)).toEqual([]);
  });
});

describe("a control with only some of its presses keeps its reading for the ones it has", () => {
  it("gives a key with only up what it read at down", async () => {
    const onlyUp = key({ read: (view) => view.data(level), show: (reading) => label(word(reading)), up: (reading) => saw(`up ${word(reading)}`) });
    const { running, world } = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, onlyUp)])] }));
    running.keyDown(0, 0);
    world.answer(level, { n: 3 });
    await flush();
    running.keyUp(0, 0);
    expect(seen(world)).toEqual(["up none"]);
  });

  it("gives a key with only hold what it read at down", async () => {
    const onlyHold = key({ read: (view) => view.data(level), show: (reading) => label(word(reading)), hold: (reading) => saw(`hold ${word(reading)}`) });
    const { running, world } = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, onlyHold)])] }));
    running.keyDown(0, 0);
    world.answer(level, { n: 3 });
    await flush();
    advance(running, HOLD_MS);
    running.keyUp(0, 0);
    expect(seen(world)).toEqual(["hold none"]);
  });

  it("gives a dial with only hold what it read at down", async () => {
    const onlyHold = dial({ read: (view) => view.data(level), show: (reading) => label(word(reading)), hold: (reading) => saw(`hold ${word(reading)}`) });
    const { running, world } = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [])], dials: { 4: onlyHold } }));
    running.dialDown(4);
    world.answer(level, { n: 3 });
    await flush();
    advance(running, HOLD_MS);
    running.dialUp(4);
    expect(seen(world)).toEqual(["hold none"]);
  });
});

describe("a second down with no up between", () => {
  it("replaces the first down's reading with its own", async () => {
    const { running, world } = mount();
    running.keyDown(0, 0);
    world.answer(level, { n: 3 });
    await flush();
    running.keyDown(0, 0);
    running.keyUp(0, 0);
    expect(seen(world)).toEqual(["tap 3", "up 3"]);
  });

  it("drops the first down's reading though it found no key to read, so the release performs nothing", async () => {
    const twoPages = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("first", [at(0, 0, levelKey)]), page("second", [])] });
    const { running, world } = mount(twoPages);
    running.keyDown(0, 0);
    running.perform(showPage("second"));
    world.answer(level, { n: 3 });
    await flush();
    running.keyDown(0, 0);
    running.perform(showPage("first"));
    running.keyUp(0, 0);
    expect(seen(world)).toEqual([]);
  });

  it("replaces the first down's time with its own, so a key released straight after the second down is tapped", async () => {
    const { running, world } = await mountedAt(3);
    running.keyDown(0, 0);
    advance(running, HOLD_MS);
    running.keyDown(0, 0);
    running.keyUp(0, 0);
    expect(seen(world)).toEqual(["tap 3", "up 3"]);
  });

  it("replaces the first down's time with its own, so a dial released straight after the second down is pressed", async () => {
    const { running, world } = await mountedAt(3);
    running.dialDown(1);
    advance(running, HOLD_MS);
    running.dialDown(1);
    running.dialUp(1);
    expect(seen(world)).toEqual(["press 3"]);
  });
});

describe("a release on another page than its down, where the same key sits", () => {
  it("cleans up after the down's effects and does not turn into a hold on the next page", () => {
    const shared = key({ show: () => label("shared"), down: [showPage("second"), saw("live")], tap: saw("tap"), hold: saw("hold"), end: saw("ended") });
    const { running, world } = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("first", [at(0, 0, shared)]), page("second", [at(0, 0, shared)])] }));
    running.keyDown(0, 0);
    expect(running.page).toBe("second");
    expect(seen(world)).toEqual(["live", "ended"]);
    advance(running, HOLD_MS);
    running.keyUp(0, 0);
    expect(seen(world)).toEqual(["live", "ended"]);
  });
});

describe("a release on the page of its down, shown again after another page", () => {
  it("does not revive a contained press just because the container's showing stayed open", () => {
    const count = state({ initial: 0, on: { add: (n: number) => n + 1 } });
    const counted = key({ read: (view) => view.state(count), show: (n) => label(String(n)), tap: (n) => saw(`tap ${String(n)}`), up: (n) => saw(`up ${String(n)}`) });
    const box = container({ area: { rows: 1, columns: 1 }, shows: () => "box", content: () => [counted] });
    const { running, world } = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("first", [at(0, 0, box)]), page("second", [])] }));
    running.keyDown(0, 0);
    running.perform(showPage("second"));
    running.perform(count.add());
    running.perform(showPage("first"));
    expect(running.key(0, 0).texts).toEqual(["1"]);
    running.keyUp(0, 0);
    expect(seen(world)).toEqual([]);
  });
});

describe("a container a message opened just before a key's down", () => {
  it("is the control the down finds, so the release is given what its key read at the down", () => {
    const open = state({ initial: false, on: { open: () => true } });
    const count = state({ initial: 0, on: { add: (n: number) => n + 1 } });
    const counted = key({ read: (view) => view.state(count), show: (n) => label(String(n)), tap: (n) => saw(`tap ${String(n)}`) });
    const menu = container({ area: { rows: 1, columns: 1 }, shows: (view) => (view.state(open) ? "menu" : undefined), content: () => [counted] });
    const { running, world } = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, menu)])] }));
    running.perform(open.open());
    running.keyDown(0, 0);
    running.perform(count.add());
    running.keyUp(0, 0);
    expect(seen(world)).toEqual(["tap 0"]);
  });
});

describe("a control with nothing to press", () => {
  /** A read that works until the test breaks it, so the deck draws and a press would then fail to read. */
  const breakable = () => {
    const reading = { broken: false };
    const read = () => {
      if (reading.broken) throw new Error("no reading");
      return "ok";
    };
    return { reading, read };
  };

  it("is not read at a key's down or its release: a key with only a show whose read throws does nothing", () => {
    const { reading, read } = breakable();
    const { running, world } = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, key({ read, show: (it) => label(it) }))])] }));
    reading.broken = true;
    expect(() => { running.keyDown(0, 0); }).not.toThrow();
    expect(() => { running.keyUp(0, 0); }).not.toThrow();
    expect(() => { running.keyUp(0, 0); }).not.toThrow();
    expect(seen(world)).toEqual([]);
  });

  it("is not read at a dial's down or its release: a dial with only a turn whose read throws does nothing", () => {
    const { reading, read } = breakable();
    const { running, world } = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [])], dials: { 2: dial({ read, show: (it) => label(it), turn: () => [] }) } }));
    reading.broken = true;
    expect(() => { running.dialDown(2); }).not.toThrow();
    expect(() => { running.dialUp(2); }).not.toThrow();
    expect(() => { running.dialUp(2); }).not.toThrow();
    expect(seen(world)).toEqual([]);
  });

  it("is not read at a release with no down: a key with only a down whose read throws does nothing", () => {
    const { reading, read } = breakable();
    const { running, world } = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, key({ read, show: (it) => label(it), down: (it) => saw(it) }))])] }));
    reading.broken = true;
    expect(() => { running.keyUp(0, 0); }).not.toThrow();
    expect(seen(world)).toEqual([]);
  });
});

describe("a dial's down", () => {
  it("is given to one release only, even when a later orphan up follows new data", async () => {
    const { running, world } = await mountedAt(0);
    running.dialDown(1);
    running.dialUp(1);
    advance(running, 30_000);
    world.answer(level, { n: 3 });
    await flush();
    running.dialUp(1);
    expect(seen(world)).toEqual(["press 0"]);
  });
});

describe("a dial turned while it is held", () => {
  it("gives its release what it read at down, before the turn changed it", () => {
    const count = state({ initial: 0, on: { add: (n: number, { payload }: Message<number>) => n + payload } });
    const counted = dial({
      read: (view) => view.state(count),
      show: (n) => label(String(n)),
      turn: (ticks) => count.add(ticks),
      press: (n) => saw(`press ${String(n)}`),
    });
    const { running, world } = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [])], dials: { 5: counted } }));
    running.dialDown(5);
    running.dialTurn(5, 2);
    expect(running.dial(5).texts).toEqual(["2"]);
    running.dialUp(5);
    expect(seen(world)).toEqual(["press 0"]);
  });
});

describe("the view a release is handed", () => {
  it("is the view at the release, beside what the key read at down", async () => {
    const both = key({
      read: (view) => view.data(level),
      show: (reading) => label(word(reading)),
      tap: (reading, view) => saw(`read ${word(reading)}, view ${word(view.data(level))}`),
    });
    const { running, world } = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, both)])] }));
    running.keyDown(0, 0);
    world.answer(level, { n: 3 });
    await flush();
    running.keyUp(0, 0);
    expect(seen(world)).toEqual(["read none, view 3"]);
  });
});

describe("a dial's second down with no up between", () => {
  it("drops the first down's reading though finding the dial throws, so the release performs nothing", () => {
    const count = state({ initial: 0, on: { add: (n: number) => n + 1 } });
    const broken = state({ initial: false, on: { set: (_: boolean, { payload }: Message<boolean>) => payload } });
    // A container whose `shows` throws while `broken` is set, so finding any control on the page throws then.
    const fragile = container({
      area: { rows: 1, columns: 1 },
      shows: (view) => {
        if (view.state(broken)) throw new Error("cannot show");
        return undefined;
      },
      content: () => [],
    });
    const counted = dial({ read: (view) => view.state(count), show: (n) => label(String(n)), press: (n) => saw(`press ${String(n)}`) });
    const { running, world } = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, fragile)])], dials: { 6: counted } }));
    running.dialDown(6);
    running.perform([count.add(), broken.set(true)]);
    expect(() => { running.dialDown(6); }).toThrow("cannot show");
    running.perform(broken.set(false));
    running.dialUp(6);
    expect(seen(world)).toEqual([]);
  });
});

describe("a dial's release when resolving containers throws", () => {
  it("refuses an ordinary dial release and consumes its down", () => {
    const broken = state({ initial: false, on: { break: () => true, repair: () => false } });
    const fragile = container({
      area: { rows: 1, columns: 1 },
      shows: view => {
        if (view.state(broken)) throw new Error("cannot show");
        return undefined;
      },
      content: () => [],
    });
    const control = dial({ show: () => label("dial"), press: saw("press") });
    const { running, world } = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, fragile)])], dials: { 1: control } }));
    running.dialDown(1);
    running.perform(broken.break());
    expect(() => { running.dialUp(1); }).toThrow("cannot show");
    running.perform(broken.repair());
    running.dialUp(1);
    expect(seen(world)).toEqual([]);
  });
});

describe("a key's down and its release", () => {
  it("are handed the one reading, read once at the down", () => {
    const handed: unknown[] = [];
    const once = key({
      read: () => ({ fresh: true }),
      show: () => label("k"),
      down: (it) => { handed.push(it); return []; },
      tap: (it) => { handed.push(it); return []; },
      up: (it) => { handed.push(it); return []; },
    });
    const { running } = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, once)])] }));
    running.keyDown(0, 0);
    running.keyUp(0, 0);
    expect(handed).toHaveLength(3);
    expect(handed[1]).toBe(handed[0]);
    expect(handed[2]).toBe(handed[0]);
  });
});

describe("a press on a cell a showing leaves empty, with a placed key beneath it", () => {
  it("never gives the key beneath a down, tap or up, though the release is in the same showing", () => {
    const menu = container({ area: { rows: 1, columns: 1 }, shows: () => "menu", content: () => [] });
    const beneath = key({ show: () => label("beneath"), down: saw("down"), tap: saw("tap"), up: saw("up") });
    const { running, world } = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, beneath), at(0, 0, menu)])] }));
    running.keyDown(0, 0);
    running.keyUp(0, 0);
    expect(seen(world)).toEqual([]);
  });
});

describe("a key whose own down throws", () => {
  it("still has its tap and up performed at the release, since the user pressed that key", () => {
    const failing = key({
      show: () => label("k"),
      down: () => {
        throw new Error("down failed");
      },
      tap: saw("tap"),
      up: saw("up"),
    });
    const { running, world } = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, failing)])] }));
    expect(() => { running.keyDown(0, 0); }).toThrow("down failed");
    running.keyUp(0, 0);
    expect(seen(world)).toEqual(["tap", "up"]);
  });
});

describe("a key's down, when finding the control throws", () => {
  it("refuses the press, so the release performs nothing: a container's shows throws at the down", () => {
    const broken = state({ initial: false, on: { set: (_: boolean, { payload }: Message<boolean>) => payload } });
    const fragile = container({
      area: { rows: 1, columns: 1 },
      shows: (view) => {
        if (view.state(broken)) throw new Error("cannot show");
        return undefined;
      },
      content: () => [],
    });
    const plain = key({ show: () => label("k"), down: saw("down"), tap: saw("tap"), up: saw("up") });
    const { running, world } = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, fragile), at(1, 1, plain)])] }));
    running.perform(broken.set(true));
    expect(() => { running.keyDown(1, 1); }).toThrow("cannot show");
    running.perform(broken.set(false));
    running.keyUp(1, 1);
    expect(seen(world)).toEqual([]);
  });
});

describe("two keys built from one spec", () => {
  it("are two controls, so a release on the other performs nothing", () => {
    const spec = { read: () => "reading", show: () => label("k"), down: showPage("second"), tap: (it: string) => saw(`tap ${it}`) };
    const first = key(spec);
    const second = key(spec);
    const { running, world } = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("first", [at(0, 0, first)]), page("second", [at(0, 0, second)])] }));
    running.keyDown(0, 0);
    expect(running.page).toBe("second");
    running.keyUp(0, 0);
    expect(seen(world)).toEqual([]);
  });
});
