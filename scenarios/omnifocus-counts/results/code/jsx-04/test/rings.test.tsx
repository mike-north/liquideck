/**
 * The rings, as the design says: each list's count in its colour, dim at
 * zero, past due breathing while it has a count; "…" before the first data;
 * the last counts marked stale when a refresh fails; the missing-secret
 * name; Forecast on a tap of every key.
 */
import { Ring } from "@liquideck/core";
import { serving, startDeck } from "@liquideck/testing";
import { describe, expect, it } from "vitest";
import deck from "../src/deck.js";
import { OMNIFOCUS_CADENCE_MS, omnifocus } from "../src/sources/omnifocus.js";
import { LISTS } from "./data.js";

const started = () => startDeck(deck, { at: "2026-11-02T10:40", data: [serving(omnifocus, LISTS)] });

describe("the rings", () => {
  it("shows each count in its colour, breathing only for a past due count, dim at zero", async () => {
    const live = await started();
    expect(live.key(0, 0).shows).toEqual(<Ring color="#ff3b30" text="2" label="past due" glow={1} breathe={3000} />);
    expect(live.key(0, 1).shows).toEqual(<Ring color="#ff9500" text="0" label="due today" glow={0} />);
    expect(live.key(0, 2).shows).toEqual(<Ring color="#ffcc00" text="1" label="due soon" glow={1} />);
  });

  it("does not breathe past due at zero", async () => {
    const live = await startDeck(deck, {
      at: "2026-11-02T10:40",
      data: [serving(omnifocus, { ...LISTS, pastDue: [] })],
    });
    expect(live.key(0, 0).shows).toEqual(<Ring color="#ff3b30" text="0" label="past due" glow={0} />);
  });

  it("waits with … for the first data, and keeps the last counts, marked stale, when a refresh fails", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T10:40" });
    expect(live.key(0, 2).shows).toEqual(<Ring color="#ffcc00" text="…" label="due soon" glow={0} />);

    await live.serve(omnifocus, LISTS);
    await live.fail(omnifocus, "OmniFocus is not running");
    await live.advance(OMNIFOCUS_CADENCE_MS);
    expect(live.key(0, 2).shows).toEqual(<Ring color="#ffcc00" text="1" label="due soon (stale)" glow={1} />);
  });

  it("names the missing secret instead of a count", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T10:40", missingSecrets: ["mactsApiKey"] });
    expect(live.key(0, 0).texts).toContain("store mactsApiKey");
  });

  it("opens Forecast on a tap of every key", async () => {
    const live = await started();
    for (const column of [0, 1, 2]) await live.key(0, column).tap();
    expect(live.fired).toEqual(Array(3).fill({ action: "openUrl", payload: "omnifocus:///forecast" }));
  });
});
