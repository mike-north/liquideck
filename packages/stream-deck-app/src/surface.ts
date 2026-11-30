/**
 * The surface: a running deck hosted on the slots the Stream Deck app
 * reports.
 *
 * The deck does the thinking; this module carries the device's events to it
 * and its frames back, through the {@link StreamDeckApp} seam, and keeps the
 * two clocks together. Each slot the app shows is matched to a control of the
 * deck by its coordinates: a key's row and column, a dial's number. A key
 * or dial going down can select the device's observed page. Its up belongs
 * to that down and has no authority to select a page. The deck measures the
 * press on its own clock and decides tap or hold. If synchronizing the clock
 * fails on an up, the surface cancels the paired press so it can still end.
 * A slot's disappearance ends the press it supplied, even while page tracking
 * waits for an answer.
 * A device connecting is a replug.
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
 * (`findings/08-device-checks.md`). If the current request fails while the
 * deck still wants that page, it returns to the device's last observed page,
 * including a page whose slots appeared during the request.
 * A request that has not produced its page within five seconds gives way to
 * the last observed page; a later appearance is still followed. Physical
 * inputs resolve against their device's last observed page while waiting.
 *
 * Frames are drawn when something changed and on a timer otherwise: on the
 * frame tick while a tree moves, else when the deck says something next
 * falls due. A frame sends changes, newly visible images, and retries whose
 * cooldown has elapsed. Retries can wake a still deck and join the next
 * ordinary frame while an animation moves. A rejected send asks for the current picture of
 * that slot on a later frame. Each reason is reported once until the slot's current
 * picture goes through or its binding ends. Keys and physical slice clears share one budget: another frame
 * waits for the previous frame's capacity to drain in elapsed time,
 * independently of wall-clock corrections, coalescing changes against the
 * current bindings before drawing. What the deck refuses at a press is logged
 * and the plugin goes on; a surface on the device has no author to throw to.
 *
 * An app takes one set of listeners for its life, so it hosts one deck.
 * Once that deck stops, the surface ignores the app's events.
 */

import { FRAME_MS, IMAGES_PER_SECOND, controlId, describeDeck, mountDeck, svgDataUrl, type Control, type Deck, type MountedDeck, type KeptReceipt, type RetirementReport, type ReactionHistory, type ReactionHistoryUnavailableCause, type World } from "@liquideck/core";

import type { AppListeners, SlotAppearance, StreamDeckApp } from "./app.js";
import { MAX_TIMER_DELAY_MS, nativeTimer, type Timer } from "./timer.js";

/** Allow far more than the observed 125 ms page switch while bounding a prompt that waits for a user decision. */
const PAGE_ANSWER_MS = 5_000;

/** A rejected send cools down in elapsed time so a persistent failure cannot keep a still frame busy. */
const IMAGE_RETRY_MS = 250;

/** The latest image attempt and the failure history for one physical slot. */
interface ImageAttempt {
  /** Later attempts share these reasons until the current image succeeds or the binding ends. */
  readonly reportedFailures: Set<unknown>;
  /** The earliest elapsed time to redraw after rejection, absent while awaiting the result. */
  retryAt?: number;
}

/** When the deck itself needs a draw, independent of any image retry. */
interface FrameWake {
  /** The requested time on the surface's elapsed clock, before applying capacity. */
  readonly at: number;
  /** The wall-clock frame grid line a moving tree requested, when any. */
  readonly armedLine: number | undefined;
}

/**
 * How a deck is hosted.
 *
 * @public
 */
export interface HostOptions {
  /** Where the deck's runs, fetches and connections go. */
  readonly world: World;
  /**
   * Whether to host committed, as
   * {@link @liquideck/core#MountOptions.committed} describes; defaults true.
   * With false it draws on the app's slots, follows page and input events
   * and fetches data. Entries before {@link HostedDeck.commit} are discarded,
   * not deferred; commitment starts fresh unless {@link HostedDeck.commit}
   * receives the preceding host's {@link @liquideck/core#ReactionHistory}.
   * Requested run results follow core's same documented policy.
   */
  readonly committed?: boolean;
  /**
   * Where a refusal at a press, a failed run, or a failed image command or
   * page request, including one that goes unanswered, is logged.
   *
   * `line` is one sentence saying what failed. `cause` is the value that was
   * thrown or rejected, typed `unknown` because anything can be thrown, and
   * is absent for the deck's own log lines.
   */
  readonly log: (line: string, cause?: unknown) => void;
  /**
   * Shared host clock in milliseconds since the epoch, used for scheduling and
   * hand-over observation times. Predecessor and successor must use the same
   * provider; separate worker-local clocks cannot order their observations.
   * Defaults to `Date.now`.
   */
  readonly now?: () => number;
  /**
   * Elapsed time and frame wake-ups on one timer. Left out, {@link nativeTimer}.
   * When driving time, share this timer with
   * {@link @liquideck/stream-deck-app#EmulatedAppOptions.timer}. Advance
   * wall `now` and `elapsed` by equal intervals during ordinary progress;
   * change only `now` when deliberately modelling a wall-clock correction.
   * Otherwise frames and their image capacity advance independently, so
   * frame placement can be early or late relative to the budget.
   */
  readonly timer?: Timer;
}

/**
 * The handle on a deck hosted on the app's slots: commit it if mounted
 * uncommitted, then retire its reactions and observe accepted work and covering
 * saves through `retirement` before stopping it and handing over kept files.
 * Deliver the predecessor's release receipt to the successor through
 * {@link HostedDeck.receiveKeptReceipt} before its kept reads. If a predecessor
 * whose ownership was unconfirmed is later confirmed released, notify the
 * successor through {@link HostedDeck.invalidateKeptReceipt}.
 *
 * @public
 */
export interface HostedDeck {
  /**
   * Start the hosted deck's reactions, independently of which slots show.
   * See {@link @liquideck/core#MountedDeck.commit} for history matching, starting
   * points, storage ordering and repeated-call behavior. Pass both hosts the
   * same {@link HostOptions.now} provider.
   *
   * @param history - An unchanged token from the preceding host, if available.
   */
  commit(history?: ReactionHistory): void;
  /**
   * Start reactions after the preceding host failed or did not answer retirement.
   * Follow {@link @liquideck/core#MountedDeck.commitWithoutHistory}, including
   * ending the old host's authority before continuing after a timeout.
   *
   * @param cause - Why the preceding host supplied no history.
   */
  commitWithoutHistory(cause: ReactionHistoryUnavailableCause): void;
  /**
   * End this deck's automatic entries while its admitted work, including
   * `whenWorked` follow-ons, continues until stop.
   * Stop forwarding input to this host, then stop it at the end of its grace.
   * {@link @liquideck/core#MountedDeck.retire} owns the history and save-ordering contract.
   *
   * @returns The token to forward to the next host's `commit`.
   */
  retire(): ReactionHistory;
  /**
   * Where this deck's retirement drain stands: a fresh
   * {@link @liquideck/core#RetirementReport} at each read, saying whether
   * accepted work and covering saves remain, with what the deck has saved so
   * far. Stop this host when the drain settles or the retirement deadline
   * passes, then release its files. The deadline, settlement ordering and
   * reads before {@link HostedDeck.retire} are as
   * {@link @liquideck/core#MountedDeck.retirement} states; this property does
   * not enforce the deadline.
   */
  readonly retirement: RetirementReport;
  /**
   * The host supplies predecessor file evidence, or explicit `"unknown"`, before
   * permitting the first kept read. A receipt that cannot be decoded is treated
   * as `"unknown"`; calls after {@link HostedDeck.stop} are ignored. How a later
   * delivery affects readings already taken is not part of this contract, so
   * the host cannot rely on it to correct those readings.
   * See {@link @liquideck/core#MountedDeck.receiveKeptReceipt} for replacement
   * and invalidation of predecessor evidence.
   *
   * @param receipt - The predecessor's release receipt, or explicit unknown evidence.
   */
  receiveKeptReceipt(receipt: KeptReceipt | "unknown"): void;
  /**
   * The host calls this once a predecessor whose file ownership was unconfirmed
   * is confirmed released or terminated. Sources without a successful save by
   * this deck after this call report no saved revision in
   * {@link @liquideck/core#RetirementReport.receipt}.
   *
   * May be called before any predecessor receipt arrives; saved evidence in later
   * deliveries is invalidated too. Held data is neither changed nor resaved.
   * A successful own save after this boundary can establish new evidence.
   * Calls after {@link HostedDeck.stop} are ignored.
   */
  invalidateKeptReceipt(): void;
  /**
   * Number of action executions whose world outcomes the deck has not yet
   * observed. This read-only snapshot has the same meaning as
   * {@link @liquideck/core#MountedDeck.openRuns}: abort, supersession and stop
   * do not settle an execution. A completed run held only for an expected
   * source change is excluded, as are fetches, feeds and user timers that
   * outlive their action.
   *
   * A retiring host can read the count with its own bounded deadline before
   * calling `stop`. Kept-file hand-over additionally waits for
   * {@link HostedDeck.retirement} to include accepted queues and covering saves.
   * Zero reports settled actions, not disposal of every user resource. The
   * count continues to reflect actual settlement after stop.
   */
  readonly openRuns: number;
  /**
   * Stop the deck and the frame timer.
   *
   * Request the current deck page on devices before stopping, without drawing
   * another frame or advancing the deck clock. Request failures are logged.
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
 * @param options - The world, the log, and the wall clock and timer when
 * not the real ones.
 * @returns The running deck, and how to stop it.
 * @throws Error with the deck's refusals, as {@link @liquideck/core#mountDeck}
 * lists them, before the app is listened to or anything is drawn.
 *
 * @public
 */
export function hostDeck(app: StreamDeckApp, deck: Deck, options: HostOptions): HostedDeck {
  const hosted = hostInspectableDeck(app, deck, options);
  return {
    commit: (history) => { hosted.commit(history); },
    commitWithoutHistory: (cause) => { hosted.commitWithoutHistory(cause); },
    retire: () => hosted.retire(),
    get retirement() { return hosted.retirement; },
    receiveKeptReceipt: receipt => { hosted.receiveKeptReceipt(receipt); },
    invalidateKeptReceipt: () => { hosted.invalidateKeptReceipt(); },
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
 * @param options - The world, the log, and the wall clock and timer when
 * not the real ones.
 * @returns The running deck, how to stop it, and the mounted deck.
 * @throws Error with the deck's refusals, as `mountDeck` lists them.
 */
export function hostInspectableDeck(app: StreamDeckApp, deck: Deck, options: HostOptions): InspectableHostedDeck {
  const now = options.now ?? (() => Date.now());
  const timer = options.timer ?? nativeTimer;
  /** The control each visible slot stands for, by slot id. */
  const controls = new Map<string, Control>();
  /** The device from which each visible slot reports input. */
  const slotPages = new Map<string, string>();
  /** Physical downs by slot, and whether their logical press can still end there. */
  const pressedSlots = new Map<string, boolean>();
  /** The visible slot showing each control, by control id. */
  const slots = new Map<string, string>();
  /** The page each device that has shown a deck page shows, by the app's device id. */
  const devices = new Map<string, DevicePage>();
  /** Deadline cancellation for the current request on each device. */
  const pageDeadlines = new Map<string, () => void>();
  /** Each live binding owns its latest attempt, including any trial still waiting for a redraw. */
  const imageAttempts = new Map<string, ImageAttempt>();
  let frameWake: FrameWake | undefined;
  let cancel: (() => void) | undefined;
  let stopped = false;
  /** An elapsed-time deadline: a complete physical frame drains before another can start, regardless of wall-clock steps. */
  let nextDrawAt = timer.elapsed();

  const running = mountDeck(deck, {
    at: new Date(now()),
    now,
    world: options.world,
    ...(options.committed === undefined ? {} : { committed: options.committed }),
    log: (line) => { options.log(line); },
    changed: () => { schedule(0); },
  });
  /** The logical page most recently observed at the input boundary. */
  let pressPage = running.page;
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
   * Request a frame for deck work, with its grid line when an animation moves.
   *
   * @param ms - The requested delay before applying the image budget.
   * @param armedLine - The frame grid line that moving animations requested, when any.
   */
  function schedule(ms: number, armedLine?: number): void {
    if (stopped) return;
    frameWake = { at: timer.elapsed() + ms, armedLine };
    armDraw();
  }

  /** Keep the moving frame's grid line authoritative; a still deck can wake at its earliest retry. */
  function armDraw(): void {
    cancel?.();
    cancel = undefined;
    if (stopped) return;
    let at = frameWake?.at ?? Infinity;
    const armedLine = frameWake?.armedLine;
    if (armedLine === undefined) {
      for (const { retryAt } of imageAttempts.values()) at = Math.min(at, retryAt ?? Infinity);
    }
    if (at === Infinity) return;
    // Native timers truncate fractional delays; round budget debt upward so
    // successive small frames cannot transmit faster than the shared rate.
    // Retain the requested frame line independently of the wall clock a
    // timeout observes: native callbacks can arrive just before that line.
    // Long deadlines need intermediate wake-ups: the timer contract only
    // supports signed 32-bit delays. Drawing rechecks the deck's wall time
    // and schedules whatever remains, including after a clock adjustment.
    const delay = Math.max(0, Math.ceil(Math.max(at, nextDrawAt) - timer.elapsed()));
    cancel = timer.schedule(() => { draw(armedLine); }, Math.min(MAX_TIMER_DELAY_MS, delay));
  }

  /** Send the current picture. A late rejection shares its failure history, while only the latest attempt controls redraws. */
  function sendImage(slot: string, image: string, control?: Control): void {
    const reportedFailures = imageAttempts.get(slot)?.reportedFailures ?? new Set<unknown>();
    const attempt: ImageAttempt = { reportedFailures };
    imageAttempts.set(slot, attempt);
    const sent = control?.kind === "key" ? app.setKeyImage(slot, image) : app.setSliceImage(slot, image);
    void sent.then(() => {
      if (imageAttempts.get(slot) === attempt) imageAttempts.delete(slot);
    }, (error: unknown) => {
      const reason = error instanceof Error ? error.message : error;
      if (!reportedFailures.has(reason)) {
        reportedFailures.add(reason);
        options.log(control === undefined ? "Failed to clear an unused physical slice" : `Failed to set the image of ${controlId(control)}`, error);
      }
      if (imageAttempts.get(slot) !== attempt) return;
      attempt.retryAt = timer.elapsed() + IMAGE_RETRY_MS;
      if (frameWake?.armedLine === undefined) armDraw();
    });
  }

  /** Move the deck clock to the wall clock. */
  function sync(): void {
    running.advanceTo(new Date(now()));
  }

  /**
   * Send the deck's frame to the device, and decide when to draw next.
   *
   * @param armedLine - The timer's requested frame line, even if the observed wall clock is still before it.
   */
  function draw(armedLine?: number): void {
    cancel = undefined;
    frameWake = undefined;
    if (stopped) return;
    // A small early arrival still owes its armed line, so beat-snapped
    // changes must wait for it. A line more than a frame ahead means the
    // wall clock stepped backward: draw now and choose a new grid line.
    const untilLine = armedLine === undefined ? 0 : armedLine - now();
    if (untilLine > 0 && untilLine <= FRAME_MS) {
      schedule(Math.ceil(untilLine), armedLine);
      return;
    }
    sync();
    showOnDevices();
    const elapsed = timer.elapsed();
    for (const [slot, attempt] of imageAttempts) {
      const { retryAt } = attempt;
      if (retryAt === undefined || retryAt > elapsed) continue;
      // Consume the wake and carry the slot's failure history into its next send.
      delete attempt.retryAt;
      const control = controls.get(slot);
      if (control === undefined) continue;
      // Request the current drawing through core's resend path. A retry
      // shares the same sample as new work, even if a change lands at its deadline.
      if (!drawsStrip && control.kind === "slice") blankSlices.add(slot);
      else if (slots.get(controlId(control)) === slot) running.appeared(control);
    }
    const frame = running.frame();
    let sentImages = 0;
    for (const { control, image } of frame.changed) {
      const slot = slots.get(controlId(control));
      if (slot === undefined) continue;
      sentImages += 1;
      sendImage(slot, image, control);
    }
    for (const slot of blankSlices) {
      sentImages += 1;
      sendImage(slot, blankSliceImage);
    }
    blankSlices.clear();
    // Blank physical slices cost the same queue capacity as the key pictures.
    // Core still decides which pictures change; the surface paces their actual
    // transmission, including physical slots with no corresponding core frame.
    // Queue capacity drains in elapsed time, not deck time: a wall-clock
    // step must neither erase debt nor postpone feedback after it drains.
    nextDrawAt = timer.elapsed() + sentImages * 1_000 / IMAGES_PER_SECOND;
    // Use the observed wall clock's frame grid after stalls and clock
    // steps. Counting a fresh interval would drift; keeping an obsolete
    // armed line after a backward step would postpone drawing again.
    const next = frame.moving ? (Math.floor(now() / FRAME_MS) + 1) * FRAME_MS : running.nextDue()?.getTime();
    // Node truncates fractional delays; round upward so a grid line is
    // reached once instead of drawing immediately before and after it.
    if (next !== undefined) schedule(Math.max(0, Math.ceil(next - now())), frame.moving ? next : undefined);
    else armDraw();
  }

  /**
   * Take in that a device shows a deck page by its own slots: flip the deck
   * to it when it answers the current request or reports another page,
   * while treating a page the device was moving away from as late news.
   */
  function deviceShows(deviceId: string, page: string): void {
    const known = devices.get(deviceId);
    if (known?.asked !== undefined && (page === known.asked.page || !known.asked.movingFrom.has(page))) {
      pageDeadlines.get(deviceId)?.();
      pageDeadlines.delete(deviceId);
    }
    if (known?.asked !== undefined) {
      if (page === known.asked.page) {
        devices.set(deviceId, { shows: page, asked: undefined });
        if (running.page !== page) running.pageShown(page);
        return;
      }
      if (known.asked.movingFrom.has(page)) {
        devices.set(deviceId, { shows: page, asked: known.asked });
        return;
      }
    }
    devices.set(deviceId, { shows: pages.includes(page) ? page : undefined, asked: undefined });
    if (page !== running.page) running.pageShown(page);
  }

  /** Ask every device that shows another page of the deck to show the deck's page. */
  function showOnDevices(): void {
    reconcilePressPage();
    const page = running.page;
    for (const [deviceId, known] of devices) {
      if (known.asked !== undefined && known.shows === page) continue;
      const showing = known.asked?.page ?? known.shows;
      if (showing === undefined || showing === page) continue;
      const movingFrom = new Set(known.asked?.movingFrom);
      movingFrom.add(showing);
      movingFrom.delete(page);
      const asked = { page, movingFrom };
      devices.set(deviceId, { shows: known.shows, asked });
      pageDeadlines.get(deviceId)?.();
      if (!stopped) {
        const deadline = timer.elapsed() + PAGE_ANSWER_MS;
        const expire = (): void => {
          const remaining = deadline - timer.elapsed();
          if (remaining > 0) {
            pageDeadlines.set(deviceId, timer.schedule(expire, Math.ceil(remaining)));
            return;
          }
          pageDeadlines.delete(deviceId);
          const current = devices.get(deviceId);
          if (stopped || current?.asked !== asked) return;
          devices.set(deviceId, { shows: current.shows, asked: undefined });
          const shown = current.shows;
          options.log(`The page request for device ${deviceId} and page ${JSON.stringify(page)} went unanswered${shown === undefined ? "; no deck page was last observed" : `; returning to ${JSON.stringify(shown)}`}`);
          if (shown !== undefined && running.page !== shown) {
            input(`Showing the page ${JSON.stringify(shown)}`, () => { running.pageShown(shown); });
          }
        };
        pageDeadlines.set(deviceId, timer.schedule(expire, PAGE_ANSWER_MS));
      }
      app.showDevicePage(deviceId, pages.indexOf(page)).catch((error: unknown) => {
        options.log(`Failed to ask the device ${deviceId} to show the page ${JSON.stringify(page)}`, error);
        const current = devices.get(deviceId);
        // Only this request can revoke its pending state; an appearance or a
        // newer request may already have established a different page.
        if (stopped || current?.asked !== asked) return;
        pageDeadlines.get(deviceId)?.();
        pageDeadlines.delete(deviceId);
        devices.set(deviceId, { shows: current.shows, asked: undefined });
        const shown = current.shows;
        if (shown !== undefined && running.page === page) {
          input(`Showing the page ${JSON.stringify(shown)}`, () => { running.pageShown(shown); });
        } else {
          schedule(0);
        }
      });
    }
  }

  /** Ordinary input depends on the current deck clock and page. */
  function input(what: string, deliver: () => void, outcome = "was refused"): void {
    if (stopped) return;
    sync();
    reconcilePressPage();
    deliverInput(what, deliver, outcome);
  }

  /** Report delivery failures, then follow the resulting page and schedule its frame. */
  function deliverInput(what: string, deliver: () => void, outcome = "was refused"): void {
    try {
      deliver();
    } catch (error: unknown) {
      options.log(`${what} ${outcome}`, error);
    }
    showOnDevices();
    schedule(0);
  }

  /** A page change irrevocably consumes the press, while its slot can remain physically held. */
  function reconcilePressPage(): void {
    if (pressPage === running.page) return;
    pressPage = running.page;
    for (const slot of pressedSlots.keys()) pressedSlots.set(slot, false);
  }

  /** The page last reported by the device that owns this slot. */
  function observedSlotPage(slot: string): string | undefined {
    const deviceId = slotPages.get(slot);
    return deviceId === undefined ? undefined : devices.get(deviceId)?.shows;
  }

  /** Select the last reported page of the device that supplied a new gesture. */
  function showSlotPage(slot: string): void {
    const shown = observedSlotPage(slot);
    if (shown !== undefined && shown !== running.page) running.pageShown(shown);
    reconcilePressPage();
  }

  /**
   * A down chooses the observed page and gives its own slot authority to release.
   * Core may keep the press even when its down handler fails.
   */
  function slotDown(slot: string, what: string, deliver: () => void, outcome?: string): void {
    input(what, () => {
      showSlotPage(slot);
      pressedSlots.set(slot, true);
      deliver();
    }, outcome);
  }

  /** Consume a paired up before syncing. A failed sync still owes cleanup for a press on the same page. */
  function slotUp(slot: string, control: Control, what: string, release: () => void): void {
    const pressed = pressedSlots.get(slot);
    if (stopped || pressed === undefined) return;
    pressedSlots.delete(slot);
    const downPage = pressPage;

    let clockFailure: { readonly cause: unknown } | undefined;
    try {
      sync();
    } catch (cause: unknown) {
      clockFailure = { cause };
    }
    reconcilePressPage();
    deliverInput(what, () => {
      try {
        if (!pressed || downPage !== pressPage) return;
        // Without a current clock and layout, core can end the press without choosing a gesture.
        if (clockFailure === undefined) {
          release();
        } else {
          running.cancelPress(control);
        }
      } finally {
        if (clockFailure !== undefined) {
          options.log(`${what} could not update the clock`, clockFailure.cause);
        }
      }
    });
  }

  /**
   * Revoke the binding, its pending image result or retry, and any not-yet-drawn physical blank.
   * Returns the control if this was its current binding.
   */
  function forget(slot: string): Control | undefined {
    const control = controls.get(slot);
    slotPages.delete(slot);
    controls.delete(slot);
    blankSlices.delete(slot);
    const retryAt = imageAttempts.get(slot)?.retryAt;
    imageAttempts.delete(slot);
    if (retryAt !== undefined && frameWake?.armedLine === undefined) armDraw();
    if (control === undefined || slots.get(controlId(control)) !== slot) return undefined;
    slots.delete(controlId(control));
    running.disappeared(control);
    return control;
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
      const id = controlId(control);
      const previous = slots.get(id);
      // A rendered control has one current slot. Physical blanks instead
      // belong to each visible dial, even when their coordinates coincide.
      if (previous !== undefined && (drawsStrip || control.kind === "key")) imageAttempts.delete(previous);
      controls.set(appearance.slot, control);
      slotPages.set(appearance.slot, appearance.deviceId);
      slots.set(id, appearance.slot);
      running.appeared(control);
      if (!drawsStrip && control.kind === "slice") blankSlices.add(appearance.slot);
      input(`Showing the page ${JSON.stringify(page)}`, () => {
        deviceShows(appearance.deviceId, page);
      });
    },
    slotDisappeared(slot) {
      if (stopped) return;
      const pressed = pressedSlots.get(slot) === true;
      pressedSlots.delete(slot);
      const control = forget(slot);
      if (pressed && control !== undefined) {
        // A withdrawn slot owes cleanup even if an unrelated clock callback fails.
        try { sync(); }
        catch (error) { options.log("Failed to update the clock for a disappearing held slot", error); }
        // The arriving slots establish which page the device now shows.
        // Leave page requests to the normal input or frame path.
        try { running.cancelPress(control); }
        catch (error) { options.log("A held slot disappearing was refused", error); }
      }
    },
    keyDown(slot) {
      const control = controls.get(slot);
      if (control?.kind === "key") slotDown(slot, "A key going down", () => { running.keyDown(control.row, control.column); }, "failed");
    },
    keyUp(slot) {
      const control = controls.get(slot);
      if (control?.kind === "key") slotUp(slot, control, "A key coming up", () => { running.keyUp(control.row, control.column); });
    },
    dialTurned(slot, ticks) {
      const control = controls.get(slot);
      if (control?.kind === "slice") input("A dial turning", () => {
        if (pressedSlots.has(slot)) {
          // A held dial cannot steer a pending page change. Its ticks can
          // resume independently of its consumed press when the pages agree.
          if (observedSlotPage(slot) !== running.page) return;
        } else {
          showSlotPage(slot);
        }
        running.dialTurn(control.dial, ticks);
      });
    },
    dialDown(slot) {
      const control = controls.get(slot);
      if (control?.kind === "slice") slotDown(slot, "A dial going down", () => { running.dialDown(control.dial); });
    },
    dialUp(slot) {
      const control = controls.get(slot);
      if (control?.kind === "slice") slotUp(slot, control, "A dial coming up", () => { running.dialUp(control.dial); });
    },
    touched(slot) {
      const control = controls.get(slot);
      if (control?.kind === "slice") input("A touch on the strip", () => {
        showSlotPage(slot);
        running.touch(control.dial);
      });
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
    commit: (history) => { running.commit(history); },
    commitWithoutHistory: (cause) => { running.commitWithoutHistory(cause); },
    retire: () => running.retire(),
    get retirement() { return running.retirement; },
    receiveKeptReceipt: receipt => { running.receiveKeptReceipt(receipt); },
    invalidateKeptReceipt: () => { running.invalidateKeptReceipt(); },
    deck: running,
    get openRuns() { return running.openRuns; },
    stop() {
      if (stopped) return;
      stopped = true;
      // A settled outcome may have changed the page while its draw is pending.
      // Reconcile only that page; a new frame could exceed the image budget or
      // advance work that has not settled.
      showOnDevices();
      cancel?.();
      for (const cancelPage of pageDeadlines.values()) cancelPage();
      pageDeadlines.clear();
      cancel = undefined;
      imageAttempts.clear();
      running.stop();
    },
  };
}
