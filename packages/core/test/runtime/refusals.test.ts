/**
 * The deck's refusals, each with an error that names the fix.
 *
 * The two refusals of decision 3: UI state made while the deck draws or
 * presses, and one key that changes UI state placed at two places. Both
 * placements are refused when the deck mounts: a key whose presses are
 * values is read, and one whose presses are functions may change UI state,
 * so it is refused too rather than at a press on the device (architecture
 * review, finding 6). Then what the layout refuses: overlaps (but a
 * container over keys), places off the grid, two pages with one name, and
 * a page that is shown but does not exist.
 *
 * @see docs/research/paradigm-simplification.md, section 2, decision 3
 */
import { describe, expect, it } from "vitest";

import { STREAM_DECK_PLUS_XL, action, across, at, container, defineActions, defineDeck, defineRoles, defineStyle, defineFeed, defineSource, dial, key, mountDeck, openUrl, page, showPage, state, type Do, type View } from "../../src/index.js";
import { MONDAY, flush, label, onePage, oneKey, openApp, recordingWorld, tap } from "./helpers.js";

const mount = (deck: Parameters<typeof mountDeck>[0]) => mountDeck(deck, {  at: MONDAY, world: recordingWorld().world });

const fixWhereToMake = "Make it in the key's factory, a container's content, or at module scope.";

describe("two sources or feeds with one name", () => {
  // Bug: a source's name was documented as unique within a deck but nothing checked it.
  const fetch = () => Promise.resolve({ n: 0 });
  const connect = () => Promise.resolve();
  const reads = (...sources: readonly Parameters<View["data"]>[0][]) =>
    onePage(...sources.map((source, column) => at(0, column, key({ read: (view) => view.data(source), show: () => label("x") }))));
  const refusal = 'Two sources or feeds are named "tasks". Give each source and feed its own name.';

  it("are refused when the deck mounts and both are read while the first frame draws", () => {
    const first = defineSource({ name: "tasks", shape: { n: "integer" }, fetch });
    const second = defineSource({ name: "tasks", shape: { n: "integer" }, fetch });
    expect(() => mount(reads(first, second))).toThrow(refusal);
  });

  it("are refused for a source and a feed that share a name", () => {
    const polled = defineSource({ name: "tasks", shape: { n: "integer" }, fetch });
    const pushed = defineFeed({ name: "tasks", keep: 1, shape: { n: "integer" }, connect });
    expect(() => mount(reads(polled, pushed))).toThrow(refusal);
  });

  it("do not refuse one source read by two keys, or sources with different names", () => {
    const tasks = defineSource({ name: "tasks", shape: { n: "integer" }, fetch });
    const other = defineSource({ name: "other", shape: { n: "integer" }, fetch });
    expect(() => mount(reads(tasks, tasks, other))).not.toThrow();
  });
});

describe("a Do that no action, message or showPage made", () => {
  // Do is opaque: a hand-built one carries no target, so performing it is refused.
  it("is refused when its press is performed", () => {
    const handBuilt = key({ show: () => label("x"), tap: () => ({ kind: "do" }) });
    const running = mount(oneKey(handBuilt));
    expect(() => { tap(running, 0, 0); }).toThrow("no action, UI state message or showPage made");
  });
});

describe("UI state made while the deck draws or presses", () => {
  it("is refused in a key's show, naming the key", () => {
    const drawsState = key({ show: () => {
        state({ initial: 0, on: {} });
        return label("x");
      } });
    expect(() => mount(oneKey(drawsState))).toThrow(`state(...) was made while drawing the key at p 0,0, so it would be new every frame. ${fixWhereToMake}`);
  });

  it("is refused in a key's read", () => {
    const readsState = key({ read: () => state({ initial: 0, on: {} }), show: () => label("x") });
    expect(() => mount(onePage(at(1, 2, readsState)))).toThrow(`state(...) was made while drawing the key at p 1,2, so it would be new every frame. ${fixWhereToMake}`);
  });

  it("is refused in a key on a page not shown, when the deck mounts", () => {
    const drawsState = key({ show: () => {
        state({ initial: 0, on: {} });
        return label("x");
      } });
    const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", []), page("away", [at(2, 2, drawsState)])] });
    expect(() => mount(deck)).toThrow("state(...) was made while drawing the key at away 2,2");
  });

  it("is refused in a dial's slice, naming the dial", () => {
    const drawsState = dial({ show: () => {
        state({ initial: 0, on: {} });
        return label("x");
      } });
    const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [])], dials: { 2: drawsState } });
    expect(() => mount(deck)).toThrow(`state(...) was made while drawing the dial 2, so it would be new every frame. ${fixWhereToMake}`);
  });

  it("is refused in a press, when it is pressed, as new every press", () => {
    const pressesState = key({ show: () => label("x"), tap: () => {
        state({ initial: 0, on: {} });
      } });
    const running = mount(oneKey(pressesState));
    expect(() => { tap(running, 0, 0); }).toThrow(`state(...) was made while pressing the key at p 0,0, so it would be new every press. ${fixWhereToMake}`);
  });

  it("is refused in a container's shows", () => {
    const showsState = container({ area: { rows: 1, columns: 1 }, shows: () => {
        state({ initial: 0, on: {} });
        return "x";
      }, content: () => [] });
    expect(() => mount(onePage(at(0, 0, showsState)))).toThrow(`state(...) was made while drawing the container at p 0,0, so it would be new every frame. ${fixWhereToMake}`);
  });

  it("is refused in the style's look", () => {
    const roles = defineRoles("plain");
    const style = defineStyle(roles, { look: () => state({ initial: 0, on: {} }), key: (tree) => tree });
    const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, key({ show: () => label("x") }))])], style });
    expect(() => mount(deck)).toThrow(`state(...) was made while drawing the style's look, so it would be new every frame. ${fixWhereToMake}`);
  });

  it("cancels a feed connection scheduled by drawing when the style getter refuses the mount", async () => {
    const calls: string[] = [];
    const feed = defineFeed({ name: "drawing-feed", keep: 1, shape: { n: "integer" }, connect: () => Promise.resolve() });
    const recording = recordingWorld();
    const control = key({
      read: (view) => {
        calls.push("read");
        return view.data(feed);
      },
      show: () => label("feed"),
    });
    const refusal = new RangeError("style lookup failed");
    const deck = defineDeck({
      device: STREAM_DECK_PLUS_XL,
      pages: [page("p", [at(0, 0, control)])],
      get style(): never {
        calls.push("style");
        throw refusal;
      },
    });

    expect(() => mountDeck(deck, { at: MONDAY, world: recording.world })).toThrow(refusal);
    await flush();
    expect(recording.connected).toEqual([]);
    expect(calls).toEqual(["read", "style"]);
  });

  it("is allowed in a container's content, which owns it", () => {
    const opens = container({
      area: { rows: 1, columns: 1 },
      shows: () => "open",
      content: () => {
        const chosen = state({ initial: "none", on: {} });
        return [key({ read: (view) => view.state(chosen), show: (value) => label(value) })];
      },
    });
    expect(mount(onePage(at(0, 0, opens))).key(0, 0).texts).toEqual(["none"]);
  });

  it("is allowed at module scope and in a factory", () => {
    const counter = () => {
      const count = state({ initial: 0, on: {} });
      return key({ read: (view) => view.state(count), show: (n) => label(String(n)) });
    };
    expect(mount(onePage(across(0, 0, [counter(), counter()]))).key(0, 1).texts).toEqual(["0"]);
  });
});

describe("one key that changes UI state, placed at two places", () => {
  const count = state({ initial: 0, on: { up: (n: number) => n + 1 } });
  const refusal = (first: string, second: string, why = "its presses change UI state") =>
    `The key at ${first} is also at ${second}, and ${why}, which the two would share. Call its factory once for each place, or make the state outside and pass it to each.`;

  it("is refused when the deck mounts if its presses are values", () => {
    const counter = key({ read: (view) => view.state(count), show: (n) => label(String(n)), tap: count.up() });
    expect(() => mount(onePage(at(0, 0, counter), at(0, 1, counter)))).toThrow(refusal("p 0,0", "p 0,1"));
  });

  it("is refused across pages too", () => {
    const counter = key({ show: () => label("x"), hold: [openApp("a"), count.up()] });
    const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("a", [at(0, 0, counter)]), page("b", [at(3, 8, counter)])] });
    expect(() => mount(deck)).toThrow(refusal("a 0,0", "b 3,8"));
  });

  it("is refused when the deck mounts if its presses are functions, which cannot be read, rather than at a press on the device", () => {
    const counter = key({ read: (view) => view.state(count), show: () => label("count"), tap: (on) => (on > 0 ? count.up() : openApp("x")) });
    expect(() => mount(onePage(at(0, 0, counter), at(2, 3, counter)))).toThrow(refusal("p 0,0", "p 2,3", "its presses are functions, so they may change UI state"));
  });

  it("is fine when its presses only fire actions", () => {
    const recording = recordingWorld();
    const launcher = key({ show: () => label("app"), tap: openApp("com.example") });
    const running = mountDeck(onePage(at(0, 0, launcher), at(0, 1, launcher)), {  at: MONDAY, world: recording.world });
    tap(running, 0, 1);
    expect(recording.runs.map((run) => run.request.action)).toEqual(["openApp"]);
  });

  it("is fine for one key placed once whose presses are functions", () => {
    const counter = key({ read: (view) => view.state(count), show: (n) => label(String(n)), tap: () => count.up() });
    const running = mount(oneKey(counter));
    tap(running, 0, 0);
    expect(running.key(0, 0).texts).toEqual(["1"]);
  });
});

describe("what the layout refuses", () => {
  const blank = () => key({ show: () => null });

  it("refuses two keys at one place", () => {
    expect(() => mount(onePage(at(1, 1, blank()), at(1, 1, blank())))).toThrow("Two keys are placed at p 1,1.");
  });

  it("allows a container over keys, and refuses one over another container", () => {
    const row = () => container({ area: { rows: 1, columns: 3 }, shows: () => undefined, content: () => [] });
    expect(() => mount(onePage(across(0, 0, [blank(), blank()]), at(0, 0, row())))).not.toThrow();
    expect(() => mount(onePage(at(0, 0, row()), at(0, 2, row())))).toThrow("The container at p 0,2 overlaps the container at p 0,0.");
  });

  it("refuses a place off the grid, and a container that runs off it", () => {
    expect(() => mount(onePage(at(4, 0, blank())))).toThrow("The key at p 4,0 does not fit on the deck");
    expect(() => mount(onePage(at(0, 7, container({ area: { rows: 1, columns: 3 }, shows: () => undefined, content: () => [] }))))).toThrow(
      "The container at p 0,7 does not fit on the deck",
    );
  });

  it("refuses two pages with one name", () => {
    expect(() => mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", []), page("p", [])] }))).toThrow('Two pages are named "p".');
  });

  it("refuses a start page no page has", () => {
    expect(() => mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("work", [])], start: () => "home" }))).toThrow(
      'The deck\'s start shows the page "home", but no page has that name. The pages are "work".',
    );
  });

  it("refuses a press value that shows a page no page has, when the deck mounts", () => {
    expect(() => mount(oneKey(key({ show: () => null, tap: showPage("nowhere") })))).toThrow('The key at p 0,0 shows the page "nowhere"');
  });

  it("refuses a press function that shows a page no page has, when pressed", () => {
    const running = mount(oneKey(key({ show: () => null, tap: (): Do => showPage("nowhere") })));
    expect(() => { tap(running, 0, 0); }).toThrow('The key at p 0,0 shows the page "nowhere"');
  });

  it("refuses a page the device shows that the deck lacks", () => {
    const running = mount(onePage());
    expect(() => { running.pageShown("nowhere"); }).toThrow('The device shows the page "nowhere", but no page has that name.');
  });
});

describe("two different actions with one name", () => {
  // Bug (#195): `fired`, `failRun` and the log tell actions apart by name, so two actions named
  // alike on one deck could not be told apart and `failRun` could fail the wrong one.
  const ownOpenUrl = () => defineActions({ openUrl: action<string>(() => undefined) }).openUrl;
  const refusal = (first: string, second: string) =>
    `${first} fires an action named "openUrl", and ${second} fires a different action with that name.`;

  it("are refused when the deck mounts if both are fired by presses that are values", () => {
    const own = ownOpenUrl();
    const deck = onePage(at(0, 0, key({ show: () => label("a"), tap: openUrl("omnifocus:///forecast") })), at(0, 1, key({ show: () => label("b"), tap: own("x") })));
    expect(() => mount(deck)).toThrow(refusal("The key at p 0,0", "the key at p 0,1"));
    expect(() => mount(deck)).toThrow("give one of them another name where it is made with defineActions");
  });

  it("are refused at the first press that fires the second, if its press is a function", () => {
    const own = ownOpenUrl();
    const running = mount(
      onePage(at(0, 0, key({ show: () => label("a"), tap: openUrl("omnifocus:///forecast") })), at(0, 1, key({ show: () => label("b"), tap: (): Do => own("x") }))),
    );
    tap(running, 0, 0);
    expect(() => { tap(running, 0, 1); }).toThrow(refusal("The key at p 0,0", "the key at p 0,1"));
  });

  it("refuse a press whole: none of its effects happen", () => {
    const own = ownOpenUrl();
    const recording = recordingWorld();
    const running = mountDeck(
      onePage(at(0, 0, key({ show: () => label("a"), tap: openUrl("omnifocus:///forecast") })), at(0, 1, key({ show: () => label("b"), tap: (): Do[] => [openApp("x"), own("y")] }))),
      {  at: MONDAY, world: recording.world },
    );
    tap(running, 0, 0);
    expect(() => { tap(running, 0, 1); }).toThrow("different action with that name");
    expect(recording.runs.map((run) => run.request.action)).toEqual(["openUrl"]);
  });

  it("allow the same action fired from two places, as a value and as a function", () => {
    const recording = recordingWorld();
    const running = mountDeck(
      onePage(at(0, 0, key({ show: () => label("a"), tap: openUrl("omnifocus:///forecast") })), at(0, 1, key({ show: () => label("b"), tap: (): Do => openUrl("omnifocus:///inbox") }))),
      {  at: MONDAY, world: recording.world },
    );
    tap(running, 0, 0);
    tap(running, 0, 1);
    expect(recording.runs.map((run) => run.request.action)).toEqual(["openUrl", "openUrl"]);
  });

  it("allow a deck's own openUrl when the built-in is not used", () => {
    const own = ownOpenUrl();
    const recording = recordingWorld();
    const running = mountDeck(onePage(at(0, 0, key({ show: () => label("a"), tap: own("x") }))), {  at: MONDAY, world: recording.world });
    tap(running, 0, 0);
    expect(recording.runs.map((run) => run.request.action)).toEqual(["openUrl"]);
  });
});
