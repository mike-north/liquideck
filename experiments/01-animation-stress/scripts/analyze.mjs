// Decodes the Gray-coded frame ID drawn on every key / strip slice from an OBS recording
// and builds a per-slot timeline, then reports per ratchet phase:
//   - delivered update rate (ID changes per second, as seen by a 30 fps camera)
//   - dropped frames (ID advanced by more than one between consecutive changes)
//   - hold lengths (camera frames a slot kept the same ID)
//   - cross-key spread (how many distinct IDs are visible across active keys at once)
//   - send-to-display latency RELATIVE to the recording's unknown clock offset: the
//     offset is constant for the whole recording, so differences between phases are
//     real even though the absolute number is not.
// Deterministic; nothing is judged by eye. Frame geometry mirrors src/frames.ts.
//
// Usage: node scripts/analyze.mjs <video.mov> <phases.tsv> <sends.jsonl> \
//          --grid x,y,w,h,cols,rows --lcd x0f,y0f,wf,hf [--strip x,y,w,h,slices] [--frames 24]
import { spawn, execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { basename } from "node:path";

const [video, phasesPath, sendsPath, ...rest] = process.argv.slice(2);
const opt = (k, d) => { const i = rest.indexOf(k); return i >= 0 ? rest[i + 1] : d; };
const N = Number(opt("--frames", 24));
const BLOCK_COLS = 3, BLOCK_ROWS = 2;
const LAYOUT = { bandH: 0.25, top: 0.3, bottom: 0.96, left: 0.04, right: 0.96, gap: 0.04 };
const gray = (i) => i ^ (i >> 1);
const grayDecode = (g) => { let b = 0; for (; g; g >>= 1) b ^= g; return b; };
function blockBox(w, h, r, c) {
  const gx = w * LAYOUT.gap, gy = h * LAYOUT.gap;
  const x0 = w * LAYOUT.left, x1 = w * LAYOUT.right, y0 = h * LAYOUT.top, y1 = h * LAYOUT.bottom;
  const bw = (x1 - x0 - gx * (BLOCK_COLS - 1)) / BLOCK_COLS;
  const bh = (y1 - y0 - gy * (BLOCK_ROWS - 1)) / BLOCK_ROWS;
  return { x: x0 + c * (bw + gx), y: y0 + r * (bh + gy), bw, bh };
}

// --- video ------------------------------------------------------------------------
const probe = JSON.parse(execFileSync("ffprobe", ["-v", "quiet", "-print_format", "json", "-show_streams", video], { encoding: "utf8" }));
const vs = probe.streams.find((s) => s.codec_type === "video");
const [fn, fd] = vs.r_frame_rate.split("/").map(Number);
const FPS = fn / fd, W = vs.width, H = vs.height;
const m = basename(video).match(/(\d{4})-(\d{2})-(\d{2}) (\d{2})-(\d{2})-(\d{2})/);
const videoStart = new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime();

// --- phases + sends ---------------------------------------------------------------
const phases = [];
for (const line of readFileSync(phasesPath, "utf8").trim().split("\n")) {
  const [t, kind, scope, fps, load] = line.split("\t");
  if (kind === "start") phases.push({ scope, fps: +fps, load, start: +t, run: ["none", "load"].includes(load) ? `${scope}-${fps}-${load}` : load });
  else if (kind === "end") phases[phases.length - 1].end = +t;
}
const sends = readFileSync(sendsPath, "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((e) => e.ev === "frame");
const sendsByRun = new Map();
for (const s of sends) { if (!sendsByRun.has(s.run)) sendsByRun.set(s.run, []); sendsByRun.get(s.run).push(s); }

// --- slots: keys and strip slices, each with 6 block sample boxes --------------------
const [gx, gy, gw, gh, COLS, ROWS] = opt("--grid").split(",").map(Number);
const [lx, ly, lw, lh] = opt("--lcd", "0.10,0.10,0.66,0.72").split(",").map(Number);
const slots = [];
function addSlot(kind, idx, r, c, X, Y, Wd, Ht) {
  const blocks = [];
  for (let br = 0; br < BLOCK_ROWS; br++) for (let bc = 0; bc < BLOCK_COLS; bc++) {
    const b = blockBox(Wd, Ht, br, bc);
    // sample the central 40% of each block, so a few px of misalignment do not matter
    blocks.push({ x0: Math.round(X + b.x + b.bw * 0.3), x1: Math.round(X + b.x + b.bw * 0.7), y0: Math.round(Y + b.y + b.bh * 0.3), y1: Math.round(Y + b.y + b.bh * 0.7) });
  }
  slots.push({ kind, idx, r, c, blocks });
}
// Perspective: the camera is not perfectly square-on, so each key's LCD box is interpolated
// between the measured LCD boxes of key (0,0) (--lcd-tl x,y,w,h) and key (ROWS-1,COLS-1)
// (--lcd-br x,y,w,h). Falls back to a uniform inset of the grid when those are not given.
const tl = opt("--lcd-tl", null)?.split(",").map(Number);
const br = opt("--lcd-br", null)?.split(",").map(Number);
for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
  if (tl && br) {
    const u = c / (COLS - 1), v = r / (ROWS - 1);
    const w = tl[2] + (br[2] - tl[2]) * (u + v) / 2, h = tl[3] + (br[3] - tl[3]) * (u + v) / 2;
    addSlot("key", r * COLS + c, r, c, tl[0] + (br[0] - tl[0]) * u, tl[1] + (br[1] - tl[1]) * v, w, h);
  } else {
    const pw = gw / COLS, ph = gh / ROWS;
    addSlot("key", r * COLS + c, r, c, gx + c * pw + pw * lx, gy + r * ph + ph * ly, pw * lw, ph * lh);
  }
}
const sArg = opt("--strip", null);
let SL = 0;
if (sArg) {
  const [sx, sy, sw, sh, n] = sArg.split(",").map(Number); SL = n;
  for (let i = 0; i < n; i++) addSlot("strip", i, -1, i, sx + (i * sw) / n, sy, sw / n, sh * 0.95);
}

// --- pump frames, record per-slot block intensities --------------------------------
const ff = spawn("ffmpeg", ["-v", "error", "-i", video, "-f", "rawvideo", "-pix_fmt", "gray", "-"]);
const frameBytes = W * H;
let buf = Buffer.alloc(0), frameIdx = 0;
const frames = []; // { t, blocks: Float32Array(slots*6) }
function boxMean(f, b) { let s = 0, n = 0; for (let y = b.y0; y < b.y1; y++) { const row = y * W; for (let x = b.x0; x < b.x1; x++) { s += f[row + x]; n++; } } return s / n; }
ff.stdout.on("data", (chunk) => {
  buf = Buffer.concat([buf, chunk]);
  while (buf.length >= frameBytes) {
    const f = buf.subarray(0, frameBytes);
    const arr = new Float32Array(slots.length * 6);
    slots.forEach((s, si) => s.blocks.forEach((b, bi) => { arr[si * 6 + bi] = boxMean(f, b); }));
    frames.push({ t: videoStart + (frameIdx / FPS) * 1000, blocks: arr });
    frameIdx++;
    buf = buf.subarray(frameBytes);
  }
});
ff.stderr.on("data", (d) => process.stderr.write(d));
await new Promise((res) => ff.on("close", res));

// --- decode per phase ---------------------------------------------------------------
const stat = (a) => { if (!a.length) return null; a = [...a].sort((x, y) => x - y); const r = { n: a.length, min: a[0], p50: a[a.length >> 1], p95: a[Math.floor(a.length * 0.95)], max: a[a.length - 1] }; for (const k in r) r[k] = +(+r[k]).toFixed(2); return r; };
let latencyGuess = null;
const report = { video: basename(video), cameraFps: FPS, videoStartLocalSecond: new Date(videoStart).toISOString(), grid: opt("--grid"), lcd: opt("--lcd"), lcdTl: opt("--lcd-tl", null), lcdBr: opt("--lcd-br", null), strip: sArg, frameCount: N, phases: [] };

const ordered = [...phases].sort((a, b) => (a.run === "one-30-none" ? -1 : 0) - (b.run === "one-30-none" ? -1 : 0));
for (const p of ordered) {
  const win = frames.filter((f) => f.t >= p.start + 800 && f.t <= p.end - 200);
  if (!win.length) { report.phases.push({ run: p.run, note: "no camera frames in window" }); continue; }
  const active = slots.filter((s) => (s.kind === "key" && (p.scope === "all" || p.scope === "keys" || (p.scope === "row" && s.r === 0) || (p.scope === "one" && s.r === 0 && s.c === 0))) || (s.kind === "strip" && p.scope === "all"));
  const perSlot = [];
  for (const s of active) {
    const si = slots.indexOf(s);
    // per-slot threshold: midpoint between the darkest and brightest block sample in this phase
    let lo = Infinity, hi = -Infinity;
    for (const f of win) for (let b = 0; b < 6; b++) { const v = f.blocks[si * 6 + b]; if (v < lo) lo = v; if (v > hi) hi = v; }
    const th = (lo + hi) / 2;
    const ids = win.map((f) => { let g = 0; for (let b = 0; b < 6; b++) g = (g << 1) | (f.blocks[si * 6 + b] > th ? 1 : 0); const id = grayDecode(g); return id < N ? id : -1; });
    const valid = ids.filter((i) => i >= 0).length / ids.length;
    // change events
    const changes = []; const holds = []; let run = 1; let drops = 0; let backwards = 0;
    for (let k = 1; k < ids.length; k++) {
      if (ids[k] === ids[k - 1] || ids[k] < 0) { run++; continue; }
      if (ids[k - 1] >= 0) { const d = (ids[k] - ids[k - 1] + N) % N; if (d > 1 && d < N / 2) drops += d - 1; if (d >= N / 2) backwards++; }
      changes.push({ t: win[k].t, id: ids[k] }); holds.push(run); run = 1;
    }
    const dur = (win[win.length - 1].t - win[0].t) / 1000;
    perSlot.push({ slot: s, ids, valid, changes, holds, drops, backwards, rate: changes.length / dur, contrast: hi - lo });
    if (opt("--dump", null) === p.run && (s.idx === 0)) console.error(`DUMP ${p.run} ${s.kind}${s.idx} th=${th.toFixed(0)} lo=${lo.toFixed(0)} hi=${hi.toFixed(0)}\n` + ids.map((i) => (i < 0 ? "." : i.toString(36))).join(""));
  }
  // cross-key spread: distinct ids among active keys per camera frame
  const keySlots = perSlot.filter((x) => x.slot.kind === "key");
  const spread = win.map((_, k) => new Set(keySlots.map((x) => x.ids[k]).filter((i) => i >= 0)).size);
  // Latency relative to a reference phase. The recording start is only known to the
  // second, so absolute send-to-display latency is unidentifiable from this recording;
  // the matcher picks, for every ID change seen on key (0,0), the send of that ID whose
  // (camera time - send time) is closest to a global guess g taken from the first phase
  // with a short lap period. Reported numbers are (camera - send) - g: the reference
  // phase sits at ~0 and other phases show their difference from it.
  const key00 = perSlot.find((x) => x.slot.kind === "key" && x.slot.idx === 0);
  const runSends = sendsByRun.get(p.run) ?? [];
  let latencies = [];
  if (key00 && runSends.length) {
    const deltas = [];
    for (const ch of key00.changes) {
      const cands = runSends.filter((s) => s.i === ch.id);
      if (!cands.length) continue;
      if (latencyGuess === null) { const c = cands.filter((s) => s.t <= ch.t + 60); if (c.length) deltas.push(ch.t - c[c.length - 1].t); }
      else { let best = null; for (const s of cands) { const d = ch.t - s.t; if (best === null || Math.abs(d - latencyGuess) < Math.abs(best - latencyGuess)) best = d; } deltas.push(best); }
    }
    if (latencyGuess === null && deltas.length) { const srt = [...deltas].sort((a, b) => a - b); latencyGuess = srt[srt.length >> 1]; report.latencyReferencePhase = p.run; }
    latencies = deltas.map((d) => d - latencyGuess);
  }
  const sendDt = runSends.slice(1).map((s) => s.dtSinceLast);
  // Drain: after the plugin stopped (p.end), when did key (0,0) last show a frame-ID change?
  // The "none" control restores the manifest icon, which decodes as invalid, so the backlog is
  // fully drained once the ID stream ends. Reported as seconds after p.end (camera-resolution).
  let drainSeconds = null;
  if (key00) {
    const si = slots.indexOf(key00.slot);
    let lo = Infinity, hi = -Infinity;
    for (const f of win) for (let b = 0; b < 6; b++) { const v = f.blocks[si * 6 + b]; if (v < lo) lo = v; if (v > hi) hi = v; }
    const th = (lo + hi) / 2;
    const next = phases.filter((q) => q.start > p.end).sort((a, b) => a.start - b.start)[0];
    const postEnd = next ? next.start : p.end + 60000;
    const post = frames.filter((f) => f.t >= p.end && f.t < postEnd);
    if (opt("--dump", null) === p.run) console.error(`POST ${p.run} (${((postEnd - p.end) / 1000).toFixed(1)}s gap)\n` + post.map((f) => { let g = 0; for (let b = 0; b < 6; b++) g = (g << 1) | (f.blocks[si * 6 + b] > th ? 1 : 0); const id = grayDecode(g); return id < N ? id.toString(36) : "."; }).join(""));
    // Stop at the first half-second of continuous invalid decodes (the manifest icon):
    // isolated valid decodes after that are camera noise, not queued frames.
    let lastChange = p.end, prevId = -2, invalidRun = 0;
    for (const f of post) { let g = 0; for (let b = 0; b < 6; b++) g = (g << 1) | (f.blocks[si * 6 + b] > th ? 1 : 0); const id = grayDecode(g) < N ? grayDecode(g) : -1; if (id < 0) { if (++invalidRun >= 15) break; continue; } invalidRun = 0; if (id !== prevId) lastChange = f.t; prevId = id; }
    drainSeconds = +((lastChange - p.end) / 1000).toFixed(2);
    if (lastChange > postEnd - 1500) drainSeconds = `>${((postEnd - p.end) / 1000).toFixed(1)} (still draining when the next phase began)`;
  }
  report.phases.push({
    run: p.run, scope: p.scope, targetFps: p.fps, load: p.load, seconds: +((win[win.length - 1].t - win[0].t) / 1000).toFixed(2), cameraFrames: win.length,
    activeSlots: active.length,
    decodeValidFraction: +(perSlot.reduce((a, x) => a + x.valid, 0) / perSlot.length).toFixed(3),
    blockContrast: stat(perSlot.map((x) => x.contrast)),
    deliveredRatePerSlot: stat(perSlot.map((x) => x.rate)),
    deliveredRateKeys: stat(keySlots.map((x) => x.rate)),
    deliveredRateStrip: p.scope === "all" ? stat(perSlot.filter((x) => x.slot.kind === "strip").map((x) => x.rate)) : undefined,
    droppedIdsPerSlot: stat(perSlot.map((x) => x.drops)),
    backwardsPerSlot: stat(perSlot.map((x) => x.backwards)),
    holdCameraFrames: stat(perSlot.flatMap((x) => x.holds)),
    expectedHoldFrames: +(FPS / p.fps).toFixed(2),
    distinctIdsAcrossKeys: stat(spread),
    pluginTickMs: stat(sendDt),
    pluginSendResolveMs: stat(runSends.map((s) => s.resolvedMs)),
    key00RelativeLatencyMs: stat(latencies),
    drainSecondsAfterStop: drainSeconds,
    perSlotValidMin: +Math.min(...perSlot.map((x) => x.valid)).toFixed(3),
    perKeyRates: keySlots.map((x) => +x.rate.toFixed(1)),
  });
}
report.phases.sort((a, b) => phases.findIndex((p) => p.run === a.run) - phases.findIndex((p) => p.run === b.run));
console.log(JSON.stringify(report, null, 2));
