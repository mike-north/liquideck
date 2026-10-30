/**
 * Minimal dependency-free RGBA PNG encoder.
 *
 * Exists so the probe can render pixel-exact test patterns (1-px lines, tick
 * marks) without pulling in a native image library. Only what the experiment
 * needs: an 8-bit RGBA canvas with a few drawing primitives and `toPng()`.
 */
import { crc32, deflateSync } from "node:zlib";

/** An RGBA colour, each channel 0..255. */
export type Rgba = readonly [r: number, g: number, b: number, a: number];

/** A tiny software canvas: `width × height` RGBA pixels, origin top-left. */
export class Canvas {
	readonly data: Uint8Array;

	constructor(
		readonly width: number,
		readonly height: number,
		fill: Rgba = [0, 0, 0, 255],
	) {
		this.data = new Uint8Array(width * height * 4);
		for (let i = 0; i < width * height; i++) this.data.set(fill, i * 4);
	}

	/** Sets one pixel; out-of-bounds writes are ignored so markers can hug edges safely. */
	set(x: number, y: number, c: Rgba): void {
		x = Math.round(x);
		y = Math.round(y);
		if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
		this.data.set(c, (y * this.width + x) * 4);
	}

	/** Fills an axis-aligned rectangle (clipped). */
	rect(x: number, y: number, w: number, h: number, c: Rgba): void {
		for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) this.set(xx, yy, c);
	}

	/** Draws a 1-px line using simple DDA; good enough for diagonals and crosshairs. */
	line(x0: number, y0: number, x1: number, y1: number, c: Rgba): void {
		const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
		for (let i = 0; i <= steps; i++) {
			const t = steps === 0 ? 0 : i / steps;
			this.set(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, c);
		}
	}

	/** Encodes the canvas as a PNG (8-bit RGBA, no filtering). */
	toPng(): Buffer {
		const stride = this.width * 4;
		const raw = Buffer.alloc((stride + 1) * this.height);
		for (let y = 0; y < this.height; y++) {
			raw[y * (stride + 1)] = 0; // filter type: none
			raw.set(this.data.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
		}
		const ihdr = Buffer.alloc(13);
		ihdr.writeUInt32BE(this.width, 0);
		ihdr.writeUInt32BE(this.height, 4);
		ihdr[8] = 8; // bit depth
		ihdr[9] = 6; // colour type RGBA
		ihdr[10] = 0;
		ihdr[11] = 0;
		ihdr[12] = 0;
		return Buffer.concat([
			Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
			chunk("IHDR", ihdr),
			chunk("IDAT", deflateSync(raw)),
			chunk("IEND", Buffer.alloc(0)),
		]);
	}

	/** The canvas as a `data:image/png;base64,…` URI, which is what layout `pixmap` items accept. */
	toDataUri(): string {
		return `data:image/png;base64,${this.toPng().toString("base64")}`;
	}
}

function chunk(type: string, data: Buffer): Buffer {
	const len = Buffer.alloc(4);
	len.writeUInt32BE(data.length, 0);
	const typeAndData = Buffer.concat([Buffer.from(type, "ascii"), data]);
	const crc = Buffer.alloc(4);
	crc.writeUInt32BE(crc32(typeAndData) >>> 0, 0);
	return Buffer.concat([len, typeAndData, crc]);
}
