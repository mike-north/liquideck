/**
 * SPIKE: mock sinks for the volume and the brightness. Each records what it
 * was asked and says so on the console, in place of a real device.
 */

/** Every value a sink was asked to set, oldest first. */
export const asked: { volume: number[]; brightness: number[] } = { volume: [], brightness: [] };

export function setVolume(value: number): void {
  asked.volume.push(value);
  console.log(`[mock] volume -> ${String(value)}`);
}

export function setBrightness(value: number): void {
  asked.brightness.push(value);
  console.log(`[mock] brightness -> ${String(value)}`);
}
