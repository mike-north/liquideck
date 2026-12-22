/**
 * The image-budget ramp: drive the device-check deck through bench phases
 * while recording the OBS preview of the camera, then leave the deck black.
 *
 * Usage: `node experiments/08-device-checks/ramp.ts <run-name> <phase-set>`
 *
 * Each phase animates `n` keys (row-major) and `slices` strip slices with a
 * 1 s linear opacity fade for `onMs`, then shows them black for `offMs`, so
 * a backlog shows up on camera as keys still changing after the plugin has
 * stopped sending. `fps` and `cap` override the frame tick and the moving-tree
 * cap (through the build's patched knobs); left out, the runtime's own.
 *
 * Writes `evidence/video/<run>.mkv` (wall-clock timestamps), the per-frame
 * times from ffmpeg's `showinfo` in `evidence/video/<run>.frames.log`, and
 * the phase table in `evidence/<run>-phases.json`.
 */
import { spawn } from "node:child_process";
import { createWriteStream, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

interface Phase {
  readonly name: string;
  readonly n: number;
  readonly slices: number;
  readonly fps?: number;
  readonly cap?: number;
  readonly onMs: number;
  readonly offMs: number;
  readonly heavy?: boolean;
}

const ON = 10_000;
const OFF = 5_000;
const SETS: Readonly<Record<string, readonly Phase[]>> = {
  // The runtime as shipped: 16 fps, at most 33 moving trees a frame, the beat beyond.
  stock: [
    { name: "stock-k1", n: 1, slices: 0, onMs: ON, offMs: OFF },
    { name: "stock-k9", n: 9, slices: 0, onMs: ON, offMs: OFF },
    { name: "stock-k18", n: 18, slices: 0, onMs: ON, offMs: OFF },
    { name: "stock-k27", n: 27, slices: 0, onMs: ON, offMs: OFF },
    { name: "stock-k33", n: 33, slices: 0, onMs: ON, offMs: OFF },
    { name: "stock-k27s6", n: 27, slices: 6, onMs: ON, offMs: OFF },
    { name: "stock-k36", n: 36, slices: 0, onMs: ON, offMs: OFF },
    { name: "stock-k36s6", n: 36, slices: 6, onMs: ON, offMs: OFF },
  ],
  // The cap lifted: every moving tree on every frame, at rising frame rates.
  uncapped: [
    { name: "free-k1-f16", n: 1, slices: 0, fps: 16, cap: 1000, onMs: ON, offMs: OFF },
    { name: "free-k36s6-f16", n: 36, slices: 6, fps: 16, cap: 1000, onMs: ON, offMs: OFF },
    { name: "free-k36s6-f20", n: 36, slices: 6, fps: 20, cap: 1000, onMs: ON, offMs: OFF },
    { name: "free-k36s6-f24", n: 36, slices: 6, fps: 24, cap: 1000, onMs: ON, offMs: 8_000 },
    { name: "free-k36s6-f32", n: 36, slices: 6, fps: 32, cap: 1000, onMs: ON, offMs: 15_000 },
    { name: "free-k18-f32", n: 18, slices: 0, fps: 32, cap: 1000, onMs: ON, offMs: 8_000 },
    { name: "free-k27-f32", n: 27, slices: 0, fps: 32, cap: 1000, onMs: ON, offMs: 10_000 },
  ],
  // Long phases above the measured knee: a queue grows with phase length, coalescing does not.
  long: [
    { name: "long-k1-f16", n: 1, slices: 0, fps: 16, cap: 1000, onMs: ON, offMs: OFF },
    { name: "long-k36s6-f24-30s", n: 36, slices: 6, fps: 24, cap: 1000, onMs: 30_000, offMs: 10_000 },
    { name: "long-k36s6-f32-30s", n: 36, slices: 6, fps: 32, cap: 1000, onMs: 30_000, offMs: 20_000 },
    { name: "long-k36s6-f28-30s", n: 36, slices: 6, fps: 28, cap: 1000, onMs: 30_000, offMs: 15_000 },
  ],
  // Realistic key images (gradient, ring, three lines of text) under the fade.
  heavy: [
    { name: "heavy-k1-f16", n: 1, slices: 0, heavy: true, onMs: ON, offMs: OFF },
    { name: "heavy-stock-k27s6", n: 27, slices: 6, heavy: true, onMs: ON, offMs: OFF },
    { name: "heavy-k36s6-f16", n: 36, slices: 6, fps: 16, cap: 1000, heavy: true, onMs: ON, offMs: OFF },
    { name: "heavy-k36s6-f20", n: 36, slices: 6, fps: 20, cap: 1000, heavy: true, onMs: ON, offMs: 8_000 },
    { name: "heavy-k36s6-f24", n: 36, slices: 6, fps: 24, cap: 1000, heavy: true, onMs: ON, offMs: 10_000 },
    { name: "heavy-k36s6-f32", n: 36, slices: 6, fps: 32, cap: 1000, heavy: true, onMs: ON, offMs: 20_000 },
    { name: "heavy-k36s6-f24-30s", n: 36, slices: 6, fps: 24, cap: 1000, heavy: true, onMs: 30_000, offMs: 20_000 },
  ],
  // The shipped maximum (16 fps, 33 moving trees) with realistic images, run while every core is busy.
  load: [
    { name: "load-heavy-k1", n: 1, slices: 0, heavy: true, onMs: ON, offMs: OFF },
    { name: "load-heavy-stock-k27s6", n: 27, slices: 6, heavy: true, onMs: ON, offMs: 8_000 },
    { name: "load-heavy-stock-k33", n: 33, slices: 0, heavy: true, onMs: 20_000, offMs: 10_000 },
  ],
};

const here = dirname(fileURLToPath(import.meta.url));
const [run, set] = process.argv.slice(2);
const phases = set === undefined ? undefined : SETS[set];
if (run === undefined || phases === undefined) {
  console.error(`Usage: node ramp.ts <run-name> <${Object.keys(SETS).join("|")}>`);
  process.exit(2);
}

const control = (body: Record<string, unknown>) => { writeFileSync(join(here, "control.json"), `${JSON.stringify(body)}\n`); };
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

control({ phase: `${run}:idle`, mode: "bench", n: 0, slices: 0 });
await sleep(1500);

const video = join(here, "evidence", "video", `${run}.mkv`);
const frames = createWriteStream(join(here, "evidence", "video", `${run}.frames.log`));
const ffmpeg = spawn("ffmpeg", [
  "-hide_banner", "-loglevel", "info",
  "-use_wallclock_as_timestamps", "1",
  "-f", "avfoundation", "-capture_cursor", "0", "-framerate", "30", "-pixel_format", "nv12", "-i", "9:none",
  "-vf", "crop=1656:1012:1162:128,scale=828:506,showinfo",
  "-copyts", "-c:v", "h264_videotoolbox", "-b:v", "12M", "-y", video,
], { stdio: ["pipe", "ignore", "pipe"] });
ffmpeg.stderr.pipe(frames);
const startedAt = Date.now();
await sleep(2500);

const table: Record<string, unknown>[] = [];
for (const phase of phases) {
  const on = Date.now();
  control({ phase: `${run}:${phase.name}`, mode: "bench", n: phase.n, slices: phase.slices, fps: phase.fps, cap: phase.cap, heavy: phase.heavy });
  await sleep(phase.onMs);
  const off = Date.now();
  control({ phase: `${run}:${phase.name}:off`, mode: "bench", n: 0, slices: 0 });
  await sleep(phase.offMs);
  table.push({ ...phase, on, off });
  console.log(`${phase.name} done`);
}

ffmpeg.stdin.write("q");
await new Promise((resolve) => ffmpeg.on("close", resolve));
writeFileSync(join(here, "evidence", `${run}-phases.json`), JSON.stringify({ run, set, startedAt, phases: table }, null, 2));
control({ phase: `${run}:done`, mode: "label" });
console.log(`Recorded ${video}`);
