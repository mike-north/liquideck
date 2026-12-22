/**
 * The instrumented plugin entry for the device checks: the production entry
 * (`packages/plugin/src/plugin.ts`) with three additions, and nothing taken
 * away from the path a frame or an event takes.
 *
 * 1. **Sentinel world.** The deck runs in `liveWorld` with a secret store
 *    that holds nothing, never the user's. Every read is logged by name only.
 * 2. **Event and send log.** Every SDK event for the plugin's action (with its
 *    raw settings), every device connection, every image the surface sends
 *    and the runtime's page after each appearance go to
 *    `experiments/08-device-checks/logs/devchecks.jsonl`, one JSON object per
 *    line, `t` in ms since the epoch.
 * 3. **Control file.** `experiments/08-device-checks/control.json` is polled
 *    every 100 ms. It drives the device-check deck's `bench` feed, can set
 *    the frame tick and the moving-tree cap for the budget ramp (through the
 *    two globals the build patches in; left out, the stock values hold), and
 *    can ask the app to switch profile and page with `switchToProfile`.
 */
import streamDeck from "@elgato/streamdeck";
import { liveWorld, type SecretStore } from "@liquideck/core";
import { createWriteStream, mkdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { loadDeckModule } from "../../packages/plugin/src/deck-module.ts";
import { connectElgatoSdk } from "../../packages/plugin/src/elgato.ts";
import { KEY_ACTION_UUID } from "../../packages/plugin/src/manifest.ts";
import { hostDeck } from "../../packages/plugin/src/surface.ts";
import type { DeckSdk } from "../../packages/plugin/src/sdk.ts";

declare const __DEVCHECKS_DIR__: string;

const logDir = join(__DEVCHECKS_DIR__, "logs");
mkdirSync(logDir, { recursive: true });
const out = createWriteStream(join(logDir, "devchecks.jsonl"), { flags: "a" });
const log = (entry: Record<string, unknown>) => { out.write(`${JSON.stringify({ t: Date.now(), ...entry })}\n`); };
log({ ev: "start", pid: process.pid, uuid: KEY_ACTION_UUID });

/** A store that holds nothing: the deck gets no secret, and nothing real is read. */
const sentinelSecrets: SecretStore = {
  read: (name) => { log({ ev: "secret-read", name }); return Promise.resolve(undefined); },
  howToStore: () => "The device-check build runs with a sentinel store that holds nothing.",
};

/** The deck's `bench` feed subscribers, and the last control the file gave; installed before the deck mounts, since its feed connects then. */
const subscribers = new Set<(bench: Record<string, unknown>) => void>();
let lastBench: Record<string, unknown> | undefined;
(globalThis as { __devchecks?: unknown }).__devchecks = {
  subscribe(each: (bench: Record<string, unknown>) => void, signal: AbortSignal): Promise<void> {
    subscribers.add(each);
    if (lastBench !== undefined) each(lastBench);
    return new Promise<void>((resolve) => { signal.addEventListener("abort", () => { subscribers.delete(each); resolve(); }); });
  },
};

const deck = await loadDeckModule(new URL("./deck.js", import.meta.url));

const warn = (line: string, cause?: unknown) => {
  log({ ev: "deck-log", line, cause: cause === undefined ? undefined : String(cause) });
  if (cause === undefined) streamDeck.logger.warn(line);
  else streamDeck.logger.error(line, cause);
};

// ---------------------------------------------------------------- the seam, logged

/** The control each visible context stands for, for the send log. */
const contextControl = new Map<string, string>();

const real = connectElgatoSdk(streamDeck, KEY_ACTION_UUID);
const sdk: DeckSdk = {
  listen: (listeners) => { real.listen(listeners); },
  async setImage(context, image) {
    const start = Date.now();
    await real.setImage(context, image);
    log({ ev: "img", c: contextControl.get(context) ?? context, len: image.length, ms: Date.now() - start });
  },
  async setFeedback(context, image) {
    const start = Date.now();
    await real.setFeedback(context, image);
    log({ ev: "fb", c: contextControl.get(context) ?? context, len: image.length, ms: Date.now() - start });
  },
};

const hosted = hostDeck(sdk, deck, { world: liveWorld({ secrets: sentinelSecrets, log: (line) => { warn(line); } }), log: warn });

// Raw events, logged after the surface has handled them (these listeners are added after the surface's).
const ours = (id: string) => id === KEY_ACTION_UUID;
/** The + XL's device id, from its first appearance, for `switchToProfile`. */
let plusXl: string | undefined;

streamDeck.actions.onWillAppear((event) => {
  if (!ours(event.action.manifestId)) return;
  const payload = event.payload as { coordinates?: { row: number; column: number }; settings: Record<string, unknown> };
  const where = payload.coordinates === undefined ? "none" : event.action.controllerType === "Keypad" ? `r${String(payload.coordinates.row)}c${String(payload.coordinates.column)}` : `d${String(payload.coordinates.column + 1)}`;
  contextControl.set(event.action.id, where);
  if (event.action.device.type === 13) plusXl = event.action.device.id;
  log({ ev: "appear", ctx: event.action.id, controller: event.action.controllerType, where, device: event.action.device.type, settings: payload.settings, runtimePage: hosted.deck.page });
});
streamDeck.actions.onWillDisappear((event) => {
  if (!ours(event.action.manifestId)) return;
  log({ ev: "disappear", ctx: event.action.id, where: contextControl.get(event.action.id), settings: event.payload.settings, runtimePage: hosted.deck.page });
});
streamDeck.actions.onKeyDown((event) => { if (ours(event.action.manifestId)) log({ ev: "keyDown", where: contextControl.get(event.action.id), runtimePage: hosted.deck.page }); });
streamDeck.actions.onKeyUp((event) => { if (ours(event.action.manifestId)) log({ ev: "keyUp", where: contextControl.get(event.action.id), runtimePage: hosted.deck.page }); });
streamDeck.actions.onDialRotate((event) => { if (ours(event.action.manifestId)) log({ ev: "dialRotate", where: contextControl.get(event.action.id), ticks: event.payload.ticks }); });
streamDeck.actions.onDialDown((event) => { if (ours(event.action.manifestId)) log({ ev: "dialDown", where: contextControl.get(event.action.id) }); });
streamDeck.actions.onDialUp((event) => { if (ours(event.action.manifestId)) log({ ev: "dialUp", where: contextControl.get(event.action.id) }); });
streamDeck.actions.onTouchTap((event) => { if (ours(event.action.manifestId)) log({ ev: "touchTap", where: contextControl.get(event.action.id), payload: event.payload }); });
streamDeck.devices.onDeviceDidConnect((event) => { log({ ev: "deviceConnect", device: { id: event.device.id, type: event.device.type, name: event.device.name } }); });
streamDeck.devices.onDeviceDidDisconnect((event) => { log({ ev: "deviceDisconnect", device: { id: event.device.id, type: event.device.type } }); });

// ---------------------------------------------------------------- the control file

interface Control {
  readonly mode?: string;
  readonly n?: number;
  readonly slices?: number;
  readonly layer?: boolean;
  readonly period?: number;
  /** Realistic key images under the fade, instead of a bare fade. */
  readonly heavy?: boolean;
  /** Frames a second while something moves; left out, the stock `FRAME_MS`. */
  readonly fps?: number;
  /** Moving trees drawn per frame before the runtime falls back to the beat; left out, the stock cap. */
  readonly cap?: number;
  /** A profile switch to request once per `seq`. */
  readonly switch?: { readonly seq: number; readonly profile?: string; readonly page?: number };
  /** A free-form label for the phase, copied to the log. */
  readonly phase?: string;
}

const controlPath = join(__DEVCHECKS_DIR__, "control.json");
let lastMtime = 0;
let lastSwitch = -1;
const knobs = globalThis as { __ldFrameMs?: number; __ldMovingCap?: number };

function poll(): void {
  let mtime: number;
  try { mtime = statSync(controlPath).mtimeMs; } catch { return; }
  if (mtime === lastMtime) return;
  lastMtime = mtime;
  let control: Control;
  try { control = JSON.parse(readFileSync(controlPath, "utf8")) as Control; } catch (error) { log({ ev: "control-error", error: String(error) }); return; }
  if (control.fps === undefined) delete knobs.__ldFrameMs; else knobs.__ldFrameMs = 1000 / control.fps;
  if (control.cap === undefined) delete knobs.__ldMovingCap; else knobs.__ldMovingCap = control.cap;
  lastBench = { mode: control.mode ?? "label", n: control.n ?? 0, slices: control.slices ?? 0, layer: control.layer ?? false, period: control.period ?? 1000, heavy: control.heavy ?? false };
  log({ ev: "control", phase: control.phase, ...lastBench, fps: control.fps, cap: control.cap });
  for (const each of subscribers) each(lastBench);
  if (control.switch !== undefined && control.switch.seq !== lastSwitch) {
    lastSwitch = control.switch.seq;
    const { profile, page } = control.switch;
    if (plusXl === undefined) log({ ev: "switch-skipped", reason: "no + XL slot has appeared yet" });
    else {
      log({ ev: "switch-request", device: plusXl, profile, page });
      streamDeck.profiles.switchToProfile(plusXl, profile, page).then(
        () => { log({ ev: "switch-sent", profile, page }); },
        (error: unknown) => { log({ ev: "switch-failed", profile, page, error: String(error) }); },
      );
    }
  }
}

setInterval(poll, 100);
poll();

await streamDeck.connect();
log({ ev: "connected" });
