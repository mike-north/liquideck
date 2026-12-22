/**
 * The OmniFocus rings, as the design says: each state's count in its
 * colour; zero dim and still, a count lit, past due with a count breathing;
 * `…` before OmniFocus first answers; the last counts kept, marked stale,
 * when it stops; OmniFocus opened on the ring's state by a hold, and
 * nothing done by a tap. Every expected picture is written from the design.
 *
 * @see ../src/keys/rings.tsx
 */
import { Ring } from "@liquideck/core";
import { serving, startDeck } from "@liquideck/testing";
import { describe, expect, it } from "vitest";

import deck from "../src/deck.js";
import { omnifocus } from "../src/sources/omnifocus.js";

const COUNTS = { pastDue: 3, dueToday: 0, dueSoon: 7 };

/** The deck on a weekday morning, with OmniFocus answering the counts above. */
const started = () => startDeck(deck, { at: "2026-11-02T10:40", data: [serving(omnifocus, COUNTS)] });

describe("the OmniFocus rings", () => {
  it("shows each state's count in its colour: past due breathing, zero dim, a count lit", async () => {
    const live = await started();
    expect(live.key(2, 0).shows).toEqual(<Ring color="#ff3b30" text="3" label="past due" glow={1} breathe={1200} />);
    expect(live.key(2, 1).shows).toEqual(<Ring color="#ff9500" text="0" label="due today" glow={0} />);
    expect(live.key(2, 2).shows).toEqual(<Ring color="#ffcc00" text="7" label="due soon" glow={1} />);
  });

  it("waits with a dim … for the first counts", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T10:40" });
    expect(live.key(2, 0).shows).toEqual(<Ring color="#ff3b30" text="…" label="past due" glow={0} />);
  });

  it("follows new counts: past due stops breathing at zero, due today lights up at two", async () => {
    const live = await started();
    await live.serve(omnifocus, { pastDue: 0, dueToday: 2, dueSoon: 7 });
    // The deck sees the new counts at its next fetch, one 30 s cadence later.
    await live.advance(30_000);
    expect(live.key(2, 0).shows).toEqual(<Ring color="#ff3b30" text="0" label="past due" glow={0} />);
    expect(live.key(2, 1).shows).toEqual(<Ring color="#ff9500" text="2" label="due today" glow={1} />);
  });

  it("keeps the last counts, marked stale, when OmniFocus stops answering", async () => {
    const live = await started();
    await live.fail(omnifocus, "OmniFocus is not running");
    await live.advance(30_000);
    expect(live.key(2, 0).shows).toEqual(<Ring color="#ff3b30" text="3" label="past due (stale)" glow={1} breathe={1200} />);
    expect(live.key(2, 2).texts).toEqual(["7", "due soon (stale)"]);
  });

  it("opens OmniFocus on the ring's state on a hold, and does nothing on a tap", async () => {
    const live = await started();
    await live.key(2, 0).tap();
    expect(live.fired).toEqual([]);
    await live.key(2, 0).hold();
    await live.key(2, 2).hold();
    expect(live.fired).toEqual([
      { action: "openOmniFocus", payload: "pastDue" },
      { action: "openOmniFocus", payload: "dueSoon" },
    ]);
  });
});
