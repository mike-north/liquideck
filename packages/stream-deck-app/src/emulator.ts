/**
 * The emulated Stream Deck app: a model of what the real app does, run in
 * process.
 *
 * It implements the {@link StreamDeckApp} seam the plugin's Elgato adapter
 * does, and it plays the app's part by itself, from what the app was seen to
 * do on the + XL (`findings/08-device-checks.md`, "After #170: install path
 * and page switching", unless a behaviour cites another finding). Whoever
 * drives it plays only the user: installs the plugin, swipes the strip, taps
 * keys, turns and presses dials, touches the strip and replugs the device.
 * The app decides which page the device shows, and when and in what order
 * slots appear and disappear:
 *
 * - **What it shows** is the deck's profile layout: the slots
 *   {@link profileLayout} places, carrying their physical page index.
 *   The settings value is a software contract; this adds no new hardware
 *   timing or install observation.
 * - **Install.** The profile is declared as the pack declares it
 *   ({@link OBSERVED_DECLARATION}): it installs with the plugin, and the app
 *   moves the device onto it. The app reports the device connected 207 ms
 *   after the plugin starts, and moves the device onto the profile's page
 *   index 0 4,850 ms after that: keys appear, then dials, with no
 *   disappears, as the profile it left had no plugin slots. The waits can be
 *   collapsed; the order cannot.
 * - **A page request** resolves at once, and the device flips later, after a
 *   delay in the observed range ({@link SWITCH_DELAY_MS}).
 * - **Every flip has one order and shape**, whatever caused it: the old
 *   page's keys disappear, the new page's keys appear, the old page's dials
 *   disappear, the new page's dials appear, all at one moment.
 * - **A swipe** flips at once: next goes to the following page and previous
 *   to the one before, and both wrap. A one-page profile swallows swipes
 *   (`findings/03-dials-and-touch-strip.md`).
 * - **A tap** is a key going down and, `heldMs` later, coming up; what a tap
 *   does is the plugin's to decide on key-up.
 * - **A swipe while a switch is pending** was never produced on hardware: the
 *   app answers faster than a human swipes. The model does not guess. It
 *   defines the outcome the surface must tolerate as both flips happening,
 *   in either order: the swipe flips at once from the page shown, and the
 *   switch still lands at its moment. A switch landing on the page already
 *   shown flips it afresh, like every other switch.
 * - **A replug** reports the device connected and nothing else.
 *
 * Where the emulation differs from the real app is on purpose: what the app
 * accepts silently and then gets wrong, and what nobody has seen it do, is a
 * violation, reported loudly (thrown, unless the driver says otherwise):
 *
 * - an image that is not a base64 data URL, which the app never renders
 *   (`findings/01-animation-stress.md`);
 * - images sent faster than the app's image FIFO drains, which build a
 *   backlog every later command waits behind (`findings/01-animation-stress.md`);
 * - an image for a slot that is not visible, or for the wrong kind of slot;
 * - a slot outside the device's key grid, which the app drops without a word
 *   (`findings/03-dials-and-touch-strip.md`);
 * - a page request for a device the app never reported, or for a page index
 *   the profile lacks, which the app ignores;
 * - a key or dial released after its page flipped away under it, which no
 *   run produced.
 *
 * A violation that is not thrown leaves the emulation doing what the app
 * would: an image it would not render is not drawn, a backlogged one is, a
 * request it would ignore is ignored, a slot it would drop never appears,
 * and a release nobody has seen reported is not reported.
 *
 * Driving it wrongly (a swipe before the device shows the profile, a key
 * let up that is not down, a switch delay outside the range seen) is a
 * mistake of the driver's, not of the plugin's, and always throws.
 *
 * Some of the emulation is for this package's own tests only and is not
 * exported from the package: a switch delay chosen per request, the backlog
 * limit, the count of pending switches, an action placed by hand on another
 * device, and the two parts of the install's wait.
 */

import { BEAT_MS, IMAGES_PER_SECOND, type Control, type DeviceFacts, type DialNumber } from "@liquideck/core";

import type { AppListeners, SlotCoordinates, SlotKind, StreamDeckApp } from "./app.js";
import type { ProfileLayout } from "./profile-layout.js";
import { MAX_TIMER_DELAY_MS, nativeTimer, type Timer } from "./timer.js";

/**
 * How long a page request takes to flip the device, in ms: the shortest and
 * longest of the three seen (30, 123 and 50 ms), from the request to the
 * flip's first event (`findings/08-device-checks.md`, "App behaviours to
 * emulate", n = 3). `switchDelayMs` must lie in this range.
 *
 * @public
 */
export const SWITCH_DELAY_MS = { shortest: 30, longest: 123 } as const;

/**
 * How long after the plugin starts at install the app reports the device
 * connected, in ms (`findings/08-device-checks.md`, "After #170", step 3,
 * n = 1).
 */
export const INSTALL_CONNECT_MS = 207;

/**
 * How long after reporting the device connected at install the app moves the
 * device onto the profile, in ms (`findings/08-device-checks.md`, "After
 * #170", step 3, n = 1).
 */
export const INSTALL_SWITCH_MS = 4_850;

/**
 * How long an install takes, from the plugin starting to the device showing
 * the profile's first page: 5,057 ms, the device reported connected after
 * 207 ms and moved onto the profile 4,850 ms after that
 * (`findings/08-device-checks.md`, "After #170", Install, n = 1).
 *
 * @public
 */
export const INSTALLED_MS = INSTALL_CONNECT_MS + INSTALL_SWITCH_MS;

/**
 * How the deck's profile installs.
 *
 * The pack declares the deck's profile in the plugin's manifest, which is
 * what lets the plugin switch the device between its pages. These are that
 * declaration's two install settings.
 *
 * @public
 */
export interface ProfileDeclaration {
  /** Whether the profile installs with the plugin: the manifest's `AutoInstall`. */
  readonly installsWithPlugin: boolean;
  /** Whether the app moves the device onto the profile when it installs: `DontAutoSwitchWhenInstalled` false. */
  readonly movesDeviceOnInstall: boolean;
}

/**
 * The profile declaration the emulation models: the profile installs with
 * the plugin, and the app moves the device onto it. It is the only
 * declaration a hardware run has seen install with the plugin and move the
 * device onto it (`findings/08-device-checks.md`, "After #170").
 *
 * @public
 */
export const OBSERVED_DECLARATION: ProfileDeclaration = Object.freeze({ installsWithPlugin: true, movesDeviceOnInstall: true });

/** The id the emulation gives the device it emulates. */
const DEVICE_ID = "emulated-device";

/** The id the emulation gives another device the user placed the plugin's action on by hand. */
const OTHER_DEVICE_ID = "other-device";

/**
 * One image command the surface sent.
 *
 * @public
 */
export interface ImageCommand {
  /** Which image: a key's, or a dial's strip slice. */
  readonly kind: "key" | "slice";
  /** The slot it addressed. */
  readonly slot: string;
  /** The image it carried, as the surface sent it. */
  readonly image: string;
}

/**
 * One request the surface sent to show a page on a device, which the app
 * acted on.
 *
 * @public
 */
export interface PageRequest {
  /** The id of the device it addressed. */
  readonly deviceId: string;
  /** The page asked for, by its place in the profile from 0. */
  readonly pageIndex: number;
  /** When it was sent, on the emulation's clock, in milliseconds since the epoch. */
  readonly at: number;
}

/**
 * Which way the user swipes the strip: right to left is next, left to right
 * is previous.
 *
 * @public
 */
export type SwipeDirection = "next" | "previous";

/**
 * The kind of app violation, independent of its changing details.
 *
 * @public
 */
export type ViolationKind =
  /** An image addressed a slot that is not visible. */
  | "image-invisible"
  /** A key image addressed a dial. */
  | "key-image-on-dial"
  /** A slice image addressed a key. */
  | "slice-image-on-key"
  /** An image is not in a supported base64 data URL encoding. */
  | "image-encoding"
  /** The image FIFO would exceed the permitted backlog. */
  | "image-backlog"
  /** A profile key lies outside the device's grid. */
  | "key-outside-grid"
  /** A profile dial lies outside the device's controls. */
  | "dial-outside-grid"
  /** A key or dial was released after its slot disappeared. */
  | "release-after-disappear"
  /** An alert addressed a slot that is not a visible key. */
  | "alert-invisible"
  /** A page request addressed a device the app has not reported. */
  | "unknown-device"
  /** A page request addressed a page outside the profile. */
  | "unknown-page";

/**
 * How the emulated app is set up.
 *
 * @public
 */
export interface EmulatedAppOptions {
  /** The deck's profile, from {@link profileLayout}: the pages and slots the device shows. */
  readonly profile: ProfileLayout;
  /**
   * Record {@link EmulatedStreamDeckApp.imageCommands}, {@link EmulatedStreamDeckApp.pageRequests},
   * {@link EmulatedStreamDeckApp.alerts} and {@link EmulatedStreamDeckApp.pluginOperations}
   * for tests that assert on whole sequences. Defaults to `true`. When `false`,
   * those records stay empty and retained images are bounded by visible slots.
   */
  readonly recordHistory?: boolean;
  /**
   * The wall clock for {@link PageRequest.at}, in milliseconds since the
   * epoch. Defaults to `Date.now`. Image backlog and delays use `timer`.
   */
  readonly now?: () => number;
  /**
   * Elapsed time for image backlog and scheduled app answers. Left out,
   * {@link nativeTimer}. A hand-driven app and host share the timer supplied
   * to {@link @liquideck/stream-deck-app#HostOptions.timer}; independently
   * advanced clocks make the FIFO age differently from the host's budget,
   * which can invent over-budget reports or conceal real backlog.
   */
  readonly timer?: Timer;
  /**
   * How long each page request takes to flip the device, in ms, within
   * {@link SWITCH_DELAY_MS}. Defaults to the shortest seen. A delay outside
   * that range makes the page request throw `RangeError`.
   */
  readonly switchDelayMs?: number;
  /**
   * Play the install with no waits: the device is reported connected and
   * moved onto the profile's first page as soon as timers run, in the
   * recorded order. Left out, the install takes the observed
   * {@link INSTALLED_MS}.
   */
  readonly collapseInstallWait?: boolean;
  /**
   * Where a violation is reported: something the real app would get wrong
   * silently, or that no hardware run has seen. Defaults to throwing an
   * `Error` with the message.
   *
   * A handler that returns leaves the emulation doing what the app would: an
   * image it would not render is not drawn, a backlogged one is, a request
   * it would ignore is ignored, and a slot it would drop never appears.
   * Mistakes of the driver throw regardless.
   * The second argument identifies the kind of violation independently of
   * details such as slot ids and timing.
   */
  readonly violation?: (message: string, kind: ViolationKind) => void;
}

/**
 * {@link EmulatedAppOptions}, with the settings only this package's tests
 * use. Not exported from the package.
 */
export interface EmulatedAppSettings extends Omit<EmulatedAppOptions, "switchDelayMs"> {
  /**
   * How long each page request takes to flip the device, in ms, within
   * {@link SWITCH_DELAY_MS}: one delay for every request, or one chosen per
   * request. A function is called once per request, as the request is acted
   * on. A delay outside that range makes the page request throw
   * `RangeError`.
   */
  readonly switchDelayMs?: number | ((request: PageRequest) => number);
  /**
   * The longest an image may wait in the modelled FIFO before it is a
   * violation, in ms. The app's own FIFO never fails, it only lags; this is
   * the lag the plugin promises never to cause. Defaults to one beat
   * (`BEAT_MS`): what the deck sends in a beat drains within it.
   */
  readonly maxBacklogMs?: number;
}

/**
 * The emulated Stream Deck app, driven as the user.
 *
 * @public
 */
export interface EmulatedStreamDeckApp extends StreamDeckApp {
  /** The device emulated: the profile's. */
  readonly device: DeviceFacts;
  /** The app's id for the emulated device, which its slots appear with. */
  readonly deviceId: string;
  /** The installed profile's zero-based physical page indices, in profile order; logical names belong to the running deck. */
  readonly pages: readonly number[];
  /** Accepted image commands, oldest first; empty when {@link EmulatedAppOptions.recordHistory} is false. */
  readonly imageCommands: readonly ImageCommand[];
  /** Every page request the app acted on, oldest first; empty when {@link EmulatedAppOptions.recordHistory} is false. */
  readonly pageRequests: readonly PageRequest[];
  /** Alert commands sent over visible keys, oldest first; empty when {@link EmulatedAppOptions.recordHistory} is false. Alerts preserve the cached image. */
  readonly alerts: readonly {
    /** The visible key's opaque slot id, preserved exactly as it appeared. */
    readonly slot: string;
  }[];
  /**
   * The profile layout cached at install, or `undefined` before install.
   * Deck code replacements cannot refresh it; only installing a profile can.
   */
  readonly installedProfile: ProfileLayout | undefined;
  /** Plugin installs and restarts, oldest first; empty when {@link EmulatedAppOptions.recordHistory} is false. A deck replacement records neither. */
  readonly pluginOperations: readonly ("install" | "restart")[];

  /**
   * Read which physical page of the installed profile the device shows.
   *
   * @returns Its zero-based index, or `undefined` before install moves the
   * device onto the profile. Logical page names belong to the running deck.
   */
  shownPage(): number | undefined;

  /**
   * The user clicks Install on the packed plugin. The surface must be
   * listening, as the plugin starts first.
   *
   * @throws Error when nothing listens yet, or the plugin is already installed.
   */
  install(): void;

  /**
   * The user swipes the strip. A device without a strip cannot be swiped.
   *
   * @param direction - Which way: `"next"` is right to left, `"previous"` left
   * to right; both wrap.
   * @throws Error when the device shows none of the profile's pages.
   */
  swipe(direction: SwipeDirection): void;

  /**
   * The user presses a key of the page shown down.
   *
   * @param key - The key's row and column from 0 at the top left.
   * @throws Error when the page shown has no slot at that key.
   */
  keyDown(key: SlotCoordinates): void;

  /**
   * The user lets a key up.
   *
   * @param key - The key's row and column from 0 at the top left.
   * @throws Error when the key is not down.
   */
  keyUp(key: SlotCoordinates): void;

  /**
   * The user taps a key: down now, and up `heldMs` later. The taps seen were
   * held 100, 50 and 150 ms (`findings/08-device-checks.md`, "App behaviours
   * to emulate").
   *
   * @param key - The key's row and column from 0 at the top left.
   * @param heldMs - How long the key is held, in ms on the emulation's
   * clock; 0, released at once, when left out.
   * @throws Error when the page shown has no slot at that key.
   * @throws RangeError when the hold duration is not finite or is negative.
   */
  tap(key: SlotCoordinates, heldMs?: number): void;

  /**
   * The user turns a dial.
   *
   * @param dial - The dial, from 1 at the left.
   * @param ticks - How far: clockwise positive, counter-clockwise negative. A
   * fast turn is one event with more ticks.
   * @throws Error when the page shown has no slot at that dial.
   */
  turn(dial: DialNumber, ticks: number): void;

  /**
   * The user presses a dial down.
   *
   * @param dial - The dial, from 1 at the left.
   * @throws Error when the page shown has no slot at that dial.
   */
  dialDown(dial: DialNumber): void;

  /**
   * The user lets a dial up.
   *
   * @param dial - The dial, from 1 at the left.
   * @throws Error when the dial is not down.
   */
  dialUp(dial: DialNumber): void;

  /**
   * The user taps the strip over a dial's slice.
   *
   * @param dial - The dial whose slice is tapped, from 1 at the left.
   * @throws Error when the page shown has no slot at that dial.
   */
  touch(dial: DialNumber): void;

  /** The user unplugs the device and plugs it in again. */
  replug(): void;

  /**
   * The id of the slot showing a control on the page the device shows.
   *
   * @param control - A key, by its row and column, or a dial's slice, by its dial.
   * @returns The slot's id, as the app reported it.
   * @throws Error when no slot of the page shown is that control.
   */
  slotAt(control: Control): string;

  /**
   * The last image the app took for a still-visible slot, key or slice.
   * It survives plugin restarts, regardless of {@link EmulatedAppOptions.recordHistory}.
   *
   * @param slot - The slot's id.
   * @returns The image, as the surface sent it, or `undefined` when none was taken or the slot has disappeared.
   */
  imageAt(slot: string): string | undefined;
}

/**
 * {@link EmulatedStreamDeckApp}, with the driving only this package's tests
 * use. Not exported from the package.
 */
export interface EmulatedAppInternals extends EmulatedStreamDeckApp {
  /** How many page requests the app has acted on that have not yet flipped the device. */
  pendingSwitches(): number;

  /** Replay the visible slots as a plugin restart does, retaining the app's cached profile and ids. */
  restartPlugin(): void;

  /**
   * The user places the plugin's action by hand on a key of another device,
   * which the app then reports as a slot with no page.
   *
   * @param key - Where; not checked against any grid.
   * @returns The id of the placed slot.
   */
  placeOnAnotherDevice(key: SlotCoordinates): string;

  /** Remove a previously placed slot on the other device and report its disappearance. */
  removeFromAnotherDevice(slot: string): void;
}

/** One slot of a profile page: where it is, and the physical page index its settings carry. */
interface PageSlot {
  readonly kind: SlotKind;
  readonly coordinates: SlotCoordinates;
  readonly pageIndex: number;
}

/** The time the app's queue spends on one image, in ms: the deck's image budget, `IMAGES_PER_SECOND`, as a service time. */
const IMAGE_MS = 1000 / IMAGES_PER_SECOND;

/** The one image encoding the app is known to draw. */
const BASE64_IMAGE = /^data:image\/(svg\+xml|png|jpeg);base64,[A-Za-z0-9+/]+=*$/;

/** The name a slot of the page shown goes by: one per key and per dial. */
function slotName(kind: SlotKind, coordinates: SlotCoordinates): string {
  return kind === "key" ? `key ${String(coordinates.row)},${String(coordinates.column)}` : `dial ${String(coordinates.column + 1)}`;
}

/** Where a dial's slot is: its place from 0 in `column`. */
const dialAt = (dial: DialNumber): SlotCoordinates => ({ row: 0, column: dial - 1 });

/**
 * Emulate the Stream Deck app with a deck's profile on it.
 *
 * @param options - The profile, and the clock, switch delay, install wait and violation handler when not the defaults.
 * @returns An app for the surface to host a deck on and a driver to play the user on.
 *
 * @public
 */
export function emulateStreamDeckApp(options: EmulatedAppOptions): EmulatedStreamDeckApp {
  return emulate(options).app;
}

/**
 * {@link emulateStreamDeckApp}, with the settings and driving only this
 * package's tests use.
 *
 * @param options - The profile, and the clock, switch delays, install wait, backlog limit and violation handler when not the defaults.
 * @returns An app for the surface to host a deck on and a driver to play the user on.
 */
export function emulateWithInternals(options: EmulatedAppSettings): EmulatedAppInternals {
  return emulate(options).internals;
}

/**
 * The emulation, as the package hands it out and with the test-only driving
 * beside it: both drive the same emulated app.
 */
function emulate(options: EmulatedAppSettings): { readonly app: EmulatedStreamDeckApp; readonly internals: EmulatedAppInternals } {
  const { device } = options.profile;
  const now = options.now ?? (() => Date.now());
  const timer = options.timer ?? nativeTimer;
  const maxBacklogMs = options.maxBacklogMs ?? BEAT_MS;
  const delayOf = options.switchDelayMs ?? SWITCH_DELAY_MS.shortest;
  const violation =
    options.violation ??
    ((message: string) => {
      throw new Error(message);
    });
  const pages = options.profile.pages.map((page) => ({
    index: page.index,
    keys: page.keys.map((coordinates): PageSlot => ({ kind: "key", coordinates, pageIndex: page.index })),
    dials: page.dials.map((dial): PageSlot => ({ kind: "dial", coordinates: dialAt(dial), pageIndex: page.index })),
  }));

  const imageCommands: ImageCommand[] = [];
  /** The last accepted image for each visible slot, independent of command history. */
  const currentImages = new Map<string, string>();
  const recordHistory = options.recordHistory !== false;
  const pageRequests: PageRequest[] = [];
  const alerts: { readonly slot: string }[] = [];
  const pluginOperations: ("install" | "restart")[] = [];
  // Snapshot the installed layout so edits to the caller's value cannot refresh the app's profile cache.
  const cachedProfile: ProfileLayout = {
    device,
    pages: options.profile.pages.map((page) => ({ index: page.index, keys: page.keys.map((key) => ({ ...key })), dials: [...page.dials] })),
  };
  /** The ids of the devices a slot has appeared on, which are the devices the app has reported. */
  const reported = new Set<string>();
  /** Every slot the app shows, by id. */
  const visible = new Map<string, SlotKind>();
  /** Slots placed by hand on the other device, which do not belong to a profile page. */
  const otherSlots = new Set<string>();
  /** The id of each slot of the page shown, by {@link slotName}. */
  const onPage = new Map<string, string>();
  /** The slot each key or dial went down on, by {@link slotName}, while it is down. */
  const down = new Map<string, string>();
  /** The cancels of the switches acted on and not yet landed. */
  const pending = new Set<() => void>();
  let listeners: AppListeners | undefined;
  let installed = false;
  /** The index of the profile page the device shows, or `undefined` while it shows none. */
  let shown: number | undefined;
  let nextSlot = 0;
  /** Elapsed-clock deadline for the last queued image; wall corrections cannot drain or refill this queue. */
  let fifoFreeAt = timer.elapsed();

  function requireListeners(): AppListeners {
    if (listeners === undefined) {
      throw new Error("Nothing is listening to the emulated app: host a deck first.");
    }
    return listeners;
  }

  function newSlot(): string {
    nextSlot += 1;
    return nextSlot.toString(16).padStart(32, "0");
  }

  /**
   * Take an image command after checking what the app would get wrong
   * silently: the slot, the encoding, and the FIFO's backlog.
   */
  function take(kind: ImageCommand["kind"], slot: string, image: string): Promise<void> {
    const command = kind === "key" ? "A key image" : "A slice image";
    const slotKind = visible.get(slot);
    if (slotKind === undefined) {
      violation(`${command} for ${slot}, which is not a visible slot.`, "image-invisible");
      return Promise.resolve();
    }
    if (kind === "key" && slotKind !== "key") {
      violation(`A key image for ${slot}, which is a dial; a key image cannot be set on it.`, "key-image-on-dial");
      return Promise.resolve();
    }
    if (kind === "slice" && slotKind !== "dial") {
      violation(`A slice image for ${slot}, which is a key; only dials have a touch-strip slice to draw on.`, "slice-image-on-key");
      return Promise.resolve();
    }
    if (!BASE64_IMAGE.test(image)) {
      violation(`${command} for ${slot} was not a base64 data URL; the Stream Deck app does not render inline SVG: ${image.slice(0, 40)}…`, "image-encoding");
      return Promise.resolve();
    }
    const current = timer.elapsed();
    fifoFreeAt = Math.max(current, fifoFreeAt) + IMAGE_MS;
    const wait = fifoFreeAt - current;
    if (wait > maxBacklogMs) {
      violation(`Over the frame budget: an image would wait ${wait.toFixed(2)} ms in the app's FIFO (limit ${String(maxBacklogMs)} ms).`, "image-backlog");
    }
    currentImages.set(slot, image);
    if (recordHistory) imageCommands.push({ kind, slot, image });
    return Promise.resolve();
  }

  /** Show a slot of the page the device flips to, unless the app would drop it. */
  function appear(slot: PageSlot): void {
    const { row, column } = slot.coordinates;
    if (slot.kind === "key" && !(row >= 0 && row < device.keys.rows && column >= 0 && column < device.keys.columns)) {
      violation(`The profile places a key at ${String(row)},${String(column)}, outside the ${String(device.keys.columns)}x${String(device.keys.rows)} key grid of the ${device.name}; the app drops it.`, "key-outside-grid");
      return;
    }
    if (slot.kind === "dial" && (row !== 0 || column < 0 || column >= device.dials)) {
      violation(`The profile places dial ${String(column + 1)}, which the ${device.name} does not have; the app drops it.`, "dial-outside-grid");
      return;
    }
    const id = newSlot();
    visible.set(id, slot.kind);
    onPage.set(slotName(slot.kind, slot.coordinates), id);
    reported.add(DEVICE_ID);
    requireListeners().slotAppeared({ slot: id, kind: slot.kind, deviceId: DEVICE_ID, coordinates: slot.coordinates, pageIndex: slot.pageIndex });
  }

  /** Withdraw a slot and its current image before reporting its disappearance. */
  function disappear(slot: string): void {
    visible.delete(slot);
    currentImages.delete(slot);
    requireListeners().slotDisappeared(slot);
  }

  /** Flip the device to a profile page, in the one order every flip was seen to take. */
  function flip(to: number): void {
    const page = pages[to];
    if (page === undefined) return;
    const leaving = [...onPage].map(([name, slot]) => ({ name, slot, kind: visible.get(slot) }));
    for (const slot of leaving) if (slot.kind === "key") { onPage.delete(slot.name); disappear(slot.slot); }
    for (const slot of page.keys) appear(slot);
    for (const slot of leaving) if (slot.kind === "dial") { onPage.delete(slot.name); disappear(slot.slot); }
    for (const slot of page.dials) appear(slot);
    shown = to;
  }

  function slotOf(kind: SlotKind, coordinates: SlotCoordinates): string {
    const name = slotName(kind, coordinates);
    const slot = onPage.get(name);
    if (slot === undefined) throw new Error(`The page the device shows has no ${name}.`);
    return slot;
  }

  /**
   * Let a key or dial up on the slot it went down on, or report that the
   * slot flipped away while it was down.
   *
   * @returns The slot, or `undefined` when there is nothing the app was seen to report.
   */
  function release(kind: SlotKind, coordinates: SlotCoordinates): string | undefined {
    const name = slotName(kind, coordinates);
    const slot = down.get(name);
    if (slot === undefined) throw new Error(`The ${name} is not down.`);
    down.delete(name);
    if (!visible.has(slot)) {
      violation(`The ${name} was released after its page flipped away; no hardware run has produced that, so the emulation does not guess what the app reports.`, "release-after-disappear");
      return undefined;
    }
    return slot;
  }

  const app: EmulatedStreamDeckApp = {
    device,
    deviceId: DEVICE_ID,
    pages: pages.map((page) => page.index),
    imageCommands,
    pageRequests,
    alerts,
    pluginOperations,
    get installedProfile() { return installed ? cachedProfile : undefined; },

    listen(next) {
      if (listeners !== undefined) {
        throw new Error("The emulated app already has listeners.");
      }
      listeners = next;
    },

    setKeyImage(slot, image) {
      return take("key", slot, image);
    },

    alertSlot(slot) {
      if (visible.get(slot) !== "key") {
        violation(`An alert for ${slot}, which is not a visible key.`, "alert-invisible");
        return Promise.resolve();
      }
      if (recordHistory) alerts.push({ slot });
      return Promise.resolve();
    },

    setSliceImage(slot, image) {
      return take("slice", slot, image);
    },

    showDevicePage(id, pageIndex) {
      if (!reported.has(id)) {
        violation(`No slot has appeared on a device with the id ${id}; the app ignores a page request for a device it never reported.`, "unknown-device");
        return Promise.resolve();
      }
      if (!Number.isInteger(pageIndex) || pageIndex < 0 || pageIndex >= pages.length) {
        violation(`Page index ${String(pageIndex)} is not one of the profile's ${String(pages.length)} pages from 0; the app ignores it.`, "unknown-page");
        return Promise.resolve();
      }
      const request = { deviceId: id, pageIndex, at: now() };
      const delay = typeof delayOf === "number" ? delayOf : delayOf(request);
      if (!(delay >= SWITCH_DELAY_MS.shortest && delay <= SWITCH_DELAY_MS.longest)) {
        throw new RangeError(`A switch delay of ${String(delay)} ms is outside the ${String(SWITCH_DELAY_MS.shortest)}–${String(SWITCH_DELAY_MS.longest)} ms seen.`);
      }
      if (recordHistory) pageRequests.push(request);
      const cancel = timer.schedule(() => {
        pending.delete(cancel);
        flip(pageIndex);
      }, delay);
      pending.add(cancel);
      return Promise.resolve();
    },

    shownPage() {
      return shown === undefined ? undefined : pages[shown]?.index;
    },

    install() {
      requireListeners();
      if (installed) throw new Error("The plugin is already installed.");
      installed = true;
      if (recordHistory) pluginOperations.push("install");
      const collapse = options.collapseInstallWait === true;
      timer.schedule(() => {
        requireListeners().deviceConnected();
        timer.schedule(() => { flip(0); }, collapse ? 0 : INSTALL_SWITCH_MS);
      }, collapse ? 0 : INSTALL_CONNECT_MS);
    },

    swipe(direction) {
      if (device.strip === undefined) throw new Error(`${device.name} has no touch strip to swipe.`);
      if (shown === undefined) throw new Error("The device shows none of the profile's pages, so there is nothing of the deck's to swipe.");
      if (pages.length === 1) return;
      flip((shown + (direction === "next" ? 1 : pages.length - 1)) % pages.length);
    },

    keyDown(key) {
      const slot = slotOf("key", key);
      down.set(slotName("key", key), slot);
      requireListeners().keyDown(slot);
    },

    keyUp(key) {
      const slot = release("key", key);
      if (slot !== undefined) requireListeners().keyUp(slot);
    },

    tap(key, heldMs = 0) {
      if (!Number.isFinite(heldMs) || heldMs < 0) {
        throw new RangeError(`A hold duration of ${String(heldMs)} ms is outside the finite, non-negative range.`);
      }
      app.keyDown(key);
      if (heldMs === 0) app.keyUp(key);
      else if (heldMs > MAX_TIMER_DELAY_MS && Number.isFinite(heldMs)) {
        // A long hold uses the elapsed clock, so intermediate wakes cannot
        // release the key before its requested duration has passed.
        const due = timer.elapsed() + heldMs;
        const wait = (): void => {
          const remaining = due - timer.elapsed();
          if (remaining <= 0) app.keyUp(key);
          else timer.schedule(wait, Math.min(MAX_TIMER_DELAY_MS, Math.ceil(remaining)));
        };
        wait();
      }
      else timer.schedule(() => { app.keyUp(key); }, heldMs);
    },

    turn(dial, ticks) {
      requireListeners().dialTurned(slotOf("dial", dialAt(dial)), ticks);
    },

    dialDown(dial) {
      const slot = slotOf("dial", dialAt(dial));
      down.set(slotName("dial", dialAt(dial)), slot);
      requireListeners().dialDown(slot);
    },

    dialUp(dial) {
      const slot = release("dial", dialAt(dial));
      if (slot !== undefined) requireListeners().dialUp(slot);
    },

    touch(dial) {
      requireListeners().touched(slotOf("dial", dialAt(dial)));
    },

    replug() {
      requireListeners().deviceConnected();
    },

    slotAt(control) {
      return control.kind === "key" ? slotOf("key", control) : slotOf("dial", dialAt(control.dial));
    },

    imageAt(slot) {
      return currentImages.get(slot);
    },
  };

  const internals: EmulatedAppInternals = {
    ...app,
    get installedProfile() { return app.installedProfile; },

    restartPlugin() {
      if (!installed) throw new Error("The plugin is not installed.");
      if (recordHistory) pluginOperations.push("restart");
      requireListeners().deviceConnected();
      const page = shown === undefined ? undefined : pages[shown];
      if (page !== undefined) {
        for (const slot of [...page.keys, ...page.dials]) {
          requireListeners().slotAppeared({ slot: slotOf(slot.kind, slot.coordinates), kind: slot.kind, coordinates: slot.coordinates, deviceId: DEVICE_ID, pageIndex: slot.pageIndex });
        }
      }
    },

    pendingSwitches() {
      return pending.size;
    },

    placeOnAnotherDevice(key) {
      const slot = newSlot();
      visible.set(slot, "key");
      otherSlots.add(slot);
      reported.add(OTHER_DEVICE_ID);
      requireListeners().slotAppeared({ slot, kind: "key", deviceId: OTHER_DEVICE_ID, coordinates: key, pageIndex: undefined });
      return slot;
    },

    removeFromAnotherDevice(slot) {
      if (!otherSlots.delete(slot)) throw new Error("The slot is not placed on another device.");
      disappear(slot);
    },
  };
  return { app, internals };
}
