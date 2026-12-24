/**
 * The surface contract's words: what a surface (the plugin on the device,
 * the simulator in a browser, the test deck) and a running deck say to each
 * other about controls, and what a surface needs to know about a deck
 * before it runs.
 *
 * Inbound, a surface tells the deck what the device did: a key or dial went
 * down or came up, a dial turned, the strip was touched, the device flipped
 * to a page, a control appeared or disappeared, the device was replugged.
 * Those are methods of the running deck (`MountedDeck`, ./runtime.ts).
 * Outbound, the deck tells a surface what changed, control by control, in a
 * {@link Frame}: one image per control whose picture is not the one it last
 * sent, and whether anything is moving, so the surface knows whether to
 * come back on the frame tick or wait for what is next due.
 *
 * {@link describeDeck} is what a surface reads before the deck runs: the
 * device, the pages in order, which dials are placed and whether the strip
 * layer is, so a profile can be generated and a viewer laid out without
 * mounting anything.
 */
import type { DeviceFacts } from "./device.js";
import { deckControls, deckDevice, deckSpec, type Deck, type DialNumber } from "./layout.js";

/**
 * How many images a second the Stream Deck app's image queue takes without
 * building a backlog: the deck's whole image budget, with headroom under
 * what the queue drained in the stress finding (740 to 850 a second idle).
 * The deck keeps to it: when more controls move than this allows at the
 * frame rate, moving trees are drawn on the beat instead, and what the
 * deck sends in a beat drains within that beat.
 *
 * The device check (`findings/08-device-checks.md`, check 2) measured the
 * app's queue again on a Stream Deck + XL. It is a first-in, first-out
 * queue that drops nothing, so past its throughput a backlog grows with
 * how long the load lasts. The throughput depends on the size of the
 * images: about 600 to 636 images a second for realistic SVGs of about
 * 1.4 KB, and over 1,300 for tiny ones (about 370 bytes). 540 is about 15%
 * under the realistic ceiling, and it held with every core of the machine
 * busy (517 images a second drained in 205 to 305 ms). The figure is for
 * images of that size; much larger ones cost more each.
 *
 * @public
 */
export const IMAGES_PER_SECOND = 540;

/**
 * How long a key or dial is down before its release is a hold rather than a
 * tap, in milliseconds. The deck measures every press on its own clock, so
 * a press means the same on the device, in the simulator and in a test.
 *
 * @public
 */
export const HOLD_MS = 500;

/**
 * A key of the page showing, by where it sits.
 *
 * @public
 */
export interface KeyControl {
  /** Tells a key from a slice. */
  readonly kind: "key";
  /** The row, from 0 at the top. */
  readonly row: number;
  /** The column, from 0 at the left. */
  readonly column: number;
}

/**
 * A slice of the strip: the one above a dial, by the dial's number.
 *
 * @public
 */
export interface SliceControl {
  /** Tells a slice from a key. */
  readonly kind: "slice";
  /** The dial the slice is above. */
  readonly dial: DialNumber;
}

/**
 * One control a surface shows an image on: a key, or a slice of the strip.
 *
 * @public
 */
export type Control = KeyControl | SliceControl;

/**
 * A control's image, as the surface shows it: an SVG document as the
 * base64 data URL the Stream Deck app takes.
 *
 * @public
 */
export interface ControlImage {
  /** The control the image is for. */
  readonly control: Control;
  /** `data:image/svg+xml;base64,...` */
  readonly image: string;
}

/**
 * What changed since the surface last asked: the frame it draws.
 *
 * @public
 */
export interface Frame {
  /** The name of the page showing. A surface that can flip the device's page follows it. */
  readonly page: string;
  /** Every control whose image is not the one the surface last drew, with its image now. */
  readonly changed: readonly ControlImage[];
  /**
   * Whether some control's tree is moving, so the surface should draw again
   * on the frame tick. `false` while every animation holds an end: before
   * its start, during a dwell or after a one-shot. `MountedDeck.nextDue`
   * says when one next needs drawing.
   */
  readonly moving: boolean;
}

/**
 * What a surface knows about a deck before it runs.
 *
 * @public
 */
export interface DeckDescription {
  /** The device the deck is for. */
  readonly device: DeviceFacts;
  /** The pages' names, in the deck's order: the order a profile's pages take. */
  readonly pages: readonly string[];
  /** The dials the deck places, by number, in order. */
  readonly dials: readonly DialNumber[];
  /** Whether the deck has a strip layer. */
  readonly stripLayer: boolean;
}

/**
 * Describe a deck for a surface: its device, pages, dials and whether it has
 * a strip layer.
 *
 * @param deck - The deck, from `defineDeck`.
 * @returns What a surface lays itself out from.
 * @throws TypeError for a deck that `defineDeck` did not make.
 *
 * @public
 */
export function describeDeck(deck: Deck): DeckDescription {
  const spec = deckSpec(deck);
  const controls = deckControls(deck);
  const dials = ([1, 2, 3, 4, 5, 6] as const).filter((number) => controls.dials?.[number] !== undefined);
  return { device: deckDevice(deck), pages: spec.pages.map((page) => page.name), dials, stripLayer: controls.strip !== undefined };
}

/**
 * The one name a control has, for caches and sets keyed by control.
 *
 * @param control - A key or slice.
 * @returns `key r,c` or `slice n`.
 *
 * @public
 */
export function controlId(control: Control): string {
  return control.kind === "key" ? `key ${String(control.row)},${String(control.column)}` : `slice ${String(control.dial)}`;
}
