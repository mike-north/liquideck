/**
 * The due keys, as the design says: the count large with the list's label
 * under it; the background deeper as the count grows (none, 1-2, 3-5, 6 or
 * more); zero as a green check on a neutral key; "…" before the first answer
 * and never a 0; the last count dimmed and marked "offline" when OmniFocus
 * stops answering. A press opens Forecast until a perspective is named, then
 * that perspective.
 */
import { STREAM_DECK_PLUS_XL, at, defineDeck, keySvg, page } from "@liquideck/core";
import { serving, startDeck } from "@liquideck/testing";
import { describe, expect, it } from "vitest";
import deck from "../src/deck.js";
import { dueKey, PERSPECTIVES } from "../src/keys/due.js";
import { OMNIFOCUS_CADENCE_MS, omnifocus } from "../src/sources/omnifocus.js";

const due = new Date("2026-11-02T12:00");

/** `n` tasks, enough to count. */
const tasks = (n: number) => Array.from({ length: n }, (_, index) => ({ id: `t${index}`, title: `Task ${index}`, due }));

/** The deck on a weekday morning, with OmniFocus answering a few, some and many tasks. */
const started = () =>
  startDeck(deck, { at: "2026-11-02T10:40", data: [serving(omnifocus, { pastDue: tasks(7), dueToday: tasks(0), dueSoon: tasks(3) })] });

describe("what the due keys draw", () => {
  it("shows each count with its label, deeper in the list's colour as the count grows", async () => {
    const live = await started();
    expect(live.key(0, 0).texts).toEqual(["7", "Past due"]);
    expect(keySvg(live.key(0, 0).shows)).toContain("#dd362d");
    expect(live.key(0, 2).texts).toEqual(["3", "Due soon · 3d"]);
    expect(keySvg(live.key(0, 2).shows)).toContain("#a4860c");
  });

  it("steps the background at 1, 3 and 6", async () => {
    const fill = async (count: number) => {
      const live = await startDeck(deck, { at: "2026-11-02T10:40", data: [serving(omnifocus, { pastDue: tasks(0), dueToday: tasks(count), dueSoon: tasks(0) })] });
      return keySvg(live.key(0, 1).shows);
    };
    expect(await fill(1)).toContain("#6b4613");
    expect(await fill(2)).toContain("#6b4613");
    expect(await fill(3)).toContain("#a4650c");
    expect(await fill(5)).toContain("#a4650c");
    expect(await fill(6)).toContain("#dd8304");
  });

  it("shows zero as a green check on a neutral key, with no digit", async () => {
    const live = await started();
    expect(live.key(0, 1).texts).toEqual(["Due today"]);
    const svg = keySvg(live.key(0, 1).shows);
    expect(svg).toContain("#34c759");
    expect(svg).toContain("#2c2c2e");
  });

  it("shows … before the first answer, never 0", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T10:40" });
    expect(live.key(0, 0).texts).toEqual(["…", "Past due"]);
    expect(keySvg(live.key(0, 0).shows)).not.toContain("#34c759");
  });

  it("keeps the last count, dimmed and marked offline, when OmniFocus stops answering", async () => {
    const live = await started();
    await live.fail(omnifocus, "OmniFocus is not running");
    await live.advance(OMNIFOCUS_CADENCE_MS);
    expect(live.key(0, 0).texts).toEqual(["7", "Past due", "offline"]);
    expect(keySvg(live.key(0, 0).shows)).toContain('opacity="0.5"');
  });

  it("names the secret that is missing", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T10:40", missingSecrets: ["mactsApiKey"] });
    expect(live.key(0, 0).texts).toEqual(["…", "Past due", "store mactsApiKey"]);
  });
});

describe("what a press does", () => {
  it("opens Forecast while no perspective is named", async () => {
    expect(Object.values(PERSPECTIVES)).toEqual(["", "", ""]);
    const live = await started();
    for (const column of [0, 1, 2]) await live.key(0, column).tap();
    expect(live.fired).toEqual([
      { action: "openUrl", payload: "omnifocus:///forecast" },
      { action: "openUrl", payload: "omnifocus:///forecast" },
      { action: "openUrl", payload: "omnifocus:///forecast" },
    ]);
  });

  it("opens the named perspective, and Forecast for a key with no name", async () => {
    const named = defineDeck({
      device: STREAM_DECK_PLUS_XL,
      pages: [
        page("Home", [
          at(0, 0, dueKey("pastDue", { pastDue: "Past Due", dueToday: "", dueSoon: "" })),
          at(0, 1, dueKey("dueToday", { pastDue: "", dueToday: "   ", dueSoon: "" })),
          at(0, 2, dueKey("dueSoon", { pastDue: "", dueToday: "", dueSoon: "Due Soon" })),
        ]),
      ],
    });
    const live = await startDeck(named, { at: "2026-11-02T10:40" });
    await live.key(0, 0).tap();
    await live.key(0, 1).tap();
    await live.key(0, 2).tap();
    expect(live.fired).toEqual([
      { action: "openUrl", payload: "omnifocus:///perspective/Past%20Due" },
      { action: "openUrl", payload: "omnifocus:///forecast" },
      { action: "openUrl", payload: "omnifocus:///perspective/Due%20Soon" },
    ]);
  });
});
