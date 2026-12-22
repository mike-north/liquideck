/**
 * The Govee dial: which light it drives (the desk bar until a light key is
 * held) and which mode it is in. Deck-owned, because the light keys set it
 * and wear `◉` from it. The value it sets is not here: each setting says
 * what it expects the light to become.
 */
import { state, type Message } from "@liquideck/core";
import type { LightId } from "../sources/govee.js";

export type GoveeMode = "bright" | "warm" | "hue";

interface GoveeDial {
  readonly light: LightId;
  readonly mode: GoveeMode;
  readonly touchedAt: Date;
}

const NEXT: Readonly<Record<GoveeMode, GoveeMode>> = { bright: "warm", warm: "hue", hue: "bright" };

/** The mode showing: back to brightness 10 s after the dial was last touched, derived, so nothing has to wake. */
export const modeNow = (dial: GoveeDial, now: Date): GoveeMode => (now.getTime() - dial.touchedAt.getTime() >= 10_000 ? "bright" : dial.mode);

export const goveeDial = state({
  // The cast types the state itself (its `S`), which the lint rule does not see.
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion
  initial: { light: "desk", mode: "bright", touchedAt: new Date(0) } as GoveeDial,
  on: {
    drive: (_dial, { now, payload: light }: Message<LightId>) => ({ light, mode: "bright", touchedAt: now }),
    nextMode: (dial, { now }) => ({ ...dial, mode: NEXT[modeNow(dial, now)], touchedAt: now }),
    touched: (dial, { now }) => ({ ...dial, mode: modeNow(dial, now), touchedAt: now }),
  },
});
