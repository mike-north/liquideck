/**
 * The due keys, as the design says: each count big in its colour with its
 * label beneath; zero dims to grey with a check mark; past due glows only
 * while it has tasks; a grey placeholder before the first report; the last
 * counts marked stale when OmniFocus stops answering, never a zero; the
 * missing secret named; a tap or a hold opens the key's own
 * perspective.
 */
import { projectTree } from "@liquideck/core";
import { serving, startDeck } from "@liquideck/testing";
import { describe, expect, it } from "vitest";
import deck from "../src/deck.js";
import { OMNIFOCUS_CADENCE_MS, omnifocus } from "../src/sources/omnifocus.js";

/** The deck on a weekday morning, with OmniFocus answering 3 past due, none due today, 12 due soon. */
const started = () => startDeck(deck, { at: "2026-11-02T10:40", data: [serving(omnifocus, { pastDue: 3, dueToday: 0, dueSoon: 12 })] });

describe("the due keys", () => {
  it("shows each count in its colour with its label", async () => {
    const live = await started();
    expect(projectTree(live.key(0, 0).shows)).toMatchObject({ texts: ["3", "PAST DUE"], color: "#ff3b30", textOpacity: 1 });
    expect(projectTree(live.key(0, 2).shows)).toMatchObject({ texts: ["12", "DUE SOON"], color: "#ffcc00", textOpacity: 1, moves: undefined });
  });

  it("dims to grey with a check mark and no count at zero", async () => {
    const live = await started();
    expect(projectTree(live.key(0, 1).shows)).toMatchObject({ texts: ["DUE TODAY"], color: "#8e8e93", textOpacity: 0.45, moves: undefined });
  });

  it("glows on past due only while it has tasks", async () => {
    const live = await started();
    expect(projectTree(live.key(0, 0).shows).moves).toBeDefined();
    await live.serve(omnifocus, { pastDue: 0, dueToday: 0, dueSoon: 0 });
    await live.advance(OMNIFOCUS_CADENCE_MS);
    expect(projectTree(live.key(0, 0).shows)).toMatchObject({ texts: ["PAST DUE"], color: "#8e8e93", moves: undefined });
  });

  it("is a grey placeholder before the first report", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T10:40" });
    expect(projectTree(live.key(0, 0).shows)).toMatchObject({ texts: ["…", "PAST DUE"], color: "#8e8e93", textOpacity: 0.45, moves: undefined });
  });

  it("keeps the last counts, marked stale, when OmniFocus stops answering", async () => {
    const live = await started();
    await live.fail(omnifocus, "OmniFocus is not running");
    await live.advance(OMNIFOCUS_CADENCE_MS);
    expect(live.key(0, 0).texts).toEqual(["3", "PAST DUE", "stale"]);
    expect(live.key(0, 1).texts).toEqual(["DUE TODAY", "stale"]);
    expect(projectTree(live.key(0, 2).shows)).toMatchObject({ texts: ["12", "DUE SOON", "stale"], color: "#ffcc00" });
  });

  it("names the missing secret instead of a count", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T10:40", missingSecrets: ["mactsApiKey"] });
    expect(live.key(0, 0).texts).toEqual(["…", "store mactsApiKey"]);
  });

  it("opens the key's own perspective on a tap", async () => {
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

  it("opens the key's own perspective on a hold, as a tap does", async () => {
    const live = await started();
    await live.key(0, 0).hold();
    await live.key(0, 1).hold();
    await live.key(0, 2).hold();
    expect(live.fired).toEqual([
      { action: "openUrl", payload: "omnifocus:///perspective/Past%20Due" },
      { action: "openUrl", payload: "omnifocus:///perspective/Due%20Today" },
      { action: "openUrl", payload: "omnifocus:///perspective/Due%20Soon" },
    ]);
  });
});
