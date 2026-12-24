/**
 * The deck viewer: a deck hosted in a browser as it is on the device.
 *
 * The viewer runs the plugin's own surface ({@link hostDeck} from
 * `@liquideck/stream-deck-app`) on the emulated Stream Deck app, which
 * answers as hardware runs saw the real app answer. The deck, the surface
 * and the emulated app do all the thinking; the viewer is the device's face
 * and the user's hands. It lays the device out (keys at their image size, one
 * strip slice and one knob per dial), turns the pointer into what the user
 * does to the device, and draws on each control the image the app took for
 * the slot there. The deck's page and the device's are kept in step exactly
 * as on the device, so what the simulator shows is what the device does.
 *
 * What the user does:
 *
 * - **A key or knob** going down and coming up is passed on as it happens;
 *   the deck measures the press on its own clock and decides tap or hold.
 * - **A turn**: wheel ticks over a knob, or its turn buttons, within one grid
 *   interval are gathered into one turn, as the device gathers a fast turn.
 * - **The strip**: a drag across it past one slice's width swipes, right to
 *   left to the next page and left to right to the previous, flipping as the
 *   drag crosses the width; a press that stays under it is a touch on the
 *   slice where it went down. A swipe is never a touch.
 * - **The page arrows**: on a device with a strip, the `‹` and `›` buttons
 *   and the ← and → keys swipe as the strip does. Every swipe wraps.
 *
 * There is no jumping to a page: the device cannot. A key that shows a page
 * still works, through the same page request the plugin sends. The page
 * marked between the arrows is the page the device shows, as its slots
 * report it, not the deck's.
 *
 * The plugin installs as it does on the device, in the same order but with
 * no wait: the device is reported connected, then moves onto the profile's
 * first page. Until then the device shows nothing of the deck's, and presses
 * do nothing.
 *
 * What the real app would get wrong silently (an image over the frame
 * budget, a release nobody has seen it report) is shown in a banner above
 * the device and logged once, and the deck goes on, as the app would. What
 * the deck refuses at a press is logged, as the plugin logs it.
 *
 * The device is drawn at its natural size, and shrunk as a whole, never
 * enlarged, when the window is narrower than that: one uniform scale on the
 * whole frame, so proportions hold and the browser maps each pointer to the
 * control drawn under it. It follows the window as it is resized.
 */

import { controlId, describeDeck } from "@liquideck/core";
import type { Control, Deck, DialNumber, World } from "@liquideck/core";
import { emulateStreamDeckApp, hostDeck, profileLayout } from "@liquideck/stream-deck-app";
import { nativeTimer, type AppListeners, type SlotAppearance, type StreamDeckApp, type SwipeDirection, type Timer, type ViolationKind } from "@liquideck/stream-deck-app";

/** The gap between keys and between dials, in CSS px. */
const GAP = 16;

/**
 * How long wheel ticks on a knob are gathered before one turn is delivered,
 * in ms: the device's input grid (`findings/03-dials-and-touch-strip.md`).
 */
const TURN_BATCH_MS = 50;

/** How far a knob's notch turns per tick, in degrees. */
const DEGREES_PER_TICK = 15;

/** The six dial numbers, left to right. */
const DIALS: readonly DialNumber[] = [1, 2, 3, 4, 5, 6];

/**
 * The scale that fits a drawing `natural` px wide into `available` px: 1
 * when it already fits, since the viewer only ever shrinks, and otherwise
 * the ratio. Nothing is known of a window or drawing with no width yet, so
 * those stay at 1 too.
 */
function fitScale(available: number, natural: number): number {
  return available > 0 && natural > available ? available / natural : 1;
}

/** The control a slot shows, from where it appeared, or `undefined` for a slot with no place on the device. */
function controlAt(appearance: SlotAppearance): Control | undefined {
  if (appearance.coordinates === undefined) return undefined;
  const { row, column } = appearance.coordinates;
  if (appearance.kind === "key") return { kind: "key", row, column };
  const dial = column + 1;
  return dial === 1 || dial === 2 || dial === 3 || dial === 4 || dial === 5 || dial === 6 ? { kind: "slice", dial } : undefined;
}

/** The viewer's look, attached once per document. */
const STYLE = `
.liquideck-fit {
  flex: none;
}
.liquideck-deck {
  transform-origin: 0 0;
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  gap: ${String(GAP * 2)}px;
  padding: ${String(GAP * 2)}px;
  border-radius: 24px;
  background: #1c1c1e;
  color: #f2f2f7;
  font-family: system-ui, sans-serif;
}
.liquideck-violation {
  max-width: 100%;
  padding: 8px 12px;
  border-radius: 12px;
  background: #5c1f1c;
  color: #ffd7d3;
}
.liquideck-violation[hidden] {
  display: none;
}
.liquideck-pages {
  display: flex;
  align-items: center;
  gap: ${String(GAP / 2)}px;
}
.liquideck-swipe {
  width: 32px;
  height: 32px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: #2c2c2e;
  color: inherit;
  font: inherit;
  font-size: 20px;
  cursor: pointer;
}
.liquideck-page {
  padding: 4px 12px;
  border-radius: 12px;
  color: #8e8e93;
}
.liquideck-page[aria-current="page"] {
  background: #f2f2f7;
  color: #1c1c1e;
}
.liquideck-keys {
  display: grid;
  gap: ${String(GAP)}px;
}
.liquideck-key {
  display: grid;
  place-items: center;
  padding: 0;
  border: 0;
  border-radius: 12px;
  background: #000 center / cover no-repeat;
  color: inherit;
  font: inherit;
  cursor: pointer;
}
.liquideck-key:active {
  filter: brightness(1.4);
}
.liquideck-strip {
  display: flex;
  touch-action: none;
}
.liquideck-slice {
  padding: 0;
  border: 0;
  border-radius: 0;
  background: #000 center / cover no-repeat;
  cursor: pointer;
}
.liquideck-slice + .liquideck-slice {
  box-shadow: inset 1px 0 0 #2c2c2e;
}
.liquideck-dials {
  display: flex;
  justify-content: space-around;
  align-self: stretch;
}
.liquideck-dial {
  display: flex;
  align-items: center;
  gap: 4px;
}
.liquideck-knob {
  position: relative;
  width: 72px;
  height: 72px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: #3a3a3c;
  box-shadow: inset 0 0 0 6px #2c2c2e;
  cursor: pointer;
}
.liquideck-knob:active {
  filter: brightness(1.4);
}
.liquideck-notch {
  position: absolute;
  top: 8px;
  left: calc(50% - 3px);
  width: 6px;
  height: 14px;
  border-radius: 3px;
  background: #f2f2f7;
  transform-origin: 3px 28px;
}
.liquideck-turn {
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: #2c2c2e;
  color: inherit;
  font: inherit;
  cursor: pointer;
}
`;


/**
 * How a deck is shown.
 */
export interface DeckViewerOptions {
  /** Where the deck's runs, fetches and connections go. */
  readonly world: World;
  /**
   * Where a refusal at a press, a failed run or a failed refresh is logged,
   * one line each, and each different thing the real app would get wrong,
   * once. A refusal also passes what was thrown as `cause`, so a browser
   * console can show its stack; the deck's own lines have none. Left out,
   * the console's error stream.
   */
  readonly log?: (line: string, cause?: unknown) => void;
  /** The wall clock, in milliseconds since the epoch. Defaults to `Date.now`. */
  readonly now?: () => number;
  /** Elapsed time and scheduled work on one timer; left out, native performance time and timeouts. */
  readonly timer?: Timer;
}

/**
 * A deck shown in a page.
 */
export interface DeckViewer {
  /**
   * Stop the deck, its frames, any turn still gathering, and the viewer's
   * listening to the window and the keyboard. What the app still had under
   * way changes nothing on the page.
   */
  stop(): void;
}

/** A drag on the strip, from the moment the pointer went down on a slice. */
interface StripDrag {
  /** The pointer dragging. */
  readonly pointerId: number;
  /** The dial whose slice the pointer went down on. */
  readonly dial: DialNumber;
  /** Where the pointer went down, in CSS px on the page. */
  readonly startX: number;
  /** Whether this drag has swiped; it swipes once, and then is no touch. */
  swiped: boolean;
}

/**
 * Draw a deck into a DOM element, and host it there on the emulated Stream
 * Deck app.
 *
 * @param root - The element to draw into; its existing content is replaced.
 * @param deck - The user project's deck.
 * @param options - The world, and the log, clock and timer when not the real ones.
 * @returns The viewer, and how to stop it.
 * @throws Error with the deck's refusals, as `mountDeck` lists them, before anything is drawn.
 */
export function mountDeckViewer(root: HTMLElement, deck: Deck, options: DeckViewerOptions): DeckViewer {
  const now = options.now ?? (() => Date.now());
  const log = options.log ?? ((line: string, cause?: unknown) => { console.error(line, cause); });
  const timer: Timer = options.timer ?? nativeTimer;
  const description = describeDeck(deck);
  const layout = profileLayout(description);
  const { device } = layout;
  /** The dials the profile places the plugin's action on: the same on every page. */
  const placedDials = new Set(layout.pages[0]?.dials ?? []);
  const doc = root.ownerDocument;
  let stopped = false;
  /** The scale the frame is drawn at, which a drag's distance on the page is divided by. */
  let scale = 1;

  /** The element showing each control, by control id. */
  const elements = new Map<string, HTMLElement>();
  /** The element each visible slot is drawn on, by slot id. */
  const slots = new Map<string, HTMLElement>();
  /** The page name shown between the arrows, by page. */
  const pageLabels = new Map<string, HTMLElement>();
  /** The kinds already logged as something the real app would get wrong. */
  const reported = new Set<ViolationKind>();
  let violations = 0;

  const banner = doc.createElement("div");
  banner.className = "liquideck-violation";
  banner.setAttribute("role", "alert");
  banner.hidden = true;

  /** Show what the real app would get wrong, and log it the first time it happens. */
  function violation(message: string, kind: ViolationKind): void {
    violations += 1;
    banner.hidden = false;
    banner.dataset["count"] = String(violations);
    banner.textContent = violations === 1 ? `On the device: ${message}` : `On the device (${String(violations)} times): ${message}`;
    if (!reported.has(kind)) {
      reported.add(kind);
      log(`On the device: ${message}`);
    }
  }

  const app = emulateStreamDeckApp({ profile: layout, now, timer, collapseInstallWait: true, recordHistory: false, violation });

  /** Mark the page the device shows. */
  function deviceShows(page: string): void {
    for (const [name, label] of pageLabels) {
      if (name === page) label.setAttribute("aria-current", "page");
      else label.removeAttribute("aria-current");
    }
  }

  /** Draw on a slot's control the image the app last took for it. */
  function paint(slot: string): void {
    const element = slots.get(slot);
    const image = app.imageAt(slot);
    if (element !== undefined && image !== undefined) element.style.backgroundImage = `url("${image}")`;
  }

  /**
   * The app as the surface drives it, with the viewer looking on: it learns
   * where each slot is as it appears, which page the device shows from the
   * slots' pages, and draws each image the app takes.
   */
  const watched: StreamDeckApp = {
    listen(listeners: AppListeners) {
      app.listen({
        ...listeners,
        slotAppeared(appearance) {
          if (!stopped) {
            const control = controlAt(appearance);
            const element = control === undefined ? undefined : elements.get(controlId(control));
            if (element !== undefined) slots.set(appearance.slot, element);
            if (appearance.pageIndex !== undefined) {
              const name = description.pages[appearance.pageIndex];
              if (name !== undefined) deviceShows(name);
            }
          }
          listeners.slotAppeared(appearance);
        },
        slotDisappeared(slot) {
          slots.delete(slot);
          listeners.slotDisappeared(slot);
        },
      });
    },
    setKeyImage(slot, image) {
      const sent = app.setKeyImage(slot, image);
      if (!stopped) paint(slot);
      return sent;
    },
    alertSlot(slot) {
      return app.alertSlot(slot);
    },
    setSliceImage(slot, image) {
      const sent = app.setSliceImage(slot, image);
      if (!stopped) paint(slot);
      return sent;
    },
    showDevicePage(deviceId, pageIndex) {
      return app.showDevicePage(deviceId, pageIndex);
    },
  };

  const hosted = hostDeck(watched, deck, { world: options.world, log, now, timer });

  /**
   * Do something to the device as the user, once the device shows the deck:
   * before the install moves it onto the profile, the deck has nothing there
   * to press. A mistake in driving the emulation is logged, never thrown into
   * the page.
   */
  function act(what: string, deliver: () => void): void {
    if (stopped || app.shownPage() === undefined) return;
    try {
      deliver();
    } catch (error: unknown) {
      log(`${what} could not be played on the emulated device`, error);
    }
  }

  /** Swipe the strip, as the user does on the device. */
  function swipe(direction: SwipeDirection): void {
    act(`A swipe to the ${direction} page`, () => { app.swipe(direction); });
  }

  if (doc.querySelector("style[data-liquideck-viewer]") === null) {
    const style = doc.createElement("style");
    style.dataset["liquideckViewer"] = "";
    style.textContent = STYLE;
    doc.head.append(style);
  }

  const frame = doc.createElement("div");
  frame.className = "liquideck-deck";
  frame.setAttribute("aria-label", device.name);

  const pages = doc.createElement("div");
  pages.className = "liquideck-pages";
  /** A page arrow: swipes one way, as the strip does. */
  const arrow = (direction: SwipeDirection, text: string, label: string): HTMLButtonElement => {
    const button = doc.createElement("button");
    button.type = "button";
    button.className = "liquideck-swipe";
    button.dataset["swipe"] = direction;
    button.textContent = text;
    button.setAttribute("aria-label", label);
    button.addEventListener("click", () => { swipe(direction); });
    return button;
  };
  if (device.strip !== undefined) pages.append(arrow("previous", "‹", "Swipe to the previous page"));
  for (const name of description.pages) {
    const label = doc.createElement("span");
    label.className = "liquideck-page";
    label.dataset["page"] = name;
    label.textContent = name;
    pages.append(label);
    pageLabels.set(name, label);
  }
  if (device.strip !== undefined) pages.append(arrow("next", "›", "Swipe to the next page"));

  /**
   * Wire a key or knob: pressing it puts the control down, releasing brings
   * it up, wherever the pointer strayed to. A release comes up only after a
   * press the device took.
   */
  function pressable(element: HTMLButtonElement, what: string, down: () => void, up: () => void): void {
    let isDown = false;
    element.addEventListener("pointerdown", (event) => {
      element.setPointerCapture(event.pointerId);
      act(`${what} going down`, () => {
        down();
        isDown = true;
      });
    });
    element.addEventListener("pointerup", () => {
      if (!isDown) return;
      isDown = false;
      act(`${what} coming up`, up);
    });
  }

  const keys = doc.createElement("div");
  keys.className = "liquideck-keys";
  keys.style.gridTemplateColumns = `repeat(${String(device.keys.columns)}, ${String(device.keyImageSize)}px)`;
  for (let row = 0; row < device.keys.rows; row += 1) {
    for (let column = 0; column < device.keys.columns; column += 1) {
      const key = doc.createElement("button");
      key.type = "button";
      key.className = "liquideck-key";
      key.dataset["row"] = String(row);
      key.dataset["column"] = String(column);
      key.style.width = `${String(device.keyImageSize)}px`;
      key.style.height = `${String(device.keyImageSize)}px`;
      key.setAttribute("aria-label", `Key row ${String(row)} column ${String(column)}`);
      pressable(key, "A key", () => { app.keyDown({ row, column }); }, () => { app.keyUp({ row, column }); });
      keys.append(key);
      elements.set(controlId({ kind: "key", row, column }), key);
    }
  }

  const strip = doc.createElement("div");
  strip.className = "liquideck-strip";
  let drag: StripDrag | undefined;
  const stripFacts = device.strip;
  for (const dial of DIALS.slice(0, stripFacts?.slices ?? 0)) {
    const slice = doc.createElement("button");
    slice.type = "button";
    slice.className = "liquideck-slice";
    slice.dataset["slice"] = String(dial);
    slice.style.width = `${String((stripFacts?.sliceWidth ?? 0))}px`;
    slice.style.height = `${String((stripFacts?.sliceHeight ?? 0))}px`;
    slice.setAttribute("aria-label", `Strip slice ${String(dial)}`);
    slice.addEventListener("pointerdown", (event) => {
      slice.setPointerCapture(event.pointerId);
      drag = { pointerId: event.pointerId, dial, startX: event.clientX, swiped: false };
    });
    slice.addEventListener("pointermove", (event) => {
      if (drag?.pointerId !== event.pointerId || drag.swiped) return;
      const across = (event.clientX - drag.startX) / scale;
      if (Math.abs(across) < (stripFacts?.sliceWidth ?? 0)) return;
      drag.swiped = true;
      swipe(across < 0 ? "next" : "previous");
    });
    slice.addEventListener("pointerup", (event) => {
      const ended = drag;
      if (ended?.pointerId !== event.pointerId) return;
      drag = undefined;
      if (!ended.swiped && placedDials.has(ended.dial)) act("A touch on the strip", () => { app.touch(ended.dial); });
    });
    slice.addEventListener("pointercancel", () => { drag = undefined; });
    strip.append(slice);
    elements.set(controlId({ kind: "slice", dial }), slice);
  }

  /**
   * Turn a dial by some ticks, batched: ticks arriving within one grid
   * interval of the first are delivered together as one turn, as the device
   * delivers a fast turn. The knob's notch turns at once.
   */
  const gathering = new Map<DialNumber, { ticks: number; cancel: () => void }>();
  const turned = new Map<DialNumber, number>();
  const notches = new Map<DialNumber, HTMLElement>();
  function turn(dial: DialNumber, ticks: number): void {
    if (stopped) return;
    const angle = (turned.get(dial) ?? 0) + ticks;
    turned.set(dial, angle);
    const notch = notches.get(dial);
    if (notch !== undefined) notch.style.transform = `rotate(${String(angle * DEGREES_PER_TICK)}deg)`;
    if (!placedDials.has(dial)) return;
    const batch = gathering.get(dial);
    if (batch !== undefined) {
      batch.ticks += ticks;
      return;
    }
    const started: { ticks: number; cancel: () => void } = { ticks, cancel: () => undefined };
    gathering.set(dial, started);
    started.cancel = timer.schedule(() => {
      gathering.delete(dial);
      if (started.ticks !== 0) act("A dial turning", () => { app.turn(dial, started.ticks); });
    }, TURN_BATCH_MS);
  }

  const dials = doc.createElement("div");
  dials.className = "liquideck-dials";
  for (const dial of DIALS.slice(0, device.dials)) {
    const holder = doc.createElement("div");
    holder.className = "liquideck-dial";

    const left = doc.createElement("button");
    left.type = "button";
    left.className = "liquideck-turn";
    left.textContent = "↺";
    left.setAttribute("aria-label", `Turn dial ${String(dial)} counter-clockwise`);
    left.addEventListener("click", () => { turn(dial, -1); });

    const knob = doc.createElement("button");
    knob.type = "button";
    knob.className = "liquideck-knob";
    knob.dataset["dial"] = String(dial);
    knob.setAttribute("aria-label", `Dial ${String(dial)}`);
    const notch = doc.createElement("span");
    notch.className = "liquideck-notch";
    knob.append(notch);
    notches.set(dial, notch);
    // A dial the profile places nothing on is the app's, not the deck's: pressing or turning it reaches no plugin.
    if (placedDials.has(dial)) pressable(knob, "A dial", () => { app.dialDown(dial); }, () => { app.dialUp(dial); });
    knob.addEventListener("wheel", (event) => {
      event.preventDefault();
      const ticks = Math.sign(event.deltaY);
      if (ticks !== 0) turn(dial, ticks);
    });

    const right = doc.createElement("button");
    right.type = "button";
    right.className = "liquideck-turn";
    right.textContent = "↻";
    right.setAttribute("aria-label", `Turn dial ${String(dial)} clockwise`);
    right.addEventListener("click", () => { turn(dial, 1); });

    holder.append(left, knob, right);
    dials.append(holder);
  }

  frame.append(banner, pages, keys);
  if (stripFacts !== undefined) frame.append(strip);
  if (device.dials > 0) frame.append(dials);

  // The frame keeps its natural size and is scaled by a transform, which
  // moves no layout; the fit box around it takes the scaled size so the page
  // is no wider or taller than what is drawn.
  const fit = doc.createElement("div");
  fit.className = "liquideck-fit";
  fit.append(frame);
  root.replaceChildren(fit);

  /** Scale the frame to the window's width, and size the fit box to match. */
  function rescale(): void {
    const width = frame.offsetWidth;
    const height = frame.offsetHeight;
    if (width <= 0 || height <= 0) return;
    scale = fitScale(doc.documentElement.clientWidth, width);
    frame.style.transform = scale === 1 ? "" : `scale(${String(scale)})`;
    fit.style.width = `${String(width * scale)}px`;
    fit.style.height = `${String(height * scale)}px`;
  }
  const view = doc.defaultView;
  view?.addEventListener("resize", rescale);
  rescale();

  /** The page arrows on the keyboard: ← and → swipe, unless a modifier makes them something else. */
  function arrows(event: KeyboardEvent): void {
    if (device.strip === undefined) return;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    swipe(event.key === "ArrowRight" ? "next" : "previous");
  }
  doc.addEventListener("keydown", arrows);

  app.install();

  return {
    stop() {
      stopped = true;
      view?.removeEventListener("resize", rescale);
      doc.removeEventListener("keydown", arrows);
      for (const batch of gathering.values()) batch.cancel();
      gathering.clear();
      hosted.stop();
    },
  };
}
