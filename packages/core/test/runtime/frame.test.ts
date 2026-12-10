/**
 * The surface contract: what a surface tells a running deck and what the
 * deck hands back in a frame.
 *
 * Inbound, a key or dial goes down and comes up as two inputs, and the deck
 * measures the press on its own clock: up before `HOLD_MS` is a tap, at or
 * after it a hold. A dial turns, the strip is touched, the device flips to
 * a page, a control appears or disappears, the device is replugged.
 * Outbound, `frame()` holds every control in view whose image is not the
 * one last given, so a still control is drawn again only when its tree or
 * where its animations rest changes; a moving one on the frame tick, or on the beat when more trees move than the app's image
 * queue takes at the frame rate. `describeDeck` is what a surface lays
 * itself out from before the deck runs.
 *
 * @see https://docs.elgato.com/streamdeck/sdk/references/events-received — the device events a surface turns into these inputs
 */
import { describe, expect, it, vi } from "vitest";

import {
  BEAT_MS,
  FRAME_MS,
  HOLD_MS,
  STREAM_DECK_PLUS_XL,
  across,
  action,
  at,
  defineActions,
  defineDeck,
  defineFeed,
  defineSource,
  describeDeck,
  dial,
  key,
  mountDeck,
  page,
  showPage,
  state,
  stripLayer,
  type Control,
  type Message,
  type Node,
  type Placement,
} from "../../src/index.js";
import * as motion from "../../src/draw/motion.js";
import { MONDAY, hold, label, later, onePage, oneKey, recordingWorld, tap } from "./helpers.js";

const mount = (deck: Parameters<typeof mountDeck>[0]) => mountDeck(deck, {  at: MONDAY, world: recordingWorld().world });

/** A tree that is always moving: a label turning once a second. */
const turning = (text: string): Node => ({ type: "animate", period: 1_000, rotate: [0, 360], children: [label(text)] });

/** The controls of a frame, as `key r,c` and `slice n`. */
const names = (changed: readonly { control: Control }[]) =>
  changed.map(({ control }) => (control.kind === "key" ? `key ${String(control.row)},${String(control.column)}` : `slice ${String(control.dial)}`));

/** A placement at every cell of the grid, made by `make` from its row and column. */
const everywhere = (make: (row: number, column: number) => Parameters<typeof at>[2]): Placement[] =>
  Array.from({ length: 4 }, (_, row) => Array.from({ length: 9 }, (__, column) => at(row, column, make(row, column)))).flat();

/** A state holding a string, and a key showing it and setting it on a tap. */
const noting = () => {
  const note = state({ initial: "initial", on: { set: (_: string, { payload }: Message<string>) => payload } });
  return { note, shows: (value: string) => key({ read: (view) => view.state(note), show: (n) => label(n), tap: note.set(value) }) };
};

describe("a frame", () => {
  it("first holds every key of the page showing, and the strip's six slices only when the deck draws on the strip", () => {
    const keysOnly = mount(oneKey(key({ show: () => label("x") })));
    const first = keysOnly.frame();
    expect(first.page).toBe("p");
    expect(first.changed).toHaveLength(36);
    expect(first.changed.every(({ control }) => control.kind === "key")).toBe(true);
    expect(first.changed[0]?.image.startsWith("data:image/svg+xml;base64,")).toBe(true);

    const withDial = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [])], dials: { 3: dial({ show: () => label("d") }) } }));
    expect(names(withDial.frame().changed).filter((name) => name.startsWith("slice"))).toEqual(["slice 1", "slice 2", "slice 3", "slice 4", "slice 5", "slice 6"]);
  });

  it("then holds only the controls whose image changed, and nothing while nothing did", () => {
    const { shows } = noting();
    const running = mount(onePage(at(0, 0, shows("set")), at(2, 5, key({ show: () => label("still") }))));
    running.frame();
    expect(running.frame().changed).toEqual([]);
    tap(running, 0, 0);
    expect(names(running.frame().changed)).toEqual(["key 0,0"]);
    tap(running, 0, 0);
    expect(running.frame().changed).toEqual([]);
  });

  it("is not moving while every tree is still, and moving while one is, which is then drawn on the frame tick", () => {
    const running = mount(oneKey(key({ show: () => turning("x") })));
    const first = running.frame();
    expect(first.moving).toBe(true);
    running.advanceTo(later(FRAME_MS));
    expect(names(running.frame().changed)).toEqual(["key 0,0"]);
    expect(mount(oneKey(key({ show: () => label("x") }))).frame().moving).toBe(false);
  });

  it("draws moving trees on the beat instead, when more move than the app's image queue takes at the frame rate", () => {
    const allMoving = mount(onePage(...everywhere((row, column) => key({ show: () => turning(`${String(row)},${String(column)}`) }))));
    allMoving.frame();
    allMoving.advanceTo(later(FRAME_MS));
    expect(allMoving.frame().changed).toEqual([]);
    allMoving.advanceTo(later(BEAT_MS));
    expect(allMoving.frame().changed).toHaveLength(36);

    const someMoving = mount(onePage(...everywhere((row, column) => key({ show: () => (row * 9 + column < 33 ? turning("m") : label("still")) }))));
    someMoving.frame();
    someMoving.advanceTo(later(FRAME_MS));
    expect(someMoving.frame().changed).toHaveLength(33);
  });

  it("leaves out a control that disappeared until it appears again, and then holds it whether or not it changed", () => {
    const { shows } = noting();
    const running = mount(onePage(at(0, 0, shows("set")), at(0, 1, key({ show: () => label("still") }))));
    running.frame();
    running.disappeared({ kind: "key", row: 0, column: 0 });
    running.disappeared({ kind: "key", row: 0, column: 1 });
    tap(running, 0, 0);
    expect(running.frame().changed).toEqual([]);
    running.appeared({ kind: "key", row: 0, column: 1 });
    expect(names(running.frame().changed)).toEqual(["key 0,1"]);
    running.appeared({ kind: "key", row: 0, column: 0 });
    expect(names(running.frame().changed)).toEqual(["key 0,0"]);
  });

  it("holds every control again after a replug, which also fetches every polled source and connects every feed again", () => {
    const recording = recordingWorld();
    const polled = defineSource({ name: "polled", shape: { n: "integer" }, fetch: () => Promise.resolve({ n: 0 }) });
    const pushed = defineFeed({ name: "pushed", keep: 5, shape: { text: "string" }, connect: () => Promise.resolve() });
    const running = mountDeck(onePage(at(0, 0, key({ read: (view) => [view.data(polled), view.data(pushed)], show: () => null }))), {  at: MONDAY, world: recording.world });
    running.frame();
    expect([recording.fetched.length, recording.connected.length]).toEqual([1, 1]);
    running.replugged();
    expect([recording.fetched.length, recording.connected.length]).toEqual([2, 2]);
    expect(running.frame().changed).toHaveLength(36);
  });

  it("names the page the device flipped to, with the keys that differ between the pages", () => {
    const running = mount(
      defineDeck({
        device: STREAM_DECK_PLUS_XL,
        pages: [page("home", [at(0, 0, key({ show: () => label("home") })), at(1, 1, key({ show: () => label("same") }))]), page("away", [at(0, 0, key({ show: () => label("away") })), at(1, 1, key({ show: () => label("same") }))])],
      }),
    );
    running.frame();
    running.pageShown("away");
    const frame = running.frame();
    expect(frame.page).toBe("away");
    expect(names(frame.changed)).toEqual(["key 0,0"]);
    expect(running.key(0, 0).texts).toEqual(["away"]);
  });

  it("names the page a press showed, so a surface that can flip the device follows the deck", () => {
    const running = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [at(0, 0, key({ show: () => null, tap: showPage("away") }))]), page("away", [])] }));
    tap(running, 0, 0);
    expect(running.frame().page).toBe("away");
  });

  it("uses the new page and clock for the rest of a frame when a key read changes them", () => {
    const animationStarts = later(2 * BEAT_MS);
    let reenter = false;
    const home = key({
      read: (view) => {
        const now = view.now;
        if (reenter) {
          running.pageShown("away");
          running.advanceTo(animationStarts);
        }
        return now;
      },
      show: (now) => label(now.toISOString()),
    });
    const away = key({ show: () => ({ type: "animate", period: 1_000, rotate: [0, 360], children: [label("away")], start: animationStarts }) });
    const running = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [at(0, 0, home)]), page("away", [at(0, 1, away)])] }));
    running.frame();
    running.advanceTo(later(BEAT_MS));
    reenter = true;

    const frame = running.frame();
    expect(frame.page).toBe("away");
    expect(frame.moving).toBe(true);
    expect(names(frame.changed)).toEqual(["key 0,0", "key 0,1"]);
    expect(drawnKey(frame)).toContain(later(BEAT_MS).toISOString());
    expect(running.key(0, 0).texts).toEqual([]);
    expect(running.key(0, 1).texts).toEqual(["away"]);
  });
});

/** The SVG a frame drew for the key at 0,0, decoded from its data URL. */
const drawnKey = (frame: { readonly changed: readonly { readonly control: Control; readonly image: string }[] }): string => {
  const image = frame.changed.find(({ control }) => control.kind === "key")?.image ?? "";
  return new TextDecoder().decode(Uint8Array.from(atob(image.slice(image.indexOf(",") + 1)), (c) => c.charCodeAt(0)));
};

/** The `g` an animation was drawn as, in the SVG of a key showing only it. */
const poseOf = (animation: Node): string => {
  const svg = drawnKey(mount(oneKey(key({ show: () => animation }))).frame());
  return /<g[^>]*>/u.exec(svg)?.[0] ?? "";
};

/** Ten seconds before the deck clock: a one-shot started then, lasting a second, has finished. */
const LONG_AGO = new Date(MONDAY.getTime() - 10_000);

/**
 * @see draw/motion.ts: a one-shot holds its first end until `start`, then its
 * second end; a periodic animation holds its first end before `start`; with
 * neither `period` nor `duration` it holds its first end.
 */
describe("a still tree", () => {
  const finished = { type: "animate", start: LONG_AGO, duration: 1_000, children: [label("x")] } as const;

  it("draws a finished one-shot slide at its second end (#327)", () => {
    expect(poseOf({ ...finished, translate: [[0, 0], [0, 100]] })).toBe('<g transform="translate(0 100)">');
  });

  it("draws a finished one-shot rotation, scale and opacity at their second ends", () => {
    expect(poseOf({ ...finished, rotate: [0, 90] })).toBe('<g transform="rotate(90 72 72)">');
    expect(poseOf({ ...finished, scale: [1, 2] })).toBe('<g transform="translate(72 72) scale(2) translate(-72 -72)">');
    expect(poseOf({ ...finished, opacity: [1, 0.25] })).toBe('<g opacity="0.25">');
  });

  it("draws a finished zero-length one-shot at its second end", () => {
    expect(poseOf({ ...finished, duration: 0, translate: [[0, 0], [0, 100]] })).toBe('<g transform="translate(0 100)">');
  });

  it("draws a one-shot that has not started, one that never starts, a periodic one before its start, and a motionless one at their first ends", () => {
    const slide = { translate: [[0, 0], [0, 100]], children: [label("x")] } as const;
    const soon = new Date(MONDAY.getTime() + 60_000);
    const first = '<g transform="translate(0 0)">';
    expect(poseOf({ type: "animate", start: soon, duration: 1_000, ...slide })).toBe(first);
    expect(poseOf({ type: "animate", duration: 1_000, ...slide })).toBe(first);
    expect(poseOf({ type: "animate", start: soon, period: 1_000, ...slide })).toBe(first);
    expect(poseOf({ type: "animate", ...slide })).toBe(first);
  });

  it("redraws a one-shot that ran its whole course between two frames, though no frame saw it move", () => {
    const soon = new Date(MONDAY.getTime() + 60_000);
    const running = mount(oneKey(key({ show: () => ({ type: "animate", start: soon, duration: 1_000, translate: [[0, 0], [0, 100]], children: [label("x")] }) })));
    expect(drawnKey(running.frame())).toContain("translate(0 0)");
    running.advanceTo(new Date(soon.getTime() + 10_000));
    const next = running.frame();
    expect(next.moving).toBe(false);
    expect(drawnKey(next)).toContain("translate(0 100)");
  });

  it("redraws a zero-length one-shot at its start, and not before", () => {
    const soon = new Date(MONDAY.getTime() + 60_000);
    const running = mount(oneKey(key({ show: () => ({ type: "animate", start: soon, duration: 0, translate: [[0, 0], [0, 100]], children: [label("x")] }) })));
    expect(drawnKey(running.frame())).toContain("translate(0 0)");
    running.advanceTo(new Date(soon.getTime() - BEAT_MS));
    expect(running.frame().changed).toEqual([]);
    running.advanceTo(soon);
    expect(drawnKey(running.frame())).toContain("translate(0 100)");
  });

  it("redraws when an animation nested under a group settles elsewhere (poseSignature recurses into children)", () => {
    const soon = new Date(MONDAY.getTime() + 60_000);
    const nested: Node = { type: "g", children: [{ type: "g", children: [{ type: "animate", start: soon, duration: 1_000, translate: [[0, 0], [0, 100]], children: [label("x")] }] }] };
    const running = mount(oneKey(key({ show: () => nested })));
    expect(drawnKey(running.frame())).toContain("translate(0 0)");
    running.advanceTo(new Date(soon.getTime() + 10_000));
    const next = running.frame();
    expect(next.moving).toBe(false);
    expect(drawnKey(next)).toContain("translate(0 100)");
  });

  it("redraws a strip slice when an animation in the layer settles elsewhere (poseSignature covers the layer)", () => {
    const soon = new Date(MONDAY.getTime() + 60_000);
    const slide: Node = { type: "animate", start: soon, duration: 1_000, translate: [[0, 0], [0, 100]], children: [label("x")] };
    const running = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [])], dials: { 1: dial({ show: () => null }) }, strip: stripLayer({ show: () => slide }) }));
    const slice = (frame: ReturnType<typeof running.frame>): string => {
      const image = frame.changed.find(({ control }) => control.kind !== "key")?.image ?? "";
      return new TextDecoder().decode(Uint8Array.from(atob(image.slice(image.indexOf(",") + 1)), (c) => c.charCodeAt(0)));
    };
    expect(slice(running.frame())).toContain("translate(0 0)");
    running.advanceTo(new Date(soon.getTime() + 10_000));
    const next = running.frame();
    expect(next.moving).toBe(false);
    expect(slice(next)).toContain("translate(0 100)");
  });
});

describe("a key's presses", () => {
  const pressing = () => {
    const recording = recordingWorld();
    const { fire } = defineActions({ fire: action<string>(() => undefined) });
    const pressed = key({ show: () => null, down: fire("down"), up: fire("up"), tap: fire("tap"), hold: fire("hold") });
    const running = mountDeck(oneKey(pressed), {  at: MONDAY, world: recording.world });
    return { running, fired: () => recording.runs.map((run) => run.request.payload) };
  };

  it("fire down on the way down and up on release, with a tap when it came up before HOLD_MS on the deck clock", () => {
    const { running, fired } = pressing();
    running.keyDown(0, 0);
    expect(fired()).toEqual(["down"]);
    running.advanceTo(later(HOLD_MS - 1));
    running.keyUp(0, 0);
    expect(fired()).toEqual(["down", "tap", "up"]);
  });

  it("fire a hold when it came up at or after HOLD_MS", () => {
    const { running, fired } = pressing();
    hold(running, 0, 0);
    expect(fired()).toEqual(["down", "hold", "up"]);
  });

  it("do what a tap does on a hold when the key has no hold", () => {
    const recording = recordingWorld();
    const { fire } = defineActions({ fire: action<string>(() => undefined) });
    const running = mountDeck(oneKey(key({ show: () => null, tap: fire("tap") })), {  at: MONDAY, world: recording.world });
    hold(running, 0, 0);
    expect(recording.runs.map((run) => run.request.payload)).toEqual(["tap"]);
  });

  it("do nothing on a tap when the key has only a hold", () => {
    const recording = recordingWorld();
    const { fire } = defineActions({ fire: action<string>(() => undefined) });
    const running = mountDeck(oneKey(key({ show: () => null, hold: fire("hold") })), {  at: MONDAY, world: recording.world });
    running.keyDown(0, 0);
    running.keyUp(0, 0);
    expect(recording.runs).toEqual([]);
  });

  it("do nothing on a hold when the key's hold is an empty list, though it has a tap", () => {
    const recording = recordingWorld();
    const { fire } = defineActions({ fire: action<string>(() => undefined) });
    const running = mountDeck(oneKey(key({ show: () => null, tap: fire("tap"), hold: [] })), {  at: MONDAY, world: recording.world });
    hold(running, 0, 0);
    expect(recording.runs).toEqual([]);
  });

  it("are measured by key, so two keys down at once each get their own press", () => {
    const recording = recordingWorld();
    const { fire } = defineActions({ fire: action<string>(() => undefined) });
    const pressed = (name: string) => key({ show: () => null, tap: fire(`tap ${name}`), hold: fire(`hold ${name}`) });
    const running = mountDeck(onePage(across(0, 0, [pressed("a"), pressed("b")])), {  at: MONDAY, world: recording.world });
    running.keyDown(0, 0);
    running.advanceTo(later(HOLD_MS - 10));
    running.keyDown(0, 1);
    running.advanceTo(later(HOLD_MS));
    running.keyUp(0, 0);
    running.keyUp(0, 1);
    expect(recording.runs.map((run) => run.request.payload)).toEqual(["hold a", "tap b"]);
  });

  it("do nothing on an empty cell", () => {
    const running = mount(onePage());
    expect(() => { tap(running, 3, 8); }).not.toThrow();
  });
});

describe("a dial and the strip", () => {
  const dials = () => {
    const recording = recordingWorld();
    const { fire } = defineActions({ fire: action<string>(() => undefined) });
    const layerShowing = state({ initial: false, on: { toggle: (on: boolean) => !on } });
    const deck = defineDeck({
      device: STREAM_DECK_PLUS_XL,
      pages: [page("p", [at(0, 0, key({ show: () => null, tap: layerShowing.toggle() }))])],
      dials: {
        2: dial({ show: () => label("two"), press: fire("press"), hold: fire("hold"), turn: (ticks) => fire(`turn ${String(ticks)}`), tap: fire("touch 2") }),
        5: dial({ show: () => label("five"), press: fire("press 5") }),
      },
      strip: stripLayer({ read: (view) => view.state(layerShowing), show: (on) => (on ? label("layer") : null), tap: fire("layer tap") }),
    });
    const running = mountDeck(deck, {  at: MONDAY, world: recording.world });
    return { running, fired: () => recording.runs.map((run) => run.request.payload) };
  };

  it("presses on release before HOLD_MS, holds at or after it, and does what a press does on a hold when the dial has no hold", () => {
    const { running, fired } = dials();
    running.dialDown(2);
    running.dialUp(2);
    running.dialDown(2);
    running.advanceTo(later(HOLD_MS));
    running.dialUp(2);
    running.dialDown(5);
    running.advanceTo(later(2 * HOLD_MS));
    running.dialUp(5);
    expect(fired()).toEqual(["press", "hold", "press 5"]);
  });

  it("turns with its ticks, clockwise positive", () => {
    const { running, fired } = dials();
    running.dialTurn(2, 3);
    running.dialTurn(2, -1);
    expect(fired()).toEqual(["turn 3", "turn -1"]);
  });

  it("is touched on its slice while the layer draws nothing; the layer takes every touch while it draws", () => {
    const { running, fired } = dials();
    running.touch(2);
    running.touch(1);
    tap(running, 0, 0);
    running.touch(2);
    expect(fired()).toEqual(["touch 2", "layer tap"]);
    expect(running.stripLayer.texts).toEqual(["layer"]);
    expect(running.dial(2).texts).toEqual(["two"]);
  });

  it("presses the layer that touch found first when the drawing lookup finds a different layer", () => {
    const recording = recordingWorld();
    const { fire } = defineActions({ fire: action<string>(() => undefined) });
    const blank = stripLayer({ read: (view) => view.now.getTime(), show: () => null, tap: fire("first") });
    const showing = stripLayer({ read: () => "showing", show: label, tap: fire("second") });
    let remaining = [blank];
    const deck = defineDeck({
      device: STREAM_DECK_PLUS_XL,
      pages: [page("p", [])],
      get strip() { return remaining.shift() ?? blank; },
    });
    const running = mountDeck(deck, { at: MONDAY, world: recording.world });
    running.advanceTo(later(BEAT_MS));
    remaining = [blank, blank, showing, showing];

    running.touch(1);
    expect(remaining).toEqual([]);
    expect(recording.runs.map(({ request }) => request.payload)).toEqual(["first"]);
    recording.runs[0]?.work();
  });

  it("shows the slices with the layer over them in the frame, which changes every slice when the layer appears", () => {
    const { running } = dials();
    running.frame();
    tap(running, 0, 0);
    expect(names(running.frame().changed)).toEqual(["key 0,0", "slice 1", "slice 2", "slice 3", "slice 4", "slice 5", "slice 6"].filter((name) => name !== "key 0,0"));
  });
});

describe("describeDeck", () => {
  it("names the device, the pages in order, the dials placed and whether the strip layer is", () => {
    const deck = defineDeck({
      device: STREAM_DECK_PLUS_XL,
      pages: [page("work", []), page("home", [])],
      dials: { 4: dial({ show: () => null }), 1: dial({ show: () => null }) },
      strip: stripLayer({ show: () => null }),
    });
    const described = describeDeck(deck);
    expect(described.pages).toEqual(["work", "home"]);
    expect(described.dials).toEqual([1, 4]);
    expect(described.stripLayer).toBe(true);
    expect(described.device.type).toBe(13);
    expect(describeDeck(onePage()).stripLayer).toBe(false);
  });
});


describe("waking after an end rest", () => {
  it("rounds a fractional dwell up when reporting its next due Date, never waking before travel", () => {
    // The 1,500.25 ms dwell ends before the next frame at 1,562.5 ms.
    // Its surface-facing Date rounds that frame upward to 1,563 ms.
    const tree: Node = { type: "animate", period: 8000, dwell: 1500.25, translate: [[0, 0], [-100, 0]], children: [label("x")] };
    const running = mountDeck(oneKey(key({ show: () => tree })), {  at: new Date(0), world: recordingWorld().world });
    running.frame();
    expect(running.nextDue()?.getTime()).toBe(1563);
    running.advanceTo(new Date(1500));
    expect(running.nextDue()?.getTime()).toBe(1563);
    running.advanceTo(new Date(1501));
    expect(running.frame().moving).toBe(true);
  });
});


describe("fractional animation wake-ups at epoch scale", () => {
  it("always reports a due Date after the clock over repeated dwell boundaries", () => {
    // A double at this epoch loses sub-millisecond remainders. Even when
    // dwell fills a half-period, each reported jump must be strictly later.
    const tree: Node = { type: "animate", period: 14225.76237805651, dwell: 7113.83358625576, translate: [[0, 0], [-100, 0]], children: [label("x")] };
    const running = mountDeck(oneKey(key({ show: () => tree })), {  at: new Date(1794449096786), world: recordingWorld().world });
    running.frame();
    for (let step = 0; step < 12; step += 1) {
      const clock = running.clock.getTime();
      const next = running.nextDue();
      if (next === undefined) throw new Error("A periodic held-end jump must schedule a wake-up");
      expect(next.getTime()).toBeGreaterThan(clock);
      running.advanceTo(next);
      running.frame();
    }
  });
});


/** The surface-facing guard remains defensive even if a motion boundary loses precision. */
describe("the nextDue boundary guard", () => {
  it("keeps a stale animation due moment after the clock independently of motion rounding", () => {
    const running = mount(oneKey(key({ show: () => turning("x") })));
    running.frame();
    const clock = running.clock.getTime();
    const start = vi.spyOn(motion, "nextMotionStart").mockReturnValue(clock);
    try {
      expect(running.nextDue()?.getTime()).toBe(clock + 1);
    } finally {
      start.mockRestore();
    }
  });
});
