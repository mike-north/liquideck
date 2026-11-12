/**
 * The surface: a running deck hosted on the slots the Stream Deck app
 * reports.
 *
 * The deck does the thinking; this module carries the device's events to it
 * and its frames back, through the {@link StreamDeckApp} seam, and keeps the
 * two clocks together. Each slot the app shows is matched to a control of the
 * deck by its coordinates: a key's row and column, a dial's number. A key
 * or dial going down and coming up is passed on as it happens; the deck
 * measures the press on its own clock and decides tap or hold, so a press
 * means the same here as in a test. A device connecting is a replug.
 *
 * The deck's page and the device's page are kept in step both ways. A
 * slot's settings identify the physical page by index, which this deck maps
 * to its current logical page name. The first
 * slot of a page to appear tells the deck the device flipped. When the deck
 * moves to a page for any other reason (a press that shows a page, say),
 * the surface asks each device to show that page of the profile, and the
 * device's answer, the asked-for page's slots appearing, is not taken for a
 * flip of its own. Until that answer comes, slots that appear for a page the
 * device was moving away from are late news and do not move the deck back
 * (`findings/08-device-checks.md`).
 *
 * Frames are drawn when something changed and on a timer otherwise: on the
 * frame tick while a tree moves, else when the deck says something next
 * falls due. Each frame holds only the controls whose image changed, and
 * each is sent once, so a still deck sends nothing and the app's image
 * queue never backs up. Keys and physical slice clears share that budget:
 * another frame waits for the previous frame's capacity to drain, coalescing
 * changes against the current bindings before drawing. What the deck refuses
 * at a press is logged and the plugin goes on; a surface on the device has no
 * author to throw to.
 *
 * An app takes one set of listeners for its life, so it hosts one deck.
 * Once that deck stops, the surface ignores the app's events.
 */

import { FRAME_MS, IMAGES_PER_SECOND, controlId, describeDeck, mountDeck, svgDataUrl, type Control, type Deck, type MountedDeck, type World } from "@liquideck/core";

import type { AppListeners, SlotAppearance, StreamDeckApp } from "./app.js";
import { hostTimer, type SetTimer } from "./timer.js";

/**
 * How a deck is hosted.
 *
 * @public
 */
export interface HostOptions {
  /** Where the deck's runs, fetches and connections go. */
  readonly world: World;
  /**
   * Where a refusal at a press, a failed run, or a failed image command or
   * page request is logged.
   *
   * `line` is one sentence saying what failed. `cause` is the value that was
   * thrown or rejected, typed `unknown` because anything can be thrown, and
   * is absent for the deck's own log lines.
   */
  readonly log: (line: string, cause?: unknown) => void;
  /** The wall clock, in milliseconds since the epoch. Defaults to `Date.now`. */
  readonly now?: () => number;
  /**
   * How a frame is scheduled: call `fire` after `ms`, and return how to
   * cancel. Defaults to `setTimeout`. A test hands in its own to drive time.
   */
  readonly setTimer?: SetTimer;
}

/**
 * A deck hosted on a Stream Deck.
 *
 * @public
 */
export interface HostedDeck {
  /**
   * Number of action executions whose world outcomes the deck has not yet
   * observed. This read-only snapshot has the same meaning as
   * {@link @liquideck/core#MountedDeck.openRuns}: abort, supersession and stop
   * do not settle an execution. A completed run held only for an expected
   * source change is excluded, as are fetches, feeds and user timers that
   * outlive their action.
   *
   * A retiring host can read the count with its own bounded deadline before
   * calling `stop`. Zero reports settled actions, not disposal of every user
   * resource. The count continues to reflect actual settlement after stop.
   */
  readonly openRuns: number;
  /**
   * Stop the deck and the frame timer.
   *
   * The app's later events are ignored. The app stays taken: host the next
   * deck on a new app.
   */
  stop(): void;
}

/**
 * A hosted deck with the running deck behind it, for this package's tests
 * to inspect. Not exported from the package: driving the mounted deck
 * directly would bypass the surface's page sync.
 */
export interface InspectableHostedDeck extends HostedDeck {
  /** The running deck. */
  readonly deck: MountedDeck;
}

/**
 * What the surface knows of the page one device shows.
 */
interface DevicePage {
  /**
   * The deck page the device last showed by its own slots, or `undefined`
   * when it showed a page the deck does not have, which the surface leaves
   * alone.
   */
  readonly shows: string | undefined;
  /**
   * The page the surface asked the device to show, while the device has not
   * yet shown it, with `movingFrom`: the pages the device showed or was asked
   * for before, whose late slots do not move the deck; `undefined` when
   * nothing is asked.
   */
  readonly asked: { readonly page: string; readonly movingFrom: ReadonlySet<string> } | undefined;
}

/** The control a slot stands for, from its coordinates, or `undefined` for a slot the deck has no control at. */
function controlOf(slot: SlotAppearance): Control | undefined {
  if (slot.coordinates === undefined) return undefined;
  const { row, column } = slot.coordinates;
  if (slot.kind === "key") return { kind: "key", row, column };
  const dial = column + 1;
  return dial === 1 || dial === 2 || dial === 3 || dial === 4 || dial === 5 || dial === 6 ? { kind: "slice", dial } : undefined;
}

/**
 * Host a deck on a Stream Deck: mount it and start listening.
 *
 * It calls `app.listen` once, so an app hosts one deck for its life.
 *
 * @param app - The Stream Deck app, real or emulated.
 * @param deck - The user project's deck.
 * @param options - The world, the log, and the clock and timer when not the real ones.
 * @returns The running deck, and how to stop it.
 * @throws Error with the deck's refusals, as {@link @liquideck/core#mountDeck}
 * lists them, before the app is listened to or anything is drawn.
 *
 * @public
 */
export function hostDeck(app: StreamDeckApp, deck: Deck, options: HostOptions): HostedDeck {
  const hosted = hostInspectableDeck(app, deck, options);
  return {
    get openRuns() { return hosted.openRuns; },
    stop: () => { hosted.stop(); },
  };
}

/**
 * {@link hostDeck}, keeping the mounted deck in reach for this package's
 * tests.
 *
 * @param app - The Stream Deck app, real or emulated.
 * @param deck - The user project's deck.
 * @param options - The world, the log, and the clock and timer when not the real ones.
 * @returns The running deck, how to stop it, and the mounted deck.
 * @throws Error with the deck's refusals, as `mountDeck` lists them.
 */
export function hostInspectableDeck(app: StreamDeckApp, deck: Deck, options: HostOptions): InspectableHostedDeck {
  const now = options.now ?? (() => Date.now());
  const setTimer = options.setTimer ?? hostTimer;
  /** The control each visible slot stands for, by slot id. */
  const controls = new Map<string, Control>();
  /** The visible slot showing each control, by control id. */
  const slots = new Map<string, string>();
  /** The page each device that has shown a deck page shows, by the app's device id. */
  const devices = new Map<string, DevicePage>();
  let cancel: (() => void) | undefined;
  let stopped = false;
  /** A complete physical frame consumes the shared image budget before another frame can start. */
  let nextDrawAt = 0;

  const running = mountDeck(deck, {
    at: new Date(now()),
    world: options.world,
    log: (line) => { options.log(line); },
    changed: () => { schedule(0); },
  });
  /** The deck's pages in order: a page's place here is its place in the profile. */
  const description = describeDeck(deck);
  const pages = description.pages;
  /** Core omits slice frames when no strip control exists; the profile still owns those physical slices. */
  const drawsStrip = description.stripLayer || description.dials.length > 0;
  /** Newly visible owned slices must clear the app's cached image once, even with no logical control. */
  const blankSlices = new Set<string>();
  const { sliceWidth, sliceHeight } = description.device.strip;
  /** An empty physical slice has an opaque black picture, sized from the device rather than a key. */
  const blankSliceImage = svgDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="${String(sliceWidth)}" height="${String(sliceHeight)}" viewBox="0 0 ${String(sliceWidth)} ${String(sliceHeight)}"><rect width="100%" height="100%" fill="#000000"/></svg>`);

  /**
   * Coalesce changes until the next frame fits the shared image budget. Drawing
   * is deferred as a whole, so a page or slot invalidated during that wait can
   * never leak an obsolete picture from a separate per-image queue.
   */
  function schedule(ms: number): void {
    if (stopped) return;
    cancel?.();
    // Native timers truncate fractional delays; round budget debt upward so
    // successive small frames cannot transmit faster than the shared rate.
    cancel = setTimer(draw, Math.max(ms, Math.ceil(nextDrawAt - now())));
  }

  /** Move the deck clock to the wall clock. */
  function sync(): void {
    running.advanceTo(new Date(now()));
  }

  /** Send the deck's frame to the device, and decide when to draw next. */
  function draw(): void {
    cancel = undefined;
    if (stopped) return;
    sync();
    showOnDevices();
    const frame = running.frame();
    let sentImages = 0;
    for (const { control, image } of frame.changed) {
      const slot = slots.get(controlId(control));
      if (slot === undefined) continue;
      sentImages += 1;
      const sent = control.kind === "key" ? app.setKeyImage(slot, image) : app.setSliceImage(slot, image);
      sent.catch((error: unknown) => { options.log(`Failed to set the image of ${controlId(control)}`, error); });
    }
    for (const slot of blankSlices) {
      sentImages += 1;
      app.setSliceImage(slot, blankSliceImage).catch((error: unknown) => { options.log("Failed to clear an unused physical slice", error); });
    }
    blankSlices.clear();
    // Blank physical slices cost the same queue capacity as the key pictures.
    // Core still decides which pictures change; the surface paces their actual
    // transmission, including physical slots with no corresponding core frame.
    nextDrawAt = now() + sentImages * 1_000 / IMAGES_PER_SECOND;
    const next = frame.moving ? now() + FRAME_MS : running.nextDue()?.getTime();
    if (next !== undefined) schedule(Math.max(0, next - now()));
  }

  /**
   * Take in that a device shows a deck page by its own slots: flip the deck
   * to it, unless it is the device's answer to a page the surface asked for,
   * or late news from a page the device was moving away from.
   */
  function deviceShows(deviceId: string, page: string): void {
    const known = devices.get(deviceId);
    if (known?.asked !== undefined) {
      if (page === known.asked.page) {
        devices.set(deviceId, { shows: page, asked: undefined });
        return;
      }
      if (known.asked.movingFrom.has(page)) return;
    }
    devices.set(deviceId, { shows: pages.includes(page) ? page : undefined, asked: undefined });
    if (page !== running.page) running.pageShown(page);
  }

  /** Ask every device that shows another page of the deck to show the deck's page. */
  function showOnDevices(): void {
    const page = running.page;
    for (const [deviceId, known] of devices) {
      const showing = known.asked?.page ?? known.shows;
      if (showing === undefined || showing === page) continue;
      const movingFrom = new Set(known.asked?.movingFrom);
      movingFrom.add(showing);
      movingFrom.delete(page);
      devices.set(deviceId, { shows: known.shows, asked: { page, movingFrom } });
      app.showDevicePage(deviceId, pages.indexOf(page)).catch((error: unknown) => {
        options.log(`Failed to ask the device ${deviceId} to show the page ${JSON.stringify(page)}`, error);
      });
    }
  }

  /**
   * Give the deck an input, logging what it refuses, keep the devices on its
   * page, then draw. `outcome` ends the logged line: a key going down logs
   * that it failed, since a key's own `down` can throw and the key is still
   * pressed, where a refusal is a press whose release performs nothing.
   */
  function input(what: string, deliver: () => void, outcome = "was refused"): void {
    if (stopped) return;
    sync();
    try {
      deliver();
    } catch (error: unknown) {
      options.log(`${what} ${outcome}`, error);
    }
    showOnDevices();
    schedule(0);
  }

  /** Revoke the slot's previous binding and any not-yet-drawn physical blank. */
  function forget(slot: string): void {
    const control = controls.get(slot);
    controls.delete(slot);
    blankSlices.delete(slot);
    if (control === undefined || slots.get(controlId(control)) !== slot) return;
    slots.delete(controlId(control));
    running.disappeared(control);
  }

  const listeners: AppListeners = {
    slotAppeared(appearance) {
      if (stopped) return;
      // A new appearance replaces the entire prior binding, including when
      // its untrusted settings or coordinates make the replacement invalid.
      forget(appearance.slot);
      const index = appearance.pageIndex;
      const page = index !== undefined && Number.isInteger(index) && index >= 0 ? pages[index] : undefined;
      if (page === undefined) {
        options.log("The slot has no valid physical page index; the deck needs a reinstall.");
        return;
      }
      const control = controlOf(appearance);
      if (control === undefined) return;
      controls.set(appearance.slot, control);
      slots.set(controlId(control), appearance.slot);
      running.appeared(control);
      if (!drawsStrip && control.kind === "slice") blankSlices.add(appearance.slot);
      input(`Showing the page ${JSON.stringify(page)}`, () => {
        deviceShows(appearance.deviceId, page);
      });
    },
    slotDisappeared(slot) {
      if (stopped) return;
      forget(slot);
    },
    keyDown(slot) {
      const control = controls.get(slot);
      if (control?.kind === "key") input("A key going down", () => { running.keyDown(control.row, control.column); }, "failed");
    },
    keyUp(slot) {
      const control = controls.get(slot);
      if (control?.kind === "key") input("A key coming up", () => { running.keyUp(control.row, control.column); });
    },
    dialTurned(slot, ticks) {
      const control = controls.get(slot);
      if (control?.kind === "slice") input("A dial turning", () => { running.dialTurn(control.dial, ticks); });
    },
    dialDown(slot) {
      const control = controls.get(slot);
      if (control?.kind === "slice") input("A dial going down", () => { running.dialDown(control.dial); });
    },
    dialUp(slot) {
      const control = controls.get(slot);
      if (control?.kind === "slice") input("A dial coming up", () => { running.dialUp(control.dial); });
    },
    touched(slot) {
      const control = controls.get(slot);
      if (control?.kind === "slice") input("A touch on the strip", () => { running.touch(control.dial); });
    },
    deviceConnected() {
      input("A device connecting", () => {
        running.replugged();
        if (!drawsStrip) for (const [slot, control] of controls) if (control.kind === "slice") blankSlices.add(slot);
      });
    },
  };

  app.listen(listeners);
  schedule(0);

  return {
    deck: running,
    get openRuns() { return running.openRuns; },
    stop() {
      stopped = true;
      cancel?.();
      cancel = undefined;
      running.stop();
    },
  };
}
