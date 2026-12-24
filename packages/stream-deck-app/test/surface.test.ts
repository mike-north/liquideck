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
import { BEAT_MS, FRAME_MS, HOLD_MS, IMAGES_PER_SECOND, Lines, STREAM_DECK, STREAM_DECK_PLUS_XL, Words, action, at, container, defineActions, defineDeck, defineSource, describeDeck, dial, key, noSecrets, openUrl, page, showPage, state, stripLayer, type Deck, type Node, type World } from "@liquideck/core";
import { describe, expect, it, vi } from "vitest";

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
import { FAKE_TIME_START, between, earlyNodeTime, fakeTime, nodeTime, seededRandom, seededSwitchDelays, type FakeTime } from "./fake-time.js";

describe("an unanswered page request", () => {
  /** The visible page and requested page have distinguishable actions. */
  const deck = () => defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [
    page("work", [at(0, 0, key({ show: () => label("work"), tap: fire("work") })), at(3, 8, key({ show: () => label("home"), tap: showPage("home") }))]),
    page("home", [at(0, 0, key({ show: () => label("home"), tap: fire("home") }))]),
    page("tasks", []),
  ] });

  it("delivers a press to the visible page while the request is held", () => {
    const { app, fired } = host(deck(), { app: emulated => ({ ...emulated, showDevicePage: () => new Promise<void>(() => { /* The app is waiting for the user. */ }) }) });
    app.tap({ row: 3, column: 8 });
    app.tap({ row: 0, column: 0 });
    expect(fired).toEqual(['fire "work"']);
  });

  it("delivers a held turn-only dial's ticks to the observed page while a request is pending", () => {
    const deck = defineDeck({
      device: STREAM_DECK_PLUS_XL,
      pages: [page("work", [at(0, 0, key({ show: () => label("next"), tap: showPage("home") }))]), page("home", [])],
      dials: { 1: dial({ show: () => label("dial"), turn: (ticks, _it, view) => fire(`${view.page} ${String(ticks)}`) }) },
    });
    const { app, fired, hosted, time } = host(deck, { switchDelayMs: 100 });
    app.dialDown(1);
    app.turn(1, 1);
    app.tap(KEY_0_0);
    expect(hosted.deck.page).toBe("home");
    expect(app.shownPage()).toBe(0);
    app.turn(1, 2);
    app.dialUp(1);
    expect(fired).toEqual(['fire "work 1"', 'fire "work 2"']);
    time.advance(100);
    expect(app.shownPage()).toBe(1);
    expect(hosted.deck.page).toBe("home");
    expect(app.pageRequests).toHaveLength(1);
  });

  it("delivers turns from a held press-capable dial after navigation cancels its press", () => {
    const deck = defineDeck({
      device: STREAM_DECK_PLUS_XL,
      pages: [page("work", [at(0, 0, key({ show: () => label("next"), tap: showPage("home") }))]), page("home", [])],
      dials: { 1: dial({
        show: () => label("dial"), press: fire("press"), end: reason => fire(reason),
        turn: (ticks, _it, view) => fire(`${view.page} ${String(ticks)}`),
      }) },
    });
    const { app, fired, hosted, time } = host(deck, { switchDelayMs: 100 });
    app.dialDown(1);
    app.turn(1, 1);
    app.tap(KEY_0_0);
    expect(hosted.deck.page).toBe("home");
    expect(app.shownPage()).toBe(0);
    app.turn(1, 2);
    app.dialUp(1);
    expect(fired).toEqual(['fire "work 1"', 'fire "cancelled"', 'fire "work 2"']);
    time.advance(100);
    expect(hosted.deck.page).toBe("home");
    expect(app.shownPage()).toBe(1);
    expect(app.pageRequests).toHaveLength(1);
  });

  it("follows an answer within the bound after a press on the visible page", () => {
    let answer: (() => void) | undefined;
    const { app, hosted, time, fired } = host(deck(), { app: emulated => ({ ...emulated,
      showDevicePage: (deviceId, index) => new Promise<void>(resolve => { answer = () => { void emulated.showDevicePage(deviceId, index).then(resolve); }; }),
    }) });
    app.tap({ row: 3, column: 8 });
    app.tap({ row: 0, column: 0 });
    expect(fired).toEqual(['fire "work"']);
    expect(hosted.deck.page).toBe("work");
    time.advance(1_000);
    answer?.();
    time.advance(SWITCH_DELAY_MS.longest);
    expect(app.shownPage()).toBe(1);
    expect(hosted.deck.page).toBe("home");
    time.advance(3_000);
    const image = app.imageAt(app.slotAt({ kind: "key", row: 0, column: 0 })) ?? "";
    expect(Buffer.from(image.split(",")[1] ?? "", "base64").toString()).toContain("home");
    app.tap({ row: 0, column: 0 });
    expect(fired).toEqual(['fire "work"', 'fire "home"']);
    expect(app.pageRequests).toHaveLength(1);
  });

  it("follows the answer after the visible page's page key is pressed again", () => {
    const { app, hosted, time } = host(deck(), { switchDelayMs: 100 });
    app.tap({ row: 3, column: 8 });
    app.tap({ row: 3, column: 8 }, 200);
    expect(hosted.deck.page).toBe("work");
    expect(app.pageRequests).toHaveLength(1);
    time.advance(100);
    expect(app.shownPage()).toBe(1);
    expect(hosted.deck.page).toBe("home");
    expect(app.pageRequests).toHaveLength(1);
  });

  it("returns to the observed page after five seconds, follows a swipe back, and accepts a late answer", () => {
    let answer: (() => void) | undefined;
    const { app, hosted, time, logged } = host(deck(), { app: emulated => ({ ...emulated,
      showDevicePage: (deviceId, index) => new Promise<void>(resolve => { answer = () => { void emulated.showDevicePage(deviceId, index).then(resolve); }; }),
    }) });
    app.tap({ row: 3, column: 8 });
    time.advance(4_999);
    expect(hosted.deck.page).toBe("home");
    expect(logged).toHaveLength(0);
    time.advance(1);
    expect(hosted.deck.page).toBe("work");
    expect(logged.filter(line => line.includes("unanswered"))).toHaveLength(1);
    expect(logged[0]).toContain('"work"');
    time.advance(1_000);
    expect(logged.filter(line => line.includes("unanswered"))).toHaveLength(1);
    app.swipe("previous");
    time.flush();
    app.swipe("next");
    time.flush();
    expect(hosted.deck.page).toBe("work");
    answer?.();
    time.advance(1_000);
    expect(app.shownPage()).toBe(1);
    expect(hosted.deck.page).toBe("home");
  });
});

/** A tree that shows one string. */
const label = (text: string): Node => ({ type: "text", x: 72, y: 72, children: [text] });

/** A world that records runs and answers nothing; it has nothing kept and accepts keeping. */
function recording(): { readonly world: World; readonly fired: string[] } {
  const fired: string[] = [];
  return {
    fired,
    world: {
      secrets: noSecrets,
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
  /** The shared clock, defaulting to fractional timers unless the test supplies Node's timer rules. */
  readonly time?: FakeTime;
  /** The surface wall clock, when it can step independently of elapsed timers and device queue time. */
  readonly wallNow?: () => number;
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
  const time: FakeTime = setup.time ?? fakeTime();
  const app = emulateWithInternals({
    profile: profileLayout(describeDeck(setup.profileDeck ?? deck)),
    now: setup.wallNow ?? time.now,
    timer: time.timer,
    maxBacklogMs: setup.maxBacklogMs ?? 1_000,
    ...(setup.switchDelayMs === undefined ? {} : { switchDelayMs: setup.switchDelayMs }),
  });
  const logged: string[] = [];
  const { world, fired } = recording();
  const hosted: InspectableHostedDeck = hostInspectableDeck(setup.app?.(app) ?? app, deck, {
    world: setup.world ?? world,
    log: (line, cause) => { logged.push(cause === undefined ? line : `${line}: ${cause instanceof Error ? cause.message : JSON.stringify(cause)}`); },
    now: setup.wallNow ?? time.now,
    timer: time.timer,
  });
  app.install();
  // Start ordinary behavior checks after the initial physical frame has had
  // one budget beat to drain. Burst behavior has its own default-FIFO test.
  time.advance(INSTALLED_MS + BEAT_MS);
  return { time, app, hosted, logged, fired };
}

/** An immediate install exposes the first frame's full debt on one shared timer without advancing that clock. */
function immediateHost(deck: Deck, time: FakeTime, wallNow: () => number = time.now) {
  const violations: string[] = [];
  const app = emulateWithInternals({
    profile: profileLayout(describeDeck(deck)), now: wallNow, timer: time.timer, collapseInstallWait: true,
    violation: message => { violations.push(message); },
  });
  const hosted = hostInspectableDeck(app, deck, {  world: recording().world, log: () => undefined, now: wallNow, timer: time.timer });
  app.install(); time.flush();
  return { app, hosted, violations };
}

/** A deck of two pages with the given key at 0,0 on `home`, and a page `away` after it. */
const oneKey = (control: ReturnType<typeof key>) =>
  defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [at(0, 0, control)]), page("away", [at(0, 0, key({ show: () => label("away") }))])] });

const KEY_0_0 = { kind: "key", row: 0, column: 0 } as const;

/** Drive the app seam directly so a failed command leaves the previous picture on the device. */
describe("rejected image sends", () => {
  /** Both image targets share a coordinate but own independent physical slots. */
  const keySlot: SlotAppearance = { slot: "key", kind: "key", deviceId: "device", pageIndex: 0, coordinates: { row: 0, column: 0 } };
  const sliceSlot: SlotAppearance = { ...keySlot, slot: "slice", kind: "dial" };

  /** Mount a static key with a tap-controlled picture, and let the test accept or reject each command. */
  function hostImages(setKeyImage: StreamDeckApp["setKeyImage"], setSliceImage: StreamDeckApp["setSliceImage"] = () => Promise.resolve()) {
    const count = state({ initial: 0, on: { up: (value: number) => value + 1 } });
    const time = fakeTime();
    const logged: { line: string; cause: unknown }[] = [];
    let events: AppListeners | undefined;
    const hosted = hostInspectableDeck({
      listen(next) { events = next; },
      setKeyImage, setSliceImage,
      showDevicePage: () => Promise.resolve(), alertSlot: () => Promise.resolve(),
    }, oneKey(key({ read: view => view.state(count), show: value => label(`count ${String(value)}`), tap: count.up() })), {
      world: recording().world, log: (line, cause) => { logged.push({ line, cause }); }, now: time.now, timer: time.timer,
    });
    if (events === undefined) throw new Error("The surface must listen before a slot can appear");
    return { events, hosted, logged, time };
  }

  /** Read the picture that actually reaches the app, independently of core's rendered state. */
  function imageSvg(image: string | undefined): string {
    return Buffer.from(image?.split(",")[1] ?? "", "base64").toString("utf8");
  }

  it("repairs a changed key without another input or change, then goes quiet", async () => {
    let visible: string | undefined;
    const send = vi.fn((_slot: string, image: string) => { visible = image; return Promise.resolve(); });
    const { events, hosted, logged, time } = hostImages(send);
    try {
      events.slotAppeared(keySlot);
      time.advance(10);
      expect(imageSvg(visible)).toContain(">count 0<");
      send.mockRejectedValueOnce(new Error("image rejected"));
      events.keyDown(keySlot.slot); events.keyUp(keySlot.slot);
      time.flush();
      await Promise.resolve();
      expect(hosted.deck.key(0, 0).texts).toEqual(["count 1"]);
      expect(imageSvg(visible)).toContain(">count 0<");
      expect(logged).toHaveLength(1);
      time.advance(1_000);
      expect(imageSvg(visible)).toContain(">count 1<");
      await Promise.resolve();
      time.advance(10_000);
      expect(send).toHaveBeenCalledTimes(3);
      expect(time.pending()).toBe(0);
    } finally { hosted.stop(); }
  });

  it("clears an unused strip slice after its first blank is rejected", async () => {
    let visible: string | undefined;
    const send = vi.fn((_slot: string, image: string) => { visible = image; return Promise.resolve(); });
    send.mockRejectedValueOnce(new Error("blank rejected"));
    const { events, hosted, logged, time } = hostImages(() => Promise.resolve(), send);
    try {
      events.slotAppeared(sliceSlot);
      time.flush();
      await Promise.resolve();
      expect(visible).toBeUndefined();
      expect(logged).toHaveLength(1);
      time.advance(1_000);
      expect(imageSvg(visible)).toContain('fill="#000000"');
      await Promise.resolve();
      time.advance(10_000);
      expect(send).toHaveBeenCalledTimes(2);
    } finally { hosted.stop(); }
  });

  it("recovers a still key on the armed animation cadence without adding moving frames", async () => {
    const moving: Node = { type: "animate", period: 1_000, rotate: [0, 360], children: [label("moving")] };
    const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [
      at(0, 0, key({ show: () => label("still") })), at(0, 1, key({ show: () => moving })),
    ])] });

    /** Compare the SDK-visible animation timestamps with and without an off-grid rejection. */
    async function observe(reject: boolean): Promise<{ motionAt: number[]; stillAt: number[] }> {
      const time = fakeTime();
      const motionAt: number[] = [];
      const stillAt: number[] = [];
      let events: AppListeners | undefined;
      const hosted = hostInspectableDeck({
        listen(next) { events = next; },
        setKeyImage(slot) {
          const elapsed = time.now() - FAKE_TIME_START;
          if (slot === "moving") motionAt.push(elapsed);
          else {
            stillAt.push(elapsed);
            if (reject && stillAt.length === 1) {
              return new Promise<void>((_, fail) => { time.timer.schedule(() => { fail(new Error("still image rejected")); }, 10); });
            }
          }
          return Promise.resolve();
        },
        setSliceImage: () => Promise.resolve(), showDevicePage: () => Promise.resolve(), alertSlot: () => Promise.resolve(),
      }, deck, { world: recording().world, log: () => undefined, now: time.now, timer: time.timer });
      try {
        if (events === undefined) throw new Error("The surface must listen before a slot can appear");
        events.slotAppeared(keySlot);
        events.slotAppeared({ ...keySlot, slot: "moving", coordinates: { row: 0, column: 1 } });
        time.advance(10);
        await Promise.resolve();
        time.advance(365);
        return { motionAt, stillAt };
      } finally { hosted.stop(); }
    }

    const control = await observe(false);
    const failure = await observe(true);
    expect(failure.motionAt).toEqual(control.motionAt);
    expect(failure.stillAt).toEqual([0, 313]);
  });

  it.each(["disappeared", "stopped"] as const)("paces repeated rejections and stops sending once the slot has %s", async (end) => {
    const send = vi.fn(() => Promise.reject(new Error("image rejected")));
    const { events, hosted, logged, time } = hostImages(send, send);
    try {
      events.slotAppeared(keySlot);
      events.slotAppeared(sliceSlot);
      time.flush();
      for (let round = 1; round <= 3; round += 1) {
        await Promise.resolve();
        time.advance(249);
        expect(send).toHaveBeenCalledTimes(2 * round);
        time.advance(1);
        expect(send).toHaveBeenCalledTimes(2 * (round + 1));
      }
      // Observe the failures before ending so both retries are already scheduled.
      await Promise.resolve();
      expect(logged.map(({ line }) => line)).toEqual([
        "Failed to set the image of key 0,0",
        "Failed to clear an unused physical slice",
      ]);
      if (end === "stopped") hosted.stop();
      else {
        events.slotDisappeared(keySlot.slot);
        events.slotDisappeared(sliceSlot.slot);
      }
      time.advance(10_000);
      expect(send).toHaveBeenCalledTimes(8);
      expect(time.pending()).toBe(0);
    } finally { hosted.stop(); }
  });

  it("reports each reason once during a slot's failure and reports it again after recovery", async () => {
    const send = vi.fn(() => Promise.resolve());
    for (const reason of ["busy", "busy", "disconnected", "busy"]) {
      send.mockRejectedValueOnce(new Error(reason));
    }
    const { events, hosted, logged, time } = hostImages(send);
    try {
      events.slotAppeared(keySlot);
      time.flush();
      for (let retry = 0; retry < 4; retry += 1) {
        await Promise.resolve();
        time.advance(250);
      }
      await Promise.resolve();
      expect(send).toHaveBeenCalledTimes(5);
      expect(logged.map(({ cause }) => String(cause))).toEqual(["Error: busy", "Error: disconnected"]);

      send.mockRejectedValueOnce(new Error("busy"));
      events.keyDown(keySlot.slot); events.keyUp(keySlot.slot);
      time.advance(10);
      await Promise.resolve();
      expect(send).toHaveBeenCalledTimes(6);
      expect(logged.map(({ cause }) => String(cause))).toEqual(["Error: busy", "Error: disconnected", "Error: busy"]);
    } finally { hosted.stop(); }
  });

  it.each(["before", "after"] as const)("never resends an older picture rejected %s a newer send", async (rejection) => {
    const visible: string[] = [];
    const send = vi.fn((_slot: string, image: string) => { visible.push(imageSvg(image)); return Promise.resolve(); });
    const older = Promise.withResolvers<undefined>();
    const { events, hosted, logged, time } = hostImages(send);
    try {
      send.mockReturnValueOnce(older.promise);
      events.slotAppeared(keySlot);
      time.advance(10);
      if (rejection === "before") {
        older.reject(new Error("older image rejected"));
        await Promise.resolve();
      }
      events.keyDown(keySlot.slot); events.keyUp(keySlot.slot);
      time.flush();
      if (rejection === "after") older.reject(new Error("older image rejected"));
      await Promise.resolve();
      time.advance(1_000);
      expect(visible).toHaveLength(1);
      expect(visible[0]).toContain(">count 1<");
      expect(send).toHaveBeenCalledTimes(2);
      expect(logged).toHaveLength(1);
    } finally { hosted.stop(); }
  });

  it.each(["disappeared", "rebound", "stopped"] as const)("ignores a late failed send after its slot has %s", async (end) => {
    const older = Promise.withResolvers<undefined>();
    const send = vi.fn(() => Promise.resolve()).mockReturnValueOnce(older.promise);
    const { events, hosted, time } = hostImages(send);
    try {
      events.slotAppeared(keySlot);
      time.advance(10);
      if (end === "stopped") hosted.stop();
      else if (end === "disappeared") events.slotDisappeared(keySlot.slot);
      else {
        events.slotAppeared({ ...keySlot, slot: "replacement" });
        time.flush();
      }
      older.reject(new Error("late image rejection"));
      await Promise.resolve();
      time.advance(1_000);
      expect(send.mock.calls).toHaveLength(end === "rebound" ? 2 : 1);
      expect(time.pending()).toBe(0);
    } finally { hosted.stop(); }
  });
});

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
    // The departed slot has no current image; its last one is in the recorded history.
    expect(app.imageAt(again)).toBe(app.imageCommands.findLast((call) => call.slot === first)?.image);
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

  it("redraws the surviving key when losing a held slot changes its state", () => {
    const status = state({ initial: "idle", on: { end: () => "ended" } });
    const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [
      at(0, 0, key({ show: () => label("mic"), end: status.end() })),
      at(0, 1, key({ read: view => view.state(status), show: label })),
    ])] });
    let events: AppListeners | undefined;
    const { app, time, hosted } = host(deck, { app: emulated => ({ ...emulated, listen(listeners) { events = listeners; emulated.listen(listeners); } }) });
    if (events === undefined) throw new Error("Surface must listen");
    const survivor = app.slotAt({ kind: "key", row: 0, column: 1 });
    const image = () => Buffer.from(app.imageAt(survivor)?.split(",")[1] ?? "", "base64").toString("utf8");
    app.keyDown(KEY_0_0);
    time.advance(1_000);
    expect(image()).toContain("idle");
    events.slotDisappeared(app.slotAt(KEY_0_0));
    expect(hosted.deck.key(0, 1).texts).toEqual(["ended"]);
    time.advance(1_000);
    expect(image()).toContain("ended");
  });

  it.each(["deck request", "swipe"])("ends the old key and dial on a %s before their physical ups", (route) => {
    const deck = defineDeck({
      device: STREAM_DECK_PLUS_XL,
      pages: [page("home", [
        at(0, 0, key({ show: () => label("mic"), down: fire("live"), tap: fire("old tap"), end: (reason: string) => fire(`mic ${reason}`) })),
        at(0, 1, key({ show: () => label("next"), tap: showPage("away") })),
      ]), page("away", [at(0, 0, key({ show: () => label("other"), tap: fire("new tap"), end: (reason: string) => fire(`new ${reason}`) }))])],
      dials: { 1: dial({ show: () => label("dial"), press: fire("press"), turn: () => fire("turn"), end: (reason: string) => fire(`dial ${reason}`) }) },
    });
    const { app, time, hosted, fired } = host(deck, { switchDelayMs: 100 });
    app.keyDown(KEY_0_0);
    app.dialDown(1);
    app.turn(1, 1);
    if (route === "swipe") {
      app.swipe("next");
    } else {
      app.tap({ row: 0, column: 1 });
      expect(hosted.deck.page).toBe("away");
      expect(app.shownPage()).toBe(0);
    }
    expect(fired).toEqual(['fire "live"', 'fire "turn"', 'fire "mic cancelled"', 'fire "dial cancelled"']);
    if (route === "deck request") {
      app.keyUp(KEY_0_0);
      app.dialUp(1);
    } else {
      // The emulator delivers the observed flip and supplies no up for the withdrawn slots.
      expect(app.shownPage()).toBe(1);
    }
    expect(hosted.deck.page).toBe("away");
    expect(fired).toEqual(['fire "live"', 'fire "turn"', 'fire "mic cancelled"', 'fire "dial cancelled"']);
    const beforeAnswer = fired.length;
    if (route === "deck request") {
      app.turn(1, 1);
      expect(fired.slice(beforeAnswer)).toEqual(['fire "turn"']);
    }
    const beforeNextPress = fired.length;
    time.advance(100);
    app.tap(KEY_0_0);
    app.dialDown(1);
    app.dialUp(1);
    expect(fired.slice(beforeNextPress)).toEqual(['fire "new tap"', 'fire "new released"', 'fire "press"', 'fire "dial released"']);
  });

  it.each(["key", "dial"] as const)("leaves the second device's %s press to its own release when two devices hold the same control", (kind) => {
    const deck = defineDeck({
      device: STREAM_DECK_PLUS_XL,
      pages: [page("home", [at(0, 0, key({ show: () => label("mic"), down: fire("live"), tap: fire("tap"), hold: fire("mute"), end: (reason) => fire(`key ${reason}`) }))])],
      dials: { 1: dial({ show: () => label("dial"), press: fire("tap"), hold: fire("mute"), end: (reason) => fire(`dial ${reason}`) }) },
    });
    let events: AppListeners | undefined;
    const { app, time, fired } = host(deck, { app: emulated => ({
      ...emulated,
      listen(listeners) { events = listeners; emulated.listen(listeners); },
      // The emulator models one device, so the second device's pictures go nowhere.
      setKeyImage: (slot, image) => slot === "second" ? Promise.resolve() : emulated.setKeyImage(slot, image),
      setSliceImage: (slot, image) => slot === "second" ? Promise.resolve() : emulated.setSliceImage(slot, image),
    }) });
    if (events === undefined) throw new Error("Surface must listen");
    const listeners = events;
    const first = app.slotAt(kind === "key" ? KEY_0_0 : { kind: "slice", dial: 1 });
    listeners.slotAppeared({ slot: "second", kind, deviceId: "second device", pageIndex: 0, coordinates: { row: 0, column: 0 } });
    const down = (slot: string) => { if (kind === "key") listeners.keyDown(slot); else listeners.dialDown(slot); };
    const up = (slot: string) => { if (kind === "key") listeners.keyUp(slot); else listeners.dialUp(slot); };
    down(first);
    down("second");
    expect(fired.at(-1)).toBe(kind === "key" ? 'fire "live"' : 'fire "dial cancelled"');
    const before = fired.length;
    up(first);
    expect(fired.slice(before)).toEqual([]);
    time.advance(HOLD_MS);
    up("second");
    expect(fired.slice(before)).toEqual(['fire "mute"', `fire "${kind} released"`]);
  });

  it("cancels a held press when its own slot disappears while another device shows the same key", () => {
    let events: AppListeners | undefined;
    const { app, fired } = host(oneKey(key({ show: () => label("mic"), down: fire("live"), end: (reason) => fire(`mic ${reason}`) })), { app: emulated => ({
      ...emulated,
      listen(listeners) { events = listeners; emulated.listen(listeners); },
    }) });
    if (events === undefined) throw new Error("Surface must listen");
    const first = app.slotAt(KEY_0_0);
    // The second device's slot is the one drawn for the control, though the first holds the press.
    events.slotAppeared({ slot: "second", kind: "key", deviceId: "second device", pageIndex: 0, coordinates: { row: 0, column: 0 } });
    events.keyDown(first);
    events.slotDisappeared(first);
    expect(fired).toEqual(['fire "live"', 'fire "mic cancelled"']);
    // A press outlasts another device's slot leaving, even the slot drawn for the control.
    events.slotAppeared({ slot: "third", kind: "key", deviceId: "third device", pageIndex: 0, coordinates: { row: 0, column: 0 } });
    events.keyDown("second");
    events.slotDisappeared("third");
    expect(fired.slice(2)).toEqual(['fire "live"']);
    events.keyUp("second");
    expect(fired.slice(2)).toEqual(['fire "live"', 'fire "mic released"']);
  });

  it("performs nothing when a turn-only dial comes up beside a dial with a press", () => {
    const deck = defineDeck({
      device: STREAM_DECK_PLUS_XL, pages: [page("home", [])],
      dials: {
        1: dial({ show: () => label("turn"), turn: () => fire("turn") }),
        2: dial({ show: () => label("press"), press: fire("press") }),
      },
    });
    const { app, fired, logged } = host(deck);
    app.dialDown(2);
    app.dialDown(1);
    app.dialUp(1);
    expect(fired).toEqual([]);
    app.dialUp(2);
    expect(fired).toEqual(['fire "press"']);
    expect(logged).toEqual([]);
  });

  it.each([false, true])("ends presses when a swipe withdraws their slots before core changes page (clock callback throws: %s)", (clockThrows) => {
    const time = fakeTime();
    let wallStep = 0;
    let brokenAt = Infinity;
    const fragile = container({
      area: { rows: 1, columns: 1 },
      shows: view => {
        if (view.now.getTime() >= brokenAt) throw new Error("cannot show the unrelated container");
        return undefined;
      },
      content: () => [],
    });
    const deck = defineDeck({
      device: STREAM_DECK_PLUS_XL,
      pages: [page("work", [
        at(0, 0, key({ show: () => label("mic"), down: fire("live"), tap: fire("tap"), end: reason => fire(`mic ${reason}`) })),
        at(0, 1, key({ show: () => label("home"), tap: showPage("home") })),
        at(0, 2, key({ show: () => label("tasks"), tap: showPage("tasks") })),
        at(0, 3, fragile),
      ]), page("home", [at(0, 0, key({ show: () => label("home"), tap: fire("home tap") }))]),
      page("tasks", [at(0, 0, key({ show: () => label("tasks"), tap: fire("tasks tap") }))])],
      dials: { 1: dial({ show: () => label("dial"), press: fire("press"), end: reason => fire(`dial ${reason}`) }) },
    });
    const switchDelays = [SWITCH_DELAY_MS.longest, 50, 100];
    const { app, hosted, fired, logged } = host(deck, {
      time, wallNow: () => time.now() + wallStep,
      switchDelayMs: request => switchDelays[request.pageIndex] ?? SWITCH_DELAY_MS.longest,
    });
    app.tap({ row: 0, column: 1 });
    app.tap({ row: 0, column: 2 });
    expect(app.pageRequests.map(request => request.pageIndex)).toEqual([1, 2]);
    expect(app.shownPage()).toBe(0);
    app.keyDown(KEY_0_0);
    app.dialDown(1);
    expect(hosted.deck.page).toBe("work");
    expect(fired).toEqual(['fire "live"']);

    // Move only wall time so slot loss, before a scheduled draw, first brings the deck clock to the broken beat.
    if (clockThrows) {
      brokenAt = (Math.floor(hosted.deck.clock.getTime() / BEAT_MS) + 1) * BEAT_MS;
      wallStep = brokenAt - time.now();
    }
    // The swipe looks like an intermediate request answer to page tracking.
    app.swipe("next");
    expect(app.shownPage()).toBe(1);
    expect(hosted.deck.page).toBe("work");
    expect(fired).toEqual(['fire "live"', 'fire "mic cancelled"', 'fire "dial cancelled"']);
    if (clockThrows) expect(logged).toEqual(expect.arrayContaining([expect.stringContaining("cannot show the unrelated container")]));
    brokenAt = Infinity;

    // Both queued flips land before the app answers the request back to work.
    expect(app.pageRequests.map(request => request.pageIndex)).toEqual([1, 2, 0]);
    time.advance(100);
    expect(app.shownPage()).toBe(2);
    expect(hosted.deck.page).toBe("work");
    time.advance(SWITCH_DELAY_MS.longest - 100);
    expect(app.shownPage()).toBe(0);
    // The emulator supplies no up after a flip withdraws a held slot.
    expect(fired).toEqual(['fire "live"', 'fire "mic cancelled"', 'fire "dial cancelled"']);
  });

  it.each(["key", "dial"] as const)("consumes a physical %s release and attempts cleanup once when the release clock cannot resolve the layout", (control) => {
    const time = fakeTime();
    let wallStep = 0;
    let brokenAt = Infinity;
    const fragile = container({
      area: { rows: 1, columns: 1 },
      shows: view => {
        if (view.now.getTime() >= brokenAt) throw new Error("cannot show the unrelated container");
        return undefined;
      },
      content: () => [],
    });
    const deck = defineDeck({
      device: STREAM_DECK_PLUS_XL,
      pages: [page("home", [
        at(0, 0, key({ show: () => label("mic"), down: fire("live"), hold: fire("key hold"), end: reason => fire(`key ${reason}`) })),
        at(0, 1, fragile),
      ])],
      dials: { 1: dial({ show: () => label("dial"), hold: fire("dial hold"), end: reason => fire(`dial ${reason}`) }) },
    });
    let events: AppListeners | undefined;
    const { app, fired, logged } = host(deck, {
      time, wallNow: () => time.now() + wallStep,
      app: emulated => ({ ...emulated, listen(listeners) { events = listeners; emulated.listen(listeners); } }),
    });
    if (events === undefined) {
      throw new Error("Surface must listen");
    }
    if (control === "key") {
      app.keyDown(KEY_0_0);
    } else {
      app.dialDown(1);
    }
    const up = control === "key" ? () => { app.keyUp(KEY_0_0); } : () => { app.dialUp(1); };
    const beforeRelease = control === "key" ? ['fire "live"'] : [];
    expect(fired).toEqual(beforeRelease);

    // The up reaches the failing beat before any scheduled frame can reach it.
    brokenAt = (Math.floor((time.now() + HOLD_MS) / BEAT_MS) + 1) * BEAT_MS;
    wallStep = brokenAt - time.now();
    const afterRelease = [...beforeRelease, `fire "${control} cancelled"`];
    expect.soft(up).not.toThrow();
    expect.soft(fired).toEqual(afterRelease);
    expect.soft(logged).toContainEqual(expect.stringContaining("cannot show the unrelated container"));

    // The emulator rejects impossible physical ups; replay the duplicate at the app listener.
    brokenAt = Infinity;
    time.flush();
    if (control === "key") {
      events.keyUp(app.slotAt(KEY_0_0));
    } else {
      events.dialUp(app.slotAt({ kind: "slice", dial: 1 }));
    }
    expect(fired).toEqual(afterRelease);
  });

  it("follows a swipe that withdraws a held key before an action's page request is sent", async () => {
    const result = Promise.withResolvers<ReturnType<typeof showPage>>();
    const { navigate } = defineActions({ navigate: action(() => result.promise) });
    const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [
      page("work", [
        at(0, 0, key({ show: () => label("mic"), down: fire("live"), end: reason => fire(`mic ${reason}`) })),
        at(0, 1, key({ show: () => label("home"), tap: navigate() })),
      ]),
      page("home", []),
      page("tasks", []),
    ] });
    const { world, fired } = recording();
    const switchDelayMs = 100;
    const { app, time, hosted } = host(deck, { switchDelayMs, world: {
      ...world,
      perform: request => request.action === "navigate" ? result.promise : world.perform(request),
    } });
    app.keyDown(KEY_0_0);
    app.tap({ row: 0, column: 1 });
    expect(fired).toEqual(['fire "live"']);

    // Settle the action while the app still shows work and the scheduled frame has yet to run.
    result.resolve(showPage("home"));
    await result.promise;
    expect(hosted.deck.page).toBe("home");
    expect(app.shownPage()).toBe(0);
    expect(app.pageRequests).toEqual([]);

    app.swipe("previous");
    expect(app.shownPage()).toBe(2);
    expect(fired).toEqual(['fire "live"', 'fire "mic cancelled"']);

    // Give any request sent during the swipe time to override the device's page.
    time.advance(switchDelayMs + BEAT_MS);
    expect(app.shownPage()).toBe(2);
    expect(hosted.deck.page).toBe("tasks");
    expect(app.pageRequests).toEqual([]);
    expect(fired).toEqual(['fire "live"', 'fire "mic cancelled"']);
  });

  it("keeps delivering turns from a held turn-only dial before and after a page request is refused", async () => {
    const deck = defineDeck({
      device: STREAM_DECK_PLUS_XL,
      pages: [page("work", [at(0, 0, key({ show: () => label("next"), tap: showPage("home") }))]), page("home", [])],
      dials: { 1: dial({ show: () => label("dial"), turn: ticks => fire(`turn ${String(ticks)}`) }) },
    });
    const request = Promise.withResolvers<undefined>();
    const { app, hosted, fired } = host(deck, { app: emulated => ({ ...emulated, showDevicePage: () => request.promise }) });
    app.dialDown(1);
    app.turn(1, 1);
    app.tap(KEY_0_0);
    expect(hosted.deck.page).toBe("home");
    expect(app.shownPage()).toBe(0);
    app.turn(1, 2);
    expect(hosted.deck.page).toBe("work");
    expect(fired).toEqual(['fire "turn 1"', 'fire "turn 2"']);

    request.reject(new Error("refused"));
    await Promise.resolve();
    expect(hosted.deck.page).toBe("work");
    app.turn(1, 3);
    app.dialUp(1);
    expect(fired).toEqual(['fire "turn 1"', 'fire "turn 2"', 'fire "turn 3"']);
  });

  it("ends the held key when another press closes its container on the device's current page", () => {
    const open = state({ initial: true, on: { close: () => false } });
    const menu = container({
      area: { rows: 1, columns: 1 },
      shows: view => view.state(open) ? "mic" : undefined,
      content: () => [key({ show: () => label("mic"), down: fire("live"), end: (reason: string) => fire(`mic ${reason}`) })],
    });
    const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [
      at(0, 0, key({ show: () => label("beneath"), tap: fire("beneath") })), at(0, 0, menu),
      at(0, 1, key({ show: () => label("close"), tap: open.close() })),
    ])] });
    const { app, fired } = host(deck);
    app.keyDown(KEY_0_0);
    app.tap({ row: 0, column: 1 });
    expect(fired).toEqual(['fire "live"', 'fire "mic cancelled"']);
    app.keyUp(KEY_0_0);
    expect(fired).toEqual(['fire "live"', 'fire "mic cancelled"']);
    app.tap(KEY_0_0);
    expect(fired.at(-1)).toBe('fire "beneath"');
  });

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

  it("keeps long animation waits within the timer range and wakes at the start", () => {
    const limit = 2_147_483_647;
    const startsAt = Math.ceil((FAKE_TIME_START + 2 * limit + 5_000) / BEAT_MS) * BEAT_MS;
    const clock = fakeTime();
    const waits: number[] = [];
    let callbacks = 0;
    const time: FakeTime = { ...clock, timer: { ...clock.timer, schedule: (fire, ms) => {
      waits.push(ms);
      return clock.timer.schedule(() => { callbacks += 1; fire(); }, ms);
    } } };
    const { app, hosted } = host(oneKey(key({ show: () => ({ type: "animate", start: new Date(startsAt), duration: 0, translate: [[0, 0], [0, 100]], children: [label("x")] }) })), { time });
    const before = app.imageCommands.length;
    const initialCallbacks = callbacks;
    time.advance(startsAt - time.now() - 1);
    expect(app.imageCommands).toHaveLength(before);
    expect(callbacks - initialCallbacks).toBeLessThanOrEqual(3);
    time.advance(1);
    expect(app.imageCommands).toHaveLength(before + 1);
    expect(waits.every((ms) => ms >= 0 && ms <= limit)).toBe(true);
    hosted.stop();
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
    const world: World = { secrets: noSecrets, perform: () => Promise.resolve(undefined), fetch: () => new Promise((resolve) => { answer = resolve; }), connect: () => new Promise(() => undefined), load: () => Promise.resolve(undefined), keep: () => Promise.resolve() };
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
    const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [
      page("work", [at(3, 8, key({ show: () => label("home"), tap: showPage("home") })), at(0, 0, key({ show: () => label("tasks"), tap: showPage("tasks") }))]),
      page("home", []), page("tasks", []),
    ] });
    const { time, app, hosted } = host(deck, { switchDelayMs: () => delays.shift() ?? SWITCH_DELAY_MS.shortest });
    app.tap(PAGE_KEY);
    time.advance(10);
    app.tap({ row: 0, column: 0 });
    expect(hosted.deck.page).toBe("tasks");
    expect(app.pageRequests.map((request) => request.pageIndex)).toEqual([1, 2]);
    time.advance(SWITCH_DELAY_MS.shortest - 10);
    expect(app.shownPage()).toBe(1);
    expect(hosted.deck.page).toBe("tasks");
    time.advance(SWITCH_DELAY_MS.longest);
    expect(app.shownPage()).toBe(2);
    expect(hosted.deck.page).toBe("tasks");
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

  it("returns to the observed page after a rejected request and delivers its next press there", async () => {
    const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [
      page("work", [at(0, 0, key({ show: () => label("work"), tap: fire("work") })), at(3, 8, key({ show: () => label("home"), tap: showPage("home") }))]),
      page("home", [at(0, 0, key({ show: () => label("home"), tap: fire("home") }))]),
    ] });
    let reportWork: (() => void) | undefined;
    const { app, hosted, logged, fired } = host(deck, { app: (emulated) => ({
      ...emulated,
      listen: (listeners) => { emulated.listen({ ...listeners, slotAppeared: (appearance) => {
        if (appearance.pageIndex === 0 && appearance.kind === "key") reportWork = () => { listeners.slotAppeared(appearance); };
        listeners.slotAppeared(appearance);
      } }); },
      showDevicePage: () => Promise.reject(new Error("not declared")),
    }) });
    app.tap(PAGE_KEY);
    await Promise.resolve();
    expect(logged).toEqual([`Failed to ask the device ${app.deviceId} to show the page "home": not declared`]);
    expect(app.shownPage()).toBe(0);
    expect(hosted.deck.page).toBe("work");
    expect(reportWork).toBeDefined();
    reportWork?.();
    app.tap({ row: 0, column: 0 });
    expect(fired).toEqual(["fire \"work\""]);
  });

  it("returns to an intermediate page observed while a later request is pending", async () => {
    let rejectSecond: ((reason: Error) => void) | undefined;
    let requests = 0;
    const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [
      page("work", [at(0, 0, key({ show: () => label("work"), tap: fire("work") })), at(0, 1, key({ show: () => label("tasks"), tap: showPage("tasks") })), at(3, 8, key({ show: () => label("home"), tap: showPage("home") }))]),
      page("home", [at(0, 0, key({ show: () => label("home"), tap: fire("home") })), at(3, 8, key({ show: () => label("tasks"), tap: showPage("tasks") }))]),
      page("tasks", [at(0, 0, key({ show: () => label("tasks"), tap: fire("tasks") }))]),
    ] });
    const { time, app, hosted, fired } = host(deck, { switchDelayMs: 50, app: (emulated) => ({
      ...emulated,
      showDevicePage: (deviceId, pageIndex) => {
        requests += 1;
        if (requests === 2) return new Promise<void>((_resolve, reject) => { rejectSecond = reject; });
        return emulated.showDevicePage(deviceId, pageIndex);
      },
    }) });
    app.tap(PAGE_KEY);
    app.tap({ row: 0, column: 1 });
    expect(requests).toBe(2);
    time.advance(50);
    expect(app.shownPage()).toBe(1);
    expect(hosted.deck.page).toBe("tasks");
    expect(rejectSecond).toBeDefined();
    rejectSecond?.(new Error("rejected"));
    await Promise.resolve();
    expect(app.shownPage()).toBe(1);
    expect(hosted.deck.page).toBe("home");
    app.tap({ row: 0, column: 0 });
    expect(fired).toEqual(["fire \"home\""]);
  });

  it("keeps the observed page when overlapping requests both fail", async () => {
    const rejections: ((reason: Error) => void)[] = [];
    const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [
      page("work", [at(3, 8, key({ show: () => label("home"), tap: showPage("home") })), at(0, 0, key({ show: () => label("tasks"), tap: showPage("tasks") }))]),
      page("home", []), page("tasks", []),
    ] });
    const { app, hosted } = host(deck, { app: (emulated) => ({
      ...emulated,
      showDevicePage: () => new Promise<void>((_resolve, reject) => { rejections.push(reject); }),
    }) });
    app.tap(PAGE_KEY);
    app.tap({ row: 0, column: 0 });
    expect(rejections).toHaveLength(2);
    rejections[1]?.(new Error("second"));
    await Promise.resolve();
    rejections[0]?.(new Error("first"));
    await Promise.resolve();
    expect(app.shownPage()).toBe(0);
    expect(hosted.deck.page).toBe("work");
  });

  it("does not let an older rejection undo a later accepted request", async () => {
    let rejectFirst: ((reason: Error) => void) | undefined;
    let requests = 0;
    const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [
      page("work", [at(3, 8, key({ show: () => label("home"), tap: showPage("home") })), at(0, 0, key({ show: () => label("tasks"), tap: showPage("tasks") }))]),
      page("home", [at(3, 8, key({ show: () => label("tasks"), tap: showPage("tasks") }))]),
      page("tasks", [at(3, 8, key({ show: () => label("tasks") }))]),
    ] });
    const { time, app, hosted } = host(deck, { app: (emulated) => ({
      ...emulated,
      showDevicePage: (deviceId, pageIndex) => {
        requests += 1;
        if (requests === 1) return new Promise<void>((_resolve, reject) => { rejectFirst = reject; });
        return emulated.showDevicePage(deviceId, pageIndex);
      },
    }) });
    app.tap(PAGE_KEY);
    app.tap({ row: 0, column: 0 });
    time.advance(SWITCH_DELAY_MS.longest);
    expect(app.shownPage()).toBe(2);
    expect(hosted.deck.page).toBe("tasks");
    expect(requests).toBe(2);
    expect(rejectFirst).toBeDefined();
    rejectFirst?.(new Error("late rejection"));
    await Promise.resolve();
    expect(app.shownPage()).toBe(2);
    expect(hosted.deck.page).toBe("tasks");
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
  const app = emulateWithInternals({ profile: profileLayout(describeDeck(deck)), now: time.now, timer: time.timer, collapseInstallWait: true });
  const hosted = hostInspectableDeck(app, deck, {  world: recording().world, log: () => undefined, now: time.now, timer: time.timer });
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
  const hosted = hostInspectableDeck(app, deck, {  world: recording().world, log: line => { logged.push(line); }, now: time.now, timer: time.timer });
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

/** End rests must quiet the physical output queue while still scheduling the next travel. */
describe("scrolling text at the surface", () => {
  it.each([
    ["key", 5750, 2875, "-67.84"],
    ["slice", 3750, 1875, "-12.8"],
  ] as const)(
    "sends no %s images during either 1.5-second rest and wakes without another event",
    (kind, period, endAt, overflow) => {
      // W advances 944/1000 em. At size 20, ten Ws are 188.8 px wide:
      // key overflow is 188.8 − 120.96 = 67.84; slice overflow is 188.8 − 176 = 12.8.
      // At 50 px/s, travel rounds up to 1,375 ms and 375 ms respectively.
      const title = "WWWWWWWWWW";
      const deck =
        kind === "key"
          ? oneKey(key({ show: () => Words({ text: title, scroll: true }) }))
          : defineDeck({
              device: STREAM_DECK_PLUS_XL,
              pages: [page("p", [])],
              dials: {
                1: dial({
                  show: () => Lines({ lines: [title], scroll: true }),
                }),
              },
            });
      const { time, app, hosted } = host(deck);
      const cycle = Math.ceil(time.now() / period) * period;
      time.advance(cycle - time.now());
      const first = app.imageCommands.length;
      time.advance(1499);
      expect(app.imageCommands).toHaveLength(first);
      time.advance(1 + 4 * FRAME_MS);
      expect(app.imageCommands.slice(first)).toHaveLength(4);
      expect(
        app.imageCommands
          .slice(first)
          .every((command) => command.kind === kind),
      ).toBe(true);
      time.advance(cycle + endAt - time.now());
      const second = app.imageCommands.length;
      const image = app.imageCommands.at(-1)?.image ?? "";
      const svg = Buffer.from(
        image.slice(image.indexOf(",") + 1),
        "base64",
      ).toString("utf8");
      expect(svg).toContain(`translate(${overflow} 0)`);
      time.advance(1499);
      expect(app.imageCommands).toHaveLength(second);
      time.advance(1 + 4 * FRAME_MS);
      expect(app.imageCommands.slice(second)).toHaveLength(4);
      hosted.stop();
      expect(time.pending()).toBe(0);
    },
  );

  it("starts at rest, returns, and repeats a scrolling title on deck time", () => {
    // Ten Ws at 20 px overflow the 120.96 px key width by 67.84 px.
    // At 50 px/s, 1,356.8 ms travel rounds to eleven 125 ms beats.
    // Two 1,375 ms travels and two 1,500 ms rests make a 5,750 ms period.
    const time = fakeTime();
    time.advance(Math.ceil(time.now() / 5750) * 5750 - time.now());
    const { app, hosted } = immediateHost(oneKey(key({ show: () => Words({ text: "WWWWWWWWWW", scroll: true }) })), time);
    const picture = () => Buffer.from((app.imageAt(app.slotAt(KEY_0_0)) ?? "").split(",")[1] ?? "", "base64").toString("utf8");
    try {
      expect(picture()).toContain("translate(0 0)");
      expect(app.imageCommands).toHaveLength(42);
      time.advance(1500);
      expect(app.imageCommands).toHaveLength(42);
      // Ten 62.5 ms frame ticks move 625/1,375 of the 67.84 px overflow.
      time.advance(625);
      expect(picture()).toContain("translate(-30.836 0)");
      time.advance(750);
      expect(picture()).toContain("translate(-67.84 0)");
      const atEnd = app.imageCommands.length;
      time.advance(1500);
      expect(app.imageCommands).toHaveLength(atEnd);
      time.advance(1375);
      expect(picture()).toContain("translate(0 0)");
      const atStart = app.imageCommands.length;
      time.advance(1500 + 625);
      expect(picture()).toContain("translate(-30.836 0)");
      expect(app.imageCommands.length - atStart).toBe(10);
    } finally { hosted.stop(); }
  });

  it.each(["fits", "page"] as const)("stops scrolling when the picture changes to %s", (change) => {
    const title = state({ initial: true, on: { shorten: () => false } });
    const time = fakeTime();
    time.advance(Math.ceil(time.now() / 5750) * 5750 - time.now());
    const deck = oneKey(key({ read: view => view.state(title), show: long => Words({ text: long ? "WWWWWWWWWW" : "Hi", scroll: true }), tap: title.shorten() }));
    const { app, hosted } = immediateHost(deck, time);
    try {
      // The 1,500 ms start rest has ended at 1,750 ms. The 5,750 ms
      // period fits within the 6,000 ms observation after the change.
      time.advance(1750);
      expect(app.imageCommands.length).toBeGreaterThan(42);
      const before = app.imageCommands.length;
      if (change === "fits") app.tap({ row: 0, column: 0 });
      else app.swipe("next");
      // At most one image of debt remains: ceil(1,000 / 540) = 2 ms.
      time.advance(2);
      expect(app.imageCommands.slice(before)).toHaveLength(change === "fits" ? 1 : 42);
      const image = app.imageAt(app.slotAt(KEY_0_0)) ?? "";
      const svg = Buffer.from(image.split(",")[1] ?? "", "base64").toString("utf8");
      expect(svg).toContain(change === "fits" ? "Hi" : "away");
      const settled = app.imageCommands.length;
      time.advance(6000);
      expect(app.imageCommands).toHaveLength(settled);
    } finally { hosted.stop(); }
  });

  it("does not schedule images for text that fits from the start", () => {
    const time = fakeTime();
    const { app, hosted } = immediateHost(oneKey(key({ show: () => Words({ text: "Hi", scroll: true }) })), time);
    try {
      // The initial 42 images fill the installed page; a fitting title has no motion.
      expect(app.imageCommands).toHaveLength(42);
      time.advance(12000);
      expect(app.imageCommands).toHaveLength(42);
    } finally { hosted.stop(); }
  });

  it.each([750, 1250])("replugs at %i ms without resetting the scrolling phase", (eventAt) => {
    // A 2,000 ms period has 500 ms rests and 500 ms travel each way.
    // The 750 ms frame leaves one image of debt: 1,000/540 rounds up to
    // 2 ms, so its repaint is at 752 ms, or -50.4 px. The end rest is -100 px.
    const time = fakeTime();
    const tree: Node = { type: "animate", period: 2000, dwell: 500, translate: [[0, 0], [-100, 0]], children: [label("phase")] };
    const { app, hosted, violations } = immediateHost(oneKey(key({ show: () => tree })), time);
    try {
      time.advance(eventAt);
      const beforeReplug = app.imageCommands.length;
      app.replug();
      time.advance(eventAt === 750 ? 2 : 0);
      expect(app.imageCommands).toHaveLength(beforeReplug + 42);
      const image = app.imageAt(app.slotAt(KEY_0_0)) ?? "";
      const svg = Buffer.from(image.split(",")[1] ?? "", "base64").toString("utf8");
      expect(svg).toContain(eventAt === 750 ? "translate(-50.4 0)" : "translate(-100 0)");
      if (eventAt === 1250) {
        const afterRepaint = app.imageCommands.length;
        time.advance(249);
        expect(app.imageCommands).toHaveLength(afterRepaint);
      }
      expect(violations).toEqual([]);
    } finally { hosted.stop(); }
  });

  it.each([750, 1250])("restarts at %i ms at the current deck-clock phase", (eventAt) => {
    // With 500 ms rests and 500 ms travel in a 2,000 ms period,
    // 750 ms is halfway out (-50 px) and 1,250 ms is at the end (-100 px).
    const time = fakeTime();
    const tree: Node = { type: "animate", period: 2000, dwell: 500, translate: [[0, 0], [-100, 0]], children: [label("phase")] };
    const deck = oneKey(key({ show: () => tree }));
    const first = immediateHost(deck, time);
    time.advance(eventAt);
    first.hosted.stop();
    const restarted = immediateHost(deck, time);
    try {
      expect(restarted.app.imageCommands).toHaveLength(42);
      const image = restarted.app.imageAt(restarted.app.slotAt(KEY_0_0)) ?? "";
      const svg = Buffer.from(image.split(",")[1] ?? "", "base64").toString("utf8");
      expect(svg).toContain(eventAt === 750 ? "translate(-50 0)" : "translate(-100 0)");
      if (eventAt === 1250) {
        time.advance(249);
        expect(restarted.app.imageCommands).toHaveLength(42);
      }
      expect(restarted.violations).toEqual([]);
    } finally { restarted.hosted.stop(); }
  });

  it("wakes for each end change even when dwell fills both halves and there is no moving frame", () => {
    const tree: Node = {
      type: "animate",
      period: 8000,
      dwell: 5000,
      translate: [
        [0, 0],
        [-100, 0],
      ],
      children: [label("ends")],
    };
    const { time, app, hosted } = host(oneKey(key({ show: () => tree })));
    const cycle = Math.ceil(time.now() / 8000) * 8000;
    time.advance(cycle - time.now());
    const before = app.imageCommands.length;
    time.advance(3999);
    expect(app.imageCommands).toHaveLength(before);
    time.advance(1);
    expect(app.imageCommands).toHaveLength(before + 1);
    time.advance(3999);
    expect(app.imageCommands).toHaveLength(before + 1);
    time.advance(1);
    expect(app.imageCommands).toHaveLength(before + 2);
    hosted.stop();
  });

  it.each([27, 36])(
    "keeps %i scrolling keys and six scrolling slices inside the shared frame budget",
    (count) => {
      // Thirty Ws make both parts travel longer than the one-second active window.
      // 33 moving controls use 16 fps: 528 images/s. All 42 use 8 fps: 336 images/s.
      const title = "WWWWWWWWWWWWWWWWWWWWWWWWWWWWWW";
      const placements = Array.from({ length: count }, (_, index) =>
        at(
          Math.floor(index / 9),
          index % 9,
          key({ show: () => Words({ text: title, scroll: true }) }),
        ),
      );
      const scrollingDial = () =>
        dial({ show: () => Lines({ lines: [`${title}WWW`], scroll: true }) });
      const deck = defineDeck({
        device: STREAM_DECK_PLUS_XL,
        pages: [page("p", placements)],
        dials: {
          1: scrollingDial(),
          2: scrollingDial(),
          3: scrollingDial(),
          4: scrollingDial(),
          5: scrollingDial(),
          6: scrollingDial(),
        },
      });
      const { time, app, hosted } = host(deck, { maxBacklogMs: BEAT_MS });
      // Thirty Ws on a key: overflow 445.44 at 50 px/s → 9000 ms travel.
      // Thirty-three Ws on a slice: overflow 447.04 → the same 9000 ms travel.
      // Both periods are 21000 ms, so all controls leave the rest together.
      const cycle = Math.ceil(time.now() / 21000) * 21000;
      time.advance(cycle + 1500 - time.now());
      const before = app.imageCommands.length;
      time.advance(1000);
      const frames = count + 6 <= 33 ? 16 : 8;
      const observed = app.imageCommands.slice(before);
      expect(observed.filter((command) => command.kind === "key")).toHaveLength(count * frames);
      expect(observed.filter((command) => command.kind === "slice")).toHaveLength(6 * frames);
      expect(observed.length).toBeLessThanOrEqual(IMAGES_PER_SECOND);
      hosted.stop();
    },
  );
});


/** Native timeout rounding must not turn a half-millisecond frame line into two draws. */
describe("scrolling cadence with Node timers", () => {
  it.each([
    [1, 0, 16, 0],
    [20, 6, 320, 96],
    [27, 6, 432, 96],
    [36, 6, 288, 48],
  ] as const)("draws %i keys and %i slices at the declared cadence", (keys, slices, keyImages, sliceImages) => {
    // Thirty Ws on a key and thirty-three on a slice each travel for
    // 9,000 ms after beat rounding, so their common period is 21,000 ms.
    const title = "WWWWWWWWWWWWWWWWWWWWWWWWWWWWWW";
    const placements = Array.from({ length: keys }, (_, index) => at(Math.floor(index / 9), index % 9, key({ show: () => Words({ text: title, scroll: true }) })));
    const scrollingDial = () => dial({ show: () => Lines({ lines: [`${title}WWW`], scroll: true }) });
    const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", placements)], ...(slices === 0 ? {} : { dials: { 1: scrollingDial(), 2: scrollingDial(), 3: scrollingDial(), 4: scrollingDial(), 5: scrollingDial(), 6: scrollingDial() } }) });
    const { time, app, hosted } = host(deck, { time: nodeTime(), maxBacklogMs: BEAT_MS });
    const cycle = Math.ceil(time.now() / 21000) * 21000;
    time.advance(cycle + 1500 - time.now());
    const before = app.imageCommands.length;
    time.advance(1000);
    const observed = app.imageCommands.slice(before);
    // At most 33 controls move at 16 fps; beyond that they move at 8 fps.
    expect(observed.filter((command) => command.kind === "key")).toHaveLength(keyImages);
    expect(observed.filter((command) => command.kind === "slice")).toHaveLength(sliceImages);
    expect(observed).toHaveLength(keyImages + sliceImages);
    expect(observed.length).toBeLessThanOrEqual(IMAGES_PER_SECOND);
    hosted.stop();
  });
});


/** A timeout's observed wall time may precede its armed frame line. */
describe("early animation timers", () => {
  it.each([1, 2])("draws one scrolling key sixteen times per active second when timeouts fire %i ms early", (earlyBy) => {
    // Thirty Ws at size 20 travel 9,000 ms and have a 21,000 ms period.
    const title = "WWWWWWWWWWWWWWWWWWWWWWWWWWWWWW";
    const { time, app, hosted } = host(oneKey(key({ show: () => Words({ text: title, scroll: true }) })), { time: earlyNodeTime(earlyBy) });
    const cycle = Math.ceil(time.now() / 21000) * 21000;
    time.advance(cycle + 1500 - time.now());
    const before = app.imageCommands.length;
    time.advance(1000);
    const observed = app.imageCommands.slice(before);
    expect(observed.filter((command) => command.kind === "key")).toHaveLength(16);
    expect(observed.filter((command) => command.kind === "slice")).toHaveLength(0);
    hosted.stop();
  });

  it("draws a beat-snapped change on its line while another key moves", () => {
    const changesAt = Math.ceil((FAKE_TIME_START + INSTALLED_MS + 1000) / BEAT_MS) * BEAT_MS;
    const deck = defineDeck({
      device: STREAM_DECK_PLUS_XL,
      pages: [page("p", [
        at(0, 0, key({ show: () => ({ type: "animate", start: new Date(changesAt - 1), duration: 0, translate: [[0, 0], [0, 50]], children: [label("on the beat")] }) })),
        at(0, 1, key({ show: () => ({ type: "animate", period: 1000, rotate: [0, 360], children: [label("moving")] }) })),
      ])],
    });
    const { time, app, hosted } = host(deck, { time: earlyNodeTime(2) });
    const slot = app.slotAt(KEY_0_0);
    time.advance(changesAt - time.now() - 1);
    const before = app.imageCommands.filter((command) => command.slot === slot).length;
    const image = app.imageAt(slot);
    time.advance(1);
    expect(app.imageCommands.filter((command) => command.slot === slot)).toHaveLength(before + 1);
    expect(app.imageAt(slot)).not.toBe(image);
    hosted.stop();
  });
});

/** Short periods with no travel still share the frame-rate ceiling. */
describe("held-end wake-up cadence", () => {
  it.each([[1, 0.5, 0], [50, 25, 8]] as const)("caps held-end wake-ups for period %s and dwell %s at the frame rate", (period, dwell, imagesPerSecond) => {
    const clock = fakeTime();
    let fired = 0;
    const time: FakeTime = { ...clock, timer: { ...clock.timer, schedule: (fire, ms) => clock.timer.schedule(() => { fired += 1; fire(); }, ms) } };
    const tree: Node = { type: "animate", period, dwell, translate: [[0, 0], [-100, 0]], children: [label("fast ends")] };
    const { app, hosted } = host(oneKey(key({ show: () => tree })), { time });
    const start = (Math.floor(time.now() / FRAME_MS) + 1) * FRAME_MS;
    time.advance(start - time.now());
    const images = app.imageCommands.length;
    const callbacks = fired;
    time.advance(1000);
    // Both timer work and changed images obey the 16-per-second frame cap.
    expect(fired - callbacks).toBe(16);
    expect(app.imageCommands.length - images).toBe(imagesPerSecond);
    hosted.stop();
  });
});

/** A stalled callback skips missed frame lines rather than replaying them. */
describe("late animation timers", () => {
  it("re-grids from the observed clock after a stall longer than a frame", () => {
    const clock = fakeTime();
    // Stall one already-armed callback; later timeouts use punctual time.
    let stallNext = false;
    // The most recently requested timeout, before the deliberate stall.
    let dueAt = 0;
    let fired = 0;
    const stallBy = 2 * FRAME_MS + 10;
    const time: FakeTime = {
      ...clock,
      timer: {
        ...clock.timer,
        schedule(fire, ms) {
          dueAt = clock.now() + ms;
          let cancel = clock.timer.schedule(() => {
            if (stallNext) {
              stallNext = false;
              cancel = clock.timer.schedule(() => { fired += 1; fire(); }, stallBy);
            } else {
              fired += 1;
              fire();
            }
          }, ms);
          return () => { cancel(); };
        },
      },
    };
    const tree: Node = { type: "animate", period: 1000, rotate: [0, 360], children: [label("moving")] };
    const { app, hosted } = host(oneKey(key({ show: () => tree })), { time });
    time.advance(1000);
    const delayed = dueAt + stallBy;
    stallNext = true;
    const callbacks = fired;
    const images = app.imageCommands.length;
    time.advance(delayed - time.now());
    expect(fired - callbacks).toBe(1);
    expect(app.imageCommands.length - images).toBe(1);
    // The next callback belongs to the next future line, with no catch-up work.
    const next = (Math.floor(delayed / FRAME_MS) + 1) * FRAME_MS;
    time.advance(next - time.now() - 1);
    expect(fired - callbacks).toBe(1);
    time.advance(1);
    expect(fired - callbacks).toBe(2);
    expect(app.imageCommands.length - images).toBe(2);
    hosted.stop();
  });
});

/** Wall-clock corrections must not postpone feedback until the former time returns. */
describe("wall-clock step feedback", () => {
  it.each([
    [-5000, true, 200, 3], [-5000, false, 200, 0], [-70, true, 200, 4],
    [-62, true, 200, 3], [-64, true, 200, 4], [-137, true, 200, 4], [70, true, 200, 3], [-70, true, 1, 0],
  ] as const)("draws feedback within one frame after a %i ms step, with motion %s and a tap after %i ms", (step, moving, tapAfter, expectedCallbacks) => {
    const elapsed = fakeTime();
    let offset = 0;
    let callbacks = 0;
    const timers: FakeTime = { ...elapsed, timer: { ...elapsed.timer, schedule: (fire, ms) => elapsed.timer.schedule(() => { callbacks += 1; fire(); }, ms) } };
    const count = state({ initial: 0, on: { up: (n: number) => n + 1 } });
    const deck = defineDeck({
      device: STREAM_DECK_PLUS_XL,
      pages: [page("p", [
        at(0, 0, key({ show: () => moving ? { type: "animate", period: 1000, rotate: [0, 360], children: [label("turning")] } : label("still") })),
        at(0, 1, key({ read: (view) => view.state(count), show: (n) => label(String(n)), tap: count.up() })),
      ])],
    });
    const { app, hosted, time } = host(deck, { time: timers, wallNow: () => elapsed.now() + offset });
    // A whole beat is also a frame line; host installation phase cannot affect this window.
    time.advance(Math.ceil(time.now() / BEAT_MS) * BEAT_MS - time.now());
    const slot = app.slotAt({ kind: "key", row: 0, column: 1 });
    const image = app.imageAt(slot);
    const before = app.imageCommands.filter((command) => command.slot === slot).length;
    // The wall clock changes, while elapsed timers and the device queue keep running.
    const priorCallbacks = callbacks;
    offset = step;
    time.advance(tapAfter);
    // Counts follow a grid-aligned start and the re-gridded lines for each
    // offset. They do not distinguish a small early draw from a re-arm.
    expect(callbacks - priorCallbacks).toBe(expectedCallbacks);
    app.tap({ row: 0, column: 1 });
    expect(hosted.deck.key(0, 1).texts).toEqual(["1"]);
    time.advance(FRAME_MS);
    expect(app.imageCommands.filter((command) => command.slot === slot)).toHaveLength(before + 1);
    expect(app.imageAt(slot)).not.toBe(image);
    hosted.stop();
  });
});

/** Image queue debt follows elapsed time even when the wall clock jumps. */
describe("image budget across wall-clock steps", () => {
  it.each([[-1, 0], [1, 0], [-5000, 20], [5000, 20]] as const)("keeps the full 42-image drain wait after a %i ms wall-clock step at %i ms elapsed", (step, beforeStep) => {
    const elapsed = fakeTime();
    let offset = 0;
    const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("a", []), page("b", [])] });
    const wallNow = () => elapsed.now() + offset;
    const timer = { ...elapsed.timer, elapsed: () => elapsed.now() - FAKE_TIME_START };
    const app = emulateWithInternals({ profile: profileLayout(describeDeck(deck)), now: wallNow, timer, collapseInstallWait: true });
    const hosted = hostInspectableDeck(app, deck, {
      world: recording().world, log: () => undefined, now: wallNow, timer,
    });
    try {
      app.install();
      elapsed.flush();
      expect(app.imageCommands).toHaveLength(42);
      elapsed.advance(beforeStep);
      offset = step;
      app.swipe("next");
      // Forty-two commands at 540/s consume 77.778 ms: the next native
      // timeout may send the replacement frame at 78 ms, never before it.
      elapsed.advance(77 - beforeStep);
      expect(app.imageCommands).toHaveLength(42);
      elapsed.advance(1);
      expect(app.imageCommands).toHaveLength(84);
      expect(hosted.deck.page).toBe("b");
    } finally {
      hosted.stop();
    }
  });
});

/** A timer's elapsed origin cannot create debt before any image has been sent. */
it.each([-5000, 0, 5000])("paces feedback after the first frame with elapsed origin %i", (origin) => {
  const time = fakeTime();
  const count = state({ initial: 0, on: { up: (n: number) => n + 1 } });
  const deck = oneKey(key({ read: view => view.state(count), show: n => label(String(n)), tap: count.up() }));
  const timer = { ...time.timer, elapsed: () => origin + time.now() - FAKE_TIME_START };
  const app = emulateWithInternals({ profile: profileLayout(describeDeck(deck)), now: time.now, timer, collapseInstallWait: true });
  const hosted = hostInspectableDeck(app, deck, {  world: recording().world, log: () => undefined, now: time.now, timer });
  try {
    app.install(); time.flush();
    expect(app.imageCommands).toHaveLength(42);
    app.tap({ row: 0, column: 0 });
    time.advance(77);
    expect(app.imageCommands).toHaveLength(42);
    time.advance(1);
    expect(app.imageCommands).toHaveLength(43);
    expect(hosted.deck.key(0, 0).texts).toEqual(["1"]);
  } finally { hosted.stop(); }
});

/** Default host timers must pace output on performance time, not the wall clock. */
it("uses the production timer's monotonic milliseconds for its default budget", () => {
  let hosted: InspectableHostedDeck | undefined;
  try {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    vi.setSystemTime(FAKE_TIME_START);
    let events: AppListeners | undefined;
    const images: string[] = [];
    const app: StreamDeckApp = {
      listen(next) { events = next; },
      setKeyImage(_slot, image) { images.push(image); return Promise.resolve(); },
      setSliceImage(_slot, image) { images.push(image); return Promise.resolve(); },
      showDevicePage: () => Promise.resolve(), alertSlot: () => Promise.resolve(),
    };
    const count = state({ initial: 0, on: { up: (n: number) => n + 1 } });
    const deck = oneKey(key({ read: view => view.state(count), show: n => label(String(n)), tap: count.up() }));
    hosted = hostInspectableDeck(app, deck, {  world: recording().world, log: () => undefined });
    if (events === undefined) throw new Error("The host must listen before slots appear");
    for (let row = 0; row < 4; row += 1) for (let column = 0; column < 9; column += 1) {
      events.slotAppeared({ slot: `key-${String(row)}-${String(column)}`, kind: "key", deviceId: "device", pageIndex: 0, coordinates: { row, column } });
    }
    for (let column = 0; column < 6; column += 1) {
      events.slotAppeared({ slot: `slice-${String(column)}`, kind: "dial", deviceId: "device", pageIndex: 0, coordinates: { row: 0, column } });
    }
    vi.advanceTimersByTime(0);
    expect(images).toHaveLength(42);
    vi.advanceTimersByTime(20);
    vi.setSystemTime(Date.now() + 5000);
    events.keyDown("key-0-0"); events.keyUp("key-0-0");
    // 42 / 540 s rounds to 78 ms, including the 20 ms already elapsed.
    vi.advanceTimersByTime(57);
    expect(images).toHaveLength(42);
    vi.advanceTimersByTime(1);
    expect(images).toHaveLength(43);
  } finally { hosted?.stop(); vi.restoreAllMocks(); vi.useRealTimers(); }
});

/** Pins core sampling work at the owed line; device images alone cannot distinguish an early empty sample. */
it("does not sample a frame while its armed line is exactly one frame ahead", () => {
  const elapsed = fakeTime();
  let offset = 0;
  const tree: Node = { type: "animate", period: 1000, rotate: [0, 360], children: [label("boundary")] };
  const { hosted, time } = host(oneKey(key({ show: () => tree })), { time: elapsed, wallNow: () => elapsed.now() + offset });
  time.advance(Math.ceil(time.now() / BEAT_MS) * BEAT_MS - time.now());
  const frames = vi.spyOn(hosted.deck, "frame");
  try {
    // The next 62.5 ms target fires at +63 ms. Moving wall time back 63
    // leaves exactly 62.5 ms until that target, not 62 or 63.
    offset = -63;
    time.advance(63);
    expect(frames).not.toHaveBeenCalled();
    time.advance(63);
    expect(frames).toHaveBeenCalledTimes(1);
  } finally { frames.mockRestore(); hosted.stop(); }
});

/** A replug invalidates cached pictures without resetting the host's outstanding image capacity. */
it("waits for the original frame debt before repainting after a replug at 20 ms", () => {
  const time = fakeTime();
  const { app, hosted, violations } = immediateHost(oneKey(key({ show: () => label("home") })), time);
  try {
    expect(app.imageCommands).toHaveLength(42);
    time.advance(20);
    app.replug();
    time.advance(57);
    expect(app.imageCommands).toHaveLength(42);
    time.advance(1);
    expect(app.imageCommands).toHaveLength(84);
    expect(violations).toEqual([]);
  } finally { hosted.stop(); }
});

/** Capacity uses elapsed time, while a rest and its visible pose still follow forward-only deck time. */
it.each([-5000, 5000])("keeps deck-clock dwell semantics after a %i ms wall correction at 100 ms", (step) => {
  const time = fakeTime();
  let offset = 0;
  const tree: Node = { type: "animate", period: 2000, dwell: 500, translate: [[0, 0], [-100, 0]], children: [label("rest")] };
  const { app, hosted, violations } = immediateHost(oneKey(key({ show: () => tree })), time, () => time.now() + offset);
  const picture = (): string => {
    const image = app.imageCommands.at(-1)?.image ?? "";
    return Buffer.from(image.slice(image.indexOf(",") + 1), "base64").toString("utf8");
  };
  try {
    expect(app.imageCommands).toHaveLength(42);
    time.advance(100);
    offset = step;
    if (step < 0) {
      // The 500 ms deck-time rest ends at elapsed 5,500; its next whole-ms frame is 5,563.
      time.advance(5462);
      expect(app.imageCommands).toHaveLength(42);
      time.advance(1);
      expect(app.imageCommands).toHaveLength(43);
      expect(picture()).toContain("translate(-12.6 0)");
    } else {
      // The original wake-up at elapsed 500 now observes deck phase 1,500: the far end.
      time.advance(399);
      expect(app.imageCommands).toHaveLength(42);
      time.advance(1);
      expect(app.imageCommands).toHaveLength(43);
      expect(picture()).toContain("translate(-100 0)");
      time.advance(62);
      expect(app.imageCommands).toHaveLength(43);
      time.advance(1);
      expect(app.imageCommands).toHaveLength(44);
      expect(picture()).toContain("translate(-87.4 0)");
    }
    expect(violations).toEqual([]);
  } finally { hosted.stop(); }
});

/** Wall corrections change motion phase, independently of the queue's elapsed-time capacity accounting. */
it.each([-5000, 5000])("keeps deck-clock travel semantics after a %i ms wall correction at 750 ms", (step) => {
  const time = fakeTime();
  let offset = 0;
  const tree: Node = { type: "animate", period: 2000, dwell: 500, translate: [[0, 0], [-100, 0]], children: [label("travel")] };
  const { app, hosted, violations } = immediateHost(oneKey(key({ show: () => tree })), time, () => time.now() + offset);
  const picture = (): string => {
    const image = app.imageCommands.at(-1)?.image ?? "";
    return Buffer.from(image.slice(image.indexOf(",") + 1), "base64").toString("utf8");
  };
  try {
    // Four travelling frames follow the 500 ms rest: 563, 625, 688 and 750.
    time.advance(750);
    expect(app.imageCommands).toHaveLength(46);
    expect(picture()).toContain("translate(-50 0)");
    offset = step;
    if (step < 0) {
      // Core holds its reached clock until wall time catches up; the next new pose is at 5,813.
      time.advance(5062);
      expect(app.imageCommands).toHaveLength(46);
      time.advance(1);
      expect(app.imageCommands).toHaveLength(47);
      expect(picture()).toContain("translate(-62.6 0)");
    } else {
      time.advance(62);
      expect(app.imageCommands).toHaveLength(46);
      time.advance(1);
      expect(app.imageCommands).toHaveLength(47);
      // The return leg has 187 of its 500 ms left, leaving 37.4 px of translation.
      expect(picture()).toContain("translate(-37.4 0)");
    }
    expect(violations).toEqual([]);
  } finally { hosted.stop(); }
});


describe("the 15-key Stream Deck", () => {
  it("hosts a container at the right edge and delivers its keys", () => {
    const menu = container({ area: { rows: 2, columns: 2 }, shows: () => "menu", content: () => [
      key({ show: () => label("one"), tap: fire("one") }), key({ show: () => label("two"), tap: fire("two") }),
      key({ show: () => label("three"), tap: fire("three") }), key({ show: () => label("four"), tap: fire("four") }),
    ] });
    const deck = defineDeck({ device: STREAM_DECK, pages: [page("home", [at(1, 3, menu)])] });
    const { app, fired, hosted } = host(deck);
    app.tap({ row: 1, column: 4 });
    app.tap({ row: 2, column: 3 });
    app.tap({ row: 2, column: 4 });
    expect(fired).toEqual(['fire "two"', 'fire "three"', 'fire "four"']);
    expect(Buffer.from((app.imageAt(app.slotAt({ kind: "key", row: 2, column: 4 })) ?? "").split(",")[1] ?? "", "base64").toString()).toContain("four");
    hosted.stop();
  });

  it("rejects dials, strips and placements outside its grid", () => {
    // @ts-expect-error Runtime validation also protects JavaScript callers.
    expect(() => defineDeck({ device: STREAM_DECK, pages: [], dials: {} })).toThrow(/Stream Deck.*no dials/);
    // @ts-expect-error Runtime validation also protects JavaScript callers.
    expect(() => defineDeck({ device: STREAM_DECK, pages: [], strip: stripLayer({ show: () => null }) })).toThrow(/Stream Deck.*no touch strip/);
    const deck = defineDeck({ device: STREAM_DECK, pages: [page("home", [at(0, 5, key({ show: () => null }))])] });
    expect(() => host(deck)).toThrow(/3 rows and 5 columns/);
    const crossing = container({ area: { rows: 1, columns: 2 }, shows: () => "open", content: () => [] });
    expect(() => host(defineDeck({ device: STREAM_DECK, pages: [page("home", [at(1, 4, crossing)])] }))).toThrow(/3 rows and 5 columns/);
  });
});


it("ignores invalid slots on a keys-only host without changing pages or attempting images", () => {
  let listeners: AppListeners | undefined;
  const deck = defineDeck({ device: STREAM_DECK, pages: [page("home", []), page("other", [])] });
  const attempts: string[] = [];
  const { time, hosted } = host(deck, { app: emulated => ({ ...emulated,
    listen(next) { listeners = next; emulated.listen(next); },
    setKeyImage(slot, image) { attempts.push(`key ${slot}`); return emulated.setKeyImage(slot, image); },
    setSliceImage(slot, image) { attempts.push(`slice ${slot}`); return emulated.setSliceImage(slot, image); },
  }) });
  const before = [...attempts];
  if (listeners === undefined) throw new Error("missing listeners");
  for (const appearance of [
    { slot: "dial", kind: "dial" as const, coordinates: { row: 0, column: 0 } },
    { slot: "off-key", kind: "key" as const, coordinates: { row: 2, column: 5 } },
    { slot: "negative", kind: "key" as const, coordinates: { row: -1, column: 0 } },
  ]) listeners.slotAppeared({ ...appearance, deviceId: "device", pageIndex: 1 });
  time.advance(1000);
  expect(hosted.deck.page).toBe("home");
  expect(attempts).toEqual(before);
  hosted.stop();
});
