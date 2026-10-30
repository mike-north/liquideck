/**
 * Minimal dependency-free PNG encoder (8-bit RGB, no filtering) so the plugin can
 * push real raster frames without a native image library. Cost of encoding is
 * paid once per frame set at startup, never on the animation tick.
 */
import { deflateSync } from "node:zlib";

const CRC_TABLE = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const typeAndData = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typeAndData));
  return Buffer.concat([len, typeAndData, crc]);
}

/** A mutable RGB canvas; `rgb` is row-major, 3 bytes per pixel. */
export class Canvas {
  readonly rgb: Uint8Array;
  constructor(readonly width: number, readonly height: number) {
    this.rgb = new Uint8Array(width * height * 3);
  }
  fill(r: number, g: number, b: number): void {
    for (let i = 0; i < this.rgb.length; i += 3) {
      this.rgb[i] = r; this.rgb[i + 1] = g; this.rgb[i + 2] = b;
    }
  }
  rect(x0: number, y0: number, w: number, h: number, r: number, g: number, b: number): void {
    for (let y = Math.max(0, y0); y < Math.min(this.height, y0 + h); y++)
      for (let x = Math.max(0, x0); x < Math.min(this.width, x0 + w); x++) {
        const i = (y * this.width + x) * 3;
        this.rgb[i] = r; this.rgb[i + 1] = g; this.rgb[i + 2] = b;
      }
  }
  circle(cx: number, cy: number, rad: number, r: number, g: number, b: number): void {
    const r2 = rad * rad;
    for (let y = Math.max(0, Math.floor(cy - rad)); y <= Math.min(this.height - 1, Math.ceil(cy + rad)); y++)
      for (let x = Math.max(0, Math.floor(cx - rad)); x <= Math.min(this.width - 1, Math.ceil(cx + rad)); x++) {
        const dx = x - cx, dy = y - cy;
        if (dx * dx + dy * dy <= r2) {
          const i = (y * this.width + x) * 3;
          this.rgb[i] = r; this.rgb[i + 1] = g; this.rgb[i + 2] = b;
        }
      }
  }
  /** Encodes to a `data:image/png;base64,...` URI, the form `setImage` accepts. */
  toDataUri(): string {
    const stride = this.width * 3;
    const raw = Buffer.alloc((stride + 1) * this.height);
    for (let y = 0; y < this.height; y++) {
      raw[y * (stride + 1)] = 0; // filter type: none
      raw.set(this.rgb.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
    }
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(this.width, 0);
    ihdr.writeUInt32BE(this.height, 4);
    ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
    const png = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk("IHDR", ihdr),
      chunk("IDAT", deflateSync(raw, { level: 6 })),
      chunk("IEND", new Uint8Array(0)),
    ]);
    return `data:image/png;base64,${png.toString("base64")}`;
  }
}
