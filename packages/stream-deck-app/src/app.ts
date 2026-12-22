/**
 * The Stream Deck app as the surface sees it.
 *
 * The surface never talks to the Elgato SDK. It drives this narrow
 * interface, which is all it needs from the app: to be told when slots
 * appear and disappear and which page they belong to, when keys and dials
 * go down and up, when dials turn, when the strip is touched, when a device
 * connects; to set a key's image or a dial's strip-slice image; and to
 * show one of the deck's pages on a device. The plugin implements it over
 * `@elgato/streamdeck`; {@link emulateStreamDeckApp} implements it in
 * process, answering as the real app was seen to. Keeping it this small is
 * what lets one surface be proven against the emulation and run against the
 * device.
 */

/**
 * Whether a slot is a key, or a dial with its strip slice.
 *
 * @public
 */
export type SlotKind = "key" | "dial";

/**
 * Where a slot is on the device: a key's `row` and `column` from 0 at the
 * top left, or a dial's place from 0 at the left in `column`, with `row` 0.
 *
 * @public
 */
export interface SlotCoordinates {
  /** The key's row from 0 at the top; 0 for a dial. */
  readonly row: number;
  /** The key's column from 0 at the left, or the dial's place from 0 at the left: dial 1 is column 0. */
  readonly column: number;
}

/**
 * A slot the Stream Deck app has placed the plugin's action on, as it
 * appears.
 *
 * @public
 */
export interface SlotAppearance {
  /**
   * The app's id for this slot: opaque, stable for as long as the slot is
   * visible, carried by every later event about the slot and addressed by
   * every image command. A slot that appears again has a new id.
   */
  readonly slot: string;
  /** Whether the slot is a key or a dial. */
  readonly kind: SlotKind;
  /**
   * The app's id for the device the slot is on: what
   * {@link StreamDeckApp.showDevicePage} addresses.
   */
  readonly deviceId: string;
  /**
   * Where the slot is on the device, or `undefined` for a slot inside a
   * multi-action, which has no position of its own.
   */
  readonly coordinates: SlotCoordinates | undefined;
  /**
   * The installed action's zero-based physical page position. The SDK
   * adapter reports `undefined` for missing, legacy name-based or malformed
   * settings. The running deck maps this index to its current logical page name.
   *
   * The surface accepts only integer indices in the current deck's page
   * range (0 through `pages.length - 1`). For `undefined` or any invalid
   * index it logs a reinstall requirement and routes neither drawing nor
   * input for that slot.
   */
  readonly pageIndex: number | undefined;
}

/**
 * What the app tells the surface, as it happens.
 *
 * @public
 */
export interface AppListeners {
  /**
   * A slot with the plugin's action on it became visible.
   *
   * Fires at startup for every slot on the page shown, and again whenever
   * the device flips to a page or profile that shows the slot.
   *
   * @param appearance - The slot: its id, whether it is a key or a dial, its
   * device, where it is, and the physical page index its settings carry.
   */
  slotAppeared(appearance: SlotAppearance): void;

  /**
   * A visible slot went away: the device flipped page or profile, or the
   * user removed the action from the slot.
   *
   * @param slot - The id the slot appeared with.
   */
  slotDisappeared(slot: string): void;

  /**
   * A key went down.
   *
   * @param slot - The id of the key's slot.
   */
  keyDown(slot: string): void;

  /**
   * A key came back up.
   *
   * @param slot - The id of the key's slot.
   */
  keyUp(slot: string): void;

  /**
   * A dial turned.
   *
   * The app reports turns on a 50 ms grid, so a fast turn arrives as one
   * event with several ticks (`findings/03-dials-and-touch-strip.md`).
   *
   * @param slot - The id of the dial's slot.
   * @param ticks - How far: clockwise positive, counter-clockwise negative.
   */
  dialTurned(slot: string, ticks: number): void;

  /**
   * A dial was pressed down.
   *
   * @param slot - The id of the dial's slot.
   */
  dialDown(slot: string): void;

  /**
   * A dial was released.
   *
   * @param slot - The id of the dial's slot.
   */
  dialUp(slot: string): void;

  /**
   * The strip was tapped over a dial's slice.
   *
   * @param slot - The id of the dial's slot.
   */
  touched(slot: string): void;

  /**
   * A device connected: the deck was plugged in, or plugged in again, or
   * the plugin started with it connected. The slots it shows are not
   * reported again by this.
   */
  deviceConnected(): void;
}

/**
 * Everything the surface needs from the Stream Deck app.
 *
 * @public
 */
export interface StreamDeckApp {
  /**
   * Hand the app the listeners its events go to, before any event is
   * expected.
   *
   * The emulated app throws `Error` on a second call.
   *
   * @param listeners - Where every later event goes. An app takes one set
   * for its life, so it hosts one deck.
   */
  listen(listeners: AppListeners): void;

  /**
   * Show an image on a key.
   *
   * @param slot - The id of the key's slot.
   * @param image - The image as a `data:` URL; a base64 SVG from core's key
   * renderer is the form the app is known to draw.
   * @returns Resolves once the command has been sent. The app gives no
   * signal of when, or whether, the key actually changed. Rejects when the
   * slot is not a visible key's; the emulated app reports a violation
   * instead.
   */
  setKeyImage(slot: string, image: string): Promise<void>;

  /**
   * Request the app's temporary alert on a visible key.
   *
   * @param slot - The id a visible key appeared with; this seam accepts key slots only.
   * @returns Resolves once the command has been sent, not when an alert is
   * drawn or an image is restored. Rejects when the slot is not a visible
   * key; the emulated app reports a violation instead.
   */
  alertSlot(slot: string): Promise<void>;

  /**
   * Show an image on the touch-strip slice above a dial.
   *
   * The slice is drawn as one full-slice pixmap; the image fills it border
   * to border.
   *
   * @param slot - The id of the dial's slot.
   * @param image - The image as a `data:` URL; a base64 SVG from core's
   * slice renderer is the form the app is known to draw.
   * @returns Resolves once the command has been sent. Rejects when the slot
   * is not a visible dial's; the emulated app reports a violation instead.
   */
  setSliceImage(slot: string, image: string): Promise<void>;

  /**
   * Show one of the deck's pages on a device: move the device to that page
   * of the deck's profile.
   *
   * The device answers as it does to a swipe: the slots of the page it
   * showed disappear, and the slots of the asked-for page appear carrying
   * that page's physical index. Until they do, the device still shows the
   * page it did; the app may hold the request, for example while it asks the user
   * to install the profile.
   *
   * @param deviceId - The id of the device, as a slot on it appeared with.
   * @param pageIndex - The page, by its place in the deck's pages from 0:
   * the profile has one page per page of the deck, in the deck's order.
   * @returns Resolves once the request has been sent. The app gives no
   * signal of whether it was honoured but the slots that then appear.
   */
  showDevicePage(deviceId: string, pageIndex: number): Promise<void>;
}
