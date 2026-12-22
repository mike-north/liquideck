/** The SDK boundary passes physical indices verbatim and never interprets old logical names. */
import type { WillAppearEvent } from "@elgato/streamdeck";
import type { AppListeners, SlotAppearance } from "@liquideck/stream-deck-app";
import { expect, it, vi } from "vitest";

import { connectElgatoSdk, type StreamDeck } from "../src/elgato.js";

/** Only the event registration and profile service used by this adapter are needed in the sentinel SDK. */
function sdkBoundary() {
  let appear: ((event: WillAppearEvent) => void) | undefined;
  const switchToProfile = vi.fn(() => Promise.resolve());
  const sdk = {
    actions: {
      onWillAppear: (listener: (event: WillAppearEvent) => void) => { appear = listener; },
      onWillDisappear: vi.fn(), onKeyDown: vi.fn(), onKeyUp: vi.fn(),
      onDialRotate: vi.fn(), onDialDown: vi.fn(), onDialUp: vi.fn(), onTouchTap: vi.fn(),
    },
    devices: { onDeviceDidConnect: vi.fn() },
    profiles: { switchToProfile },
  };
  // A deliberately partial SDK sentinel: no SDK connection or real app service can be reached.
  const app = connectElgatoSdk(sdk as unknown as StreamDeck, "sentinel.action", "profiles/Sentinel", { deviceType: 13, pageCount: 3, name: "Sentinel" });
  const slots: SlotAppearance[] = [];
  const listeners: AppListeners = {
    slotAppeared: slot => { slots.push(slot); }, slotDisappeared: vi.fn(),
    keyDown: vi.fn(), keyUp: vi.fn(), dialTurned: vi.fn(), dialDown: vi.fn(), dialUp: vi.fn(), touched: vi.fn(), deviceConnected: vi.fn(),
  };
  app.listen(listeners);
  return {
    app, slots, switchToProfile,
    report(settings: Record<string, unknown>) {
      // SDK payloads contain JSON supplied by the installed profile. The sentinel
      // models just the documented properties this adapter is allowed to read.
      appear?.({ action: { id: "slot", manifestId: "sentinel.action", controllerType: "Keypad", device: { id: "device" }, isKey: () => true, isDial: () => false }, payload: { settings, coordinates: { row: 0, column: 0 } } } as unknown as WillAppearEvent);
    },
  };
}

it("round-trips the installed physical page index and switches profiles by that index", async () => {
  const boundary = sdkBoundary();
  boundary.report({ pageIndex: 2, profileKey: { deviceType: 13, pageCount: 3, name: "Sentinel" } });
  expect(boundary.slots).toEqual([{ slot: "slot", kind: "key", deviceId: "device", coordinates: { row: 0, column: 0 }, pageIndex: 2 }]);
  await boundary.app.showDevicePage("device", 2);
  expect(boundary.switchToProfile).toHaveBeenCalledWith("device", "profiles/Sentinel", 2);
});

it.each([{ page: "Work" }, { pageIndex: "Work" }, { pageIndex: -1 }, { pageIndex: 1.5 }, { pageIndex: 3 }, {}])("leaves invalid or old settings %j without an index for the surface to refuse", settings => {
  const boundary = sdkBoundary();
  // A matching layout key reaches the index checks themselves; pageCount 3 makes index 3 out of range.
  boundary.report({ ...settings, profileKey: { deviceType: 13, pageCount: 3, name: "Sentinel" } });
  expect(boundary.slots).toHaveLength(1);
  expect(boundary.slots[0]?.pageIndex).toBeUndefined();
});


it.each([
  { deviceType: 13, pageCount: 1, name: "Sentinel" },
  { deviceType: 13, pageCount: 3, name: "Retained" },
  { deviceType: 1, pageCount: 3, name: "Sentinel" },
  { deviceType: 13, pageCount: "3", name: "Sentinel" },
  undefined, null, [],
])("withholds routing for unconfirmed installed layout %j", profileKey => {
  const boundary = sdkBoundary();
  boundary.report({ pageIndex: 0, profileKey });
  expect(boundary.slots[0]?.pageIndex).toBeUndefined();
});
