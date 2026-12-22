/**
 * The due keys, as the design says: the count big in OmniFocus's colour with
 * its label beneath, grey and unlit at zero, "…" before the first answer,
 * the last counts marked stale when OmniFocus stops answering, the missing
 * key named, and any press opening Forecast (recorded, never run).
 */
import { Words, keySvg } from "@liquideck/core";
import { serving, startDeck } from "@liquideck/testing";
import { describe, expect, it } from "vitest";
import deck from "../src/deck.js";
import { OMNIFOCUS_CADENCE_MS, omnifocus } from "../src/sources/omnifocus.js";

const COUNTS = { pastDue: 3, dueToday: 0, dueSoon: 12 };

/** The deck on a weekday morning, with OmniFocus answering the test counts. */
const started = () => startDeck(deck, { at: "2026-11-02T10:40", data: [serving(omnifocus, COUNTS)] });

describe("the due keys", () => {
  it("sit side by side on the top row: past due, today, soon", async () => {
    const live = await started();
    expect(live.key(0, 0).texts).toEqual(["3", "Past due"]);
    expect(live.key(0, 1).texts).toEqual(["0", "Today"]);
    expect(live.key(0, 2).texts).toEqual(["12", "Soon"]);
    expect(live.key(0, 3).shows).toBeNull();
  });

  it("draws a count in its colour, lit", async () => {
    const live = await started();
    expect(live.key(0, 0).shows).toEqual(<Words text="3" color="#ff3b30" label="Past due" glow={1} size="large" />);
    expect(live.key(0, 2).shows).toEqual(<Words text="12" color="#ffcc00" label="Soon" glow={1} size="large" />);
  });

  it("draws an orange count for today, and goes quiet grey at zero", async () => {
    const live = await started();
    expect(live.key(0, 1).shows).toEqual(<Words text="0" color="#636366" label="Today" glow={0} size="large" />);
    await live.serve(omnifocus, { pastDue: 0, dueToday: 4, dueSoon: 0 });
    await live.advance(OMNIFOCUS_CADENCE_MS);
    expect(live.key(0, 1).shows).toEqual(<Words text="4" color="#ff9500" label="Today" glow={1} size="large" />);
    expect(live.key(0, 0).shows).toEqual(<Words text="0" color="#636366" label="Past due" glow={0} size="large" />);
  });

  it("waits with … for the first data, and keeps the last counts, marked stale, when OmniFocus stops answering", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T10:40" });
    expect(live.key(0, 0).shows).toEqual(<Words text="…" color="#636366" label="Past due" size="large" />);

    await live.serve(omnifocus, COUNTS);
    await live.fail(omnifocus, "OmniFocus is not running");
    await live.advance(OMNIFOCUS_CADENCE_MS);
    expect(live.key(0, 0).shows).toEqual(<Words text="3" color="#ff3b30" label="Past due (stale)" glow={1} size="large" />);
  });

  it("names the secret to store when the API key is missing", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T10:40", missingSecrets: ["mactsApiKey"] });
    expect(live.key(0, 1).texts).toEqual(["…", "store mactsApiKey"]);
  });

  it("opens Forecast on a tap of any of the three, and fires nothing else", async () => {
    const live = await started();
    await live.key(0, 0).tap();
    await live.key(0, 1).tap();
    await live.key(0, 2).tap();
    const forecast = { action: "openUrl", payload: "omnifocus:///forecast" };
    expect(live.fired).toEqual([forecast, forecast, forecast]);
  });

  it("previews as a key-sized image", async () => {
    const live = await started();
    const svg = keySvg(live.key(0, 0).shows);
    expect(svg).toContain('width="144" height="144"');
    expect(svg).toContain(">3</text>");
  });
});
