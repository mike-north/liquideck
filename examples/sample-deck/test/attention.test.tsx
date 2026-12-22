/**
 * The attention key, as the design says: a red bell breathing once a
 * second until a tap acknowledges it, a grey bell at rest after, and
 * breathing again after the next tap. How a breath looks over time is the
 * framework's, proven there; here the picture declares it.
 *
 * @see ../src/keys/attention.tsx
 */
import { Breathe, Icon } from "@liquideck/core";
import { startDeck } from "@liquideck/testing";
import { describe, expect, it } from "vitest";

import deck from "../src/deck.js";

const ASKING = (
  <Breathe period={1000}>
    <Icon name="bell" color="#ff3b30" glow={1} />
  </Breathe>
);

/** The deck on a weekday morning; the attention key reads no source. */
const started = () => startDeck(deck, { at: "2026-11-02T10:40" });

describe("the attention key", () => {
  it("breathes a red bell until it is acknowledged", async () => {
    const live = await started();
    expect(live.key(0, 2).shows).toEqual(ASKING);
  });

  it("rests as a grey bell after a tap, and asks again after the next, firing nothing", async () => {
    const live = await started();
    await live.key(0, 2).tap();
    expect(live.key(0, 2).shows).toEqual(<Icon name="bell" color="#8e8e93" glow={0} />);
    await live.key(0, 2).tap();
    expect(live.key(0, 2).shows).toEqual(ASKING);
    expect(live.fired).toEqual([]);
  });
});
