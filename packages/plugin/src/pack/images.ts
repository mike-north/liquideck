/**
 * The images the plugin manifest points at, generated rather than committed.
 *
 * The Stream Deck app needs a PNG for the plugin icon and accepts SVG for
 * the action and category icons. Generating them at pack time keeps the
 * package free of binary files and keeps one source of truth for the look.
 * The PNG encoder here does the minimum the format needs: one 8-bit RGBA
 * image, one IDAT chunk, no filtering.
 *
 * @see https://www.w3.org/TR/png/
 */

import { crc32, deflateSync } from "node:zlib";

/** A 32-bit big-endian integer as four bytes. */
function uint32(value: number): Uint8Array {
  return new Uint8Array([(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff]);
}

/** One PNG chunk: length, type, data, CRC over type and data. */
function chunk(type: string, data: Uint8Array): Uint8Array {
  const typeBytes = new TextEncoder().encode(type);
  const body = new Uint8Array(typeBytes.length + data.length);
  body.set(typeBytes);
  body.set(data, typeBytes.length);
  const out = new Uint8Array(4 + body.length + 4);
  out.set(uint32(data.length));
  out.set(body, 4);
  out.set(uint32(crc32(body)), 4 + body.length);
  return out;
}

/** A colour as red, green, blue and alpha, each 0 to 255. */
export type Rgba = readonly [number, number, number, number];

/**
 * Encode a square RGBA image as a PNG.
 *
 * @param size - The width and height, in pixels.
 * @param pixel - The colour at each position.
 * @returns The PNG file's bytes.
 */
export function encodePng(size: number, pixel: (x: number, y: number) => Rgba): Uint8Array {
  const raw = new Uint8Array(size * (1 + size * 4));
  for (let y = 0; y < size; y += 1) {
    const row = y * (1 + size * 4);
    raw[row] = 0;
    for (let x = 0; x < size; x += 1) {
      raw.set(pixel(x, y), row + 1 + x * 4);
    }
  }
  const header = new Uint8Array(13);
  header.set(uint32(size), 0);
  header.set(uint32(size), 4);
  header.set([8, 6, 0, 0, 0], 8);
  const signature = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const chunks = [signature, chunk("IHDR", header), chunk("IDAT", new Uint8Array(deflateSync(raw))), chunk("IEND", new Uint8Array())];
  const out = new Uint8Array(chunks.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of chunks) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** The dark grey of the plugin's icon background. */
const ICON_BACKGROUND: Rgba = [28, 28, 30, 255];

/** The accent of the plugin's icon: a lighter square inside the dark one. */
const ICON_ACCENT: Rgba = [242, 242, 247, 255];

/**
 * The plugin icon as a PNG: a dark square with a smaller light square inside.
 *
 * @param size - The width and height, in pixels; the app wants 288 and 576.
 * @returns The PNG file's bytes.
 */
export function pluginIconPng(size: number): Uint8Array {
  const inset = Math.round(size * 0.3);
  return encodePng(size, (x, y) =>
    x >= inset && x < size - inset && y >= inset && y < size - inset ? ICON_ACCENT : ICON_BACKGROUND,
  );
}

/**
 * The action and category icon as SVG: the same mark as the plugin icon.
 *
 * Also the key action's default image, so a key the profile placed shows
 * this until the plugin draws on it.
 */
export const KEY_ICON_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144" viewBox="0 0 144 144">' +
  '<rect width="144" height="144" fill="#1c1c1e"/>' +
  '<rect x="43" y="43" width="58" height="58" fill="#f2f2f7"/>' +
  "</svg>";
