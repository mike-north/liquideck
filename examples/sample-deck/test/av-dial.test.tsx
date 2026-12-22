/**
 * The AV dial, as the design says: its slice names what a turn sets and
 * shows the level; a turn sets the level one step a tick from the level it
 * reads, so quick turns add up before the world reports; a press switches
 * between volume and brightness, and back to the volume where it was left.
 * Every expected level is counted from the served levels and the ticks.
 *
 * @see ../src/keys/av-dial.tsx
 */
import { Lines } from "@liquideck/core";
import { serving, startDeck } from "@liquideck/testing";
import { describe, expect, it } from "vitest";

import deck from "../src/deck.js";
import { audio } from "../src/sources/audio.js";
import { display } from "../src/sources/display.js";

/** The deck with the volume at 50 and the brightness at 80. */
const started = () => startDeck(deck, { at: "2026-11-02T10:40", data: [serving(audio, { volume: 50 }), serving(display, { brightness: 80 })] });

describe("the AV dial", () => {
  it("shows the volume on its slice, as words and a bar", async () => {
    const live = await started();
    expect(live.dial(1).shows).toEqual(<Lines lines={["volume", "50"]} bar={0.5} />);
  });

  it("sets the volume a step a tick, adding quick turns up from the level it expects", async () => {
    const live = await started();
    await live.dial(1).turn(3);
    await live.dial(1).turn(2);
    expect(live.dial(1).texts).toEqual(["volume", "55"]);
    expect(live.fired).toEqual([
      { action: "setVolume", payload: 53 },
      { action: "setVolume", payload: 55 },
    ]);
  });

  it("keeps the level within 0 to 100", async () => {
    const live = await started();
    await live.dial(1).turn(60);
    expect(live.fired).toEqual([{ action: "setVolume", payload: 100 }]);
  });

  it("switches to brightness on a press, and back to the volume where it was left on another", async () => {
    const live = await started();
    await live.dial(1).turn(3);
    await live.dial(1).press();
    expect(live.dial(1).shows).toEqual(<Lines lines={["brightness", "80"]} bar={0.8} />);
    await live.dial(1).turn(-5);
    expect(live.dial(1).texts).toEqual(["brightness", "75"]);
    await live.dial(1).press();
    expect(live.dial(1).texts).toEqual(["volume", "53"]);
    expect(live.fired).toEqual([
      { action: "setVolume", payload: 53 },
      { action: "setBrightness", payload: 75 },
    ]);
  });

  it("waits with … before the level is known, and sets nothing on a turn", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T10:40" });
    expect(live.dial(1).shows).toEqual(<Lines lines={["volume", "…"]} />);
    await live.dial(1).turn(2);
    expect(live.fired).toEqual([]);
  });
});
