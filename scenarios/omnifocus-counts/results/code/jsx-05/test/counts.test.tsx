/**
 * The count keys, on the test deck: counts, a zero, stale, a missing
 * secret, and the URL each press opens.
 */
import { serving, startDeck } from "@liquideck/testing";
import { describe, expect, it } from "vitest";
import deck from "../src/deck.js";
import { OMNIFOCUS_CADENCE_MS, omnifocus } from "../src/sources/omnifocus.js";

const COUNTS = { pastDue: 2, dueToday: 0, dueSoon: 5 };
const AT = "2026-11-04T10:40";
const started = () => startDeck(deck, { at: AT, data: [serving(omnifocus, COUNTS)] });

describe("the count keys", () => {
  it("show each count under its label", async () => {
    const live = await started();
    expect(live.key(0, 0).texts).toEqual(["PAST DUE", "2"]);
    expect(live.key(0, 1).texts).toEqual(["TODAY", "0"]);
    expect(live.key(0, 2).texts).toEqual(["SOON", "5"]);
  });

  it("dim a zero and nothing else", async () => {
    const live = await started();
    const dimmed = (column: number) => JSON.stringify(live.key(0, column).shows).includes('"opacity":0.35');
    expect([dimmed(0), dimmed(1), dimmed(2)]).toEqual([false, true, false]);
  });

  it("wait with … before the first data, never a zero", async () => {
    const live = await startDeck(deck, { at: AT });
    expect(live.key(0, 0).texts).toEqual(["PAST DUE", "…"]);
  });

  it("keep the last number with a stale mark when OmniFocus stops answering", async () => {
    const live = await started();
    await live.fail(omnifocus, "OmniFocus is not running");
    await live.advance(OMNIFOCUS_CADENCE_MS);
    expect(live.key(0, 0).texts).toEqual(["PAST DUE", "2", "stale"]);
    expect(live.key(0, 2).texts).toEqual(["SOON", "5", "stale"]);
  });

  it("say which secret to store when it is missing", async () => {
    const live = await startDeck(deck, { at: AT, data: [serving(omnifocus, COUNTS)], missingSecrets: ["mactsApiKey"] });
    expect(live.key(0, 0).texts).toEqual(["PAST DUE", "…", "store mactsApiKey"]);
  });

  it("open the matching perspective on a tap", async () => {
    const live = await started();
    await live.key(0, 0).tap();
    await live.key(0, 1).tap();
    await live.key(0, 2).tap();
    expect(live.fired).toEqual([
      { action: "openUrl", payload: "omnifocus:///perspective/Past%20Due" },
      { action: "openUrl", payload: "omnifocus:///perspective/Due%20Today" },
      { action: "openUrl", payload: "omnifocus:///perspective/Due%20Soon" },
    ]);
  });
});
