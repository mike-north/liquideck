/**
 * The urgency tiles, as the design says: the count in the list's colour when
 * there is one; a dark tile with a check at zero; "…" before the first
 * answer; the last counts dimmed and marked stale when OmniFocus stops
 * answering; `store mactsApiKey` while the key is missing; Forecast on a
 * press.
 *
 * @see ../src/keys/urgency.tsx
 */
import { keySvg } from "@liquideck/core";
import { serving, startDeck } from "@liquideck/testing";
import { describe, expect, it } from "vitest";
import deck from "../src/deck.js";
import { DUE_SOON_DAYS, OMNIFOCUS_CADENCE_MS, omnifocus } from "../src/sources/omnifocus.js";

const item = (id: string) => ({ id, title: id, due: new Date(2026, 10, 2, 9) });
const LISTS = { pastDue: [item("a"), item("b"), item("c")], dueToday: [], dueSoon: [item("d")] };

/** The deck on a weekday morning, with OmniFocus answering three past due, none today and one soon. */
const started = () => startDeck(deck, { at: "2026-11-02T10:40", data: [serving(omnifocus, LISTS)] });

describe("the urgency tiles", () => {
  it("light with the count in their colour", async () => {
    const live = await started();
    expect(live.key(0, 0).texts).toEqual(["3", "PAST DUE"]);
    expect(keySvg(live.key(0, 0).shows)).toContain("#ff3b30");
    expect(live.key(0, 2).texts).toEqual(["1", "DUE SOON", `NEXT ${DUE_SOON_DAYS} DAYS`]);
    expect(keySvg(live.key(0, 2).shows)).toContain("#ffcc00");
  });

  it("stay dark with a check, and no count, at zero", async () => {
    const live = await started();
    expect(live.key(0, 1).texts).toEqual(["DUE TODAY"]);
    const svg = keySvg(live.key(0, 1).shows);
    expect(svg).not.toContain("#ff9500");
    expect(svg).toContain("M50 66 L66 82 L96 48");
  });

  it("wait with … before the first answer", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T10:40" });
    expect(live.key(0, 0).texts).toEqual(["…", "PAST DUE"]);
  });

  it("keep the last counts, dimmed and dashed, when OmniFocus stops answering", async () => {
    const live = await started();
    await live.fail(omnifocus, "OmniFocus is not running");
    await live.advance(OMNIFOCUS_CADENCE_MS);
    expect(live.key(0, 0).texts).toEqual(["3", "PAST DUE"]);
    const svg = keySvg(live.key(0, 0).shows);
    expect(svg).toContain('opacity="0.6"');
    expect(svg).toContain("stroke-dasharray");
    expect(keySvg(live.key(0, 1).shows)).toContain('opacity="0.6"');
  });

  it("name the missing key instead of a count", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T10:40", data: [serving(omnifocus, LISTS)], missingSecrets: ["mactsApiKey"] });
    expect(live.key(0, 1).texts).toEqual(["store", "mactsApiKey", "DUE TODAY"]);
  });

  it("open Forecast on a press", async () => {
    const live = await started();
    await live.key(0, 0).tap();
    await live.key(0, 2).tap();
    expect(live.fired).toEqual([
      { action: "openUrl", payload: "omnifocus:///forecast" },
      { action: "openUrl", payload: "omnifocus:///forecast" },
    ]);
  });
});
