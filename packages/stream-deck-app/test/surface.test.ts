/**
 * The surface against the emulated app: the device's events reach the
 * running deck as the contract's inputs, its frames reach the device as
 * images, and nothing is sent that did not change.
 *
 * - A slot that appears is matched to a control by its coordinates and its
 *   image is sent; a slot of another page flips the deck to that page.
 * - A key or dial going down and coming up is a tap or a hold by the deck's
 *   clock, which follows the wall clock the surface is given.
 * - A moving tree is redrawn on the frame tick; a still deck sends nothing
 *   and sets no timer beyond what next falls due.
 * - A refusal at a press is logged, and the plugin goes on.
 * - The deck's page and the device's stay in step. The emulated app answers
 *   page requests, swipes and the install as the real app was seen to
 *   (`findings/08-device-checks.md`, "After #170: install path and page
 *   switching"): a page the deck moves to on a press is asked of the device
 *   by its index at key-up, the device's answer does not echo back, an
 *   earlier answer landing late does not move the deck back, and whatever
 *   order a swipe and a pending switch land in, the deck ends on the page
 *   the device ends on.
 *
 * @see https://docs.elgato.com/streamdeck/sdk/references/events-received
 */
import { BEAT_MS, FRAME_MS, HOLD_MS, IMAGES_PER_SECOND, STREAM_DECK_PLUS_XL, action, at, defineActions, defineDeck, defineSource, describeDeck, dial, key, openUrl, page, showPage, state, stripLayer, type Deck, type Node, type World } from "@liquideck/core";
import { describe, expect, it } from "vitest";

import {
  INSTALLED_MS,
  SWITCH_DELAY_MS,
  profileLayout,
  type AppListeners,
  type SlotAppearance,
  type EmulatedStreamDeckApp,
  type StreamDeckApp,
  type SwipeDirection,
} from "../src/index.js";
import { emulateWithInternals, type EmulatedAppSettings } from "../src/emulator.js";
import { hostInspectableDeck, type InspectableHostedDeck } from "../src/surface.js";
import { FAKE_TIME_START, between, fakeTime, seededRandom, seededSwitchDelays, type FakeTime } from "./fake-time.js";

/** A tree that shows one string. */
const label = (text: string): Node => ({ type: "text", x: 72, y: 72, children: [text] });

/** A world that records runs and answers nothing; it has nothing kept and accepts keeping. */
function recording(): { readonly world: World; readonly fired: string[] } {
  const fired: string[] = [];
  return {
    fired,
    world: {
      perform: (request) => {
        fired.push(`${request.action}${request.hasPayload ? ` ${JSON.stringify(request.payload)}` : ""}`);
        return Promise.resolve(undefined);
      },
      fetch: () => new Promise(() => undefined),
      connect: () => new Promise(() => undefined),
      load: () => Promise.resolve(undefined),
      keep: () => Promise.resolve(),
    },
  };
}

const { fire } = defineActions({ fire: action<string>(() => undefined) });

/** How {@link host} sets up the app and the surface, past the deck. */
interface HostSetup {
  /** The deck the installed profile was packed from, when not the hosted deck: a profile left from an older pack. */
  readonly profileDeck?: Deck;
  /** The world, when not one that records runs and answers nothing. */
  readonly world?: World;
  /** The FIFO limit; defaults to 1 s, so a test sending a page at once is not bound by the beat. */
  readonly maxBacklogMs?: number;
  /** The page request delays; defaults to the app model's. */
  readonly switchDelayMs?: EmulatedAppSettings["switchDelayMs"];
  /** What the surface is hosted on, made from the emulated app: the emulated app itself by default. */
  readonly app?: (emulated: EmulatedStreamDeckApp) => StreamDeckApp;
}

/**
 * Host a deck on an emulated app with a hand-driven clock, install the plugin,
 * and wait until the device shows the profile's first page and its first
 * frame has gone out.
 */
function host(deck: Deck, setup: HostSetup = {}) {
  const time: FakeTime = fakeTime();
  const app = emulateWithInternals({
    profile: profileLayout(describeDeck(setup.profileDeck ?? deck)),
    now: time.now,
    setTimer: time.setTimer,
    maxBacklogMs: setup.maxBacklogMs ?? 1_000,
    ...(setup.switchDelayMs === undefined ? {} : { switchDelayMs: setup.switchDelayMs }),
  });
  const logged: string[] = [];
  const { world, fired } = recording();
  const hosted: InspectableHostedDeck = hostInspectableDeck(setup.app?.(app) ?? app, deck, {
    world: setup.world ?? world,
    log: (line, cause) => { logged.push(cause === undefined ? line : `${line}: ${cause instanceof Error ? cause.message : JSON.stringify(cause)}`); },
    now: time.now,
    setTimer: time.setTimer,
  });
  app.install();
  // Start ordinary behavior checks after the initial physical frame has had
  // one budget beat to drain. Burst behavior has its own default-FIFO test.
  time.advance(INSTALLED_MS + BEAT_MS);
  return { time, app, hosted, logged, fired };
}

/** A deck of two pages with the given key at 0,0 on `home`, and a page `away` after it. */
const oneKey = (control: ReturnType<typeof key>) =>
  defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [at(0, 0, control)]), page("away", [at(0, 0, key({ show: () => label("away") }))])] });

const KEY_0_0 = { kind: "key", row: 0, column: 0 } as const;

describe("slots", () => {
  it("send every visible key's image when the page appears, once, and nothing more while nothing changes", () => {
    const { time, app } = host(oneKey(key({ show: () => label("hi") })));
    expect(app.imageCommands.filter((call) => call.kind === "key")).toHaveLength(36);
    expect(app.imageCommands.filter((call) => call.kind === "slice")).toHaveLength(6);
    expect(app.imageAt(app.slotAt(KEY_0_0))).toMatch(/^data:image\/svg\+xml;base64,/);
    time.advance(60_000);
    expect(app.imageCommands).toHaveLength(42);
  });

  it("send the slices too when the deck draws on the strip", () => {
    const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [])], dials: { 2: dial({ show: () => label("two") }) } });
    const { app } = host(deck);
    expect(app.imageCommands.filter((call) => call.kind === "slice")).toHaveLength(6);
  });

  it("flip the deck to the page a swipe shows, and draw it", () => {
    const { time, app, hosted } = host(oneKey(key({ show: () => label("home") })));
    const home = app.imageAt(app.slotAt(KEY_0_0));
    app.swipe("next");
    time.flush();
    expect(hosted.deck.page).toBe("away");
    expect(hosted.deck.key(0, 0).texts).toEqual(["away"]);
    expect(app.imageAt(app.slotAt(KEY_0_0))).not.toBe(home);
  });

  it("draws through a cached profile whose original logical names differ", () => {
    const older = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("nowhere", [])] });
    const { app, hosted, logged } = host(oneKey(key({ show: () => label("home") })), { profileDeck: older });
    expect(logged).toEqual([]);
    expect(hosted.deck.page).toBe("home");
    expect(app.imageCommands).toHaveLength(42);
    expect(app.pageRequests).toEqual([]);
  });

  it("send a hidden control nothing, and its image again when it appears, whether or not it changed", () => {
    const { time, app } = host(oneKey(key({ show: () => label("home") })));
    const first = app.slotAt(KEY_0_0);
    app.swipe("next");
    time.advance(BEAT_MS);
    const away = app.slotAt(KEY_0_0);
    app.swipe("previous");
    time.advance(BEAT_MS);
    const again = app.slotAt(KEY_0_0);
    // The emulation reports an image for a slot that is not visible, so no image went to a hidden one.
    expect(app.imageCommands.filter((call) => [first, away, again].includes(call.slot)).map((call) => call.slot)).toEqual([first, away, again]);
    expect(app.imageAt(again)).toBe(app.imageAt(first));
  });

  it("send every image again when the device is replugged", () => {
    const { time, app } = host(oneKey(key({ show: () => label("home") })));
    app.replug();
    time.flush();
    expect(app.imageCommands).toHaveLength(84);
  });

  it("ignore a slot placed by hand off the deck's grid", () => {
    const { time, app } = host(oneKey(key({ show: () => label("home") })));
    app.placeOnAnotherDevice({ row: 9, column: 9 });
    time.flush();
    expect(app.imageCommands).toHaveLength(42);
  });
});

describe("presses", () => {
  const pressable = () => oneKey(key({ show: () => label("k"), down: fire("down"), up: fire("up"), tap: fire("tap"), hold: fire("hold") }));

  it("reach the deck as down and up, a tap when released before HOLD_MS on the wall clock", () => {
    const { time, app, fired } = host(pressable());
    app.keyDown({ row: 0, column: 0 });
    time.advance(HOLD_MS - 1);
    app.keyUp({ row: 0, column: 0 });
    expect(fired).toEqual(['fire "down"', 'fire "tap"', 'fire "up"']);
  });

  it("are a hold when released at HOLD_MS or later, decided at key-up", () => {
    const { time, app, fired } = host(pressable());
    app.tap({ row: 0, column: 0 }, HOLD_MS);
    expect(fired).toEqual(['fire "down"']);
    time.advance(HOLD_MS);
    expect(fired).toEqual(['fire "down"', 'fire "hold"', 'fire "up"']);
  });

  it("reach a dial as press, hold, turn and touch, and the strip layer's tap while it draws", () => {
    const showing = state({ initial: false, on: { toggle: (on: boolean) => !on } });
    const deck = defineDeck({
      device: STREAM_DECK_PLUS_XL,
      pages: [page("p", [at(0, 0, key({ show: () => null, tap: showing.toggle() }))])],
      dials: { 3: dial({ show: () => null, press: fire("press"), hold: fire("hold"), turn: (ticks) => fire(`turn ${String(ticks)}`), tap: fire("touch") }) },
      strip: stripLayer({ read: (view) => view.state(showing), show: (on) => (on ? label("layer") : null), tap: fire("layer") }),
    });
    const { time, app, fired } = host(deck);
    app.dialDown(3);
    app.dialUp(3);
    app.dialDown(3);
    time.advance(HOLD_MS);
    app.dialUp(3);
    app.turn(3, -2);
    app.touch(3);
    app.tap({ row: 0, column: 0 });
    app.touch(1);
    expect(fired).toEqual(['fire "press"', 'fire "hold"', 'fire "turn -2"', 'fire "touch"', 'fire "layer"']);
  });

  it("redraw what the press changed, and only that", () => {
    const count = state({ initial: 0, on: { up: (n: number) => n + 1 } });
    const deck = defineDeck({
      device: STREAM_DECK_PLUS_XL,
      pages: [page("p", [at(0, 0, key({ read: (view) => view.state(count), show: (n) => label(String(n)), tap: count.up() })), at(0, 1, key({ show: () => label("still") }))])],
    });
    const { time, app } = host(deck);
    const before = app.imageCommands.length;
    app.tap({ row: 0, column: 0 });
    time.flush();
    expect(app.imageCommands.slice(before).map((call) => call.slot)).toEqual([app.slotAt(KEY_0_0)]);
  });

  it("follow a press that shows a page: the deck's page changes and its keys are drawn on the slots in view", () => {
    const deck = defineDeck({
      device: STREAM_DECK_PLUS_XL,
      pages: [page("home", [at(0, 0, key({ show: () => label("home"), tap: showPage("away") }))]), page("away", [at(0, 0, key({ show: () => label("away") }))])],
    });
    const { time, app, hosted } = host(deck);
    app.tap({ row: 0, column: 0 });
    time.flush();
    expect(hosted.deck.page).toBe("away");
    expect(hosted.deck.key(0, 0).texts).toEqual(["away"]);
  });

  it("log a refusal at a press and go on", () => {
    const deck = oneKey(key({ show: () => label("k"), tap: () => { state({ initial: 0, on: {} }); } }));
    const { time, app, logged } = host(deck);
    app.tap({ row: 0, column: 0 });
    time.flush();
    expect(logged.some((line) => line.includes("A key coming up was refused: state(...) was made while pressing the key at home 0,0"))).toBe(true);
    expect(app.imageCommands).toHaveLength(42);
  });

  it("log a key's read that throws at its down once, at the down, and not again at its release", () => {
    const reading = { broken: false };
    const deck = oneKey(key({
      read: () => {
        if (reading.broken) throw new Error("no reading");
        return "ok";
      },
      show: () => label("k"),
      tap: () => [],
    }));
    const { time, app, logged } = host(deck);
    reading.broken = true;
    app.tap({ row: 0, column: 0 });
    time.flush();
    expect(logged).toEqual(["A key going down failed: no reading"]);
  });

  it("log a key's down that throws once, at the down, and still perform its tap at the release", () => {
    const deck = oneKey(key({
      show: () => label("k"),
      down: () => {
        throw new Error("down failed");
      },
      tap: () => openUrl("https://example.com/tapped"),
    }));
    const { time, app, logged, fired } = host(deck);
    app.tap({ row: 0, column: 0 });
    time.flush();
    expect(logged).toEqual(["A key going down failed: down failed"]);
    expect(fired).toHaveLength(1);
  });

  it("log a press that builds a URL openUrl refuses as a refused press, and fire nothing", () => {
    const deck = oneKey(key({ show: () => label("Open"), tap: () => openUrl("task a") }));
    const { time, app, logged, fired } = host(deck);
    app.tap({ row: 0, column: 0 });
    time.flush();
    expect(logged).toEqual(['A key coming up was refused: "task a" is not a URL with a scheme, such as "omnifocus:///forecast".']);
    expect(fired).toEqual([]);
  });
});

describe("frames", () => {
  const turning = (text: string): Node => ({ type: "animate", period: 1_000, rotate: [0, 360], children: [label(text)] });

  it("redraw a moving tree on the frame tick, and a still deck not at all", () => {
    const { time, app } = host(oneKey(key({ show: () => turning("x") })));
    const before = app.imageCommands.length;
    time.advance(FRAME_MS * 4);
    const moving = app.imageCommands.slice(before);
    expect(moving).toHaveLength(4);
    expect(moving.every((call) => call.slot === app.slotAt(KEY_0_0))).toBe(true);
    expect(new Set(moving.map((call) => call.image)).size).toBe(4);
  });

  // Question #328: a one-shot animation that starts after a delay, with nothing
  // else due (no expiry, timer, poll or connection), must wake the surface at
  // its start. Before then the tree holds its first end and is still.
  it("wake when a delayed animation starts moving, with nothing else due, and draw frames from then on", () => {
    /** A beat 5 s after install has settled, so the start is on the beat and well after the first frame. */
    const startsAt = Math.ceil((FAKE_TIME_START + INSTALLED_MS + BEAT_MS + 5_000) / BEAT_MS) * BEAT_MS;
    const { time, app } = host(oneKey(key({ show: () => ({ type: "animate", start: new Date(startsAt), duration: 2_000, rotate: [0, 90], children: [label("x")] }) })), {});
    const before = app.imageCommands.length;
    time.advance(startsAt - time.now() - 1);
    expect(app.imageCommands).toHaveLength(before);
    time.advance(1 + FRAME_MS * 4);
    const moving = app.imageCommands.slice(before);
    expect(moving.length).toBeGreaterThanOrEqual(4);
    expect(moving.every((call) => call.slot === app.slotAt(KEY_0_0))).toBe(true);
  });

  it("wake a strip layer at its delayed animation start when nothing else is due", () => {
    const startsAt = Math.ceil((FAKE_TIME_START + INSTALLED_MS + BEAT_MS + 5_000) / BEAT_MS) * BEAT_MS;
    const deck = defineDeck({
      device: STREAM_DECK_PLUS_XL,
      pages: [page("p", [])],
      strip: stripLayer({ show: () => ({ type: "animate", start: new Date(startsAt), duration: 0, translate: [[0, 0], [0, 100]], children: [label("layer")] }) }),
    });
    const { time, app } = host(deck);
    const before = app.imageCommands.length;
    time.advance(startsAt - time.now() - 1);
    expect(app.imageCommands).toHaveLength(before);
    time.advance(1);
    const drawn = app.imageCommands.slice(before);
    expect(drawn.length).toBeGreaterThan(0);
    expect(drawn.every((call) => call.kind === "slice")).toBe(true);
  });

  it("wake for an animation before a later expiry", () => {
    const startsAt = Math.ceil((FAKE_TIME_START + INSTALLED_MS + BEAT_MS + 5_000) / BEAT_MS) * BEAT_MS;
    const note = state({ initial: "initial", on: { set: () => "set" }, expires: (value) => (value === "set" ? new Date(startsAt + 1_000) : undefined) });
    const deck = oneKey(key({
      read: (view) => view.state(note),
      show: () => ({ type: "animate", start: new Date(startsAt), duration: 0, translate: [[0, 0], [0, 100]], children: [label("x")] }),
      tap: note.set(),
    }));
    const { time, app } = host(deck);
    app.tap({ row: 0, column: 0 });
    time.flush();
    const before = app.imageCommands.length;
    time.advance(startsAt - time.now() - 1);
    expect(app.imageCommands).toHaveLength(before);
    time.advance(1);
    expect(app.imageCommands.slice(before).map((call) => call.slot)).toEqual([app.slotAt(KEY_0_0)]);
  });

  // Question #328: a zero-length one-shot changes the pose at its start (first end to second end),
  // though it never moves, so its start must wake the surface to draw the new pose.
  it("wake at the start of a zero-length one-shot animation, and draw the pose it jumps to", () => {
    const startsAt = Math.ceil((FAKE_TIME_START + INSTALLED_MS + BEAT_MS + 5_000) / BEAT_MS) * BEAT_MS;
    const { time, app } = host(oneKey(key({ show: () => ({ type: "animate", start: new Date(startsAt), duration: 0, translate: [[0, 0], [0, 100]], children: [label("x")] }) })), {});
    const before = app.imageCommands.length;
    time.advance(startsAt - time.now() - 1);
    expect(app.imageCommands).toHaveLength(before);
    time.advance(1 + FRAME_MS);
    const drawn = app.imageCommands.slice(before);
    expect(drawn).toHaveLength(1);
    expect(drawn[0]?.slot).toBe(app.slotAt(KEY_0_0));
  });

  it("wake for what next falls due when nothing moves, and draw it then", () => {
    /** When the note set by the tap expires: 5 s after the tap, once the test knows when that is. */
    let expiresAt = 0;
    const note = state({ initial: "initial", on: { set: () => "set" }, expires: (value) => (value === "set" ? new Date(expiresAt) : undefined) });
    const { time, app } = host(oneKey(key({ read: (view) => view.state(note), show: (value) => label(value), tap: note.set() })));
    // Tap on a beat, so the expiry 5 s later is on one too and falls due exactly then.
    time.advance(BEAT_MS - (time.now() % BEAT_MS));
    expiresAt = time.now() + 5_000;
    app.tap({ row: 0, column: 0 });
    time.flush();
    const before = app.imageCommands.length;
    time.advance(4_999);
    expect(app.imageCommands).toHaveLength(before);
    time.advance(1);
    expect(app.imageCommands.slice(before).map((call) => call.slot)).toEqual([app.slotAt(KEY_0_0)]);
    expect(time.pending()).toBe(0);
  });

  it("draw when the world answers, which the deck tells the surface", async () => {
    let answer: (data: { n: number }) => void = () => undefined;
    const counter = defineSource({ name: "counter", shape: { n: "integer" }, fetch: () => Promise.resolve({ n: 0 }) });
    const world: World = { perform: () => Promise.resolve(undefined), fetch: () => new Promise((resolve) => { answer = resolve; }), connect: () => new Promise(() => undefined), load: () => Promise.resolve(undefined), keep: () => Promise.resolve() };
    const { time, app } = host(oneKey(key({ read: (view) => view.data(counter).value?.n, show: (n) => label(String(n)) })), { world });
    const before = app.imageCommands.length;
    answer({ n: 7 });
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    time.flush();
    expect(app.imageCommands.slice(before).map((call) => call.slot)).toEqual([app.slotAt(KEY_0_0)]);
  });

  it("keep every key moving within the app's image queue: 36 moving keys over a second never wait longer than the emulation allows", () => {
    const everywhere = Array.from({ length: 4 }, (_, row) => Array.from({ length: 9 }, (__, column) => at(row, column, key({ show: () => turning(`${String(row)},${String(column)}`) })))).flat();
    const { time, app } = host(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", everywhere)] }), { maxBacklogMs: BEAT_MS });
    const before = app.imageCommands.length;
    time.advance(1_000);
    // After install has drained, motion keeps its existing eight frames per
    // second. The one-time physical blanks must not take away that cadence.
    const keys = app.imageCommands.slice(before).filter(command => command.kind === "key");
    expect(keys).toHaveLength(36 * 8);
    expect(app.imageCommands.filter(command => command.kind === "slice")).toHaveLength(6);
    expect(36 * 8).toBeLessThan(IMAGES_PER_SECOND);
  });

  it("stop: no timer stays, and nothing more is sent", () => {
    const { time, app, hosted } = host(oneKey(key({ show: () => turning("x") })));
    hosted.stop();
    const before = app.imageCommands.length;
    time.advance(1_000);
    expect(app.imageCommands).toHaveLength(before);
    expect(time.pending()).toBe(0);
  });

  // Regression: the app's events used to reach the stopped deck, so a swipe
  // after stop still moved it and a tap still ran its actions.
  it("stop: the app's later events are ignored, so the stopped deck neither moves nor runs anything", async () => {
    const deck = defineDeck({
      device: STREAM_DECK_PLUS_XL,
      pages: [page("home", [at(0, 0, key({ show: () => label("home"), down: fire("down"), up: fire("up"), tap: fire("tap") }))]), page("away", [])],
    });
    const { time, app, hosted, fired, logged } = host(deck);
    hosted.stop();
    app.tap({ row: 0, column: 0 });
    app.swipe("next");
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    time.advance(1_000);
    expect(app.shownPage()).toBe(1);
    expect(hosted.deck.page).toBe("home");
    expect(fired).toEqual([]);
    expect(logged).toEqual([]);
    expect(app.pageRequests).toEqual([]);
  });
});

describe("the device's page", () => {
  /**
   * Three pages in the acceptance deck's order, each with a key at 3,8 that
   * shows another page: "Home ›" on work, "‹ Work" on home and on tasks.
   */
  const threePages = () =>
    defineDeck({
      device: STREAM_DECK_PLUS_XL,
      pages: [
        page("work", [at(3, 8, key({ show: () => label("Home ›"), tap: showPage("home") }))]),
        page("home", [at(3, 8, key({ show: () => label("‹ Work"), tap: showPage("work") }))]),
        page("tasks", [at(3, 8, key({ show: () => label("‹ Work"), tap: showPage("work") }))]),
      ],
    });

  /** The key at 3,8, which shows another page on every page. */
  const PAGE_KEY = { row: 3, column: 8 } as const;

  it("ask the device for a page the deck shows on a tap, by its index, at key-up, and take the flip that follows as the answer, not a flip to echo", () => {
    const { time, app, hosted } = host(threePages(), { switchDelayMs: 50 });
    app.tap(PAGE_KEY, 100);
    expect(app.pageRequests).toEqual([]);
    time.advance(100);
    const keyUp = time.now();
    expect(hosted.deck.page).toBe("home");
    expect(app.pageRequests).toEqual([{ deviceId: app.deviceId, pageIndex: 1, at: keyUp }]);
    expect(app.shownPage()).toBe(0);
    time.advance(50);
    expect(app.shownPage()).toBe(1);
    expect(hosted.deck.page).toBe("home");
    time.advance(1_000);
    expect(app.pageRequests).toHaveLength(1);
  });

  it("follow a swipe without asking the device for the page it already shows", () => {
    const { time, app, hosted } = host(threePages());
    app.swipe("previous");
    time.flush();
    expect(hosted.deck.page).toBe("tasks");
    app.swipe("next");
    time.flush();
    expect(hosted.deck.page).toBe("work");
    expect(app.pageRequests).toEqual([]);
  });

  it("keep the deck's page when the answer to a page it asked for and then left lands first, and take the later answer when it comes", () => {
    const delays = [SWITCH_DELAY_MS.shortest, SWITCH_DELAY_MS.longest];
    const { time, app, hosted } = host(threePages(), { switchDelayMs: () => delays.shift() ?? SWITCH_DELAY_MS.shortest });
    app.tap(PAGE_KEY);
    time.advance(10);
    // The key at 3,8 now draws home's "‹ Work": the deck is on home while the device still shows work.
    app.tap(PAGE_KEY);
    expect(hosted.deck.page).toBe("work");
    expect(app.pageRequests.map((request) => request.pageIndex)).toEqual([1, 0]);
    time.advance(SWITCH_DELAY_MS.shortest - 10);
    expect(app.shownPage()).toBe(1);
    expect(hosted.deck.page).toBe("work");
    time.advance(SWITCH_DELAY_MS.longest);
    expect(app.shownPage()).toBe(0);
    expect(hosted.deck.page).toBe("work");
    expect(app.pageRequests).toHaveLength(2);
  });

  /**
   * A tap that asks for a page, and a swipe, with the swipe before the
   * switch lands or after it: the two orderings of the two flips the
   * surface must tolerate. Each expected page is worked out by hand from
   * the swipe rule (next and previous, wrapping) and the deck's keys.
   */
  const races: readonly { from: string; swipe: SwipeDirection; when: "before the switch lands" | "after the switch lands"; ends: string }[] = [
    { from: "work", swipe: "next", when: "before the switch lands", ends: "home" },
    { from: "work", swipe: "previous", when: "before the switch lands", ends: "home" },
    { from: "work", swipe: "next", when: "after the switch lands", ends: "tasks" },
    { from: "work", swipe: "previous", when: "after the switch lands", ends: "work" },
    { from: "home", swipe: "next", when: "before the switch lands", ends: "work" },
    { from: "home", swipe: "previous", when: "before the switch lands", ends: "work" },
    { from: "home", swipe: "next", when: "after the switch lands", ends: "home" },
    { from: "home", swipe: "previous", when: "after the switch lands", ends: "tasks" },
    { from: "tasks", swipe: "next", when: "before the switch lands", ends: "work" },
    { from: "tasks", swipe: "previous", when: "before the switch lands", ends: "work" },
    { from: "tasks", swipe: "next", when: "after the switch lands", ends: "home" },
    { from: "tasks", swipe: "previous", when: "after the switch lands", ends: "tasks" },
  ];

  for (const race of races) {
    it(`end on the device's page after a tap on ${race.from} and a ${race.swipe} swipe ${race.when}: ${race.ends}`, () => {
      const { time, app, hosted, logged } = host(threePages(), { switchDelayMs: SWITCH_DELAY_MS.longest });
      if (race.from === "home") app.swipe("next");
      if (race.from === "tasks") app.swipe("previous");
      time.flush();
      expect(app.shownPage()).toBe(["work", "home", "tasks"].indexOf(race.from));
      app.tap(PAGE_KEY);
      time.advance(race.when === "before the switch lands" ? SWITCH_DELAY_MS.longest - 1 : SWITCH_DELAY_MS.longest);
      app.swipe(race.swipe);
      time.advance(1_000);
      expect(app.shownPage()).toBe(["work", "home", "tasks"].indexOf(race.ends));
      expect(hosted.deck.page).toBe(race.ends);
      expect(app.pageRequests).toHaveLength(1);
      expect(logged).toEqual([]);
    });
  }

  it("end on the device's page over any interleaving of taps, swipes and the page requests they cause (300 seeded scripts)", () => {
    for (let seed = 1; seed <= 300; seed += 1) {
      const random = seededRandom(seed);
      const { time, app, hosted, logged } = host(threePages(), { switchDelayMs: seededSwitchDelays(random) });
      const script: string[] = [];
      const tapsAt = new Set<number>();
      const steps = between(random, 1, 16);
      for (let step = 0; step < steps; step += 1) {
        const roll = random();
        if (roll < 0.35) {
          script.push("tap");
          tapsAt.add(time.now());
          app.tap(PAGE_KEY);
        } else if (roll < 0.6) {
          const direction: SwipeDirection = random() < 0.5 ? "next" : "previous";
          script.push(direction);
          app.swipe(direction);
        } else {
          const ms = between(random, 0, 150);
          script.push(`wait ${String(ms)}`);
          time.advance(ms);
        }
        // With no switch pending, nothing is left to land, so the deck must already show the device's page.
        if (app.pendingSwitches() === 0) expect(hosted.deck.page, `seed ${String(seed)}: ${script.join(", ")}`).toBe(["work", "home", "tasks"][app.shownPage() ?? -1]);
      }
      time.advance(1_000);
      const context = `seed ${String(seed)}: ${script.join(", ")}`;
      expect(app.pendingSwitches(), context).toBe(0);
      expect(hosted.deck.page, context).toBe(["work", "home", "tasks"][app.shownPage() ?? -1]);
      // Requests come only at a tap's key-up, never as an echo of a flip.
      expect(app.pageRequests.every((request) => tapsAt.has(request.at)), context).toBe(true);
      expect(logged, context).toEqual([]);
    }
  });

  it("move the device with a tap on home's ‹ Work, so the next swipe goes from work (regression: finding 08, 11:00:08, the device stayed on home)", () => {
    const { time, app, hosted } = host(threePages());
    app.swipe("next");
    time.flush();
    app.tap(PAGE_KEY);
    // Before the fix the device was asked nothing and stayed on home.
    expect(app.pageRequests.map((request) => request.pageIndex)).toEqual([0]);
    time.advance(SWITCH_DELAY_MS.longest);
    expect(app.shownPage()).toBe(0);
    // A right-to-left swipe from work now leads to home, as the user expects from what they see.
    app.swipe("next");
    time.flush();
    expect(hosted.deck.page).toBe("home");
    expect(app.pageRequests).toHaveLength(1);
  });

  it("maps cached physical indices through the current deck even when the original names differ", () => {
    const older = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p0", []), page("p1", []), page("p2", [])] });
    const { time, app, hosted } = host(threePages(), { profileDeck: older });
    expect(app.shownPage()).toBe(0);
    expect(hosted.deck.page).toBe("work");
    app.swipe("next");
    time.flush();
    expect(hosted.deck.page).toBe("home");
    expect(app.pageRequests).toEqual([]);
  });

  it("log a request the SDK fails to send and go on", async () => {
    const { app, hosted, logged } = host(threePages(), { app: (emulated) => ({ ...emulated, showDevicePage: () => Promise.reject(new Error("not declared")) }) });
    app.tap(PAGE_KEY);
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    expect(logged).toEqual([`Failed to ask the device ${app.deviceId} to show the page "home": not declared`]);
    expect(hosted.deck.page).toBe("home");
  });
});

it.each([undefined, -1, 0.5, 9, "home"])("refuses a slot without a valid installed physical page index: %j", pageIndex => {
  const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])] });
  const { app, logged } = host(deck, { app: emulated => ({
    ...emulated,
    listen(listeners) {
      emulated.listen({ ...listeners, slotAppeared(appearance) {
        // Untrusted wire data can contain the former name setting or malformed values.
        listeners.slotAppeared({ ...appearance, pageIndex } as unknown as Parameters<typeof listeners.slotAppeared>[0]);
      } });
    },
  }) });
  expect(app.imageCommands).toEqual([]);
  expect(app.pageRequests).toEqual([]);
  expect(logged.some(line => /page index.*reinstall/.test(line))).toBe(true);
});


it("shares the default whole-deck image budget with unused slices across a quick page flip, keeps blanks visible and input usable", () => {
  const count = state({ initial: 0, on: { up: (n: number) => n + 1 } });
  const counter = () => key({ read: view => view.state(count), show: n => label(String(n)), tap: count.up() });
  const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [at(0, 0, counter())]), page("away", [at(0, 0, counter())])] });
  // Use the ordinary app seam's default throwing FIFO limit, never a relaxed
  // threshold. Both clocks share the same fixed moment and timed swipe.
  const time = fakeTime();
  const app = emulateWithInternals({ profile: profileLayout(describeDeck(deck)), now: time.now, setTimer: time.setTimer, collapseInstallWait: true });
  const hosted = hostInspectableDeck(app, deck, { world: recording().world, log: () => undefined, now: time.now, setTimer: time.setTimer });
  try {
    app.install();
    time.flush();
    time.advance(20);
    app.swipe("next");
    time.flush();
    // Supersede two deferred pages before the budget permits another draw.
    // The default emulator also rejects any image addressed to a hidden slot.
    time.advance(20); app.swipe("previous"); time.flush();
    time.advance(20); app.swipe("next"); time.flush();
    time.advance(BEAT_MS);
    expect(hosted.deck.page).toBe("away");
    expect(app.imageCommands.filter(call => call.kind === "slice")).toHaveLength(12);
    for (const dial of [1, 2, 3, 4, 5, 6] as const) {
      const image = app.imageAt(app.slotAt({ kind: "slice", dial }));
      expect(Buffer.from(image?.split(",")[1] ?? "", "base64").toString()).toContain('fill="#000000"');
    }
    app.tap({ row: 0, column: 0 });
    time.advance(BEAT_MS);
    expect(hosted.deck.key(0, 0).texts).toEqual(["1"]);
    expect(app.pageRequests).toEqual([]);
  } finally { hosted.stop(); }
});

it.each([undefined, "home", 0.5, -1, 9])("revokes a valid slot and its queued blank when that same id reappears with invalid index %j", pageIndex => {
  const time = fakeTime();
  const count = state({ initial: 0, on: { up: (n: number) => n + 1 } });
  const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [at(0, 0, key({ read: view => view.state(count), show: n => label(String(n)), tap: count.up() }))])] });
  const images: string[] = [];
  const logged: string[] = [];
  let events: AppListeners | undefined;
  const app: StreamDeckApp = {
    listen(next) { events = next; },
    setKeyImage(slot) { images.push(slot); return Promise.resolve(); },
    setSliceImage(slot) { images.push(slot); return Promise.resolve(); },
    showDevicePage() { throw new Error("No navigation expected"); },
    alertSlot() { return Promise.resolve(); },
  };
  const hosted = hostInspectableDeck(app, deck, { world: recording().world, log: line => { logged.push(line); }, now: time.now, setTimer: time.setTimer });
  if (events === undefined) throw new Error("Surface must listen");
  const valid: SlotAppearance = { slot: "key", kind: "key", deviceId: "device", coordinates: { row: 0, column: 0 }, pageIndex: 0 };
  events.slotAppeared(valid);
  time.flush();
  expect(images).toEqual(["key"]);
  // Malformed wire values are intentionally outside the typed SDK contract.
  events.slotAppeared({ ...valid, pageIndex } as unknown as SlotAppearance);
  events.slotAppeared({ ...valid, slot: "slice", kind: "dial" });
  events.slotAppeared({ ...valid, slot: "slice", kind: "dial", pageIndex } as unknown as SlotAppearance);
  events.keyDown("key"); events.keyUp("key");
  time.advance(BEAT_MS);
  expect(hosted.deck.key(0, 0).texts).toEqual(["0"]);
  expect(images).toEqual(["key"]);
  events.deviceConnected();
  time.advance(BEAT_MS);
  expect(images).toEqual(["key"]);
  expect(logged.some(line => /page index.*reinstall/.test(line))).toBe(true);
  // A corrected reappearance binds again, without requiring a new slot id.
  events.slotAppeared(valid); time.advance(BEAT_MS);
  events.keyDown("key"); events.keyUp("key"); time.advance(BEAT_MS);
  expect(hosted.deck.key(0, 0).texts).toEqual(["1"]);
  hosted.stop();
});
