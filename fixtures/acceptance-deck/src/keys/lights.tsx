/**
 * The Govee lights: a key per light, and dial 3.
 *
 * A light key is a bulb in the light's colour, glowing with its brightness;
 * off is a dim grey bulb, offline a slashed one that does nothing. A tap
 * toggles it, and the key shows the new state at once because `setPower`
 * says what it expects. A hold makes dial 3 drive it, and the driven
 * light's key wears `◉`. While the Govee API key is not stored, every
 * light's key says which secret to store (`store goveeApiKey`), so a
 * missing key is not mistaken for Govee not answering.
 */
import { Icon, Lines, Words, dial, key, step, type Do, type IconName, type View } from "@liquideck/core";
import { PALETTE, hueOf, lightColor } from "./look.js";
import { LIGHTS, govee, lightIn, setBrightness, setHue, setKelvin, setPower, type Light, type LightId } from "../sources/govee.js";
import { roles } from "../roles.js";
import { goveeDial, modeNow, type GoveeMode } from "../state/govee-dial.js";

type Status = "waiting" | "offline" | "off" | "on";

const statusOf = (light: Light | undefined): Status => (light === undefined ? "waiting" : !light.online ? "offline" : light.on ? "on" : "off");

/** How a light looks by its status, on its key and on the dial's slice. */
const LOOKS: Readonly<Record<Status, { readonly icon: IconName; readonly lit: boolean; readonly says: string | undefined; readonly slice: string | undefined }>> = {
  waiting: { icon: "bulb", lit: false, says: "…", slice: "…" },
  offline: { icon: "bulb-slash", lit: false, says: "offline", slice: "offline" },
  off: { icon: "bulb", lit: false, says: undefined, slice: "off" },
  on: { icon: "bulb", lit: true, says: undefined, slice: undefined },
};

const labelOf = (id: LightId) => LIGHTS.find((light) => light.id === id)?.label ?? id;

const powerToggle = (id: LightId, light: Light | undefined): Do | undefined => (light?.online ? setPower({ id, on: !light.on }) : undefined);

export function lightKey(id: LightId) {
  const label = labelOf(id);
  return key({
    read: (view) => {
      const { value, stale, missingSecret } = view.data(govee);
      return { light: lightIn(value, id), stale, missingSecret, driven: view.state(goveeDial).light === id };
    },
    role: roles.light,
    show: ({ light, stale, missingSecret, driven }) => {
      if (missingSecret !== undefined) return <Words text={`store ${missingSecret.name}`} scroll />;
      if (stale) return <Words text={`${label} ${statusOf(light)} stale`} scroll />;
      const { icon, lit, says } = LOOKS[statusOf(light)];
      return (
        <Icon
          name={icon}
          color={lit && light ? lightColor(light) : PALETTE.grey}
          glow={lit && light ? light.brightness / 100 : 0}
          label={says ?? label}
          mark={driven ? "◉" : undefined}
        />
      );
    },
    tap: ({ light }) => powerToggle(id, light),
    hold: goveeDial.drive(id),
  });
}

/** Dial 3's modes: what it sets, in what steps, and where it starts from Govee's report. */
const MODES: Readonly<
  Record<GoveeMode, { readonly word: string; readonly unit: string; readonly range: Parameters<typeof step>[2]; readonly set: typeof setBrightness; readonly reported: (light: Light) => number }>
> = {
  bright: { word: "bright", unit: "", range: { by: 2, min: 1, max: 100 }, set: setBrightness, reported: (light) => light.brightness },
  warm: { word: "warm", unit: "K", range: { by: 100, min: 2700, max: 6500 }, set: setKelvin, reported: (light) => light.kelvin ?? 5000 },
  hue: { word: "hue", unit: "°", range: { by: 5, min: 0, max: 360, wrap: true }, set: setHue, reported: (light) => (light.hex === undefined ? 0 : hueOf(light.hex)) },
};

const readDial = (view: View) => {
  const driving = view.state(goveeDial);
  return { id: driving.light, light: lightIn(view.data(govee).value, driving.light), mode: modeNow(driving, view.now) };
};

/** Dial 3: the driven light's brightness, warmth or colour; press for the next mode, hold for power. */
export const goveeKnob = dial({
  read: readDial,
  role: roles.light,
  show: ({ id, light, mode }) => {
    const status = statusOf(light);
    if (light === undefined || status !== "on") return <Lines lines={[labelOf(id), LOOKS[status].slice ?? ""]} />;
    const { word, unit, reported } = MODES[mode];
    return <Lines lines={[labelOf(id), `${word} ${String(reported(light))}${unit}`]} tint={lightColor(light)} />;
  },
  turn: (ticks, { id, light, mode }) => {
    if (statusOf(light) !== "on" || light === undefined) return undefined;
    const { set, reported, range } = MODES[mode];
    return [set({ id, value: step(reported(light), ticks, range) }), goveeDial.touched()];
  },
  press: goveeDial.nextMode(),
  hold: ({ id, light }) => powerToggle(id, light),
});
