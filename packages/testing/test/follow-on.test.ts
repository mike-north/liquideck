/**
 * A follow-on: effects a press attaches to the `Do` an action call makes,
 * performed once that action's run has worked and never otherwise. The
 * deck under test is a small project in its places (`follow-on/`): the
 * Leave key's tap leaves the call and, once leaving has worked, ends the
 * deck's meeting mode and plays a chime. The source that leaves knows
 * nothing of the mode. Each expected value is written from the contract:
 * a run works when the test deck settles it (here, when the source it
 * expects a change of reports, or on `workRun`), fails on `failRun`, is never started when
 * its press is refused, and is aborted when a later run of its exclusive
 * group starts; `fired` lists every action in the order it started.
 *
 * @see ../../core/src/actions.ts `ActionDo.whenWorked`: what a follow-on is and when it is performed.
 * @see ../src/index.ts `TestDeck.fired`, `TestDeck.serve`, `TestDeck.failRun`, `TestDeck.workRun`.
 * @see ../../../deck-kit/skills/the-model/SKILL.md "Actions, and what they expect".
 */
import { join } from "node:path";

import { showPage } from "@liquideck/core";
import { describe, expect, it } from "vitest";

import { checkPlaces, startDeck } from "../src/index.js";
import deck from "./follow-on/src/deck.js";
import { calls, chime, leave, rejoin } from "./follow-on/src/sources/meeting.js";
import { mode } from "./follow-on/src/state/mode.js";

/** The local time the deck starts at. */
const AT = "2026-11-02T10:40";

describe("a follow-on on an action's Do", () => {
  it("is performed only after the action's run has worked", async () => {
    const live = await startDeck(deck, { at: AT });
    await live.key(0, 0).tap();
    // The run is open: the mode has not ended and the chime has not started.
    expect(live.key(0, 0).texts).toEqual(["meeting"]);
    expect(live.fired).toEqual([{ action: "leave" }]);
    // The app reports the user out of the call: the run has worked.
    await live.serve(calls, { inCall: false });
    expect(live.key(0, 0).texts).toEqual(["ended"]);
  });

  it("is performed, and the deck shows what it changed, once workRun works the run", async () => {
    const live = await startDeck(deck, { at: AT });
    await live.key(0, 0).tap();
    await live.workRun(leave);
    expect(live.key(0, 0).texts).toEqual(["ended"]);
    expect(live.fired).toEqual([{ action: "leave" }, { action: "chime" }]);
  });

  it("is not performed when the run fails", async () => {
    const live = await startDeck(deck, { at: AT });
    await live.key(0, 0).tap();
    await live.failRun(leave, "the app refused");
    expect(live.key(0, 0).texts).toEqual(["meeting"]);
    expect(live.fired).toEqual([{ action: "leave" }]);
    expect(live.logged).toEqual(["leave failed: the app refused"]);
  });

  it("is not performed when the run is refused", async () => {
    const live = await startDeck(deck, { at: AT });
    // The set names a page the deck lacks, so the whole set is refused: leave never starts.
    await expect(live.perform([leave().whenWorked([mode.end(), chime()]), showPage("nowhere")])).rejects.toThrow(/nowhere/);
    expect(live.fired).toEqual([]);
    await live.serve(calls, { inCall: false });
    expect(live.key(0, 0).texts).toEqual(["meeting"]);
    expect(live.fired).toEqual([]);
  });

  it("is not performed when the run is superseded", async () => {
    const live = await startDeck(deck, { at: AT });
    await live.key(0, 0).tap();
    // A run of the same exclusive group aborts leave's run before it has worked.
    await live.perform(rejoin());
    await live.serve(calls, { inCall: true });
    expect(live.key(0, 0).texts).toEqual(["meeting"]);
    expect(live.fired).toEqual([{ action: "leave" }, { action: "rejoin" }]);
  });

  it("shows its order in fired: the action at the press, the follow-on's action once the run has worked", async () => {
    const live = await startDeck(deck, { at: AT });
    await live.key(0, 0).tap();
    expect(live.fired).toEqual([{ action: "leave" }]);
    await live.serve(calls, { inCall: false });
    expect(live.fired).toEqual([{ action: "leave" }, { action: "chime" }]);
  });

  it("needs nothing of the deck in the source: the source imports no key and no UI state", async () => {
    // The places check's `sources-know-nothing-of-the-deck` rule: a module under src/sources/ imports nothing from src/keys/, src/state/, the roles, the style or the deck.
    expect(await checkPlaces(join(import.meta.dirname, "follow-on"))).toEqual([]);
  });
});
