/**
 * Entry point for the experiment 03 probe plugin.
 *
 * Registers the dial probe action, records what the SDK says about connected
 * devices (device type / size tells us whether the XL enumerates distinctly),
 * and connects to the Stream Deck app. Trace logging is on so the SDK's own
 * log under `*.sdPlugin/logs` captures the raw websocket traffic as a backup
 * to `events.jsonl`.
 */
import streamDeck from "@elgato/streamdeck";
import { DialProbe } from "./actions/dial-probe.js";
import { EVENT_LOG_PATH, logEvent } from "./event-log.js";

streamDeck.logger.setLevel("trace");
streamDeck.logger.info(`event log: ${EVENT_LOG_PATH}`);

streamDeck.actions.registerAction(new DialProbe());

streamDeck.devices.onDeviceDidConnect((ev) => logEvent("deviceDidConnect", { id: ev.device.id, name: ev.device.name, type: ev.device.type, size: ev.device.size }));
streamDeck.devices.onDeviceDidDisconnect((ev) => logEvent("deviceDidDisconnect", { id: ev.device.id, name: ev.device.name }));
streamDeck.system.onSystemDidWakeUp(() => logEvent("systemDidWakeUp", {}));

await streamDeck.connect();
logEvent("probe.connected", {
	info: streamDeck.info,
	devices: [...streamDeck.devices].map((d) => ({ id: d.id, name: d.name, type: d.type, size: d.size, isConnected: d.isConnected })),
});

// Save the exact patterns sent to the strip next to the event log so camera
// photos can be compared pixel-for-pixel with the source image.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { renderPattern, renderPatternSvg } from "./pattern.js";
const patternsDir = join(dirname(EVENT_LOG_PATH), "patterns");
mkdirSync(patternsDir, { recursive: true });
writeFileSync(join(patternsDir, "pattern-200x100-tick10.png"), renderPattern(200, 100, 10).toPng());
writeFileSync(join(patternsDir, "pattern-400x200-tick10.png"), renderPattern(400, 200, 10).toPng());
writeFileSync(join(patternsDir, "pattern-400x200-tick20.png"), renderPattern(400, 200, 20).toPng());
writeFileSync(join(patternsDir, "pattern-200x100.svg"), renderPatternSvg(200, 100));
