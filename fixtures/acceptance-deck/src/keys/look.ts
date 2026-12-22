/**
 * The deck's look, shared by its keys and its style: the palette from the
 * ask, how a title is cut and a time is written, and how a light's colour
 * is drawn. These depend only on their inputs.
 */
import type { Color } from "@liquideck/core";

/** The palette from the ask ("Palette and type"). */
export const PALETTE = {
  white: "#ffffff",
  warmWhite: "#ffd9a0",
  red: "#ff453a",
  orange: "#ff9f0a",
  yellow: "#ffd60a",
  green: "#30d158",
  blue: "#0a84ff",
  indigo: "#5e5ce6",
  purple: "#bf5af2",
  grey: "#8e8e93",
  darkGrey: "#3a3a3c",
  evenGrey: "#636366",
  nightRed: "#a00000",
  claude: "#d97757",
} as const satisfies Readonly<Record<string, Color>>;

/** `4m`, or `1h` from 60 minutes, rounded down. */
export function waited(since: Date, now: Date): string {
  const minutes = Math.floor((now.getTime() - since.getTime()) / 60_000);
  return minutes >= 60 ? `${String(Math.floor(minutes / 60))}h` : `${String(minutes)}m`;
}

/** `18:42` for a span of milliseconds. */
export function mmss(ms: number): string {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

/** A white temperature drawn as its colour, the nearest of the ask's five. */
export function kelvinColor(kelvin: number): Color {
  const table: readonly (readonly [number, Color])[] = [[2700, "#ffb46b"], [4000, "#ffd6aa"], [5000, "#ffe4ce"], [5600, "#fff0e0"], [6500, "#ffffff"]];
  return table.reduce((best, entry) => (Math.abs(entry[0] - kelvin) < Math.abs(best[0] - kelvin) ? entry : best))[1];
}

/** A light's current colour: its hex, else its temperature, else white. */
export function lightColor(light: { readonly hex?: string | undefined; readonly kelvin?: number | undefined }): Color {
  if (light.hex !== undefined) return light.hex as Color;
  return light.kelvin === undefined ? "#ffffff" : kelvinColor(light.kelvin);
}

/** Cut a title to about ten characters a line, two lines, with `…`. */
export function cut(title: string, lines = 2, width = 10): string {
  const max = lines * width;
  return title.length <= max ? title : `${title.slice(0, max - 1)}…`;
}

/** `10:40`, 24-hour. */
export function clockText(now: Date): string {
  return `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
}

/** `Mon 2 Nov`. */
export function dateText(now: Date): string {
  const day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][now.getDay()] ?? "";
  const month = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][now.getMonth()] ?? "";
  return `${day} ${String(now.getDate())} ${month}`;
}

/** A hex colour's hue in degrees, for the Govee dial's colour mode. */
export function hueOf(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const span = max - Math.min(r, g, b);
  if (span === 0) return 0;
  const sector = max === r ? ((g - b) / span) % 6 : max === g ? (b - r) / span + 2 : (r - g) / span + 4;
  return Math.round((sector * 60 + 360) % 360);
}
