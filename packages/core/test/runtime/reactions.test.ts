/**
 * Reactions obey the entry, starting-point, event and walk rules in
 * docs/research/reacting-to-data.md, and the commitment contract.
 * Expectations describe those rules, independently of runtime output.
 */
import { describe, expect, it } from "vitest";
import { STREAM_DECK_PLUS_XL, action, at, defineActions, defineDeck, defineFeed, defineKeptSource, defineSource, key, mountDeck, page, reaction, showPage, state, type Reaction, type View } from "../../src/index.js";
import { MONDAY, flush, later, recordingWorld } from "./helpers.js";

/** A deck-wide mode, independent of any visible control. */
const mode = state({ initial: 0, on: { set: (_: number, message: { readonly payload: number }) => message.payload } });
const { light, before } = defineActions({ light: action<string>(() => undefined), before: action(() => undefined) });
/** A deck with a hidden page: reactions belong to the deck, not its controls. */
const deckWith = (...reactions: readonly Reaction[]) => defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", []), page("work", [])], reactions });
/** The mode's item is defined only while on. */
const item = (view: View) => view.state(mode) || undefined;

describe("reaction entries", () => {
  it("counts a hand-over entry toward the once-per-event limit", () => {
    const read = (view: View) => view.state(mode) || undefined;
    const old = mountDeck(deckWith(reaction({ name: "mode", read, enter: [] })), {  at: MONDAY, world: recordingWorld().world });
    const world = recordingWorld();
    const logs: string[] = [];
    const candidate = mountDeck(deckWith(reaction({ name: "mode", read, enter: n => [light(String(n)), mode.set(n + 1)] })), {  at: later(20_000), world: world.world, committed: false, log: line => { logs.push(line); } });
    candidate.perform(mode.set(1));
    candidate.handover.commit(old.handover.retire());
    expect(world.runs.map(({ request }) => request.payload)).toEqual(["1"]);
    expect(logs).toContain("the reaction mode: entered again within one event; not performed");
    old.stop(); candidate.stop();
  });

  it.each([
    ["lost", false], ["twice", false], ["lost", true], ["twice", true],
  ] as const)("hands over skewed 30-second polls without a %s entry (clock: %s)", async (scenario, clock) => {
    const source = defineSource({ name: "calendar", shape: { on: "boolean" }, cadenceMs: 30_000, fetch: () => Promise.resolve({ on: false }) });
    const oldWorld = recordingWorld();
    const nextWorld = recordingWorld();
    const read = (view: View) => { if (clock && view.now.getTime() < 0) return undefined; return view.data(source).value?.on ? "meeting" : undefined; };
    const old = mountDeck(deckWith(reaction({ name: "lights", read, enter: light("old") })), {  at: MONDAY, world: oldWorld.world });
    oldWorld.answer(source, { on: false }); await flush();
    const candidate = mountDeck(deckWith(reaction({ name: "lights", read, enter: light("new") })), {  at: later(scenario === "lost" ? 20_000 : 25_000), world: nextWorld.world, committed: false });
    nextWorld.answer(source, { on: scenario === "lost" }); await flush();
    if (scenario === "twice") {
      old.advanceTo(later(30_000)); oldWorld.answer(source, { on: true }); await flush();
    }
    const committedAt = scenario === "lost" ? 22_000 : 32_000;
    if (clock) old.advanceTo(later(committedAt));
    candidate.advanceTo(later(committedAt));
    candidate.handover.commit(old.handover.retire());
    if (clock) candidate.advanceTo(later(committedAt + 125));
    expect([...oldWorld.runs, ...nextWorld.runs].map(({ request }) => request.payload)).toEqual([scenario === "lost" ? "new" : "old"]);
    candidate.advanceTo(later(scenario === "lost" ? 50_000 : 55_000));
    nextWorld.answer(source, { on: true }); await flush();
    expect([...oldWorld.runs, ...nextWorld.runs].map(({ request }) => request.payload)).toEqual([scenario === "lost" ? "new" : "old"]);
    old.stop(); candidate.stop();
  });

  it.each(["source", "derived", "renamed", "new"] as const)("starts fresh and names a %s reading at hand-over", async change => {
    const a = defineSource({ name: "calendar", shape: { on: "boolean", other: "boolean" }, fetch: () => Promise.resolve({ on: false, other: false }) });
    const b = defineSource({ name: "otherCalendar", shape: { on: "boolean", other: "boolean" }, fetch: () => Promise.resolve({ on: true, other: true }) });
    const read = (view: View) => view.data(a).value?.on ? "meeting" : undefined;
    const oldWorld = recordingWorld();
    const old = mountDeck(deckWith(...(change === "new" ? [] : [reaction({ name: "lights", read, enter: [] })])), {  at: MONDAY, world: oldWorld.world });
    if (change !== "new") { oldWorld.answer(a, { on: false, other: false }); await flush(); }
    const nextWorld = recordingWorld();
    const logs: string[] = [];
    const candidate = mountDeck(deckWith(reaction({ name: change === "renamed" ? "renamedLights" : "lights", read: change === "source" ? view => view.data(b).value?.on ? "meeting" : undefined : change === "derived" ? view => view.data(a).value?.other ? "meeting" : undefined : read, enter: light("never") })), {  at: later(20_000), world: nextWorld.world, committed: false, log: line => { logs.push(line); } });
    nextWorld.answer(change === "source" ? b : a, { on: true, other: true }); await flush();
    candidate.handover.commit(old.handover.retire());
    expect(nextWorld.runs).toEqual([]);
    expect(logs).toContain(`the reaction ${change === "renamed" ? "renamedLights" : "lights"}: starting fresh on push: ${change === "renamed" || change === "new" ? "no matching predecessor reaction" : "its reading changed"}`);
    old.stop(); candidate.stop();
  });

  it("keeps inherited history when a failed candidate poll only invalidates older cached data", async () => {
    const source = defineSource({ name: "calendar", shape: { on: "boolean" }, cadenceMs: 30_000, fetch: () => Promise.resolve({ on: false }) });
    const read = (view: View) => view.data(source).value?.on ? "meeting" : undefined;
    const oldWorld = recordingWorld();
    const nextWorld = recordingWorld();
    let fail = false;
    const old = mountDeck(deckWith(reaction({ name: "lights", read, enter: light("old") })), {  at: MONDAY, world: oldWorld.world });
    oldWorld.answer(source, { on: false }); await flush();
    const candidate = mountDeck(deckWith(reaction({ name: "lights", read, enter: light("new") })), {  at: later(25_000), world: { ...nextWorld.world, fetch: (...args) => fail ? Promise.reject(new Error("offline")) : nextWorld.world.fetch(...args) }, committed: false, log: () => undefined });
    nextWorld.answer(source, { on: false }); await flush();
    old.advanceTo(later(30_000)); oldWorld.answer(source, { on: true }); await flush();
    candidate.handover.commit(old.handover.retire());
    fail = true;
    candidate.advanceTo(later(55_000)); await flush();
    fail = false;
    candidate.replugged(); nextWorld.answer(source, { on: true }); await flush();
    expect([...oldWorld.runs, ...nextWorld.runs].map(({ request }) => request.payload)).toEqual(["old"]);
    old.stop(); candidate.stop();
  });

  it("waits for report catch-up before entries from explicit expected changes", async () => {
    const source = defineSource({ name: "calendar", shape: { on: "boolean" }, cadenceMs: 30_000, fetch: () => Promise.resolve({ on: false }) });
    const read = (view: View) => view.data(source).value?.on ? "meeting" : undefined;
    const { setMode } = defineActions({ setMode: action<boolean>(() => undefined, { expect: on => source.patch(() => ({ on })) }) });
    const oldWorld = recordingWorld();
    const nextWorld = recordingWorld();
    const old = mountDeck(deckWith(reaction({ name: "lights", read, enter: light("old") })), {  at: MONDAY, world: oldWorld.world });
    oldWorld.answer(source, { on: false }); await flush();
    const candidate = mountDeck(deckWith(reaction({ name: "lights", read, enter: light("new") })), {  at: later(25_000), world: nextWorld.world, committed: false });
    nextWorld.answer(source, { on: false }); await flush();
    old.advanceTo(later(30_000)); oldWorld.answer(source, { on: true }); await flush();
    candidate.handover.commit(old.handover.retire());
    candidate.advanceTo(later(32_000));
    candidate.perform(setMode(false)); candidate.perform(setMode(true));
    expect([...oldWorld.runs, ...nextWorld.runs].filter(({ request }) => request.action === "light").map(({ request }) => request.payload)).toEqual(["old"]);
    candidate.advanceTo(later(55_000)); nextWorld.answer(source, { on: true }); await flush();
    expect([...oldWorld.runs, ...nextWorld.runs].filter(({ request }) => request.action === "light").map(({ request }) => request.payload)).toEqual(["old"]);
    candidate.perform(setMode(false)); candidate.perform(setMode(true));
    expect([...oldWorld.runs, ...nextWorld.runs].filter(({ request }) => request.action === "light").map(({ request }) => request.payload)).toEqual(["old", "new"]);
    old.stop(); candidate.stop();
  });

  it.each([false, true])("tracks conditional reads during catch-up (source-free branch: %s)", async sourceFree => {
    const source = defineSource({ name: "calendar", shape: { on: "boolean" }, cadenceMs: 30_000, fetch: () => Promise.resolve({ on: false }) });
    const read = (view: View) => {
      const changed = view.now.getTime() - MONDAY.getTime() > 31_000;
      if (changed && sourceFree) return "clock";
      const on = view.data(source).value?.on;
      if (changed && view.state(mode) > 0) return "manual";
      return on ? "meeting" : undefined;
    };
    const oldWorld = recordingWorld();
    const nextWorld = recordingWorld();
    const old = mountDeck(deckWith(reaction({ name: "lights", read, enter: light("old") })), {  at: MONDAY, world: oldWorld.world });
    oldWorld.answer(source, { on: false }); await flush();
    const candidate = mountDeck(deckWith(reaction({ name: "lights", read, enter: it => light(`new:${it}`) })), {  at: later(25_000), world: nextWorld.world, committed: false });
    nextWorld.answer(source, { on: false }); await flush();
    old.advanceTo(later(30_000)); oldWorld.answer(source, { on: true }); await flush();
    candidate.handover.commit(old.handover.retire());
    candidate.advanceTo(later(32_000));
    candidate.advanceTo(later(55_000)); nextWorld.answer(source, { on: true }); await flush();
    expect([...oldWorld.runs, ...nextWorld.runs].map(({ request }) => request.payload)).toEqual(sourceFree ? ["old", "new:clock"] : ["old"]);
    old.stop(); candidate.stop();
  });

  it("performs after the event's own effects, in listing order, and only on a new defined item", () => {
    const world = recordingWorld();
    const deck = mountDeck(deckWith(
      reaction({ read: item, enter: (n) => light(String(n)) }),
      reaction({ read: item, enter: light("second") }),
    ), {  at: MONDAY, world: world.world });
    deck.perform([mode.set(1), before()]);
    expect(world.runs.map(({ request }) => [request.action, request.payload])).toEqual([["before", undefined], ["light", "1"], ["light", "second"]]);
    deck.frame(); deck.pageShown("work"); deck.replugged(); deck.advanceTo(later(1_000));
    deck.perform(mode.set(1));
    expect(world.runs).toHaveLength(3);
    deck.perform(mode.set(0)); deck.perform(mode.set(2));
    expect(world.runs.map(({ request }) => request.payload)).toEqual([undefined, "1", "second", "2", "second"]);
  });

  it("reacts to the end of a clock walk, skipping a state crossed in full", () => {
    const world = recordingWorld();
    const timed = reaction({ read: (view) => { const ms = view.now.getTime() - MONDAY.getTime(); return ms >= 1_000 && ms < 2_000 ? "meeting" : undefined; }, enter: light("clock") });
    const skipped = mountDeck(deckWith(timed), {  at: MONDAY, world: world.world });
    expect(skipped.nextDue()).toEqual(later(125));
    skipped.advanceTo(later(3_000));
    expect(world.runs).toEqual([]);
    const entered = mountDeck(deckWith(timed), {  at: MONDAY, world: world.world });
    entered.advanceTo(later(1_500));
    expect(world.runs.map(({ request }) => request.payload)).toEqual(["clock"]);
    entered.advanceTo(later(1_875));
    expect(world.runs).toHaveLength(1);
  });

  it("uses each source's first report as a starting point, including recovery from an initial failure", async () => {
    const source = defineSource({ name: "meeting", shape: { on: "boolean" }, fetch: () => Promise.resolve({ on: true }) });
    let fail = true;
    const world = recordingWorld();
    const deck = mountDeck(deckWith(reaction({ read: (view) => view.data(source).value?.on ? "on" : undefined, enter: light("reported") })), {
      at: MONDAY, world: { ...world.world, fetch: () => fail ? Promise.reject(new Error("offline")) : Promise.resolve({ on: true }) }, log: () => undefined,
    });
    await flush();
    fail = false;
    deck.replugged(); await flush();
    expect(world.runs).toEqual([]);
  });

  it("does not let a feed's mount-time connection swallow a later press", () => {
    const source = defineFeed({ name: "connected", shape: { n: "integer" }, keep: 3, connect: () => new Promise(() => undefined) });
    const world = recordingWorld();
    const deck = mountDeck(deckWith(reaction({
      read: (view) => { view.data(source); return item(view); },
      enter: light("pressed"),
    })), {  at: MONDAY, world: world.world });
    deck.perform(mode.set(1));
    expect(world.runs.map(({ request }) => request.payload)).toEqual(["pressed"]);
  });

  it("does not suppress a press made before the first report", async () => {
    const source = defineSource({ name: "late", shape: { on: "boolean" }, fetch: () => Promise.resolve({ on: false }) });
    const world = recordingWorld();
    const deck = mountDeck(deckWith(reaction({ read: (view) => view.data(source).value?.on || view.state(mode) > 0 ? "on" : undefined, enter: light("pressed") })), {  at: MONDAY, world: world.world });
    deck.perform(mode.set(1));
    expect(world.runs.map(({ request }) => request.payload)).toEqual(["pressed"]);
    world.answer(source, { on: true }); await flush();
    expect(world.runs).toHaveLength(1);
  });

  it("treats a kept source's load as its first report", async () => {
    const source = defineKeptSource({ name: "keptMode", shape: { on: "boolean" }, initial: { on: true } });
    const world = recordingWorld();
    mountDeck(deckWith(reaction({ read: (view) => view.data(source).value?.on ? "on" : undefined, enter: light("loaded") })), {  at: MONDAY, world: world.world });
    await flush();
    expect(world.runs).toEqual([]);
  });

  it("tracks reads and does not reread for unrelated state or redraws", () => {
    let reads = 0;
    const world = recordingWorld();
    const watched = reaction({ read: (view) => { reads += 1; return item(view); }, enter: [] });
    const deck = mountDeck(deckWith(watched), {  at: MONDAY, world: world.world });
    const other = state({ initial: 0, on: { add: (n: number) => n + 1 } });
    deck.frame(); deck.advanceTo(later(1_000)); deck.perform(other.add());
    expect(reads).toBe(1);
    deck.perform(mode.set(1));
    expect(reads).toBe(2);
  });

  it("performs each reaction at most once in one event, and logs a re-entry", () => {
    const logged: string[] = [];
    const world = recordingWorld();
    const deck = mountDeck(deckWith(
      reaction({ name: "meeting", read: item, enter: (n) => [light(String(n)), mode.set(n + 1)] }),
    ), {  at: MONDAY, world: world.world, log: (line) => { logged.push(line); } });
    deck.perform(mode.set(1));
    expect(world.runs.map(({ request }) => request.payload)).toEqual(["1"]);
    expect(logged).toEqual(["the reaction meeting: entered again within one event; not performed"]);
    deck.frame();
    expect(logged).toHaveLength(1);
  });

  it("allows messages and page changes, and observes changes from an earlier reaction", () => {
    const world = recordingWorld();
    const deck = mountDeck(deckWith(
      reaction({ read: item, enter: [mode.set(2), showPage("work")] }),
      reaction({ read: (view) => view.state(mode) === 2 && view.page === "work" ? "ready" : undefined, enter: light("ready") }),
    ), {  at: MONDAY, world: world.world, log: () => undefined });
    deck.perform(mode.set(1));
    expect(deck.page).toBe("work");
    expect(world.runs.map(({ request }) => request.payload)).toEqual(["ready"]);
  });

  it("logs refused effects as one set and does not retry the entry", () => {
    const logged: string[] = [];
    const world = recordingWorld();
    const deck = mountDeck(deckWith(reaction({ name: "badPage", read: item, enter: [light("never"), showPage("missing")] })), {  at: MONDAY, world: world.world, log: (line) => { logged.push(line); } });
    deck.perform(mode.set(1)); deck.advanceTo(later(1_000)); deck.frame();
    expect(world.runs).toEqual([]);
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatch(/^the reaction badPage: .*missing/);
  });

  it("does not retry a failed action while the item stays the same", async () => {
    const world = recordingWorld();
    const logged: string[] = [];
    const deck = mountDeck(deckWith(reaction({ read: item, enter: light("once") })), {  at: MONDAY, world: world.world, log: (line) => { logged.push(line); } });
    deck.perform(mode.set(1)); world.runs[0]?.fail("offline"); await flush();
    deck.advanceTo(later(1_000)); deck.frame();
    expect(world.runs).toHaveLength(1);
    expect(logged).toEqual(["light failed: offline"]);
  });

  it("refuses duplicates and a read that throws at mount", () => {
    const world = recordingWorld();
    const same = reaction({ read: item, enter: [] });
    expect(() => mountDeck(deckWith(same, same), {  at: MONDAY, world: world.world })).toThrow(/reaction.*twice/i);
    expect(() => mountDeck(deckWith(reaction({ read: () => { throw new Error("broken read"); }, enter: [] })), {  at: MONDAY, world: world.world })).toThrow("broken read");
  });

  it("logs a later throwing read once per reason, keeps its item, and recovers", () => {
    const logged: string[] = [];
    const world = recordingWorld();
    const deck = mountDeck(deckWith(reaction({ name: "fragile", read: (view) => {
      const n = view.state(mode);
      if (n === 1 || n === 2) throw new Error("broken read");
      return n || undefined;
    }, enter: (n) => light(String(n)) })), {  at: MONDAY, world: world.world, log: (line) => { logged.push(line); } });
    deck.perform(mode.set(3));
    deck.perform(mode.set(1)); deck.perform(mode.set(2));
    expect(logged).toEqual(["the reaction fragile: broken read"]);
    deck.perform(mode.set(3));
    expect(world.runs.map(({ request }) => request.payload)).toEqual(["3"]);
  });

  it("reads and performs nothing after stop, including commit", () => {
    let reads = 0;
    const world = recordingWorld();
    const deck = mountDeck(deckWith(reaction({ read: (view) => { reads += 1; return view.now.getTime(); }, enter: light("never") })), {  at: MONDAY, world: world.world, committed: false });
    deck.stop(); deck.handover.commit(); deck.advanceTo(later(1_000)); deck.frame();
    expect(reads).toBe(1);
    expect(world.runs).toEqual([]);
  });

  it("defers reactions until commitment and uses commitment's state as a starting point", () => {
    const world = recordingWorld();
    const deck = mountDeck(deckWith(reaction({ read: item, enter: (n) => light(String(n)) })), {  at: MONDAY, world: world.world, committed: false });
    deck.perform(mode.set(1)); deck.frame();
    expect(world.runs).toEqual([]);
    deck.handover.commit();
    expect(world.runs).toEqual([]);
    deck.perform(mode.set(2));
    expect(world.runs.map(({ request }) => request.payload)).toEqual(["2"]);
    deck.handover.commit(); deck.perform(mode.set(3));
    expect(world.runs.map(({ request }) => request.payload)).toEqual(["2", "3"]);
  });

  it("takes a first report after commitment as a starting point", async () => {
    const source = defineSource({ name: "lateCommit", shape: { on: "boolean" }, fetch: () => Promise.resolve({ on: true }) });
    const world = recordingWorld();
    const deck = mountDeck(deckWith(reaction({ read: (view) => view.data(source).value?.on ? "on" : undefined, enter: light("never") })), {  at: MONDAY, world: world.world, committed: false });
    deck.handover.commit();
    world.answer(source, { on: true }); await flush();
    expect(world.runs).toEqual([]);
  });

  it("performs and logs an explicit run result while uncommitted without replaying it at commitment", async () => {
    const world = recordingWorld();
    const logged: string[] = [];
    const deck = mountDeck(deckWith(), {  at: MONDAY, world: world.world, committed: false, log: line => { logged.push(line); } });
    deck.perform(before().whenWorked(light("requested follow-on")));
    world.runs[0]?.work(light("follow-on"));
    await flush();
    expect(world.runs.map(({ request }) => request.action)).toEqual(["before", "light", "light"]);
    expect(logged).toEqual([
      "the run of before: performing requested effects while the deck is uncommitted",
      "the follow-on of before: performing requested effects while the deck is uncommitted",
    ]);
    deck.handover.commit();
    expect(world.runs).toHaveLength(3);
  });

  it("reads initial state at mount without entering, even when already committed", () => {
    const world = recordingWorld();
    mountDeck(deckWith(reaction({ read: () => "already", enter: light("never") })), {  at: MONDAY, world: world.world });
    expect(world.runs).toEqual([]);
  });

  it("includes all effects of a key release before its reactions", () => {
    const world = recordingWorld();
    const control = key({ show: () => null, tap: mode.set(1), up: [before(), mode.set(2)] });
    const deck = mountDeck(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [at(0, 0, control)])], reactions: [reaction({ read: item, enter: (n) => light(String(n)) })] }), {  at: MONDAY, world: world.world });
    deck.keyDown(0, 0); deck.keyUp(0, 0);
    expect(world.runs.map(({ request }) => [request.action, request.payload])).toEqual([["before", undefined], ["light", "2"]]);
  });
});
