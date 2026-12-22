/**
 * Analyze one budget-ramp recording against the plugin's send log.
 *
 * Usage: `node experiments/08-device-checks/analyze.ts <run-name>`
 *
 * For every camera frame (wall-clock timed by ffmpeg's `showinfo`), the
 * brightness of a small patch at the centre of each of the 36 keys and the
 * 6 strip slices. Key centres are found once from a label-mode frame of the
 * same camera view (`evidence/31-after-switch-undeclared.jpg`, scaled to the
 * recording's 828 x 506) by the centroid of bright pixels near each rough
 * centre. The committed analyses were computed from the lossless original of
 * that still; the committed JPEG moves no centre by more than 1 px.
 *
 * Per phase, for the controls it animates:
 * - **sent/s**: images the plugin handed the SDK per second (img + fb log
 *   lines), from 1 s after the phase starts to its end;
 * - **seen/s**: camera-visible changes per control per second over the same
 *   window (median across the phase's controls; the 30 fps camera caps it
 *   near 15-30);
 * - **drain**: how long after the plugin switched the phase off a control
 *   was still not black on camera (median and max across controls). A queue
 *   that keeps up drains within the camera/OBS latency (the 1-key phase is
 *   the baseline); a growing queue drains for seconds.
 */
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const run = process.argv[2];
if (run === undefined) { console.error("Usage: node analyze.ts <run>"); process.exit(2); }

const W = 828;
const H = 506;
const PATCH = 6;

interface PhaseRow { name: string; n: number; slices: number; fps?: number; cap?: number; onMs: number; offMs: number; on: number; off: number }
const { phases } = JSON.parse(readFileSync(join(here, "evidence", `${run}-phases.json`), "utf8")) as { phases: PhaseRow[] };

// ---------------------------------------------------------------- geometry

/** Rough centres, read off the label-mode frame by eye; refined below. */
const ROUGH_KEYS = [
  [203, 266, 329, 391, 455, 518, 580, 642, 717],
  [203, 266, 329, 391, 455, 518, 580, 645, 720],
  [200, 263, 327, 391, 456, 521, 586, 652, 724],
  [196, 261, 326, 391, 456, 523, 590, 657, 730],
];
const ROUGH_ROWS = [51, 109, 170, 231];
const ROUGH_SLICES = [227, 319, 414, 507, 602, 699];
const SLICE_Y = 327;

async function frameOf(file: string): Promise<Uint8Array> {
  return decode(["-i", file, "-vf", `scale=${String(W)}:${String(H)},format=gray`, "-frames:v", "1"], () => undefined).then((frames) => frames[0] ?? new Uint8Array());
}

function decode(input: readonly string[], each: (frame: Uint8Array, index: number) => void): Promise<Uint8Array[]> {
  return new Promise((resolve, reject) => {
    const kept: Uint8Array[] = [];
    const ff = spawn("ffmpeg", ["-hide_banner", "-loglevel", "error", ...input, "-fps_mode", "passthrough", "-f", "rawvideo", "-pix_fmt", "gray", "-"]);
    let buffer = Buffer.alloc(0);
    let index = 0;
    ff.stdout.on("data", (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      while (buffer.length >= W * H) {
        const frame = new Uint8Array(buffer.subarray(0, W * H));
        buffer = buffer.subarray(W * H);
        if (index === 0) kept.push(frame);
        each(frame, index);
        index += 1;
      }
    });
    ff.on("close", (code) => { if (code === 0) resolve(kept); else reject(new Error(`ffmpeg exited ${String(code)}`)); });
  });
}

/** The centroid of bright pixels within 18 px of a rough centre. */
function refine(frame: Uint8Array, x0: number, y0: number): [number, number] {
  let sx = 0, sy = 0, s = 0;
  for (let y = y0 - 18; y <= y0 + 18; y += 1) for (let x = x0 - 18; x <= x0 + 18; x += 1) {
    const v = frame[y * W + x] ?? 0;
    if (v > 150) { sx += x * v; sy += y * v; s += v; }
  }
  return s === 0 ? [x0, y0] : [Math.round(sx / s), Math.round(sy / s)];
}

const label = await frameOf(join(here, "evidence", "31-after-switch-undeclared.jpg"));
const centres: { id: string; x: number; y: number }[] = [];
ROUGH_KEYS.forEach((row, r) => row.forEach((x, c) => { const [rx, ry] = refine(label, x, ROUGH_ROWS[r] ?? 0); centres.push({ id: `r${String(r)}c${String(c)}`, x: rx, y: ry }); }));
ROUGH_SLICES.forEach((x, d) => { centres.push({ id: `d${String(d + 1)}`, x, y: SLICE_Y }); });

const patchMean = (frame: Uint8Array, x: number, y: number) => {
  let s = 0;
  for (let dy = -PATCH; dy <= PATCH; dy += 1) for (let dx = -PATCH; dx <= PATCH; dx += 1) s += frame[(y + dy) * W + (x + dx)] ?? 0;
  return s / (2 * PATCH + 1) ** 2;
};

// ---------------------------------------------------------------- frames and their times

const times = readFileSync(join(here, "evidence", "video", `${run}.frames.log`), "utf8")
  .split("\n").filter((line) => line.includes("Parsed_showinfo") && line.includes("pts_time:"))
  .map((line) => Number(/pts_time:\s*([\d.]+)/.exec(line)?.[1]) * 1000);

const series: number[][] = centres.map(() => []);
await decode(["-i", join(here, "evidence", "video", `${run}.mkv`), "-vf", "format=gray"], (frame) => {
  centres.forEach(({ x, y }, i) => { series[i]?.push(patchMean(frame, x, y)); });
});
const frameCount = series[0]?.length ?? 0;
if (Math.abs(frameCount - times.length) > 2) console.warn(`frames ${String(frameCount)} vs showinfo times ${String(times.length)}`);

// ---------------------------------------------------------------- sends

const sends = readFileSync(join(here, "logs", "devchecks.jsonl"), "utf8").split("\n").filter((line) => line.includes('"ev":"img"') || line.includes('"ev":"fb"')).map((line) => (JSON.parse(line) as { t: number }).t);

// ---------------------------------------------------------------- per phase

const median = (values: number[]) => { const sorted = [...values].sort((a, b) => a - b); return sorted.length === 0 ? NaN : (sorted[Math.floor((sorted.length - 1) / 2)] ?? NaN); };
const between = (a: number, b: number) => { const out: number[] = []; times.forEach((t, i) => { if (t >= a && t < b) out.push(i); }); return out; };

const rows: Record<string, unknown>[] = [];
for (const phase of phases) {
  const active = centres.map((c, i) => ({ ...c, i })).filter(({ id }) => (id.startsWith("d") ? Number(id.slice(1)) <= phase.slices : (Number(id.slice(1, id.indexOf("c"))) * 9 + Number(id.slice(id.indexOf("c") + 1))) < phase.n));
  const window = [phase.on + 1000, phase.off] as const;
  const seconds = (window[1] - window[0]) / 1000;
  const sent = sends.filter((t) => t >= window[0] && t < window[1]).length / seconds;
  const onFrames = between(window[0], window[1]);
  const offFrames = between(phase.off, phase.off + phase.offMs);
  const seen: number[] = [];
  const drains: number[] = [];
  for (const { i } of active) {
    const values = series[i] ?? [];
    const on = onFrames.map((f) => values[f] ?? 0);
    const lo = Math.min(...on), hi = Math.max(...on);
    const range = hi - lo;
    const threshold = Math.max(3, range * 0.04);
    let changes = 0;
    for (let k = 1; k < onFrames.length; k += 1) if (Math.abs((values[onFrames[k] ?? 0] ?? 0) - (values[onFrames[k - 1] ?? 0] ?? 0)) > threshold) changes += 1;
    seen.push(changes / seconds);
    const tail = offFrames.slice(-15).map((f) => values[f] ?? 0);
    const black = median(tail);
    let last = phase.off;
    for (const f of offFrames) if ((values[f] ?? 0) > black + Math.max(4, range * 0.12)) last = times[f] ?? last;
    drains.push(last - phase.off);
  }
  rows.push({
    phase: phase.name, n: phase.n, slices: phase.slices, fps: phase.fps ?? 16, cap: phase.cap ?? 33,
    sentPerS: Math.round(sent), seenPerControlPerS: Number(median(seen).toFixed(1)),
    drainMedianMs: Math.round(median(drains)), drainMaxMs: Math.round(Math.max(...drains)),
  });
}

console.table(rows);
writeFileSync(join(here, "evidence", `${run}-analysis.json`), JSON.stringify({ run, centres, rows }, null, 2));
const md = ["| phase | keys | slices | fps | cap | sent img/s | seen changes/s per control (median) | drain after stop, median / max |", "|---|---|---|---|---|---|---|---|",
  ...rows.map((r) => `| ${String(r.phase)} | ${String(r.n)} | ${String(r.slices)} | ${String(r.fps)} | ${String(r.cap)} | ${String(r.sentPerS)} | ${String(r.seenPerControlPerS)} | ${String(r.drainMedianMs)} / ${String(r.drainMaxMs)} ms |`)].join("\n");
writeFileSync(join(here, "evidence", `${run}-summary.md`), `${md}\n`);
console.log(md);
