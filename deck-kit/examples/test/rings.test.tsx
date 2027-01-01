/**
 * The rings, as the design says: each list's count in its colour, lit when
 * there is a count and breathing for past due; "…" before OmniFocus first
 * answers; the last counts marked stale when it stops answering; Forecast
 * on a hold. Every expected tree is written from the design.
 */
import { Ring } from "@liquideck/core";
import { startDeck } from "@liquideck/testing";
import { describe, expect } from "vitest";
import deck from "../src/deck.js";
import { omnifocus } from "../src/sources/omnifocus.js";
import { LISTS } from "./data.js";
import { MORNING, test } from "./world.js";

describe("the rings", () => {
  test("shows each list's count in its colour", async ({ live }) => {
    expect(live.key(0, 0).shows).toEqual(<Ring color="#ff3b30" text="2" label="past due" glow={1} breathe={1200} />);
    expect(live.key(0, 1).shows).toEqual(<Ring color="#ff9500" text="0" label="due today" glow={0} />);
  });

  test("waits with … for the first data, and keeps the last counts, marked stale, when OmniFocus stops answering", async () => {
    const live = await startDeck(deck, { at: MORNING });
    expect(live.key(0, 2).shows).toEqual(<Ring color="#ffcc00" text="…" label="due soon" glow={0} />);

    await live.serve(omnifocus, LISTS);
    await live.fail(omnifocus, "OmniFocus is not running");
    // The deck sees the failure at its next fetch.
    await live.advanceToNextFetch(omnifocus);
    expect(live.key(0, 2).shows).toEqual(<Ring color="#ffcc00" text="1" label={"due soon\nstale"} glow={1} />);
  });

  test("opens Forecast on a hold", async ({ live }) => {
    await live.key(0, 0).hold();
    expect(live.fired).toEqual([{ action: "openUrl", payload: "omnifocus:///forecast" }]);
  });
});
