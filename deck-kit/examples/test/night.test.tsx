/**
 * The night look, as the design says: from 22:00 the OmniFocus keys are at
 * half, the focus timer and the Night key are as drawn, and every other key
 * is blank. The expected trees are the keys' own, restyled as the style
 * table says.
 */
import { Icon, Ring, dim } from "@liquideck/core";
import { serving, startDeck } from "@liquideck/testing";
import { describe, expect, it } from "vitest";
import deck from "../src/deck.js";
import { omnifocus } from "../src/sources/omnifocus.js";
import { LISTS } from "./data.js";

describe("the night look", () => {
  it("dims the rings, keeps the Night key, and blanks the page key after 22:00", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T22:30", data: [serving(omnifocus, LISTS)] });
    expect(live.key(0, 0).shows).toEqual(dim(<Ring color="#ff3b30" text="2" label="past due" glow={1} breathe={1200} />, 0.5));
    expect(live.key(0, 4).shows).toEqual(<Icon name="moon" color="#5e5ce6" glow={0} label="night" />);
    expect(live.key(3, 8).shows).toBeNull();
  });
});
