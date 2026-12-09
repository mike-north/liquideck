/**
 * The reaction contract at its input and world-completion boundaries.
 * Initial reports seed history; later entries act without needing a frame.
 */
import { expect, it } from "vitest";
import { STREAM_DECK_PLUS_XL, action, defineActions, defineDeck, defineFeed, defineKeptSource, dial, mountDeck, page, reaction, state, stripLayer, type Connection } from "../../src/index.js";
import { MONDAY, flush, label, later, recordingWorld } from "./helpers.js";

const { mark } = defineActions({ mark: action<string>(() => undefined) });

it("closes a feed when its synchronous starting data makes a mount-time read throw", () => {
  const connections: Connection[] = [];
  const feed = defineFeed({ name: "startup", shape: { n: "integer" }, keep: 1, connect: () => new Promise(() => undefined) });
  const world = recordingWorld();
  const deck = defineDeck({
    device: STREAM_DECK_PLUS_XL, pages: [page("home", [])],
    reactions: [reaction({ read: view => {
      if (view.data(feed).value !== undefined) throw new Error("cannot read connected data");
      return undefined;
    }, enter: [] })],
  });
  expect(() => mountDeck(deck, {  at: MONDAY, world: { ...world.world, connect: (_source, connection) => { connections.push(connection); return new Promise(() => undefined); } } })).toThrow("cannot read connected data");
  expect(connections).toHaveLength(1);
  expect(connections[0]?.signal.aborted).toBe(true);
});

it.each(["turn", "press", "touch", "page"] as const)("enters from %s input without a redraw", kind => {
  const world = recordingWorld();
  const mode = state({ initial: false, on: { on: () => true } });
  const deck = mountDeck(defineDeck({
    device: STREAM_DECK_PLUS_XL, pages: [page("home", []), page("work", [])],
    dials: { 1: dial({ show: () => null, turn: () => mode.on(), press: mode.on() }) },
    strip: stripLayer({ show: () => label("touch"), tap: mode.on() }),
    reactions: [reaction({ read: view => (view.state(mode) || view.page === "work") ? "on" : undefined, enter: mark(kind) })],
  }), {  at: MONDAY, world: world.world });
  if (kind === "turn") deck.dialTurn(1, 1);
  else if (kind === "press") { deck.dialDown(1); deck.dialUp(1); }
  else if (kind === "touch") deck.touch(1);
  else deck.pageShown("work");
  expect(world.runs.map(({ request }) => request.payload)).toEqual([kind]);
});

it("enters from a dial slice touch when there is no strip layer", () => {
  const world = recordingWorld();
  const mode = state({ initial: false, on: { on: () => true } });
  const deck = mountDeck(defineDeck({
    device: STREAM_DECK_PLUS_XL, pages: [page("home", [])],
    dials: { 1: dial({ show: () => null, tap: mode.on() }) },
    reactions: [reaction({ read: view => view.state(mode) ? "on" : undefined, enter: mark("slice") })],
  }), {  at: MONDAY, world: world.world });
  deck.touch(1);
  expect(world.runs.map(({ request }) => request.payload)).toEqual(["slice"]);
});

it("enters from feed events immediately, including after an initial connection failure", async () => {
  const connections: Connection[] = [];
  const feed = defineFeed({ name: "updates", shape: { n: "integer" }, keep: 1, connect: () => new Promise(() => undefined) });
  const world = recordingWorld();
  const deck = mountDeck(defineDeck({
    device: STREAM_DECK_PLUS_XL, pages: [page("home", [])],
    reactions: [reaction({ read: view => view.data(feed).value?.at(-1)?.n, enter: n => mark(String(n)) })],
  }), {  at: MONDAY, world: { ...world.world, connect: (_source, connection) => {
    connections.push(connection);
    return connections.length === 1 ? Promise.reject(new Error("offline")) : new Promise(() => undefined);
  } }, log: () => undefined });
  await flush();
  deck.advanceTo(later(1_000));
  expect(connections).toHaveLength(2);
  connections[1]?.emit({ n: 3 });
  expect(world.runs.map(({ request }) => request.payload)).toEqual(["3"]);
  connections[1]?.emit({ n: 3 });
  expect(world.runs).toHaveLength(1);
});

it("reads a kept load's completion as a starting point without waiting for a frame", async () => {
  const loaded = Promise.withResolvers<unknown>();
  const source = defineKeptSource({ name: "loaded", shape: { n: "integer" }, initial: { n: 3 } });
  const readings: (number | undefined)[] = [];
  const world = recordingWorld();
  mountDeck(defineDeck({
    device: STREAM_DECK_PLUS_XL, pages: [page("home", [])],
    reactions: [reaction({ read: view => { const n = view.data(source).value?.n; readings.push(n); return n; }, enter: mark("never") })],
  }), {  at: MONDAY, world: { ...world.world, load: () => loaded.promise } });
  expect(readings).toEqual([undefined]);
  loaded.resolve({ n: 3 }); await flush();
  expect(readings).toEqual([undefined, 3]);
  expect(world.runs).toEqual([]);
});

it("enters from failed and recovered kept saves without a frame or input after completion", async () => {
  const source = defineKeptSource({ name: "saved", shape: { n: "integer" }, initial: { n: 0 } });
  const { write } = defineActions({ write: action(() => undefined, { expect: () => source.patch(() => ({ n: 1 })) }) });
  const world = recordingWorld();
  const deck = mountDeck(defineDeck({
    device: STREAM_DECK_PLUS_XL, pages: [page("home", [])],
    reactions: [reaction({ read: view => view.data(source).stale ? "offline" : "saved", enter: item => mark(item) })],
  }), {  at: MONDAY, world: world.world, log: () => undefined });
  await flush();
  world.failing.save = "disk unavailable";
  deck.perform(write());
  expect(world.runs.map(({ request }) => request.action)).toEqual(["write"]);
  await flush();
  expect(world.runs.map(({ request }) => request.payload)).toEqual([undefined, "offline"]);
  world.failing.save = undefined;
  deck.replugged();
  await flush();
  expect(world.runs.map(({ request }) => request.payload)).toEqual([undefined, "offline", "saved"]);
});

it("treats NaN as a new item on each tracked read, according to strict equality", () => {
  const world = recordingWorld();
  const deck = mountDeck(defineDeck({
    device: STREAM_DECK_PLUS_XL, pages: [page("home", [])],
    reactions: [reaction({ read: view => { view.now.getTime(); return NaN; }, enter: mark("NaN") })],
  }), {  at: MONDAY, world: world.world });
  deck.advanceTo(later(125)); deck.advanceTo(later(250));
  expect(world.runs.map(({ request }) => request.payload)).toEqual(["NaN", "NaN"]);
});

it("retires reactions while admitted work keeps its results and whenWorked follow-ons", async () => {
  const world = recordingWorld();
  const mode = state({ initial: 0, on: { next: (n: number) => n + 1 } });
  const logged: string[] = [];
  const deck = mountDeck(defineDeck({
    device: STREAM_DECK_PLUS_XL, pages: [page("home", [])],
    reactions: [reaction({ read: view => view.state(mode), enter: mark("reaction") })],
  }), {  at: MONDAY, world: world.world, log: line => { logged.push(line); } });
  deck.perform(mark("asked").whenWorked(mark("follow-on")));
  deck.handover.retire();
  expect(world.runs[0]?.request.context.signal.aborted).toBe(false);
  deck.perform(mode.next());
  expect(world.runs.map(({ request }) => request.payload)).toEqual(["asked"]);
  world.runs[0]?.work(mark("serial result")); await flush();
  expect(world.runs.map(({ request }) => request.payload)).toEqual(["asked", "serial result", "follow-on"]);
  expect(logged).toEqual([]);
  deck.handover.commit(); deck.perform(mode.next());
  expect(world.runs).toHaveLength(3);
});

it("starts an already-admitted press after its kept data loads even when retired", async () => {
  const loaded = Promise.withResolvers<unknown>();
  const source = defineKeptSource({ name: "waiting", shape: { n: "integer" }, initial: { n: 0 } });
  const { asked } = defineActions({ asked: action(() => undefined, { expect: () => source.patch(({ n }) => ({ n: n + 1 })) }) });
  const world = recordingWorld();
  const deck = mountDeck(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])] }), {  at: MONDAY, world: { ...world.world, load: () => loaded.promise } });
  deck.perform([asked(), asked()]);
  deck.handover.retire();
  expect(world.runs).toEqual([]);
  loaded.resolve({ n: 0 }); await flush();
  expect(world.runs.map(({ request }) => request.action)).toEqual(["asked", "asked"]);
  expect(world.runs.every(({ request }) => !request.context.signal.aborted)).toBe(true);
});
