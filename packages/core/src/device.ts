/**
 * Device facts: what a surface must know about a Stream Deck model that the
 * device itself does not report.
 *
 * The Stream Deck app tells a plugin a device's type and its key grid, and
 * nothing else about its geometry. The dial count, the touch strip's slices
 * and the key image size come from this lookup, keyed on the device type the
 * app reports (Phase 1, experiment 02). Every surface draws or addresses a
 * device from these facts, so the simulator and the real deck agree on the
 * layout by construction.
 */

/**
 * The device type the Stream Deck app reports for the 15-key Stream Deck.
 *
 * @public
 */
export const STREAM_DECK = 0;

/**
 * The device type the Stream Deck app reports for the Stream Deck + XL.
 *
 * @public
 */
export const STREAM_DECK_PLUS_XL = 13;

/**
 * The device types LiquiDeck knows the facts for.
 *
 * The value is the `type` number the Stream Deck app reports for a device.
 * Other models join this union when a surface needs them.
 *
 * @public
 */
export type DeviceType = typeof STREAM_DECK | typeof STREAM_DECK_PLUS_XL;

/**
 * The fixed geometry of one Stream Deck model.
 *
 * Key images use a 144-pixel drawing canvas; the app scales it to the hardware.
 * Strip sizes are in pixels. These facts never change at runtime; a surface reads them once to lay itself out.
 *
 * @public
 */
export interface CommonDeviceFacts {
  /** The model's marketing name, for a human reading a surface or a log. */
  readonly name: string;
  /**
   * The model string the Stream Deck app writes into profile files for this
   * device (`Device.Model` in a profile manifest, `DeviceModel` in its
   * `package.json`), or absent when no exported profile has shown one.
   *
   * The app never reports this string to a plugin; it is read from a profile
   * the app exported for the device (Phase 1, experiment 05). A generated
   * profile carries it when known and omits the field otherwise.
   */
  readonly profileModel?: string;
  /** The key grid: how many columns and rows of keys the device has. */
  readonly keys: {
    readonly columns: number;
    readonly rows: number;
  };
  /** The width and height of the square key drawing canvas, in pixels. */
  readonly keyImageSize: number;
  /** How many dials the device has. The app does not report this. */
  readonly dials: number;
}

/**
 * The fixed facts for a device. A missing strip is represented by `undefined`.
 * The result of {@link deviceFacts} narrows its strip by reported device type.
 *
 * @public
 */
export interface DeviceFacts extends CommonDeviceFacts {
  /** The device type reported by the app. */
  readonly type: DeviceType;
  /** The strip's slices and their drawing dimensions, or undefined when absent. */
  readonly strip: {
    /** The number of slices, one per dial. */
    readonly slices: number;
    /** A slice's width in pixels. */
    readonly sliceWidth: number;
    /** A slice's height in pixels. */
    readonly sliceHeight: number;
  } | undefined;
}

/**
 * The facts for every known device type.
 *
 * Sources: the Stream Deck app's device report (type, name, key grid) and the
 * Phase 1 hardware experiments (dials, strip slices, key image size, profile
 * model string).
 */
const FACTS: Readonly<Record<DeviceType, DeviceFacts>> = Object.freeze({
  [STREAM_DECK]: Object.freeze({
    type: STREAM_DECK,
    name: "Stream Deck (15-key)",
    keys: Object.freeze({ columns: 5, rows: 3 }),
    keyImageSize: 144,
    dials: 0,
    strip: undefined,
  }),
  [STREAM_DECK_PLUS_XL]: Object.freeze({
    type: STREAM_DECK_PLUS_XL,
    name: "Stream Deck + XL",
    profileModel: "20GBX9901",
    keys: Object.freeze({ columns: 9, rows: 4 }),
    keyImageSize: 144,
    dials: 6,
    strip: Object.freeze({ slices: 6, sliceWidth: 200, sliceHeight: 100 }),
  }),
});

/**
 * Look up the facts for a device type.
 *
 * @param type - The device type the Stream Deck app reports.
 * @returns The fixed geometry of that model.
 *
 * @public
 */
export function deviceFacts<T extends DeviceType>(type: T): DeviceFacts & (T extends typeof STREAM_DECK ? { readonly type: typeof STREAM_DECK; readonly strip: undefined } : { readonly type: typeof STREAM_DECK_PLUS_XL; readonly strip: NonNullable<DeviceFacts["strip"]> }) {
  return FACTS[type] as DeviceFacts & (T extends typeof STREAM_DECK ? { readonly type: typeof STREAM_DECK; readonly strip: undefined } : { readonly type: typeof STREAM_DECK_PLUS_XL; readonly strip: NonNullable<DeviceFacts["strip"]> });
}
