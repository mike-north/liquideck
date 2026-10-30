/**
 * The generic "slot" action for experiment 02.
 *
 * One action that can be dropped on any key or dial. It does two things:
 *  1. logs every event and payload the SDK hands it (appear/disappear, input,
 *     settings, title changes) to the evidence log, together with what the
 *     SDK's device store says about the device the slot is on;
 *  2. paints its own reported position ("r0 c3") on itself, so the camera can
 *     confirm the coordinates the SDK reported match the physical position.
 */
import streamDeck, {
	action,
	DeviceType,
	type DialDownEvent,
	type DialRotateEvent,
	type DialUpEvent,
	type DidReceiveSettingsEvent,
	type KeyDownEvent,
	type KeyUpEvent,
	type PropertyInspectorDidAppearEvent,
	type PropertyInspectorDidDisappearEvent,
	SingletonAction,
	type TitleParametersDidChangeEvent,
	type TouchTapEvent,
	type WillAppearEvent,
	type WillDisappearEvent,
} from "@elgato/streamdeck";

import { record } from "../event-log";

/** Slots keep no settings; the type exists only to satisfy the SDK generics. */
type SlotSettings = Record<string, never>;

/** Human-readable position label, e.g. "r0 c3". */
function label(row: number | undefined, column: number | undefined): string {
	return `r${row ?? "?"} c${column ?? "?"}`;
}

/** Big, high-contrast SVG so the label is legible through the camera. */
function keyImage(text: string, sub: string): string {
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144" viewBox="0 0 144 144">
  <rect width="144" height="144" fill="#000"/>
  <text x="72" y="78" font-family="Helvetica, Arial, sans-serif" font-size="40" font-weight="bold" fill="#fff" text-anchor="middle">${text}</text>
  <text x="72" y="120" font-family="Helvetica, Arial, sans-serif" font-size="18" fill="#9cf" text-anchor="middle">${sub}</text>
</svg>`;
	return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
}

/** Snapshot of what the device store knows about a device id, for the log. */
function deviceSnapshot(deviceId: string): unknown {
	const device = streamDeck.devices.getDeviceById(deviceId);
	if (!device) return { id: deviceId, known: false };
	return {
		id: device.id,
		known: true,
		name: device.name,
		type: device.type,
		typeName: DeviceType[device.type],
		size: device.size,
		isConnected: device.isConnected,
		visibleActions: Array.from(device.actions).length,
	};
}

@action({ UUID: "dev.liquideck.exp02-slot-discovery.slot" })
export class Slot extends SingletonAction<SlotSettings> {
	override async onWillAppear(ev: WillAppearEvent<SlotSettings>): Promise<void> {
		const { payload } = ev;
		const coords = "coordinates" in payload ? payload.coordinates : undefined;
		record("willAppear", {
			action: ev.action.id,
			manifestId: ev.action.manifestId,
			deviceId: ev.action.device.id,
			isKey: ev.action.isKey(),
			isDial: ev.action.isDial(),
			isNeoInfobar: ev.action.isNeoInfobar(),
			actionJson: ev.action.toJSON(),
			payload,
			device: deviceSnapshot(ev.action.device.id),
		});

		const text = label(coords?.row, coords?.column);
		const sub = ev.action.isDial() ? "dial" : payload.controller.toLowerCase();
		if (ev.action.isKey()) {
			await ev.action.setImage(keyImage(text, sub));
			await ev.action.setTitle("");
		} else if (ev.action.isDial()) {
			// $A1: title on top, icon left, value right. Title + value both carry the label.
			await ev.action.setFeedbackLayout("$A1");
			await ev.action.setFeedback({ title: `dial ${text}`, value: text });
			await ev.action.setTitle(`dial ${text}`);
		}
	}

	override onWillDisappear(ev: WillDisappearEvent<SlotSettings>): void {
		record("willDisappear", {
			action: ev.action.id,
			deviceId: ev.action.device.id,
			actionJson: ev.action.toJSON(),
			payload: ev.payload,
			device: deviceSnapshot(ev.action.device.id),
			remainingVisibleSlots: Array.from(this.actions).map((a) => a.toJSON()),
		});
	}

	override onKeyDown(ev: KeyDownEvent<SlotSettings>): void {
		record("keyDown", { action: ev.action.id, payload: ev.payload });
	}
	override onKeyUp(ev: KeyUpEvent<SlotSettings>): void {
		record("keyUp", { action: ev.action.id, payload: ev.payload });
	}
	override onDialDown(ev: DialDownEvent<SlotSettings>): void {
		record("dialDown", { action: ev.action.id, payload: ev.payload });
	}
	override onDialUp(ev: DialUpEvent<SlotSettings>): void {
		record("dialUp", { action: ev.action.id, payload: ev.payload });
	}
	override onDialRotate(ev: DialRotateEvent<SlotSettings>): void {
		record("dialRotate", { action: ev.action.id, payload: ev.payload });
	}
	override onTouchTap(ev: TouchTapEvent<SlotSettings>): void {
		record("touchTap", { action: ev.action.id, payload: ev.payload });
	}
	override onDidReceiveSettings(ev: DidReceiveSettingsEvent<SlotSettings>): void {
		record("didReceiveSettings", { action: ev.action.id, payload: ev.payload });
	}
	override onTitleParametersDidChange(ev: TitleParametersDidChangeEvent<SlotSettings>): void {
		record("titleParametersDidChange", { action: ev.action.id, payload: ev.payload });
	}
	override onPropertyInspectorDidAppear(ev: PropertyInspectorDidAppearEvent<SlotSettings>): void {
		record("propertyInspectorDidAppear", { action: ev.action.id });
	}
	override onPropertyInspectorDidDisappear(ev: PropertyInspectorDidDisappearEvent<SlotSettings>): void {
		record("propertyInspectorDidDisappear", { action: ev.action.id });
	}
}
