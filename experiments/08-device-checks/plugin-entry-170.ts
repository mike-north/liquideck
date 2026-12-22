/**
 * The instrumented plugin entry for the run after PR #170: the shipped entry
 * (`packages/plugin/src/plugin.ts` at 81ea79b) with two additions, and
 * nothing taken away from the path a frame, an event or a page request takes.
 *
 * 1. **Sentinel world.** The deck runs in `liveWorld` with a secret store
 *    that holds nothing, never the user's. Every read is logged by name only.
 * 2. **Event log.** Every SDK event for the plugin's action (with its raw
 *    settings and the runtime's page after the surface handled it), every
 *    device connection, every page the surface asks the device to show (and
 *    whether the request resolved), and everything the deck logs go to
 *    `experiments/08-device-checks/logs/pr170.jsonl`, one JSON object per
 *    line, `t` in ms since the epoch. Image sends are not logged.
 *
 * The `@liquideck-plugin/*` imports are the plugin package's own sources in
 * the build worktree, resolved by `build-170.ts`; the profile path comes
 * from the packed manifest beside the code, as in the shipped entry.
 */
import { readFile } from "node:fs/promises";
import { createWriteStream, mkdirSync } from "node:fs";
import { join } from "node:path";

import streamDeck, { type Manifest } from "@elgato/streamdeck";
import { liveWorld, type SecretStore } from "@liquideck/core";

import { loadDeckModule } from "@liquideck-plugin/deck-module.ts";
import { connectElgatoSdk } from "@liquideck-plugin/elgato.ts";
import { KEY_ACTION_UUID, declaredProfilePath } from "@liquideck-plugin/manifest.ts";
import { hostDeck } from "@liquideck-plugin/surface.ts";
import type { DeckSdk } from "@liquideck-plugin/sdk.ts";

declare const __DEVCHECKS_DIR__: string;

const logDir = join(__DEVCHECKS_DIR__, "logs");
mkdirSync(logDir, { recursive: true });
const out = createWriteStream(join(logDir, "pr170.jsonl"), { flags: "a" });
const log = (entry: Record<string, unknown>) => { out.write(`${JSON.stringify({ t: Date.now(), ...entry })}\n`); };
log({ ev: "start", pid: process.pid, uuid: KEY_ACTION_UUID });

/** A store that holds nothing: the deck gets no secret, and nothing real is read. */
const sentinelSecrets: SecretStore = {
  read: (name) => { log({ ev: "secret-read", name }); return Promise.resolve(undefined); },
  howToStore: () => "The device-check build runs with a sentinel store that holds nothing.",
};

const deck = await loadDeckModule(new URL("./deck.js", import.meta.url));
const manifest = JSON.parse(await readFile(new URL("../manifest.json", import.meta.url), "utf8")) as Manifest;
const profile = declaredProfilePath(manifest);
log({ ev: "profile", profile });

const warn = (line: string, cause?: unknown) => {
  log({ ev: "deck-log", line, cause: cause === undefined ? undefined : String(cause) });
  if (cause === undefined) streamDeck.logger.warn(line);
  else streamDeck.logger.error(line, cause);
};

const real = connectElgatoSdk(streamDeck, KEY_ACTION_UUID, profile);
/** The seam, with every page request logged; everything else passes straight through. */
const sdk: DeckSdk = {
  ...real,
  listen: (listeners) => { real.listen(listeners); },
  setImage: (context, image) => real.setImage(context, image),
  setFeedback: (context, image) => real.setFeedback(context, image),
  async showDevicePage(device, pageIndex) {
    log({ ev: "page-request", device, pageIndex, runtimePage: hosted.deck.page });
    try {
      await real.showDevicePage(device, pageIndex);
      log({ ev: "page-request-sent", device, pageIndex });
    } catch (error: unknown) {
      log({ ev: "page-request-failed", device, pageIndex, error: String(error) });
      throw error;
    }
  },
};

const hosted = hostDeck(sdk, deck, { world: liveWorld({ secrets: sentinelSecrets, log: (line) => { warn(line); } }), log: warn });

// Raw events, logged after the surface has handled them (these listeners are added after the surface's).
const ours = (id: string) => id === KEY_ACTION_UUID;
const contextControl = new Map<string, string>();

streamDeck.actions.onWillAppear((event) => {
  if (!ours(event.action.manifestId)) return;
  const payload = event.payload as { coordinates?: { row: number; column: number }; settings: Record<string, unknown> };
  const where = payload.coordinates === undefined ? "none" : event.action.controllerType === "Keypad" ? `r${String(payload.coordinates.row)}c${String(payload.coordinates.column)}` : `d${String(payload.coordinates.column + 1)}`;
  contextControl.set(event.action.id, where);
  log({ ev: "appear", ctx: event.action.id, where, device: event.action.device.type, settings: payload.settings, runtimePage: hosted.deck.page });
});
streamDeck.actions.onWillDisappear((event) => {
  if (!ours(event.action.manifestId)) return;
  log({ ev: "disappear", ctx: event.action.id, where: contextControl.get(event.action.id), settings: event.payload.settings, runtimePage: hosted.deck.page });
});
streamDeck.actions.onKeyDown((event) => { if (ours(event.action.manifestId)) log({ ev: "keyDown", where: contextControl.get(event.action.id), runtimePage: hosted.deck.page }); });
streamDeck.actions.onKeyUp((event) => { if (ours(event.action.manifestId)) log({ ev: "keyUp", where: contextControl.get(event.action.id), runtimePage: hosted.deck.page }); });
streamDeck.actions.onDialRotate((event) => { if (ours(event.action.manifestId)) log({ ev: "dialRotate", where: contextControl.get(event.action.id), ticks: event.payload.ticks }); });
streamDeck.actions.onTouchTap((event) => { if (ours(event.action.manifestId)) log({ ev: "touchTap", where: contextControl.get(event.action.id) }); });
streamDeck.devices.onDeviceDidConnect((event) => { log({ ev: "deviceConnect", device: { id: event.device.id, type: event.device.type, name: event.device.name } }); });
streamDeck.devices.onDeviceDidDisconnect((event) => { log({ ev: "deviceDisconnect", device: { id: event.device.id, type: event.device.type } }); });

await streamDeck.connect();
log({ ev: "connected" });
