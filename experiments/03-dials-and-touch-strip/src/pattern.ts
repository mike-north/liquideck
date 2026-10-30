/**
 * Test patterns for judging touch-strip slice coverage and sharpness on camera.
 *
 * Every pattern has: a 1-px white border on the outermost pixels (does the
 * image reach the slice edge?), coloured corner markers (orientation: red TL,
 * green TR, blue BL, magenta BR), a yellow centre crosshair, tick marks along
 * the top and left edges, and a 1-px checkerboard patch (sharpness / moiré).
 */
import { Canvas, type Rgba } from "./png.js";

const WHITE: Rgba = [255, 255, 255, 255];
const BG: Rgba = [24, 24, 32, 255];
const YELLOW: Rgba = [255, 220, 0, 255];
const RED: Rgba = [255, 40, 40, 255];
const GREEN: Rgba = [40, 255, 40, 255];
const BLUE: Rgba = [60, 120, 255, 255];
const MAGENTA: Rgba = [255, 60, 255, 255];
const GREY: Rgba = [140, 140, 140, 255];

/**
 * Renders the pattern at the given pixel size. `tickEvery` is the spacing of
 * the small ruler ticks; a long tick is drawn every fifth tick so a viewer can
 * count distance from the edge in the camera feed.
 */
export function renderPattern(width: number, height: number, tickEvery: number): Canvas {
	const c = new Canvas(width, height, BG);
	const cx = Math.floor(width / 2);
	const cy = Math.floor(height / 2);

	// Diagonals (dim) so stretching / aspect distortion is visible.
	c.line(0, 0, width - 1, height - 1, GREY);
	c.line(width - 1, 0, 0, height - 1, GREY);

	// Centre crosshair with a small open square in the middle.
	c.line(0, cy, width - 1, cy, YELLOW);
	c.line(cx, 0, cx, height - 1, YELLOW);
	const s = Math.max(4, Math.round(width / 25));
	c.rect(cx - s, cy - s, 2 * s + 1, 1, YELLOW);
	c.rect(cx - s, cy + s, 2 * s + 1, 1, YELLOW);
	c.rect(cx - s, cy - s, 1, 2 * s + 1, YELLOW);
	c.rect(cx + s, cy - s, 1, 2 * s + 1, YELLOW);

	// Ruler ticks on the top and left edges.
	for (let x = 0, i = 0; x < width; x += tickEvery, i++) {
		const len = i % 5 === 0 ? 10 : 4;
		c.rect(x, 0, 1, len, WHITE);
	}
	for (let y = 0, i = 0; y < height; y += tickEvery, i++) {
		const len = i % 5 === 0 ? 10 : 4;
		c.rect(0, y, len, 1, WHITE);
	}

	// Corner markers: solid L shapes, 3 px thick, each a different colour.
	const m = Math.max(8, Math.round(width / 12));
	corner(c, 0, 0, +1, +1, m, RED);
	corner(c, width - 1, 0, -1, +1, m, GREEN);
	corner(c, 0, height - 1, +1, -1, m, BLUE);
	corner(c, width - 1, height - 1, -1, -1, m, MAGENTA);

	// 1-px checkerboard patch in the lower-right quadrant: blurs to grey if the
	// panel (or the app's scaler) cannot resolve single pixels at this size.
	const pw = Math.round(width / 8);
	const px0 = cx + Math.round(width / 10);
	const py0 = cy + Math.round(height / 10);
	for (let y = 0; y < pw / 2; y++) for (let x = 0; x < pw; x++) c.set(px0 + x, py0 + y, (x + y) % 2 ? WHITE : BG);

	// Outermost 1-px border drawn last so nothing covers it.
	c.rect(0, 0, width, 1, WHITE);
	c.rect(0, height - 1, width, 1, WHITE);
	c.rect(0, 0, 1, height, WHITE);
	c.rect(width - 1, 0, 1, height, WHITE);
	return c;
}

function corner(c: Canvas, x: number, y: number, dx: number, dy: number, len: number, col: Rgba): void {
	for (let t = 0; t < 3; t++) {
		for (let i = 0; i < len; i++) {
			c.set(x + dx * i, y + dy * t, col);
			c.set(x + dx * t, y + dy * i, col);
		}
	}
}

/** The same pattern as an SVG string, to test whether `pixmap` accepts inline SVG. */
export function renderPatternSvg(width: number, height: number): string {
	const cx = width / 2;
	const cy = height / 2;
	return (
		`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
		`<rect width="${width}" height="${height}" fill="#181820"/>` +
		`<line x1="0" y1="0" x2="${width}" y2="${height}" stroke="#8c8c8c" stroke-width="1"/>` +
		`<line x1="${width}" y1="0" x2="0" y2="${height}" stroke="#8c8c8c" stroke-width="1"/>` +
		`<line x1="0" y1="${cy}" x2="${width}" y2="${cy}" stroke="#ffdc00" stroke-width="1"/>` +
		`<line x1="${cx}" y1="0" x2="${cx}" y2="${height}" stroke="#ffdc00" stroke-width="1"/>` +
		`<rect x="1" y="1" width="16" height="16" fill="#ff2828"/>` +
		`<rect x="${width - 17}" y="1" width="16" height="16" fill="#28ff28"/>` +
		`<rect x="1" y="${height - 17}" width="16" height="16" fill="#3c78ff"/>` +
		`<rect x="${width - 17}" y="${height - 17}" width="16" height="16" fill="#ff3cff"/>` +
		`<text x="${cx}" y="${cy - 8}" fill="white" font-size="14" font-family="sans-serif" text-anchor="middle">SVG ${width}x${height}</text>` +
		`<rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" fill="none" stroke="white" stroke-width="1"/>` +
		`</svg>`
	);
}
