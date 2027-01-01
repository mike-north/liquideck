/**
 * The Govee keys and dial 3, as the ask describes them: a tap toggles a
 * light and the key shows the new state at once; if Govee refuses, the key
 * goes back. Dial 3 drives the desk bar until a light key is held, and is
 * back on brightness 10 s after it was last touched.
 *
 * @see whole-deck-ask.md, "Govee lights" and "Dials"
 */
import { Icon, Lines, Words } from "@liquideck/core";
import { serving, startDeck } from "@liquideck/testing";
import { govee, setPower } from "../src/sources/govee.js";
import { GOVEE_NORMAL } from "./data.js";
import { describe, expect, it } from "vitest";
import deck from "../src/deck.js";

const deskOn = <Icon name="bulb" color="#ffe4ce" glow={0.8} label="desk" mark="◉" />;
const deskOff = <Icon name="bulb" color="#8e8e93" glow={0} label="desk" mark="◉" />;

describe("the Govee lights", () => {
  it("shows a toggle at once and reverts when Govee refuses it", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T10:40", data: [serving(govee, GOVEE_NORMAL)] });
    expect(live.key(3, 7).shows).toEqual(deskOn);

    await live.key(3, 7).tap();
    expect(live.fired).toEqual([{ action: "setPower", payload: { id: "desk", on: false } }]);
    expect(live.key(3, 7).shows).toEqual(deskOff);

    await live.failRun(setPower, "Govee: device busy");
    expect(live.key(3, 7).shows).toEqual(deskOn);
  });

  it("keeps the expected state when Govee next reports it", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T10:40", data: [serving(govee, GOVEE_NORMAL)] });
    await live.key(3, 7).tap();
    await live.serve(govee, { lights: GOVEE_NORMAL.lights.map((light) => (light.id === "desk" ? { ...light, on: false } : light)) });
    expect(live.key(3, 7).shows).toEqual(deskOff);
  });

  it("says which secret to store on a light's key while the Govee API key is missing, and toggles nothing", async () => {
    // As `StartDeckOptions.missingSecrets` shows it.
    const live = await startDeck(deck, { at: "2026-11-02T10:40", data: [serving(govee, GOVEE_NORMAL)], missingSecrets: ["goveeApiKey"] });
    expect(live.key(3, 7).texts).toEqual(["store goveeApiKey"]);
    expect(live.key(3, 7).shows).toEqual(<Words text="store goveeApiKey" scroll />);

    await live.key(3, 7).tap();
    expect(live.fired).toEqual([]);
  });

  it("keeps a light's name, last state and stale status readable after failure", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T10:40", data: [serving(govee, GOVEE_NORMAL)] });
    await live.fail(govee, "unavailable");
    await live.advanceToNextFetch(govee);
    expect(live.key(3, 7).texts).toEqual(["desk on stale"]);
    expect(live.key(3, 7).shows).toEqual(<Words text="desk on stale" scroll />);
  });

  it("steps the desk bar's warmth on dial 3, and is back on brightness 10 s after the last touch", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T10:40", data: [serving(govee, GOVEE_NORMAL)] });
    expect(live.dial(3).shows).toEqual(<Lines lines={["desk", "bright 80"]} tint="#ffe4ce" />);

    await live.dial(3).press();
    await live.dial(3).turn(2);
    expect(live.fired).toEqual([{ action: "setKelvin", payload: { id: "desk", value: 5200 } }]);
    expect(live.dial(3).shows).toEqual(<Lines lines={["desk", "warm 5200K"]} tint="#ffe4ce" />);

    await live.advance(10_000);
    expect(live.dial(3).texts).toEqual(["desk", "bright 80"]);
  });
});
