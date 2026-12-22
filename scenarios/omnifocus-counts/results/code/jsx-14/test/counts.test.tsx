/**
 * The OmniFocus counts, as the design says: each list's count in its colour,
 * lit when there is a count; past due red and breathing only above zero and
 * grey at zero; a real 0 when the source delivers one; "…" before the first
 * answer; the last counts marked stale when OmniFocus stops answering; the
 * store-key hint when the secret is missing; a tap opens the list's first task
 * (Forecast when empty, undelivered or stale); a hold opens Forecast.
 */
import { Ring, keySvg } from "@liquideck/core";
import { serving, startDeck } from "@liquideck/testing";
import { describe, expect, it } from "vitest";
import deck from "../src/deck.js";
import { OMNIFOCUS_CADENCE_MS, omnifocus, taskUrl } from "../src/sources/omnifocus.js";

const due = new Date("2026-11-02T09:00");
const task = (id: string) => ({ id, title: `Task ${id}`, due });
const LISTS = { pastDue: [task("a"), task("b")], dueToday: [], dueSoon: [task("c")] };
const NONE = { pastDue: [], dueToday: [], dueSoon: [] };

/** The deck on a weekday morning, with OmniFocus answering two past due, none due today, one due soon. */
const started = () => startDeck(deck, { at: "2026-11-02T10:40", data: [serving(omnifocus, LISTS)] });

describe("the counts", () => {
  it("shows each list's count in its colour, a real 0 dim", async () => {
    const live = await started();
    expect(live.key(0, 0).shows).toEqual(<Ring color="#ff3b30" text="2" label="past due" glow={1} breathe={1200} />);
    expect(live.key(0, 1).shows).toEqual(<Ring color="#ff9500" text="0" label="due today" glow={0} />);
    expect(live.key(0, 2).shows).toEqual(<Ring color="#ffcc00" text="1" label="due soon" glow={1} />);
  });

  it("rests past due in grey, not urgent, at a delivered zero", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T10:40", data: [serving(omnifocus, NONE)] });
    expect(live.key(0, 0).shows).toEqual(<Ring color="#8e8e93" text="0" label="past due" glow={0} />);
  });

  it("waits with … for the first data, and keeps the last counts, marked stale, when OmniFocus stops answering", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T10:40" });
    expect(live.key(0, 2).shows).toEqual(<Ring color="#ffcc00" text="…" label="due soon" glow={0} />);

    await live.serve(omnifocus, LISTS);
    await live.fail(omnifocus, "OmniFocus is not running");
    await live.advance(OMNIFOCUS_CADENCE_MS);
    expect(live.key(0, 0).shows).toEqual(<Ring color="#ff3b30" text="2" label="past due (stale)" glow={1} breathe={1200} />);
    expect(live.key(0, 2).shows).toEqual(<Ring color="#ffcc00" text="1" label="due soon (stale)" glow={1} />);
  });

  it("never shows a zero when the first fetch fails", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T10:40" });
    await live.fail(omnifocus, "OmniFocus is not running");
    expect(live.key(0, 1).shows).toEqual(<Ring color="#ff9500" text="…" label="due today (stale)" glow={0} />);
  });

  it("tells the person to store the key when the secret is missing", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T10:40", missingSecrets: ["mactsApiKey"] });
    expect(live.key(0, 0).shows).toEqual(<Ring color="#8e8e93" text="…" label="store mactsApiKey" glow={0} />);
    expect(live.key(0, 2).texts).toContain("store mactsApiKey");
  });

  it("opens the first task of its own list on a tap", async () => {
    const live = await startDeck(deck, {
      at: "2026-11-02T10:40",
      data: [serving(omnifocus, { pastDue: [task("a"), task("b")], dueToday: [task("t")], dueSoon: [task("c")] })],
    });
    await live.key(0, 0).tap();
    await live.key(0, 1).tap();
    await live.key(0, 2).tap();
    expect(live.fired).toEqual([
      { action: "openUrl", payload: taskUrl("a") },
      { action: "openUrl", payload: taskUrl("t") },
      { action: "openUrl", payload: taskUrl("c") },
    ]);
  });

  it("opens Forecast on a tap when the list is empty", async () => {
    const live = await started();
    await live.key(0, 1).tap();
    expect(live.fired).toEqual([{ action: "openUrl", payload: "omnifocus:///forecast" }]);
  });

  it("opens Forecast on a tap when no data came, or the data is stale", async () => {
    const none = await startDeck(deck, { at: "2026-11-02T10:40" });
    await none.key(0, 0).tap();
    expect(none.fired).toEqual([{ action: "openUrl", payload: "omnifocus:///forecast" }]);

    const live = await started();
    await live.fail(omnifocus, "OmniFocus is not running");
    await live.advance(OMNIFOCUS_CADENCE_MS);
    await live.key(0, 0).tap();
    expect(live.fired).toEqual([{ action: "openUrl", payload: "omnifocus:///forecast" }]);
  });

  it("opens Forecast on a hold of any of the three, even with tasks", async () => {
    const live = await started();
    await live.key(0, 0).hold();
    await live.key(0, 1).hold();
    await live.key(0, 2).hold();
    expect(live.fired).toEqual([
      { action: "openUrl", payload: "omnifocus:///forecast" },
      { action: "openUrl", payload: "omnifocus:///forecast" },
      { action: "openUrl", payload: "omnifocus:///forecast" },
    ]);
  });

  it("draws as a key-sized image", async () => {
    const live = await started();
    expect(keySvg(live.key(0, 0).shows)).toContain('width="144" height="144"');
  });
});
