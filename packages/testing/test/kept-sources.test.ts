/**
 * Kept sources on the test deck. The test deck holds kept sources in
 * memory, starts each at its `initial` unless served, applies a press's
 * change at the press, and takes it back when the test fails the run.
 * Every expectation comes from `docs/research/kept-sources.md` §7 (the test
 * deck's table) and §9 (`@liquideck/testing`: no new member, the changed
 * meanings of `serving`, `serve`, `fail`, `emit`, `disconnect`, `replug`,
 * and `read` covering kept sources).
 *
 * @see ../../../docs/research/kept-sources.md
 */
import { STREAM_DECK_PLUS_XL, action, at, defineActions, defineDeck, defineKeptSource, key, page, type Feed, type Node } from "@liquideck/core";
import { describe, expect, it } from "vitest";

import { serving, startDeck } from "../src/index.js";

const AT = "2026-11-02T10:40";

const label = (text: string): Node => ({ type: "text", x: 72, y: 72, children: [text] });

const focus = defineKeptSource({
  name: "focus",
  shape: { "endsAt?": "date", "pausedLeftMs?": "integer" },
  initial: { endsAt: undefined, pausedLeftMs: undefined },
});

const ENDS = new Date("2026-11-02T11:05:00.000Z");

const { startFocus, pauseFocus } = defineActions(
  { exclusive: true },
  {
    startFocus: action<{ readonly endsAt: Date }>(() => undefined, { expect: ({ endsAt }) => focus.patch(() => ({ endsAt, pausedLeftMs: undefined })) }),
    pauseFocus: action<number>(() => undefined, { expect: (left) => focus.patch(() => ({ endsAt: undefined, pausedLeftMs: left })) }),
  },
);

/** One key that shows the focus timer: running, paused, or stopped, and stale or expected. */
const timer = key({
  read: (view) => view.data(focus),
  show: ({ value, stale, expected }) => {
    const what = value === undefined ? "…" : value.endsAt !== undefined ? "running" : value.pausedLeftMs !== undefined ? `paused ${String(value.pausedLeftMs)}` : "stopped";
    return label(`${what}${stale ? " stale" : ""}${expected ? " expected" : ""}`);
  },
  tap: startFocus({ endsAt: ENDS }),
  hold: pauseFocus(42_000),
});

const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, timer)])] });

describe("a kept source on the test deck (§7)", () => {
  it.each(["serving", "unread serve"] as const)("checks %s data before a class can be flattened", async (how) => {
    class Entry {
      readonly ended = true;
      readonly extra = 3;
    }
    const work = defineKeptSource({ name: "work", shape: { ended: "boolean", extra: "integer" }, initial: { ended: false, extra: 0 } });
    const running = await startDeck(deck, { at: AT, ...(how === "serving" ? { data: [serving(work, new Entry())] } : {}) });
    if (how === "unread serve") await running.serve(work, new Entry());
    expect((await running.read(work)).value).toEqual({ ended: false, extra: 0 });
    expect(running.logged).toHaveLength(1);
    expect(running.logged[0]).toContain("work: what was kept does not fit its shape ($: kept data must be plain data");
    expect(running.logged[0]).toContain("starting from its initial value");
  });

  it("checks an accessor in starting data without reading it", async () => {
    let reads = 0;
    const data = { endsAt: undefined, get pausedLeftMs() { reads += 1; return 42; } };
    const running = await startDeck(deck, { at: AT, data: [serving(focus, data)] });
    expect(running.key(0, 0).texts).toEqual(["stopped"]);
    expect(reads).toBe(0);
    expect(running.logged).toHaveLength(1);
    expect(running.logged[0]).toContain("$.pausedLeftMs: kept data must be plain data");
    expect(running.logged[0]).toContain("an accessor field was given");
  });

  it("refuses symbol metadata in starting data instead of discarding it", async () => {
    const running = await startDeck(deck, { at: AT, data: [serving(focus, { endsAt: undefined, pausedLeftMs: 42, [Symbol("metadata")]: true })] });
    expect(running.key(0, 0).texts).toEqual(["stopped"]);
    expect(running.logged).toHaveLength(1);
    expect(running.logged[0]).toContain("a symbol-keyed field was given");
  });

  it("omits an undefined optional field from starting data as storage does", async () => {
    const running = await startDeck(deck, { at: AT, data: [serving(focus, { endsAt: ENDS, pausedLeftMs: undefined })] });
    const data = (await running.read(focus)).value;
    expect(data).toStrictEqual({ endsAt: ENDS });
    expect(Object.hasOwn(data ?? {}, "pausedLeftMs")).toBe(false);
  });

  it("reads a served negative zero as the zero storage keeps", async () => {
    const running = await startDeck(deck, { at: AT, data: [serving(focus, { endsAt: undefined, pausedLeftMs: -0 })] });
    expect((await running.read(focus)).value?.pausedLeftMs).toBe(0);
    expect(running.logged).toEqual([]);
  });

  it.each([
    ["forged", () => Object.create(Date.prototype) as Date],
    ["proxied", () => new Proxy(new Date(ENDS), {})],
  ] as const)("settles a %s Date in starting data by using initial and logging a refusal", async (_kind, makeDate) => {
    const running = await startDeck(deck, { at: AT, data: [serving(focus, { endsAt: makeDate(), pausedLeftMs: undefined })] });
    expect(running.key(0, 0).texts).toEqual(["stopped"]);
    expect((await running.read(focus)).value).toStrictEqual({ endsAt: undefined, pausedLeftMs: undefined });
    expect(running.logged).toHaveLength(1);
    expect(running.logged[0]).toContain("$.endsAt: kept data must be plain data");
    expect(running.logged[0]).toContain("starting from its initial value");
  });

  it.each(["revoked", "throwing prototype"] as const)("settles %s starting data and permits the next press", async (kind) => {
    const date = Proxy.revocable(new Date(ENDS), {});
    date.revoke();
    const endsAt = kind === "revoked" ? date.proxy : new Proxy(new Date(ENDS), { getPrototypeOf: () => { throw new Error("PRIVATE_TRAP_DETAIL"); } });
    const running = await startDeck(deck, { at: AT, data: [serving(focus, { endsAt, pausedLeftMs: undefined })] });
    expect(running.key(0, 0).texts).toEqual(["stopped"]);
    expect((await running.read(focus)).value).toStrictEqual({ endsAt: undefined, pausedLeftMs: undefined });
    expect(running.logged).toHaveLength(1);
    expect(running.logged[0]).toContain("$.endsAt: kept data must be plain data");
    expect(running.logged[0]).toContain("starting from its initial value");
    expect(running.logged[0]).not.toContain("PRIVATE_TRAP_DETAIL");
    await running.key(0, 0).tap();
    expect((await running.read(focus)).value?.endsAt).toEqual(ENDS);
    expect(running.fired).toEqual([{ action: "startFocus", payload: { endsAt: ENDS } }]);
  });

  it("starts from initial and diagnoses an invalid Date in starting data", async () => {
    const running = await startDeck(deck, { at: AT, data: [serving(focus, { endsAt: new Date("nope"), pausedLeftMs: undefined })] });
    expect(running.key(0, 0).texts).toEqual(["stopped"]);
    expect(running.logged).toEqual(["focus: what was kept does not fit its shape ($.endsAt: expected a date, got Date(invalid)); starting from its initial value"]);
  });

  it("takes back a failed end while keeping a later annotation", async () => {
    const work = defineKeptSource({ name: "work", shape: { ended: "boolean", extra: "integer" }, initial: { ended: false, extra: 0 } });
    const { end, annotate } = defineActions({
      end: action(() => undefined, { expect: () => work.patch((data) => ({ ...data, ended: true })) }),
      annotate: action(() => undefined, { expect: () => work.patch((data) => ({ ...data, extra: 7 })) }),
    });
    const status = key({ read: (view) => view.data(work), show: ({ value }) => label(`${String(value?.ended)} ${String(value?.extra)}`), tap: end(), hold: annotate() });
    const project = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, status)])] });
    const running = await startDeck(project, { at: AT });
    await running.key(0, 0).tap();
    await running.key(0, 0).hold();
    await running.workRun(annotate);
    await running.failRun(end, "ending failed");
    expect((await running.read(work)).value).toEqual({ ended: false, extra: 7 });
    expect(running.key(0, 0).texts).toEqual(["false 7"]);
    expect(running.logged).toEqual(["end failed: ending failed"]);
  });

  it("starts at initial, with nothing served", async () => {
    const running = await startDeck(deck, { at: AT });
    expect(running.key(0, 0).texts).toEqual(["stopped"]);
    expect(await running.read(focus)).toEqual({ value: { endsAt: undefined, pausedLeftMs: undefined }, stale: false, expected: false, missingSecret: undefined });
  });

  it("starts with what serving sets as kept, as after a restart mid-timer", async () => {
    const running = await startDeck(deck, { at: AT, data: [serving(focus, { endsAt: ENDS, pausedLeftMs: undefined })] });
    expect(running.key(0, 0).texts).toEqual(["running"]);
    expect((await running.read(focus)).value?.endsAt).toEqual(ENDS);
  });

  it("applies a press's change at the press, records the run, and keeps it open", async () => {
    const running = await startDeck(deck, { at: AT });
    await running.key(0, 0).tap();
    expect(running.key(0, 0).texts).toEqual(["running expected"]);
    expect(running.fired).toEqual([{ action: "startFocus", payload: { endsAt: ENDS } }]);
    expect((await running.read(focus)).value).toEqual({ endsAt: ENDS });
  });

  it("takes the change back when the test fails the run, as live", async () => {
    const running = await startDeck(deck, { at: AT });
    await running.key(0, 0).tap();
    await running.failRun(startFocus, "Do Not Disturb would not turn on");
    expect(running.key(0, 0).texts).toEqual(["stopped"]);
    expect(running.logged).toEqual(["startFocus failed: Do Not Disturb would not turn on"]);
  });

  it("supersedes in an exclusive group: the later press's change is what is kept", async () => {
    const running = await startDeck(deck, { at: AT });
    await running.key(0, 0).tap();
    await running.key(0, 0).hold();
    expect(running.key(0, 0).texts).toEqual(["paused 42000 expected"]);
  });

  it("takes a superseded run's change back before the superseding press applies its own", async () => {
    const taps = defineKeptSource({ name: "taps", shape: { count: "integer" }, initial: { count: 0 } });
    const { add } = defineActions({ exclusive: true }, { add: action(() => undefined, { expect: () => taps.patch(({ count }) => ({ count: count + 1 })) }) });
    const running = await startDeck(deck, { at: AT });
    await running.read(taps);
    await running.perform(add());
    await running.perform(add());
    // With no take-back the second press would count from 1, and keep 2.
    expect(await running.read(taps)).toMatchObject({ value: { count: 1 }, expected: true });
  });

  it("delivers effects with no key, and read sees what is kept", async () => {
    const running = await startDeck(deck, { at: AT });
    await running.perform(pauseFocus(42_000));
    expect((await running.read(focus)).value).toEqual({ endsAt: undefined, pausedLeftMs: 42_000 });
  });

  it("serve stands in for a mid-run write: it settles as worked the open runs that expect it, then sets what is kept", async () => {
    const running = await startDeck(deck, { at: AT });
    await running.key(0, 0).tap();
    await running.serve(focus, { endsAt: undefined, pausedLeftMs: 1_000 });
    expect(running.key(0, 0).texts).toEqual(["paused 1000"]);
    await expect(running.failRun(startFocus, "too late")).rejects.toThrow("No run of startFocus is open to fail.");
    expect(running.fired).toEqual([{ action: "startFocus", payload: { endsAt: ENDS } }]);
    expect(running.logged).toEqual([]);
  });

  it("serve sets what is kept with no run open", async () => {
    const running = await startDeck(deck, { at: AT });
    await running.serve(focus, { endsAt: ENDS, pausedLeftMs: undefined });
    expect(running.key(0, 0).texts).toEqual(["running"]);
    expect(running.fired).toEqual([]);
  });

  it("refuses to serve data outside the kept source's shape, and keeps what it held", async () => {
    const running = await startDeck(deck, { at: AT });
    const refused = running.serve(focus, { endsAt: undefined, pausedLeftMs: 1.5 });
    await expect(refused).rejects.toThrow("focus: a write outside its shape was refused: $.pausedLeftMs: expected an integer, got 1.5");
    await expect(refused).rejects.not.toBeInstanceOf(TypeError);
    expect(running.key(0, 0).texts).toEqual(["stopped"]);
  });

  it("fail makes it stale at its next save, with the last value held, until the next serve", async () => {
    const running = await startDeck(deck, { at: AT });
    await running.key(0, 0).tap();
    await running.fail(focus, "disk full");
    expect(running.key(0, 0).texts).toEqual(["running expected"]);
    await running.key(0, 0).hold();
    expect(running.key(0, 0).texts).toEqual(["paused 42000 stale expected"]);
    await running.serve(focus, { endsAt: undefined, pausedLeftMs: 5_000 });
    expect(running.key(0, 0).texts).toEqual(["paused 5000"]);
    expect(running.logged).toEqual(["focus: could not be kept: disk full", "focus: recovered"]);
  });

  it("a refused serve still ends a fail: the next save works", async () => {
    const running = await startDeck(deck, { at: AT });
    await running.key(0, 0).tap();
    await running.fail(focus, "disk full");
    await expect(running.serve(focus, { endsAt: undefined, pausedLeftMs: 1.5 })).rejects.toThrow(/pausedLeftMs/);
    await running.key(0, 0).hold();
    expect(running.key(0, 0).texts).toEqual(["paused 42000 expected"]);
    expect(running.logged).toEqual([]);
  });

  it("serve heals a kept source failed before the deck first read it", async () => {
    const running = await startDeck(deck, { at: AT, data: [serving(focus, { endsAt: ENDS, pausedLeftMs: undefined })] });
    const unread = defineKeptSource({ name: "unread", shape: { n: "integer" }, initial: { n: 0 } });
    await running.fail(unread, "permission denied");
    expect((await running.read(unread)).stale).toBe(true);
    await running.serve(unread, { n: 7 });
    expect(await running.read(unread)).toEqual({ value: { n: 7 }, stale: false, expected: false, missingSecret: undefined });
    expect(running.logged).toEqual(["unread: could not be read: permission denied", "unread: recovered"]);
  });

  it("serve before the deck has read a kept source sets what the deck reads first", async () => {
    const unread = defineKeptSource({ name: "unread", shape: { n: "integer" }, initial: { n: 0 } });
    const running = await startDeck(deck, { at: AT });
    await running.serve(unread, { n: 7 });
    expect((await running.read(unread)).value).toEqual({ n: 7 });
  });

  it("serve before the deck has read a kept source does not refuse data outside the shape: the deck starts from initial and logs why", async () => {
    const unread = defineKeptSource({ name: "unread", shape: { n: "integer" }, initial: { n: 0 } });
    const running = await startDeck(deck, { at: AT });
    await running.serve(unread, { n: 1.5 });
    expect((await running.read(unread)).value).toEqual({ n: 0 });
    expect(running.logged).toEqual(["unread: what was kept does not fit its shape ($.n: expected an integer, got 1.5); starting from its initial value"]);
  });

  it("starts a kept source served outside its shape from the start at initial, and logs why", async () => {
    const running = await startDeck(deck, { at: AT, data: [serving(focus, { endsAt: undefined, pausedLeftMs: 1.5 })] });
    expect(running.key(0, 0).texts).toEqual(["stopped"]);
    expect(running.logged).toEqual(["focus: what was kept does not fit its shape ($.pausedLeftMs: expected an integer, got 1.5); starting from its initial value"]);
  });

  it("a refused serve leaves the open runs that expect the kept source open", async () => {
    const running = await startDeck(deck, { at: AT });
    await running.key(0, 0).tap();
    await expect(running.serve(focus, { endsAt: undefined, pausedLeftMs: 1.5 })).rejects.toThrow(/pausedLeftMs/);
    expect(running.key(0, 0).texts).toEqual(["running expected"]);
    await running.failRun(startFocus, "no");
    expect(running.key(0, 0).texts).toEqual(["stopped"]);
  });

  it("fail before the deck reads a kept source makes it unreadable: no value, stale", async () => {
    const unread = defineKeptSource({ name: "unread", shape: { n: "integer" }, initial: { n: 0 } });
    const running = await startDeck(deck, { at: AT });
    await running.fail(unread, "permission denied");
    expect(await running.read(unread)).toEqual({ value: undefined, stale: true, expected: false, missingSecret: undefined });
    expect(running.logged).toEqual(["unread: could not be read: permission denied"]);
  });

  it("does not count fail as a write: a failed run's change is still taken back", async () => {
    const running = await startDeck(deck, { at: AT });
    await running.key(0, 0).tap();
    await running.fail(focus, "disk full");
    await running.failRun(startFocus, "no");
    expect(running.key(0, 0).texts).toEqual(["stopped stale"]);
  });

  it("leaves kept data alone at a replug", async () => {
    const running = await startDeck(deck, { at: AT });
    await running.key(0, 0).tap();
    await running.replug();
    expect(running.key(0, 0).texts).toEqual(["running expected"]);
  });

  it("refuses emit and disconnect for a kept source", async () => {
    const running = await startDeck(deck, { at: AT });
    const asFeed = focus as unknown as Feed<unknown>;
    await expect(running.emit(asFeed, {})).rejects.toThrow(TypeError);
    await expect(running.disconnect(asFeed)).rejects.toThrow(TypeError);
  });

  it("keeps each test deck's kept data to itself", async () => {
    const first = await startDeck(deck, { at: AT });
    await first.key(0, 0).tap();
    const second = await startDeck(deck, { at: AT });
    expect(second.key(0, 0).texts).toEqual(["stopped"]);
  });
});

describe("kept source names on the test deck (§9 KeptSourceSpec.name)", () => {
  it("keeps two kept sources whose names differ only by case apart, as the device does", async () => {
    const Focus = defineKeptSource({ name: "Focus", shape: { n: "integer" }, initial: { n: 0 } });
    const both = key({ read: (view) => [view.data(focus).value?.pausedLeftMs, view.data(Focus).value?.n], show: ([left, n]) => label(`${String(left)} ${String(n)}`) });
    const twins = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, both)])] });
    const running = await startDeck(twins, { at: AT, data: [serving(focus, { endsAt: undefined, pausedLeftMs: 5_000 }), serving(Focus, { n: 7 })] });
    expect(running.key(0, 0).texts).toEqual(["5000 7"]);
    expect((await running.read(focus)).value).toEqual({ endsAt: undefined, pausedLeftMs: 5_000 });
    expect((await running.read(Focus)).value).toEqual({ n: 7 });
  });
});
