/**
 * Pre-rendered animation frame sets. A "bounce" loop: a ball rises and falls along
 * a sine curve while its hue rotates, so a dropped or held frame is visible as a
 * stutter rather than hidden by symmetry. Every frame also carries a frame-ID bar
 * (binary blocks along the bottom edge) for Step 2 decoding if we ever need it.
 */
import { Canvas } from "./png.js";

export type FrameSet = {
  /** One data URI per frame, in playback order. */
  readonly uris: readonly string[];
  readonly width: number;
  readonly height: number;
  /** Bytes per frame (average), to reason about pipe cost. */
  readonly avgBytes: number;
};

function hsv(h: number): [number, number, number] {
  const i = Math.floor(h * 6), f = h * 6 - i;
  const q = 1 - f, t = f;
  const [r, g, b] = [[1, t, 0], [q, 1, 0], [0, 1, t], [0, q, 1], [t, 0, 1], [1, 0, q]][i % 6];
  return [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)];
}

/**
 * Camera-readable frame ID. The frame index is Gray-coded (adjacent frames differ in
 * exactly one bit) and drawn as a 2-row x 3-column grid of large solid blocks filling
 * the lower ~65% of the canvas; the top band keeps a small bouncing ball so the loop
 * still reads as motion to a human. Large blocks survive the camera's moiré, and the
 * bezel of the + XL hides the bottom few pixels of each key, so nothing important sits
 * at the very edge. Block geometry is mirrored in scripts/analyze.mjs.
 */
export const BLOCK_COLS = 3;
export const BLOCK_ROWS = 2;
/** Fractions of canvas size: ball band height, block grid top/bottom/left/right margins, gap. */
export const LAYOUT = { bandH: 0.25, top: 0.3, bottom: 0.96, left: 0.04, right: 0.96, gap: 0.04 };

export function grayCode(i: number): number { return i ^ (i >> 1); }

/** Pixel box of block (r, c) for a canvas of w x h. Exported so the decoder uses the same math. */
export function blockBox(w: number, h: number, r: number, c: number): { x: number; y: number; bw: number; bh: number } {
  const gx = w * LAYOUT.gap, gy = h * LAYOUT.gap;
  const x0 = w * LAYOUT.left, x1 = w * LAYOUT.right, y0 = h * LAYOUT.top, y1 = h * LAYOUT.bottom;
  const bw = (x1 - x0 - gx * (BLOCK_COLS - 1)) / BLOCK_COLS;
  const bh = (y1 - y0 - gy * (BLOCK_ROWS - 1)) / BLOCK_ROWS;
  return { x: x0 + c * (bw + gx), y: y0 + r * (bh + gy), bw, bh };
}

function drawFrameId(c: Canvas, id: number): void {
  const g = grayCode(id);
  for (let r = 0; r < BLOCK_ROWS; r++)
    for (let col = 0; col < BLOCK_COLS; col++) {
      const bit = (BLOCK_ROWS * BLOCK_COLS - 1) - (r * BLOCK_COLS + col);
      const on = (g >> bit) & 1;
      const b = blockBox(c.width, c.height, r, col);
      c.rect(Math.round(b.x), Math.round(b.y), Math.round(b.bw), Math.round(b.bh), on ? 255 : 0, on ? 255 : 0, on ? 255 : 0);
    }
}

/**
 * Background with a diagonal gradient plus deterministic per-pixel noise so each PNG
 * compresses to a realistic size (tens of KB, like a photo or icon) instead of the
 * few hundred bytes a flat fill would cost. The noise is seeded per frame so no two
 * frames are byte-identical.
 */
function texturedBackground(c: Canvas, seed: number): void {
  let s = (seed * 2654435761 + 12345) >>> 0;
  const rnd = (): number => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  for (let y = 0; y < c.height; y++)
    for (let x = 0; x < c.width; x++) {
      const i = (y * c.width + x) * 3;
      const g = (x + y) / (c.width + c.height);
      const n = (rnd() - 0.5) * 48;
      c.rgb[i] = Math.max(0, Math.min(255, 16 + g * 40 + n));
      c.rgb[i + 1] = Math.max(0, Math.min(255, 18 + g * 30 + n));
      c.rgb[i + 2] = Math.max(0, Math.min(255, 40 + g * 90 + n));
    }
}

export function renderPngFrames(width: number, height: number, count: number, texture = true): FrameSet {
  const uris: string[] = [];
  let bytes = 0;
  for (let i = 0; i < count; i++) {
    const c = new Canvas(width, height);
    if (texture) texturedBackground(c, i); else c.fill(16, 18, 40);
    const phase = i / count;
    const band = height * LAYOUT.bandH;
    const rad = band * 0.35;
    const cx = width * 0.5 + Math.sin(phase * Math.PI * 2) * (width * 0.5 - rad - 2);
    const [r, g, b] = hsv(phase);
    c.circle(cx, band * 0.5, rad, r, g, b);
    drawFrameId(c, i);
    const uri = c.toDataUri();
    bytes += uri.length;
    uris.push(uri);
  }
  return { uris, width, height, avgBytes: Math.round(bytes / count) };
}

/** Same animation as an SVG string per frame, to compare app-side rasterization cost. */
export function renderSvgFrames(width: number, height: number, count: number, _texture = true): FrameSet {
  const uris: string[] = [];
  let bytes = 0;
  for (let i = 0; i < count; i++) {
    const phase = i / count;
    const rad = Math.min(width, height) * 0.18;
    const cy = height * 0.5 + Math.sin(phase * Math.PI * 2) * (height * 0.5 - rad - 2);
    const [r, g, b] = hsv(phase);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="${width}" height="${height}" fill="#101228"/><circle cx="${width / 2}" cy="${cy.toFixed(1)}" r="${rad.toFixed(1)}" fill="rgb(${r},${g},${b})"/></svg>`;
    bytes += svg.length;
    uris.push(svg);
  }
  return { uris, width, height, avgBytes: Math.round(bytes / count) };
}

/** A solid frame, used for the camera orientation check (one bright key, rest dark). */
export function solidFrame(width: number, height: number, r: number, g: number, b: number): string {
  const c = new Canvas(width, height);
  c.fill(r, g, b);
  return c.toDataUri();
}
