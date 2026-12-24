/**
 * The emulated app plays the Stream Deck app's part as the app was seen to
 * play it, and reports loudly what the real app gets wrong silently or was
 * never seen to do.
 *
 * Every expected value here comes from a finding, not from running the
 * emulation:
 *
 * - install, page requests, the flip order, swipes and taps:
 *   `findings/08-device-checks.md`, "After #170: install path and page
 *   switching", "App behaviours to emulate";
 * - a one-page profile swallowing swipes: `findings/03-dials-and-touch-strip.md`;
 * - inline SVG and the image FIFO: `findings/01-animation-stress.md`.
 *
 * @see https://docs.elgato.com/streamdeck/sdk/references/manifest
 * @see https://docs.elgato.com/streamdeck/sdk/guides/profiles
 */
import { IMAGES_PER_SECOND, STREAM_DECK, STREAM_DECK_PLUS_XL, at, defineDeck, describeDeck, dial, key, page, type Deck } from "@liquideck/core";
import { describe, expect, expectTypeOf, it, vi } from "vitest";

import { INSTALLED_MS, SWITCH_DELAY_MS, emulateStreamDeckApp, profileLayout, type AppListeners, type EmulatedAppOptions, type ViolationKind } from "../src/index.js";
import { INSTALL_CONNECT_MS, INSTALL_SWITCH_MS, emulateWithInternals, type EmulatedAppInternals, type EmulatedAppSettings } from "../src/emulator.js";
import { fakeTime, seededRandom, seededSwitchDelays, type FakeTime } from "./fake-time.js";

const blank = () => key({ show: () => null });

/** The acceptance deck's three pages, with dials, as the + XL runs were made with. */
const threePages = (): Deck =>
  defineDeck({
    device: STREAM_DECK_PLUS_XL,
    pages: [page("work", [at(0, 0, blank())]), page("home", [at(0, 0, blank())]), page("tasks", [at(0, 0, blank())])],
    dials: { 1: dial({ show: () => null }) },
  });

/** A deck of one page and no dials. */
const onePage = (): Deck => defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("only", [at(0, 0, blank())])] });

const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString("base64");
const GOOD_IMAGE = `data:image/svg+xml;base64,${SVG}`;

it("exposes the closed set of violation kinds to handlers", () => {
  expectTypeOf<ViolationKind>().toEqualTypeOf<
    "image-invisible" | "key-image-on-dial" | "slice-image-on-key" | "image-encoding" | "image-backlog" |
    "key-outside-grid" | "dial-outside-grid" | "release-after-disappear" | "alert-invisible" | "unknown-device" | "unknown-page"
  >();
  expectTypeOf<NonNullable<EmulatedAppOptions["violation"]>>().parameter(1).toEqualTypeOf<ViolationKind>();
});

it("releases a long tap at its elapsed deadline with bounded timer waits", () => {
  const { app, time, events } = installed(onePage());
  const waits: number[] = [];
  const schedule = time.timer.schedule;
  vi.spyOn(time.timer, "schedule").mockImplementation((fire, ms) => {
    waits.push(ms);
    return schedule(fire, ms);
  });
  const limit = 2_147_483_647;
  app.tap({ row: 0, column: 0 }, limit + 100);
  expect(events).toEqual(["down key 0,0"]);
  time.advance(limit + 99);
  expect(events).toEqual(["down key 0,0"]);
  time.advance(1);
  expect(events).toEqual(["down key 0,0", "up key 0,0"]);
  expect(waits.every((ms) => ms >= 0 && ms <= limit)).toBe(true);
});

/** How a test sets the emulation up, past the deck and the clock. */
type Setup = Omit<EmulatedAppSettings, "profile" | "now" | "timer">;

/**
 * An emulated app with a deck's profile on it, whose events are written
 * down as they come: `appear key r,c page`, `disappear key r,c`, `connect`,
 * `down key r,c`, `up key r,c`. The optional wall offset changes recorded
 * moments without changing the elapsed timer.
 */
function recorded(deck: Deck = threePages(), setup: Setup = {}, wallOffset: () => number = () => 0): { app: EmulatedAppInternals; time: FakeTime; events: string[] } {
  const time = fakeTime();
  const app = emulateWithInternals({ profile: profileLayout(describeDeck(deck)), now: () => time.now() + wallOffset(), timer: time.timer, ...setup });
  const events: string[] = [];
  const names = new Map<string, string>();
  const nameOf = (slot: string) => names.get(slot) ?? slot;
  const listeners: AppListeners = {
    slotAppeared(appearance) {
      const { coordinates } = appearance;
      const where = coordinates === undefined ? "nowhere" : appearance.kind === "key" ? `key ${String(coordinates.row)},${String(coordinates.column)}` : `dial ${String(coordinates.column + 1)}`;
      names.set(appearance.slot, where);
      events.push(`appear ${where} ${String(appearance.pageIndex ?? "(no page)")}`);
    },
    slotDisappeared: (slot) => { events.push(`disappear ${nameOf(slot)}`); },
    keyDown: (slot) => { events.push(`down ${nameOf(slot)}`); },
    keyUp: (slot) => { events.push(`up ${nameOf(slot)}`); },
    dialTurned: (slot, ticks) => { events.push(`turn ${nameOf(slot)} ${String(ticks)}`); },
    dialDown: (slot) => { events.push(`down ${nameOf(slot)}`); },
    dialUp: (slot) => { events.push(`up ${nameOf(slot)}`); },
    touched: (slot) => { events.push(`touch ${nameOf(slot)}`); },
    deviceConnected: () => { events.push("connect"); },
  };
  app.listen(listeners);
  return { app, time, events };
}

/** An emulated app with the plugin installed and the device on the profile's first page, its events cleared. */
function installed(deck: Deck = threePages(), setup: Setup = {}) {
  const made = recorded(deck, setup);
  made.app.install();
  made.time.advance(INSTALLED_MS);
  made.events.length = 0;
  return made;
}

/** The events of one flip onto a page of {@link threePages}, in the order every flip was seen to take. */
function flipEvents(to: string, from?: string): string[] {
  const keys = Array.from({ length: 4 }, (_, row) => Array.from({ length: 9 }, (__, column) => `key ${String(row)},${String(column)}`)).flat();
  const dials = Array.from({ length: 6 }, (_, index) => `dial ${String(index + 1)}`);
  return [
    ...(from === undefined ? [] : keys.map((name) => `disappear ${name}`)),
    ...keys.map((name) => `appear ${name} ${to}`),
    ...(from === undefined ? [] : dials.map((name) => `disappear ${name}`)),
    ...dials.map((name) => `appear ${name} ${to}`),
  ];
}

describe("install", () => {
  it("reports the device connected 207 ms after the plugin starts, then moves it onto page index 0 4,850 ms later: keys, then dials, no disappears", () => {
    const { app, time, events } = recorded();
    app.install();
    time.advance(INSTALL_CONNECT_MS - 1);
    expect(events).toEqual([]);
    time.advance(1);
    expect(events).toEqual(["connect"]);
    time.advance(INSTALL_SWITCH_MS - 1);
    expect(events).toEqual(["connect"]);
    expect(app.shownPage()).toBeUndefined();
    time.advance(1);
    expect(events).toEqual(["connect", ...flipEvents("0")]);
    expect(app.shownPage()).toBe(0);
  });

  it("plays the same order with no wait when the install wait is collapsed", () => {
    const { app, time, events } = recorded(threePages(), { collapseInstallWait: true });
    app.install();
    expect(events).toEqual([]);
    time.flush();
    expect(events).toEqual(["connect", ...flipEvents("0")]);
  });

  it("shows every physical dial even when the deck has no dials or strip layer", () => {
    const { app, time, events } = recorded(onePage());
    app.install();
    time.advance(INSTALLED_MS);
    expect(events.filter((event) => event.startsWith("appear key"))).toHaveLength(36);
    expect(events.filter((event) => event.startsWith("appear dial"))).toHaveLength(6);
  });

  it("refuses to install twice and to run before anything listens", () => {
    const { app } = recorded();
    app.install();
    expect(() => { app.install(); }).toThrow(/already installed/);
    const lonely = emulateStreamDeckApp({ profile: profileLayout(describeDeck(threePages())) });
    expect(() => { lonely.install(); }).toThrow(/host a deck first/);
  });
});

describe("the package's emulated app", () => {
  it("hands out none of the driving only this package's tests use", () => {
    const app = emulateStreamDeckApp({ profile: profileLayout(describeDeck(threePages())) });
    expect("pendingSwitches" in app).toBe(false);
    expect("placeOnAnotherDevice" in app).toBe(false);
  });
});

describe("page requests", () => {
  it("resolve at once and flip the device after the delay, never before, in the recorded order", async () => {
    const { app, time, events } = installed(threePages(), { switchDelayMs: 50 });
    await app.showDevicePage(app.deviceId, 1);
    expect(app.pageRequests).toEqual([{ deviceId: app.deviceId, pageIndex: 1, at: time.now() }]);
    time.advance(49);
    expect(events).toEqual([]);
    expect(app.pendingSwitches()).toBe(1);
    time.advance(1);
    expect(events).toEqual(flipEvents("1", "work"));
    expect(app.shownPage()).toBe(1);
    expect(app.pendingSwitches()).toBe(0);
  });

  it("take each request's delay from the driver", async () => {
    const delays = [123, 30];
    const { app, time } = installed(threePages(), { switchDelayMs: () => delays.shift() ?? 30 });
    await app.showDevicePage(app.deviceId, 1);
    await app.showDevicePage(app.deviceId, 2);
    time.advance(30);
    expect(app.shownPage()).toBe(2);
    time.advance(93);
    expect(app.shownPage()).toBe(1);
  });

  it("refuse a delay outside the 30–123 ms seen", () => {
    for (const delay of [SWITCH_DELAY_MS.shortest - 1, SWITCH_DELAY_MS.longest + 1]) {
      const { app } = installed(threePages(), { switchDelayMs: delay });
      expect(() => app.showDevicePage(app.deviceId, 1)).toThrow(RangeError);
    }
  });

  it("draw seeded delays inside the range, the same for the same seed", () => {
    const draw = (seed: number) => {
      const delays = seededSwitchDelays(seededRandom(seed));
      return Array.from({ length: 200 }, () => delays({ deviceId: "d", pageIndex: 0, at: 0 }));
    };
    const first = draw(7);
    expect(draw(7)).toEqual(first);
    expect(Math.min(...first)).toBeGreaterThanOrEqual(30);
    expect(Math.max(...first)).toBeLessThanOrEqual(123);
    expect(new Set(first).size).toBeGreaterThan(20);
  });

  it("flip the device afresh when the request is for the page it already shows", async () => {
    const { app, time, events } = installed();
    await app.showDevicePage(app.deviceId, 0);
    time.advance(SWITCH_DELAY_MS.longest);
    expect(events).toEqual(flipEvents("0", "work"));
  });

  it("report a request for a device the app never reported", () => {
    const { app } = recorded();
    expect(() => app.showDevicePage(app.deviceId, 0)).toThrow(/never reported/);
  });

  it("report a page index that is not one of the profile's pages from 0, and ignore it when the report does not throw", async () => {
    const { app } = installed();
    for (const index of [-1, 1.5, 3]) expect(() => app.showDevicePage(app.deviceId, index)).toThrow(/not one of the profile's 3 pages/);
    const reported: string[] = [];
    const lenient = installed(threePages(), { violation: (message) => { reported.push(message); } });
    await lenient.app.showDevicePage(lenient.app.deviceId, 3);
    lenient.time.advance(1_000);
    expect(reported).toHaveLength(1);
    expect(lenient.app.pageRequests).toEqual([]);
    expect(lenient.app.shownPage()).toBe(0);
    expect(app.pageRequests).toEqual([]);
  });

});

describe("swipes", () => {
  it("flip at once: next to the following page, wrapping from the last to the first", () => {
    const { app, events } = installed();
    app.swipe("next");
    expect(events).toEqual(flipEvents("1", "work"));
    app.swipe("next");
    expect(app.shownPage()).toBe(2);
    app.swipe("next");
    expect(app.shownPage()).toBe(0);
  });

  it("flip previous to the page before, wrapping from the first to the last", () => {
    const { app } = installed();
    app.swipe("previous");
    expect(app.shownPage()).toBe(2);
    app.swipe("previous");
    expect(app.shownPage()).toBe(1);
  });

  it("do nothing on a one-page profile", () => {
    const { app, events } = installed(onePage());
    app.swipe("next");
    app.swipe("previous");
    expect(events).toEqual([]);
  });

  it("refuse a swipe before the device shows the profile", () => {
    const { app } = recorded();
    expect(() => { app.swipe("next"); }).toThrow(/none of the profile's pages/);
  });

  it("while a switch is pending, both flips happen: the swipe at once from the page shown, the switch at its moment", async () => {
    const { app, time } = installed(threePages(), { switchDelayMs: 100 });
    await app.showDevicePage(app.deviceId, 1);
    time.advance(10);
    app.swipe("previous");
    expect(app.shownPage()).toBe(2);
    time.advance(90);
    expect(app.shownPage()).toBe(1);
  });
});

describe("keys and dials", () => {
  it.each([Infinity, NaN, -1])("rejects a hold of %s ms before pressing the key", (duration) => {
    const { app, events } = installed();
    expect(() => { app.tap({ row: 0, column: 0 }, duration); }).toThrow(RangeError);
    expect(events).toEqual([]);
    app.tap({ row: 0, column: 0 }, 0);
    expect(events).toEqual(["down key 0,0", "up key 0,0"]);
  });

  it("tap: the key goes down now and comes up after it is held", () => {
    const { app, time, events } = installed();
    app.tap({ row: 3, column: 8 }, 100);
    expect(events).toEqual(["down key 3,8"]);
    time.advance(99);
    expect(events).toEqual(["down key 3,8"]);
    time.advance(1);
    expect(events).toEqual(["down key 3,8", "up key 3,8"]);
    app.tap({ row: 0, column: 0 });
    expect(events.slice(2)).toEqual(["down key 0,0", "up key 0,0"]);
  });

  it("report a key released after its page flipped away, which no run produced, and report no key-up when the report does not throw", () => {
    const { app } = installed();
    app.keyDown({ row: 0, column: 0 });
    app.swipe("next");
    expect(() => { app.keyUp({ row: 0, column: 0 }); }).toThrow(/released after its page flipped away/);
    expect(() => { app.keyUp({ row: 1, column: 1 }); }).toThrow(/not down/);
    const reported: string[] = [];
    const lenient = installed(threePages(), { violation: (message) => { reported.push(message); } });
    lenient.app.keyDown({ row: 0, column: 0 });
    lenient.app.swipe("next");
    lenient.events.length = 0;
    lenient.app.keyUp({ row: 0, column: 0 });
    expect(reported).toHaveLength(1);
    expect(lenient.events).toEqual([]);
  });

  it("deliver turns, presses and touches to the dial's slot on the page shown", () => {
    const { app, events } = installed();
    app.turn(2, -3);
    app.dialDown(2);
    app.dialUp(2);
    app.touch(5);
    expect(events).toEqual(["turn dial 2 -3", "down dial 2", "up dial 2", "touch dial 5"]);
  });

  it("reports turns on physical dials even when the deck places no dial controls", () => {
    const { app, events } = installed(onePage());
    app.turn(1, 1);
    expect(events).toEqual(["turn dial 1 1"]);
  });

  it("replug: report the device connected, and no slot events", () => {
    const { app, events } = installed();
    app.replug();
    expect(events).toEqual(["connect"]);
  });

  it("report an action placed by hand on another device as a slot with no page", () => {
    const { app, events } = installed();
    app.placeOnAnotherDevice({ row: 9, column: 9 });
    expect(events).toEqual(["appear key 9,9 (no page)"]);
  });

  it("removes an image when an action placed on another device disappears", async () => {
    const { app } = installed(threePages(), { recordHistory: false });
    const slot = app.placeOnAnotherDevice({ row: 9, column: 9 });
    await app.setKeyImage(slot, GOOD_IMAGE);
    expect(app.imageAt(slot)).toBe(GOOD_IMAGE);
    app.removeFromAnotherDevice(slot);
    expect(app.imageAt(slot)).toBeUndefined();
    expect(() => app.setKeyImage(slot, GOOD_IMAGE)).toThrow(/not a visible slot/);
    expect(() => { app.removeFromAnotherDevice(app.slotAt({ kind: "key", row: 0, column: 0 })); }).toThrow(/another device/);
  });
});

describe("images", () => {
  it("keeps current images without recording history", async () => {
    const violations: string[] = [];
    const { app, time } = installed(threePages(), { recordHistory: false, violation: (message) => { violations.push(message); } });
    const keySlot = app.slotAt({ kind: "key", row: 0, column: 0 });
    const slice = app.slotAt({ kind: "slice", dial: 1 });
    await app.setSliceImage(slice, GOOD_IMAGE);
    for (let frame = 0; frame < 2_000; frame += 1) {
      time.advance(10);
      const image = `data:image/png;base64,${Buffer.from(String(frame)).toString("base64")}`;
      await app.setKeyImage(keySlot, image);
      expect(app.imageCommands).toEqual([]);
      expect(app.imageAt(keySlot)).toBe(image);
    }
    const latest = app.imageAt(keySlot);
    await app.setKeyImage(keySlot, "invalid");
    expect(app.imageAt(keySlot)).toBe(latest);
    app.restartPlugin();
    expect(app.imageAt(keySlot)).toBe(latest);
    expect(app.imageAt(slice)).toBe(GOOD_IMAGE);
    await app.alertSlot(keySlot);
    await app.showDevicePage(app.deviceId, 1);
    expect(app.alerts).toEqual([]);
    expect(app.pageRequests).toEqual([]);
    expect(app.pluginOperations).toEqual([]);
    app.swipe("next");
    expect(app.imageAt(keySlot)).toBeUndefined();
    expect(app.imageAt(slice)).toBeUndefined();
    expect(app.imageCommands).toEqual([]);
    await app.setKeyImage(keySlot, GOOD_IMAGE);
    expect(app.imageCommands).toEqual([]);
    expect(violations).toHaveLength(2);
  });

  it("keeps the complete image history by default, including departed slots", async () => {
    const { app, time } = installed();
    const slot = app.slotAt({ kind: "key", row: 0, column: 0 });
    await app.setKeyImage(slot, GOOD_IMAGE);
    time.advance(10);
    await app.setKeyImage(slot, GOOD_IMAGE);
    await app.alertSlot(slot);
    await app.showDevicePage(app.deviceId, 1);
    app.swipe("next");
    expect(app.imageCommands).toHaveLength(2);
    expect(app.alerts).toEqual([{ slot }]);
    expect(app.pageRequests).toHaveLength(1);
    expect(app.pluginOperations).toEqual(["install"]);
    expect(app.imageAt(slot)).toBeUndefined();
  });

  it("take each image sent to a visible slot", async () => {
    const { app } = installed();
    const slot = app.slotAt({ kind: "key", row: 1, column: 2 });
    await app.setKeyImage(slot, GOOD_IMAGE);
    expect(app.imageCommands).toEqual([{ kind: "key", slot, image: GOOD_IMAGE }]);
    expect(app.imageAt(slot)).toBe(GOOD_IMAGE);
  });

  it("report inline SVG, which the app does not render, for a key or a slice, and draw nothing when the report does not throw", async () => {
    const { app } = installed();
    const slot = app.slotAt({ kind: "key", row: 0, column: 0 });
    expect(() => app.setKeyImage(slot, '<svg xmlns="http://www.w3.org/2000/svg"/>')).toThrow(/inline SVG/);
    expect(() => app.setKeyImage(slot, "data:image/svg+xml;utf8,<svg/>")).toThrow(/inline SVG/);
    expect(() => app.setSliceImage(app.slotAt({ kind: "slice", dial: 1 }), '<svg xmlns="http://www.w3.org/2000/svg"/>')).toThrow(/inline SVG/);
    const reported: string[] = [];
    const lenient = installed(threePages(), { violation: (message) => { reported.push(message); } });
    await lenient.app.setKeyImage(lenient.app.slotAt({ kind: "key", row: 0, column: 0 }), "<svg/>");
    expect(reported).toHaveLength(1);
    expect(lenient.app.imageCommands).toEqual([]);
  });

  it("report an image for a slot no longer visible", () => {
    const { app } = installed();
    const slot = app.slotAt({ kind: "key", row: 0, column: 0 });
    app.swipe("next");
    expect(() => app.setKeyImage(slot, GOOD_IMAGE)).toThrow(/not a visible slot/);
  });

  it("take a slice image sent to a dial, and report a key image on a dial and a slice image on a key", async () => {
    const { app } = installed();
    const slice = app.slotAt({ kind: "slice", dial: 3 });
    const keySlot = app.slotAt({ kind: "key", row: 0, column: 0 });
    await app.setSliceImage(slice, GOOD_IMAGE);
    expect(app.imageCommands).toEqual([{ kind: "slice", slot: slice, image: GOOD_IMAGE }]);
    expect(() => app.setSliceImage(keySlot, GOOD_IMAGE)).toThrow(/only dials/);
    expect(() => app.setKeyImage(slice, GOOD_IMAGE)).toThrow(/is a dial/);
  });

  it("report images arriving faster than the app's FIFO drains, and still take them when the report does not throw", async () => {
    const { app } = installed(threePages(), { maxBacklogMs: 51 });
    const slot = app.slotAt({ kind: "key", row: 0, column: 0 });
    // The queue takes IMAGES_PER_SECOND images a second, so this many sent at once drain within the 51 ms limit, and the next waits more than a millisecond past it.
    const fits = Math.floor((51 * IMAGES_PER_SECOND) / 1000);
    for (let index = 0; index < fits; index += 1) await app.setKeyImage(slot, GOOD_IMAGE);
    expect(() => app.setKeyImage(slot, GOOD_IMAGE)).toThrow(/frame budget/);
    const reported: string[] = [];
    const lenient = installed(threePages(), { maxBacklogMs: 51, violation: (message) => { reported.push(message); } });
    const lenientSlot = lenient.app.slotAt({ kind: "key", row: 0, column: 0 });
    for (let index = 0; index <= fits; index += 1) await lenient.app.setKeyImage(lenientSlot, GOOD_IMAGE);
    expect(reported).toHaveLength(1);
    expect(lenient.app.imageCommands).toHaveLength(fits + 1);
  });

  it("accept the same number of images when time passes between them", async () => {
    const { app, time } = installed(threePages(), { maxBacklogMs: 50 });
    const slot = app.slotAt({ kind: "key", row: 0, column: 0 });
    for (let index = 0; index < 100; index += 1) {
      time.advance(2);
      await app.setKeyImage(slot, GOOD_IMAGE);
    }
    expect(app.imageCommands).toHaveLength(100);
  });
});

describe("what it shows", () => {
  it("is the profile layout: its pages, in the deck's order", () => {
    const { app } = recorded();
    expect(app.pages).toEqual([0, 1, 2]);
  });
});

it("records alerts over visible keys without changing the installed profile cache or images", async () => {
  const { app } = installed();
  const slot = app.slotAt({ kind: "key", row: 0, column: 0 });
  const profile = app.installedProfile;
  await app.setKeyImage(slot, GOOD_IMAGE);
  await app.alertSlot(slot);
  app.replug();
  expect(app.alerts).toEqual([{ slot }]);
  expect(app.imageAt(slot)).toBe(GOOD_IMAGE);
  expect(app.installedProfile).toEqual(profile);
  expect(app.pluginOperations).toEqual(["install"]);
});

it("plugin operations must name installs and restarts without retaining the lifecycle alias", () => {
  const { app, events } = installed();
  const profile = app.installedProfile;
  const slot = app.slotAt({ kind: "key", row: 0, column: 0 });
  app.restartPlugin();
  expect(app.pluginOperations).toEqual(["install", "restart"]);
  expect("lifecycle" in app).toBe(false);
  expect(app.installedProfile).toBe(profile);
  expect(app.slotAt({ kind: "key", row: 0, column: 0 })).toBe(slot);
  expect(events).toContain("appear key 0,0 0");
});

/** Queue capacity drains in elapsed time while wall moments can be corrected. */
it.each([-300, 5000])("preserves FIFO debt across a shared wall-clock step of %i ms", async (step) => {
  let offset = 0;
  const violations: string[] = [];
  const { app, time } = recorded(threePages(), { collapseInstallWait: true, violation: message => { violations.push(message); } }, () => offset);
  app.install();
  time.flush();
  const slot = app.slotAt({ kind: "key", row: 0, column: 0 });
  // The install frame's 42 images occupy 77.778 ms at the public 540/s rate.
  for (let i = 0; i < 42; i += 1) await app.setKeyImage(slot, GOOD_IMAGE);
  expect(violations).toEqual([]);
  offset = step;
  if (step < 0) {
    time.advance(78);
    await app.setKeyImage(slot, GOOD_IMAGE);
    expect(violations).toEqual([]);
  } else {
    // No elapsed time passed: 84 images owe 155.556 ms, so images 68–84
    // exceed the unchanged 125 ms FIFO bound even after the wall jumps.
    for (let i = 0; i < 42; i += 1) await app.setKeyImage(slot, GOOD_IMAGE);
    expect(violations).toHaveLength(17);
    expect(violations.every(message => message.includes("frame budget"))).toBe(true);
  }
  // Page requests are wall moments, unlike the elapsed queue deadline.
  await app.showDevicePage(app.deviceId, 1);
  expect(app.pageRequests.at(-1)?.at).toBe(time.now() + offset);
});

/** Leaving the timer out must preserve elapsed FIFO capacity through wall corrections. */
it.each([-300, 5000])("keeps the emulated app's native default on elapsed time through a %i ms wall step", async (step) => {
  try {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    vi.setSystemTime(1800000000000);
    const violations: string[] = [];
    const app = emulateWithInternals({
      profile: profileLayout(describeDeck(threePages())), collapseInstallWait: true,
      violation: message => { violations.push(message); },
    });
    // Images are driven directly here; app events do not participate in FIFO accounting.
    app.listen({
      slotAppeared: () => undefined, slotDisappeared: () => undefined, deviceConnected: () => undefined,
      keyDown: () => undefined, keyUp: () => undefined, dialDown: () => undefined,
      dialUp: () => undefined, dialTurned: () => undefined, touched: () => undefined,
    });
    app.install();
    vi.advanceTimersByTime(10);
    const slot = app.slotAt({ kind: "key", row: 0, column: 0 });
    // This batch costs 77.778 ms at 540 images/s, independent of wall time.
    for (let i = 0; i < 42; i += 1) await app.setKeyImage(slot, GOOD_IMAGE);
    expect(violations).toEqual([]);
    vi.setSystemTime(Date.now() + step);
    if (step < 0) {
      vi.advanceTimersByTime(78);
      for (let i = 0; i < 42; i += 1) await app.setKeyImage(slot, GOOD_IMAGE);
      expect(violations).toEqual([]);
    } else {
      // With no elapsed advance, images 68–84 exceed the 125 ms FIFO limit.
      for (let i = 0; i < 42; i += 1) await app.setKeyImage(slot, GOOD_IMAGE);
      expect(violations).toHaveLength(17);
    }
  } finally { vi.restoreAllMocks(); vi.useRealTimers(); }
});

/** Diagnostics describe queue delay without presenting an arbitrary timer origin as a timestamp. */
it("reports FIFO delay and its limit without an image timestamp", async () => {
  const violations: string[] = [];
  const { app } = installed(threePages(), { violation: message => { violations.push(message); } });
  const slot = app.slotAt({ kind: "key", row: 0, column: 0 });
  // The first 67 images fit; the 68th exceeds 125 ms at 540 images/s.
  for (let i = 0; i < 68; i += 1) await app.setKeyImage(slot, GOOD_IMAGE);
  expect(violations).toHaveLength(1);
  expect(violations[0]).toMatch(/^Over the frame budget: an image would wait 125\.\d{2} ms in the app's FIFO \(limit 125 ms\)\.$/);
});

/** Replugging reports connectivity; it does not replace the app's existing image queue. */
it.each(["replug", "restartPlugin"] as const)("retains FIFO debt through %s while images are queued", async (event) => {
  const violations: string[] = [];
  const { app, time } = installed(threePages(), { violation: message => { violations.push(message); } });
  const slot = app.slotAt({ kind: "key", row: 0, column: 0 });
  for (let i = 0; i < 42; i += 1) await app.setKeyImage(slot, GOOD_IMAGE);
  expect(violations).toEqual([]);
  time.advance(20);
  app[event]();
  for (let i = 0; i < 42; i += 1) await app.setKeyImage(slot, GOOD_IMAGE);
  // 84 images cost 155.556 ms. After 20 ms drains, images 79–84 still exceed 125 ms.
  expect(violations).toHaveLength(6);
});


it("refuses a physical swipe on a device without a strip", () => {
  const deck = defineDeck({ device: STREAM_DECK, pages: [page("one", []), page("two", [])] });
  const { app } = installed(deck);
  expect(() => { app.swipe("next"); }).toThrow(/no touch strip/);
  expect(app.shownPage()).toBe(0);
});
