import { action, SingletonAction, type DialAction, type KeyAction, type WillAppearEvent } from "@elgato/streamdeck";
import type { JsonObject } from "@elgato/utils";

/**
 * The "slot" probe action. It exists so that a generated profile's placement can be
 * verified on camera: wherever Stream Deck instantiates it, it paints its own
 * coordinates (as reported by the SDK) onto itself. Keys get a 144x144 SVG reading
 * "cX / rY"; dials get title and value text on the touch strip's $A1 layout.
 *
 * It has no settings and does nothing on press. Registered for both Keypad and
 * Encoder controllers (see manifest.json).
 */
@action({ UUID: "com.liquideck.exp05-slot.slot" })
export class Slot extends SingletonAction {
	override async onWillAppear(ev: WillAppearEvent): Promise<void> {
		if (!("coordinates" in ev.payload) || ev.payload.coordinates === undefined) {
			// Inside a multi-action there are no coordinates; paint a marker so this case is visible.
			if (ev.action.isKey()) await ev.action.setTitle("multi");
			return;
		}
		const { column, row } = ev.payload.coordinates;
		if (ev.action.isKey()) {
			await paintKey(ev.action, column, row);
		} else if (ev.action.isDial()) {
			await paintDial(ev.action, column);
		}
	}
}

/** Renders a high-contrast coordinate badge onto a key. Column first, since the XL is wide. */
async function paintKey(key: KeyAction<JsonObject>, column: number, row: number): Promise<void> {
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144" viewBox="0 0 144 144">
<rect width="144" height="144" fill="#102040"/>
<text x="72" y="62" font-family="Helvetica, Arial, sans-serif" font-size="54" font-weight="bold" fill="#ffffff" text-anchor="middle">c${column}</text>
<text x="72" y="122" font-family="Helvetica, Arial, sans-serif" font-size="54" font-weight="bold" fill="#ffd400" text-anchor="middle">r${row}</text>
</svg>`;
	await key.setImage(`data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`);
	await key.setTitle("");
}

/** Labels a dial's touch-strip segment with its index. Row is always 0 for encoders. */
async function paintDial(dial: DialAction<JsonObject>, column: number): Promise<void> {
	await dial.setFeedback({ title: `dial ${column}`, value: `d${column}` });
}
