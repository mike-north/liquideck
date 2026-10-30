/**
 * Experiment 01 — animation stress. One action that can sit on any key or any
 * touch-strip slice. A control file (`control.json` in the plugin folder) selects
 * what animates, how fast and in what format; a JSONL log in `logs/` records when
 * each frame was handed to the Stream Deck app so Step 2 can line sends up against
 * a camera recording. Nothing here is meant to outlive the experiment.
 */
import streamDeck, { action, DialAction, KeyAction, SingletonAction, Target } from "@elgato/streamdeck";
import { appendFileSync, existsSync, mkdirSync, readFileSync, watchFile } from "node:fs";
import type { JsonObject } from "@elgato/utils";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { renderPngFrames, renderSvgFrames, solidFrame, type FrameSet } from "./frames.js";

const PLUGIN_DIR = join(dirname(fileURLToPath(import.meta.url)), "..");
const CONTROL_PATH = join(PLUGIN_DIR, "control.json");
const LOG_DIR = join(PLUGIN_DIR, "logs");

/** What the experiment driver asks for. Edited from the shell; re-read on change. */
type Control = {
  /** Which slots animate: none | one (top-left key) | row (top row keys) | keys (all keys) | strip (all dial slices) | all. */
  scope: "none" | "one" | "row" | "keys" | "strip" | "all" | "orient";
  /** Target frames per second for the animation tick. */
  fps: number;
  /** Number of frames in the loop. */
  frames: number;
  /** Image payload format pushed per frame. */
  format: "png" | "svg";
  /** Key frame size in px (square). */
  keySize: number;
  /** setImage target: both (hardware + app canvas) or hardware only. */
  target: "both" | "hardware";
  /** Whether frames carry gradient+noise texture (realistic ~26 KB PNGs) or flat fills (~0.5 KB). */
  texture: boolean;
  /** Free-form label copied into log lines so a run can be identified later. */
  run: string;
};

const DEFAULT_CONTROL: Control = { scope: "none", fps: 10, frames: 24, format: "png", keySize: 96, target: "both", texture: true, run: "idle" };

function readControl(): Control {
  try {
    return { ...DEFAULT_CONTROL, ...JSON.parse(readFileSync(CONTROL_PATH, "utf8")) };
  } catch {
    return DEFAULT_CONTROL;
  }
}

mkdirSync(LOG_DIR, { recursive: true });
const SEND_LOG = join(LOG_DIR, `sends-${new Date().toISOString().replace(/[:.]/g, "-")}.jsonl`);
function logLine(obj: Record<string, unknown>): void {
  appendFileSync(SEND_LOG, JSON.stringify({ t: performance.timeOrigin + performance.now(), ...obj }) + "\n");
}

@action({ UUID: "com.liquideck.lab.anim.frame" })
class AnimFrame extends SingletonAction {
  // The SDK tracks visible instances for us via `this.actions`; nothing to do per event.
}

const animFrame = new AnimFrame();
streamDeck.actions.registerAction(animFrame);

/** Rendered frame cache keyed by format/size/count so changing fps alone is free. */
let keyFrames: FrameSet | undefined;
let stripFrames: FrameSet | undefined;
let cacheKey = "";

function ensureFrames(c: Control): void {
  const k = `${c.format}:${c.keySize}:${c.frames}:${c.texture ? "tex" : "flat"}`;
  if (k === cacheKey) return;
  const t0 = performance.now();
  const render = c.format === "png" ? renderPngFrames : renderSvgFrames;
  keyFrames = render(c.keySize, c.keySize, c.frames, c.texture);
  stripFrames = render(200, 100, c.frames, c.texture);
  cacheKey = k;
  logLine({ ev: "frames-rendered", key: k, keyAvgBytes: keyFrames.avgBytes, stripAvgBytes: stripFrames.avgBytes, renderMs: Math.round(performance.now() - t0) });
}

function selectTargets(c: Control): { keys: KeyAction<JsonObject>[]; dials: DialAction<JsonObject>[] } {
  const keys: KeyAction<JsonObject>[] = [];
  const dials: DialAction<JsonObject>[] = [];
  for (const a of animFrame.actions) {
    if (a.isKey()) {
      const co = a.coordinates;
      if (!co) continue;
      const want =
        c.scope === "keys" || c.scope === "all" ||
        ((c.scope === "one" || c.scope === "orient") && co.column === 0 && co.row === 0) ||
        (c.scope === "row" && co.row === 0);
      if (want) keys.push(a);
    } else if (a.isDial()) {
      if (c.scope === "strip" || c.scope === "all") dials.push(a);
    }
  }
  return { keys, dials };
}

let timer: NodeJS.Timeout | undefined;
let frameIndex = 0;
let current: Control = DEFAULT_CONTROL;
let lastTick = 0;

/** Paints the orientation pattern once: top-left key white, every other key and strip slice black. */
async function paintOrientation(): Promise<void> {
  const white = solidFrame(96, 96, 255, 255, 255);
  const black = solidFrame(96, 96, 0, 0, 0);
  const stripBlack = solidFrame(200, 100, 0, 0, 0);
  for (const a of animFrame.actions) {
    if (a.isKey()) {
      const co = a.coordinates;
      const tl = co && co.column === 0 && co.row === 0;
      await a.setImage(tl ? white : black);
    } else if (a.isDial()) {
      await a.setFeedback({ img: stripBlack });
    }
  }
  logLine({ ev: "orientation-painted", run: current.run });
}

/** Clears every slot back to the manifest image. */
async function clearAll(): Promise<void> {
  for (const a of animFrame.actions) {
    if (a.isKey()) await a.setImage(undefined);
    else if (a.isDial()) await a.setFeedback({ img: "" });
  }
}

function tick(): void {
  const now = performance.now();
  const dtSinceLast = now - lastTick;
  lastTick = now;
  const c = current;
  const { keys, dials } = selectTargets(c);
  const i = frameIndex % c.frames;
  const target = c.target === "hardware" ? Target.Hardware : Target.HardwareAndSoftware;
  const kf = keyFrames!.uris[i];
  const sf = stripFrames!.uris[i];
  const sendStart = performance.now();
  const promises: Promise<void>[] = [];
  for (const k of keys) promises.push(k.setImage(kf, { target }));
  for (const d of dials) promises.push(d.setFeedback({ img: sf }));
  const queued = performance.now();
  void Promise.all(promises).then(() => {
    logLine({ ev: "frame", run: c.run, i, keys: keys.length, dials: dials.length, dtSinceLast: Math.round(dtSinceLast * 100) / 100, queueMs: Math.round((queued - sendStart) * 100) / 100, resolvedMs: Math.round((performance.now() - sendStart) * 100) / 100 });
  });
  frameIndex++;
}

async function applyControl(): Promise<void> {
  const c = readControl();
  const changed = JSON.stringify(c) !== JSON.stringify(current);
  if (!changed) return;
  current = c;
  if (timer) { clearInterval(timer); timer = undefined; }
  logLine({ ev: "control", ...c, visible: [...animFrame.actions].length });
  streamDeck.logger.info(`control: ${JSON.stringify(c)}`);
  if (c.scope === "none") { await clearAll(); return; }
  if (c.scope === "orient") { await paintOrientation(); return; }
  ensureFrames(c);
  frameIndex = 0;
  lastTick = performance.now();
  timer = setInterval(tick, 1000 / c.fps);
}

watchFile(CONTROL_PATH, { interval: 200 }, () => { void applyControl(); });

streamDeck.devices.onDeviceDidConnect((ev) => streamDeck.logger.info(`device connected: ${ev.device.name} type=${ev.device.type} size=${JSON.stringify(ev.device.size)}`));

await streamDeck.connect();
for (const d of streamDeck.devices) {
  logLine({ ev: "device", id: d.id, name: d.name, type: d.type, size: d.size, connected: d.isConnected });
}
logLine({ ev: "connected", sdk: "@elgato/streamdeck@3.0.4", app: streamDeck.info.application.version, control: existsSync(CONTROL_PATH) });
// Re-apply the control file once actions have appeared (willAppear events arrive just after connect).
setTimeout(() => void applyControl(), 1500);
