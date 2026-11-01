/**
 * The viewer: the simulator's deck model drawn in a browser.
 *
 * It lays out the device from its facts (keys at their image size, one strip
 * slice and one dial per dial), turns a click on a key into
 * {@link Simulator.click}, and repaints keys from {@link Simulator.displayed}
 * whenever a tick delivers something. Each key shows the very image core's
 * key renderer would send to the real deck for that frame. It keeps no state
 * of its own: every pixel it shows comes from the model, so what a test reads
 * from the model is what a person sees here.
 *
 * Dials and the strip are drawn so the layout is true to the device; they
 * take no input and show nothing yet.
 */

import { renderKeyImage } from "@liquideck/core";
import type { FrameDescription, KeySlot } from "@liquideck/core";

import type { Simulator } from "./simulator.js";

/** The gap between keys and between dials, in CSS px. */
const GAP = 16;

/** The viewer's look, attached once per document. */
const STYLE = `
.liquideck-deck {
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
}
.liquideck-slice {
  background: #000;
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
  width: 72px;
  height: 72px;
  border-radius: 50%;
  border: 0;
  padding: 0;
  background: #3a3a3c;
  box-shadow: inset 0 0 0 6px #2c2c2e;
  cursor: pointer;
}
.liquideck-dial:active {
  filter: brightness(1.4);
}
.liquideck-dial-group {
  display: flex;
  align-items: center;
  gap: 4px;
}
.liquideck-turn {
  width: 28px;
  height: 28px;
  border: 0;
  border-radius: 6px;
  background: #2c2c2e;
  color: #f2f2f7;
  font: inherit;
  cursor: pointer;
}
.liquideck-slice {
  display: grid;
  place-items: center;
  color: #f2f2f7;
  font: 600 22px/1 system-ui, sans-serif;
  text-align: center;
  white-space: pre-line;
}
`;

/** The slot a key element stands for, read back from its data attributes. */
function slotOf(key: HTMLElement): KeySlot {
  return { row: Number(key.dataset["row"]), column: Number(key.dataset["column"]) };
}

/** The CSS background for a key showing a frame, or none for an empty key. */
function backgroundFor(frame: FrameDescription | undefined, size: number): string {
  return frame === undefined ? "" : `url("${renderKeyImage(frame, size)}")`;
}

/**
 * Draw a simulator into a DOM element and keep the drawing current.
 *
 * Clicking a key clicks the simulator's slot. A loop driven by
 * {@link Simulator.tick} runs the scheduler, the source poller and the FIFO
 * when they have something due and repaints the keys that changed, so an
 * effect pulses at the scheduler's pace, a source's data appears on its key
 * once per cadence, and a backlog in the FIFO would be visible as lag,
 * exactly as on the device. A click, or a source delivering between ticks,
 * wakes the loop at once rather than waiting out the current sleep.
 *
 * @param root - The element to draw into; its existing content is replaced.
 * @param simulator - The deck model to draw and drive.
 *
 * @public
 */
export function mountViewer(root: HTMLElement, simulator: Simulator): void {
  const { device } = simulator;
  const doc = root.ownerDocument;

  if (doc.querySelector("style[data-liquideck-viewer]") === null) {
    const style = doc.createElement("style");
    style.dataset["liquideckViewer"] = "";
    style.textContent = STYLE;
    doc.head.append(style);
  }

  const deck = doc.createElement("div");
  deck.className = "liquideck-deck";
  deck.setAttribute("aria-label", device.name);

  const keys = doc.createElement("div");
  keys.className = "liquideck-keys";
  keys.style.gridTemplateColumns = `repeat(${String(device.keys.columns)}, ${String(device.keyImageSize)}px)`;
  const keyElements: HTMLButtonElement[] = [];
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
      keys.append(key);
      keyElements.push(key);
    }
  }

  const strip = doc.createElement("div");
  strip.className = "liquideck-strip";
  for (let index = 0; index < device.strip.slices; index += 1) {
    const slice = doc.createElement("div");
    slice.className = "liquideck-slice";
    slice.style.width = `${String(device.strip.sliceWidth)}px`;
    slice.style.height = `${String(device.strip.sliceHeight)}px`;
    strip.append(slice);
  }

  const sliceElements: HTMLElement[] = [...strip.children] as HTMLElement[];

  // SPIKE: dials take input. The knob is a button (click = press), the
  // wheel over it turns it, and the two arrows beside it turn it one tick.
  const dials = doc.createElement("div");
  dials.className = "liquideck-dials";
  for (let index = 0; index < device.dials; index += 1) {
    const group = doc.createElement("div");
    group.className = "liquideck-dial-group";
    const left = doc.createElement("button");
    left.type = "button";
    left.className = "liquideck-turn";
    left.textContent = "\u25C0";
    left.setAttribute("aria-label", `Turn dial ${String(index)} left`);
    const dial = doc.createElement("button");
    dial.type = "button";
    dial.className = "liquideck-dial";
    dial.setAttribute("aria-label", `Dial ${String(index)}`);
    const right = doc.createElement("button");
    right.type = "button";
    right.className = "liquideck-turn";
    right.textContent = "\u25B6";
    right.setAttribute("aria-label", `Turn dial ${String(index)} right`);
    left.addEventListener("click", () => {
      simulator.rotate(index, -1);
      wake();
    });
    right.addEventListener("click", () => {
      simulator.rotate(index, 1);
      wake();
    });
    dial.addEventListener("click", () => {
      simulator.pressDial(index);
      wake();
    });
    dial.addEventListener("wheel", (event) => {
      event.preventDefault();
      simulator.rotate(index, Math.sign(event.deltaY) || Math.sign(event.deltaX));
      wake();
    });
    group.append(left, dial, right);
    dials.append(group);
  }

  deck.append(keys, strip, dials);
  root.replaceChildren(deck);

  /** The image each key currently shows, so an unchanged key is not repainted. */
  const painted = new Map<HTMLElement, string>();
  function paint(): void {
    for (const key of keyElements) {
      const background = backgroundFor(simulator.displayed(slotOf(key)), device.keyImageSize);
      if (painted.get(key) !== background) {
        painted.set(key, background);
        key.style.backgroundImage = background;
      }
    }
    // SPIKE: a slice shows a text frame as text.
    for (const [index, slice] of sliceElements.entries()) {
      const frame = simulator.displayedSlice(index);
      slice.textContent = frame?.type === "text" ? frame.text : "";
    }
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Whether a tick is in progress, so a notification from inside it does not start another. */
  let ticking = false;
  function pump(): void {
    timer = undefined;
    ticking = true;
    const wait = simulator.tick();
    ticking = false;
    if (wait !== undefined) {
      timer = setTimeout(pump, wait);
    }
  }

  /** Tick now instead of at the scheduled time: something new has arrived. */
  function wake(): void {
    if (ticking) {
      return;
    }
    clearTimeout(timer);
    pump();
  }

  simulator.subscribe(() => {
    paint();
    wake();
  });
  keys.addEventListener("click", (event) => {
    const key = (event.target as HTMLElement).closest<HTMLElement>(".liquideck-key");
    if (key === null) {
      return;
    }
    simulator.click(slotOf(key));
    wake();
  });

  paint();
  pump();
}
