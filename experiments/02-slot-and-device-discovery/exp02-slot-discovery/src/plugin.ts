/**
 * Experiment 02 plugin entry: registers the slot action and logs every
 * device-level and system-level event, plus the registration info Stream Deck
 * hands the plugin at startup, to the evidence log.
 */
import streamDeck, { DeviceType } from "@elgato/streamdeck";

import { Slot } from "./actions/slot";
import { eventLogPath, record } from "./event-log";

// Trace logging records every raw message between Stream Deck and the plugin in
// the bundle's logs/ folder; a second, independent source of evidence.
streamDeck.logger.setLevel("trace");

function devicesSnapshot(): unknown[] {
	return Array.from(streamDeck.devices).map((d) => ({
		id: d.id,
		name: d.name,
		type: d.type,
		typeName: DeviceType[d.type],
		size: d.size,
		isConnected: d.isConnected,
		visibleActions: Array.from(d.actions).map((a) => a.toJSON()),
	}));
}

streamDeck.devices.onDeviceDidConnect((ev) => {
	record("deviceDidConnect", {
		device: { id: ev.device.id, name: ev.device.name, type: ev.device.type, typeName: DeviceType[ev.device.type], size: ev.device.size, isConnected: ev.device.isConnected },
		raw: ev,
		allDevices: devicesSnapshot(),
	});
});
streamDeck.devices.onDeviceDidDisconnect((ev) => {
	record("deviceDidDisconnect", {
		device: { id: ev.device.id, name: ev.device.name, type: ev.device.type, typeName: DeviceType[ev.device.type], size: ev.device.size, isConnected: ev.device.isConnected },
		raw: ev,
		allDevices: devicesSnapshot(),
	});
});
streamDeck.devices.onDeviceDidChange((ev) => {
	record("deviceDidChange", { raw: ev, allDevices: devicesSnapshot() });
});
streamDeck.system.onSystemDidWakeUp((ev) => record("systemDidWakeUp", { raw: ev }));
streamDeck.system.onApplicationDidLaunch((ev) => record("applicationDidLaunch", { raw: ev }));
streamDeck.system.onApplicationDidTerminate((ev) => record("applicationDidTerminate", { raw: ev }));

streamDeck.actions.registerAction(new Slot());

record("pluginStart", { pid: process.pid, node: process.version, eventLogPath });

await streamDeck.connect();

record("connected", {
	info: streamDeck.info,
	devices: devicesSnapshot(),
	deviceTypeEnum: Object.fromEntries(Object.entries(DeviceType).filter(([k]) => Number.isNaN(Number(k)))),
});
