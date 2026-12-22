/**
 * Govee: every light's reported state, and the controls. The group declares
 * the secret once; each control says what it expects the light to become,
 * so a key shows the change at once and reverts if the call fails.
 */
import { action, defineActions, defineSource, type Color, type DataOf } from "@liquideck/core";
import { goveeApi } from "./clients.js";

/** A hue drawn as a fully saturated colour, as Govee shows it. */
export function hueHex(hue: number): Color {
  const channel = (offset: number) => {
    const k = (offset + hue / 60) % 6;
    const value = 1 - Math.max(0, Math.min(k, 4 - k, 1));
    return Math.round(value * 255).toString(16).padStart(2, "0");
  };
  return `#${channel(5)}${channel(3)}${channel(1)}`;
}

export type LightId = "desk" | "keyL" | "keyR" | "floor" | "shelf" | "bedroom";

/** The six lights in key order, with their labels. */
export const LIGHTS: readonly { readonly id: LightId; readonly label: string }[] = [
  { id: "desk", label: "desk" },
  { id: "keyL", label: "key L" },
  { id: "keyR", label: "key R" },
  { id: "floor", label: "floor" },
  { id: "shelf", label: "shelf" },
  { id: "bedroom", label: "bedroom" },
];

const light = { id: "string", online: "boolean", on: "boolean", brightness: "integer", "kelvin?": "integer", "hex?": "string", "scene?": "string" } as const;

export type Light = DataOf<typeof light>;

/** Govee allows about 10,000 calls a day: once a minute. */
export const govee = defineSource({
  name: "govee",
  cadenceMs: 60_000,
  secrets: ["goveeApiKey"],
  shape: { lights: [light] },
  fetch: async ({ secrets }) => ({ lights: await goveeApi.devices(secrets.goveeApiKey) }),
});

/** A light as the deck reads it: the one with this id, if Govee reported it. */
export const lightIn = (data: { readonly lights: readonly Light[] } | undefined, id: string) => data?.lights.find((each) => each.id === id);

/** Govee's data with one light changed. */
const expectLight = (id: string, change: Partial<Light>) =>
  govee.patch((data) => ({ lights: data.lights.map((each) => (each.id === id ? { ...each, ...change } : each)) }));

interface Setting {
  readonly id: string;
  readonly value: number;
}

export const { setPower, setBrightness, setKelvin, setHue, flashDeskGreen } = defineActions(
  { secrets: ["goveeApiKey"] },
  {
    setPower: action(({ id, on }: { readonly id: string; readonly on: boolean }, { secrets }) => goveeApi.control(secrets.goveeApiKey, id, { power: on }), {
      expect: ({ id, on }) => expectLight(id, { on }),
    }),
    setBrightness: action(({ id, value }: Setting, { secrets }) => goveeApi.control(secrets.goveeApiKey, id, { brightness: value }), {
      expect: ({ id, value }) => expectLight(id, { brightness: value }),
    }),
    setKelvin: action(({ id, value }: Setting, { secrets }) => goveeApi.control(secrets.goveeApiKey, id, { kelvin: value }), {
      expect: ({ id, value }) => expectLight(id, { kelvin: value, hex: undefined }),
    }),
    setHue: action(({ id, value }: Setting, { secrets }) => goveeApi.control(secrets.goveeApiKey, id, { hue: value }), {
      expect: ({ id, value }) => expectLight(id, { hex: hueHex(value) }),
    }),
    /** Flash the desk bar green three times, 300 ms on and off, then put it back as it was. */
    // `_: void` is the contract's placeholder for an action with no payload that needs its context (pass §3, question 13).
    // eslint-disable-next-line @typescript-eslint/no-invalid-void-type
    flashDeskGreen: action(async (_: void, { secrets, after }) => {
      const desk = (await goveeApi.devices(secrets.goveeApiKey)).find((each) => each.id === "desk");
      for (let flash = 0; flash < 3; flash += 1) {
        await goveeApi.control(secrets.goveeApiKey, "desk", { hue: 135 });
        await after(300);
        await goveeApi.control(secrets.goveeApiKey, "desk", { power: false });
        await after(300);
      }
      if (desk?.kelvin !== undefined) await goveeApi.control(secrets.goveeApiKey, "desk", { kelvin: desk.kelvin });
      await goveeApi.control(secrets.goveeApiKey, "desk", { power: desk?.on ?? false });
    }),
  },
);
