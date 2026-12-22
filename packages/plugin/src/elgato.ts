/**
 * The real Stream Deck app behind the `StreamDeckApp` seam: `@elgato/streamdeck`.
 *
 * This is the one module in the repository that reads from the Elgato SDK's
 * event stream and sends it commands. It narrows the SDK to what the surface
 * needs: it forwards appear, disappear, key-down, key-up, dial-rotate,
 * dial-down, dial-up and touch-tap events for the plugin's own action, with
 * the slot's id (the SDK's action id), whether it is a key or a dial (the
 * SDK's `Keypad` or `Encoder` controller), its coordinates and the physical page index
 * in the action's settings, the device's id, and device connections; it
 * sets a key's image, or a dial's strip-slice image through the SDK's
 * feedback, by slot id; and it moves a device to a page
 * of the deck's profile with the SDK's `switchToProfile`, which reaches only
 * a profile the plugin's manifest declares. Everything else the SDK offers,
 * property inspectors among it, is out of reach of the surface on purpose,
 * so the surface stays provable against the emulated app.
 */

import type { WillAppearEvent, streamDeck } from "@elgato/streamdeck";
import type { AppListeners, SlotKind, StreamDeckApp } from "@liquideck/stream-deck-app";

import type { ProfileKey } from "./live/live-folder.js";
import { SLICE_IMAGE_KEY } from "./manifest.js";

/** The SDK's entry object, as `@elgato/streamdeck` exports it by default. */
export type StreamDeck = typeof streamDeck;

/**
 * The installed action setting carrying the zero-based physical page index.
 * Names from earlier profiles are never read as indices.
 *
 * @internal
 */
export const PAGE_SETTING = "pageIndex";

/**
 * The installed action setting carrying the generated profile's layout key.
 * Only a slot whose key matches this shell's profile can route by its index.
 *
 * @internal
 */
export const PROFILE_KEY_SETTING = "profileKey";

/**
 * The one thing the surface does to a visible key: set its image.
 *
 * The SDK's `KeyAction` satisfies this; keeping only this shape means the
 * registry below never depends on the SDK's settings generics.
 */
interface ImageTarget {
  setImage(image: string): Promise<void>;
  showAlert(): Promise<void>;
}

/**
 * The one thing the surface does to a visible dial: set its slice's image,
 * through the pixmap item of the slice layout the manifest names.
 *
 * The SDK's `DialAction` satisfies this.
 */
interface FeedbackTarget {
  setFeedback(feedback: Record<string, string>): Promise<void>;
}

/**
 * Whether the SDK's controller is a key or a dial: its `Keypad` is a key, its
 * `Encoder` a dial. The SDK also has an infobar controller on the Stream Deck
 * Neo, which no deck places anything on, so its events are dropped.
 */
function kindOf(event: WillAppearEvent): SlotKind | undefined {
  const controller = event.action.controllerType;
  if (controller === "Keypad") return "key";
  if (controller === "Encoder") return "dial";
  return undefined;
}

/**
 * The slot position an appear event carries, or `undefined` inside a
 * multi-action, where the payload has no coordinates.
 */
function coordinatesOf(event: WillAppearEvent): { readonly row: number; readonly column: number } | undefined {
  if (!("coordinates" in event.payload)) {
    return undefined;
  }
  const { row, column } = event.payload.coordinates;
  return { row, column };
}

/** A physical index authorizes routing only when its own saved settings attest to the required generated layout.
 * `expected` was validated once when the shell's configuration was read (`parseShellConfig`), so only the installed value is untrusted here. */
function pageOf(event: WillAppearEvent, expected: ProfileKey): number | undefined {
  const installed: unknown = event.payload.settings[PROFILE_KEY_SETTING];
  // A visible index alone says nothing about pages retained by an update.
  // Only settings returned by this appearance can attest to the generated
  // layout. Missing legacy evidence must never inherit the new shell's key.
  if (typeof installed !== "object" || installed === null
    || !("deviceType" in installed) || installed.deviceType !== expected.deviceType
    || !("name" in installed) || installed.name !== expected.name
    || !("pageCount" in installed) || installed.pageCount !== expected.pageCount) {
    return undefined;
  }
  const page: unknown = event.payload.settings[PAGE_SETTING];
  return typeof page === "number" && Number.isInteger(page) && page >= 0 && page < expected.pageCount ? page : undefined;
}

/**
 * Wrap the Elgato SDK as a `StreamDeckApp` for one action and one profile.
 *
 * Events for other actions, should the plugin ever have any, are ignored.
 * Listening attaches to the SDK's action and device services, so it may
 * happen before `streamDeck.connect()`; the SDK replays nothing, so it must
 * happen before.
 *
 * @param sdk - The `@elgato/streamdeck` entry object.
 * @param actionUuid - The manifest UUID of the action whose slots this deck
 * reports.
 * @param profile - The deck's profile, as the manifest declares it: its path
 * inside the `.sdPlugin` folder without the extension. Pages are shown in
 * this profile.
 * @param expected - The shell's required profile layout. Each visible slot must
 * attest to it through its own installed settings before routing is allowed.
 * @returns A deck the surface can host a deck on.
 */
export function connectElgatoSdk(sdk: StreamDeck, actionUuid: string, profile: string, expected: ProfileKey): StreamDeckApp {
  /** The SDK's handle for each visible key, by slot id, for image commands. */
  const keys = new Map<string, ImageTarget>();
  /** The SDK's handle for each visible dial, by slot id, for feedback commands. */
  const dials = new Map<string, FeedbackTarget>();

  return {
    listen(listeners: AppListeners) {
      sdk.actions.onWillAppear((event) => {
        if (event.action.manifestId !== actionUuid) {
          return;
        }
        const kind = kindOf(event);
        if (kind === undefined) {
          return;
        }
        if (event.action.isKey()) {
          keys.set(event.action.id, event.action);
        } else if (event.action.isDial()) {
          dials.set(event.action.id, event.action);
        }
        listeners.slotAppeared({
          slot: event.action.id,
          kind,
          deviceId: event.action.device.id,
          coordinates: coordinatesOf(event),
          pageIndex: pageOf(event, expected),
        });
      });
      sdk.actions.onWillDisappear((event) => {
        if (event.action.manifestId !== actionUuid) {
          return;
        }
        keys.delete(event.action.id);
        dials.delete(event.action.id);
        listeners.slotDisappeared(event.action.id);
      });
      sdk.actions.onKeyDown((event) => {
        if (event.action.manifestId === actionUuid) {
          listeners.keyDown(event.action.id);
        }
      });
      sdk.actions.onKeyUp((event) => {
        if (event.action.manifestId === actionUuid) {
          listeners.keyUp(event.action.id);
        }
      });
      sdk.actions.onDialRotate((event) => {
        if (event.action.manifestId === actionUuid) {
          listeners.dialTurned(event.action.id, event.payload.ticks);
        }
      });
      sdk.actions.onDialDown((event) => {
        if (event.action.manifestId === actionUuid) {
          listeners.dialDown(event.action.id);
        }
      });
      sdk.actions.onDialUp((event) => {
        if (event.action.manifestId === actionUuid) {
          listeners.dialUp(event.action.id);
        }
      });
      sdk.actions.onTouchTap((event) => {
        if (event.action.manifestId === actionUuid) {
          listeners.touched(event.action.id);
        }
      });
      sdk.devices.onDeviceDidConnect(() => {
        listeners.deviceConnected();
      });
    },
    async setKeyImage(slot, image) {
      const key = keys.get(slot);
      if (key === undefined) {
        throw new Error(`No visible key has the slot id ${slot}.`);
      }
      await key.setImage(image);
    },
    async alertSlot(slot) {
      const key = keys.get(slot);
      if (key === undefined) throw new Error(`No visible key has the slot id ${slot}.`);
      await key.showAlert();
    },
    async setSliceImage(slot, image) {
      const dial = dials.get(slot);
      if (dial === undefined) {
        throw new Error(`No visible dial has the slot id ${slot}.`);
      }
      await dial.setFeedback({ [SLICE_IMAGE_KEY]: image });
    },
    async showDevicePage(deviceId, pageIndex) {
      await sdk.profiles.switchToProfile(deviceId, profile, pageIndex);
    },
  };
}
