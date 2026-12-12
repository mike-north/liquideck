/**
 * Per-control drains and frame-to-frame desync across neighbours, from one
 * analyzed ramp recording (re-decodes the video; same geometry as analyze.ts).
 *
 * Usage: node desync.ts <run>
 *
 * Desync: during each phase's on-window, every control's brightness is
 * normalised to its own 0..1 range; per camera frame the spread (max - min)
 * across the six strip slices, and across the nine keys of row 0, is taken.
 * In-phase painting gives a spread near 0; a fade painted out of step shows
 * as a spread of up to 1 between neighbours (the strobing observed on the device).
 */
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
const run = process.argv[2]!;
const W = 828, H = 506;
const { centres } = JSON.parse(readFileSync(`evidence/${run}-analysis.json`, "utf8")) as { centres: { id: string; x: number; y: number }[] };
const { phases } = JSON.parse(readFileSync(`evidence/${run}-phases.json`, "utf8")) as { phases: { name: string; n: number; slices: number; on: number; off: number; offMs: number }[] };
const times = readFileSync(`evidence/video/${run}.frames.log`, "utf8").split("\n").filter((l) => l.includes("Parsed_showinfo") && l.includes("pts_time:")).map((l) => Number(/pts_time:\s*([\d.]+)/.exec(l)?.[1]) * 1000);
const series: number[][] = centres.map(() => []);
await new Promise<void>((resolve) => {
  const ff = spawn("ffmpeg", ["-hide_banner", "-loglevel", "error", "-i", `evidence/video/${run}.mkv`, "-vf", "format=gray", "-fps_mode", "passthrough", "-f", "rawvideo", "-pix_fmt", "gray", "-"]);
  let buf = Buffer.alloc(0);
  ff.stdout.on("data", (c: Buffer) => { buf = Buffer.concat([buf, c]); while (buf.length >= W * H) { const f = buf.subarray(0, W * H); buf = buf.subarray(W * H); centres.forEach(({ x, y }, i) => { let s = 0; for (let dy = -6; dy <= 6; dy++) for (let dx = -6; dx <= 6; dx++) s += f[(y + dy) * W + x + dx]!; series[i]!.push(s / 169); }); } });
  ff.on("close", () => resolve());
});
const idx = (id: string) => centres.findIndex((c) => c.id === id);
const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s[Math.floor((s.length - 1) / 2)] ?? NaN; };
const p90 = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s[Math.floor((s.length - 1) * 0.9)] ?? NaN; };
for (const p of phases) {
  const on = times.map((t, i) => [t, i] as const).filter(([t]) => t >= p.on + 1000 && t < p.off).map(([, i]) => i);
  const off = times.map((t, i) => [t, i] as const).filter(([t]) => t >= p.off && t < p.off + p.offMs).map(([, i]) => i);
  const norm = (i: number) => { const v = on.map((f) => series[i]![f]!); const lo = Math.min(...v), hi = Math.max(...v); return (f: number) => (series[i]![f]! - lo) / Math.max(1, hi - lo); };
  const spread = (ids: string[]) => { const ns = ids.map((id) => norm(idx(id))); return on.map((f) => { const v = ns.map((n) => n(f)); return Math.max(...v) - Math.min(...v); }); };
  const slicesActive = Array.from({ length: p.slices }, (_, d) => `d${String(d + 1)}`);
  const row0 = Array.from({ length: Math.min(9, p.n) }, (_, c) => `r0c${String(c)}`);
  const drainOf = (id: string) => { const i = idx(id); const v = on.map((f) => series[i]![f]!); const range = Math.max(...v) - Math.min(...v); const tail = off.slice(-15).map((f) => series[i]![f]!); const black = median(tail); let last = p.off; for (const f of off) if (series[i]![f]! > black + Math.max(4, range * 0.12)) last = times[f]!; return last - p.off; };
  const keyIds = centres.filter((c) => c.id.startsWith("r")).map((c) => c.id).filter((id) => { const r = Number(id.slice(1, id.indexOf("c"))), c = Number(id.slice(id.indexOf("c") + 1)); return r * 9 + c < p.n; });
  const keyDrains = keyIds.map(drainOf), sliceDrains = slicesActive.map(drainOf);
  const slowest = [...keyIds, ...slicesActive].map((id) => [id, Math.round(drainOf(id))] as const).sort((a, b) => b[1] - a[1]).slice(0, 4);
  console.log(`${p.name.padEnd(16)} keys drain med ${String(Math.round(median(keyDrains))).padStart(5)} max ${String(Math.round(Math.max(...keyDrains, 0))).padStart(5)} | slices drain med ${String(Math.round(median(sliceDrains) || 0)).padStart(5)} max ${String(Math.round(Math.max(...sliceDrains, 0))).padStart(5)} | spread slices med ${slicesActive.length > 1 ? median(spread(slicesActive)).toFixed(2) : " -  "} p90 ${slicesActive.length > 1 ? p90(spread(slicesActive)).toFixed(2) : " -  "} | spread row0 med ${row0.length > 1 ? median(spread(row0)).toFixed(2) : " - "} p90 ${row0.length > 1 ? p90(spread(row0)).toFixed(2) : " - "} | slowest ${slowest.map(([id, d]) => `${id}:${String(d)}`).join(" ")}`);
}
