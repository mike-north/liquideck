/**
 * The count badges, as the design says: each count in its OmniFocus colour
 * with its label under it; dim at zero, past due at full red above zero; a
 * dash before the first reading; the last counts marked stale when OmniFocus
 * stops answering; the key to store when it is missing; Forecast on a press.
 */
import { projectTree } from "@liquideck/core";
import { serving, startDeck } from "@liquideck/testing";
import { describe, expect, it } from "vitest";

import deck from "../src/deck.js";
import { OMNIFOCUS_CADENCE_MS, OMNIFOCUS_DUE_SOON_DAYS, omnifocus } from "../src/sources/omnifocus.js";

const COUNTS = { pastDue: 3, dueToday: 0, dueSoon: 5 };

const AT = "2026-11-02T10:40";

/** The deck on a weekday morning, with OmniFocus answering the test counts. */
const started = () => startDeck(deck, { at: AT, data: [serving(omnifocus, COUNTS)] });

describe("the count badges", () => {
  it("shows each count in its colour with its label, past due at full red", async () => {
    const live = await started();
    expect(projectTree(live.key(0, 0).shows)).toEqual({ texts: ["3", "PAST DUE"], color: "#ff3b30", glow: 0, textOpacity: 1, moves: undefined });
    expect(projectTree(live.key(0, 2).shows)).toEqual({
      texts: ["5", `SOON · ${OMNIFOCUS_DUE_SOON_DAYS}D`],
      color: "#ffcc00",
      glow: 0,
      textOpacity: 1,
      moves: undefined,
    });
  });

  it("dims a count of zero", async () => {
    const live = await started();
    expect(projectTree(live.key(0, 1).shows)).toMatchObject({ texts: ["0", "TODAY"], color: "#ff9500", textOpacity: 0.35 });
  });

  it("shows a dim dash, never 0, before OmniFocus first answers", async () => {
    const live = await startDeck(deck, { at: AT });
    expect(projectTree(live.key(0, 0).shows)).toMatchObject({ texts: ["–", "PAST DUE"], textOpacity: 0.35 });
  });

  it("keeps the last counts, marked stale, when OmniFocus stops answering", async () => {
    const live = await started();
    await live.fail(omnifocus, "OmniFocus is not running");
    await live.advance(OMNIFOCUS_CADENCE_MS);
    expect(projectTree(live.key(0, 0).shows)).toMatchObject({ texts: ["3", "PAST DUE", "stale"], color: "#ff3b30", textOpacity: 1 });
    expect(live.key(0, 1).texts).toEqual(["0", "TODAY", "stale"]);
  });

  it("asks for the key to be stored when it is missing", async () => {
    const live = await startDeck(deck, { at: AT, data: [serving(omnifocus, COUNTS)], missingSecrets: ["mactsApiKey"] });
    expect(live.key(0, 0).texts).toEqual(["–", "PAST DUE", "store mactsApiKey"]);
  });

  it("opens Forecast on a tap of any of the three keys", async () => {
    const live = await started();
    await live.key(0, 0).tap();
    await live.key(0, 1).tap();
    await live.key(0, 2).tap();
    const forecast = { action: "openUrl", payload: "omnifocus:///forecast" };
    expect(live.fired).toEqual([forecast, forecast, forecast]);
  });
});
