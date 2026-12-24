/**
 * The deck viewer hosts the deck on the emulated Stream Deck app, and is
 * the device's face and the user's hands, so it shows what the device does:
 *
 * - the plugin installs in the observed order with no wait, and nothing is
 *   drawn or pressed before the device is on the profile's first page;
 * - a key or knob going down and coming up are two inputs the deck times
 *   itself, so a short press taps and a long one holds;
 * - wheel ticks within one grid interval reach the deck as one turn;
 * - a drag across the strip past one slice's width swipes, and wraps; a press
 *   under it is a touch, and a swipe is no touch;
 * - the `‹` `›` buttons and the ← → keys swipe as the strip does;
 * - a key that shows a page goes through the page request, and the marked
 *   page moves only when the device flips, 30 ms later;
 * - drawings share the whole-deck image budget, so input and page labels
 *   can precede the next permitted picture;
 * - what the real app would get wrong shows in a banner, and the deck goes on.
 *
 * The behaviours of the app come from `findings/08-device-checks.md`
 * ("After #170", "App behaviours to emulate"): the install order, the 30 ms
 * shortest switch delay, swipes that wrap and taps that act on key-up. The
 * one-slice swipe threshold and the 50 ms turn grid come from
 * `findings/03-dials-and-touch-strip.md`.
 *
 * The document is a stand-in with the few DOM operations the viewer uses,
 * since the viewer's work is in the wiring, not the browser. What a control
 * shows is read back out of the SVG the viewer drew on it.
 *
 * @see https://developer.mozilla.org/en-US/docs/Web/API/Pointer_events — the pointer events the viewer listens for
 * @see https://developer.mozilla.org/en-US/docs/Web/API/KeyboardEvent/key — the key names it reads
 */
import { noSecrets } from "@liquideck/core";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

import { BEAT_MS, Breathe, FRAME_MS, HOLD_MS, IMAGES_PER_SECOND, Lines, STREAM_DECK, STREAM_DECK_PLUS_XL, Words, action, at, defineActions, defineDeck, defineFeed, defineKeptSource, defineSource, dial, key, liveWorld, page, reaction, showPage, state, type Deck, type Message, type SecretStore, type World } from "@liquideck/core";
import type { EmulatedStreamDeckApp } from "@liquideck/stream-deck-app";

import { mountDeckViewer } from "../src/deck-viewer.js";
import { PAGE_HTML } from "../src/page/html.js";

/** Observe the app the viewer hosts and, when requested, model a stalled image FIFO. */
const probe = vi.hoisted(() => ({ app: undefined as EmulatedStreamDeckApp | undefined, stalled: false }));

vi.mock("@liquideck/stream-deck-app", async (importOriginal) => {
  const original = await importOriginal<typeof import("@liquideck/stream-deck-app")>();
  return {
    ...original,
    emulateStreamDeckApp(options: Parameters<typeof original.emulateStreamDeckApp>[0]) {
      const timer = options.timer;
      const elapsed = timer?.elapsed();
      const app = original.emulateStreamDeckApp(probe.stalled && timer !== undefined && elapsed !== undefined
        ? { ...options, timer: { ...timer, elapsed: () => elapsed } }
        : options);
      probe.app = app;
      return app;
    },
  };
});

/** A world nothing comes back from: runs resolve to nothing, fetches, connections and kept-data reads stay open, and keeping is accepted. */
const nowhere: World = {
  secrets: noSecrets,
  perform: () => Promise.resolve(undefined),
  fetch: () => new Promise(() => undefined),
  connect: () => new Promise(() => undefined),
  load: () => new Promise(() => undefined),
  keep: () => Promise.resolve(),
};

/** The width of one strip slice on the + XL, in natural px: the swipe threshold. */
const SLICE_WIDTH = 200;

/** The shortest delay seen between a page request and the device's flip, in ms. */
const SWITCH_MS = 30;

/** A listener the stand-in document registers, by event type. */
type Listener = (event: FakeEvent) => void;

/** The event a test delivers: what the viewer reads from a pointer, wheel, click or key event. */
interface FakeEvent {
  readonly pointerId?: number;
  readonly clientX?: number;
  readonly deltaY?: number;
  readonly key?: string;
  readonly altKey?: boolean;
  readonly ctrlKey?: boolean;
  readonly metaKey?: boolean;
  readonly shiftKey?: boolean;
  preventDefault?: () => void;
}

/** Listeners by event type, delivered as the browser delivers them. */
class Listeners {
  private readonly byType = new Map<string, Listener[]>();

  add(type: string, listener: Listener): void {
    this.byType.set(type, [...(this.byType.get(type) ?? []), listener]);
  }
  remove(type: string, listener: Listener): void {
    this.byType.set(type, (this.byType.get(type) ?? []).filter((other) => other !== listener));
  }
  count(type: string): number {
    return this.byType.get(type)?.length ?? 0;
  }
  fire(type: string, event: FakeEvent): void {
    for (const listener of this.byType.get(type) ?? []) listener({ preventDefault: () => undefined, ...event });
  }
}

/**
 * An element of the stand-in document: the attributes, children, data,
 * style and listeners the viewer touches, and nothing else.
 */
class FakeElement {
  readonly children: FakeElement[] = [];
  readonly dataset: Record<string, string> = {};
  readonly style: Record<string, string> = {};
  readonly attributes = new Map<string, string>();
  private readonly listeners = new Listeners();
  className = "";
  textContent = "";
  type = "";
  hidden = false;
  captured: number | undefined;
  /** The element's laid-out size, which only a browser knows; a test sets it. */
  offsetWidth = 0;
  offsetHeight = 0;
  readonly tagName: string;
  readonly ownerDocument: FakeDocument;

  constructor(tagName: string, ownerDocument: FakeDocument) {
    this.tagName = tagName;
    this.ownerDocument = ownerDocument;
  }

  append(...nodes: FakeElement[]): void {
    this.children.push(...nodes);
  }
  replaceChildren(...nodes: FakeElement[]): void {
    this.children.splice(0, this.children.length, ...nodes);
  }
  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }
  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }
  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }
  addEventListener(type: string, listener: Listener): void {
    this.listeners.add(type, listener);
  }
  setPointerCapture(pointerId: number): void {
    this.captured = pointerId;
  }
  /** Deliver an event to this element's listeners, as the browser would. */
  fire(type: string, event: FakeEvent = {}): void {
    this.listeners.fire(type, event);
  }
  /** Every element under this one, this one first. */
  all(): FakeElement[] {
    return [this, ...this.children.flatMap((child) => child.all())];
  }
}

/** The stand-in document: makes elements, holds a head, finds nothing by selector, and hears keys. */
class FakeDocument {
  readonly head = new FakeElement("head", this);
  /** The window's width, as `documentElement.clientWidth` reports it; a test sets it. */
  readonly documentElement = { clientWidth: 1600 };
  private readonly listeners = new Listeners();
  private readonly window = new Listeners();
  readonly defaultView = {
    addEventListener: (type: string, listener: Listener): void => { this.window.add(type, listener); },
    removeEventListener: (type: string, listener: Listener): void => { this.window.remove(type, listener); },
  };
  addEventListener(type: string, listener: Listener): void {
    this.listeners.add(type, listener);
  }
  removeEventListener(type: string, listener: Listener): void {
    this.listeners.remove(type, listener);
  }
  /** Press a key on the keyboard, as the browser tells the document. */
  press(event: FakeEvent): void {
    this.listeners.fire("keydown", event);
  }
  /** How many listeners the document has for `keydown`. */
  keyListeners(): number {
    return this.listeners.count("keydown");
  }
  /** Resize the window to a width and tell its listeners, as the browser does. */
  resizeTo(width: number): void {
    this.documentElement.clientWidth = width;
    this.window.fire("resize", {});
  }
  /** How many listeners the window has for `resize`. */
  resizeListeners(): number {
    return this.window.count("resize");
  }
  createElement(tagName: string): FakeElement {
    return new FakeElement(tagName, this);
  }
  querySelector(): null {
    return null;
  }
}

/** A wall clock and its timers, moved only by the test; timers fire at their own moment, in order. */
function fakeTime() {
  let now = new Date("2026-11-03T10:00:00.000Z").getTime();
  let order = 0;
  const timers: { at: number; order: number; fire: () => void }[] = [];
  const advance = (ms: number): void => {
    const target = now + ms;
    for (;;) {
      const next = timers.filter((timer) => timer.at <= target).sort((a, b) => a.at - b.at || a.order - b.order)[0];
      if (next === undefined) break;
      now = Math.max(now, next.at);
      timers.splice(timers.indexOf(next), 1);
      next.fire();
    }
    now = target;
  };
  return {
    now: () => now,
    timer: {
      elapsed: () => now,
      schedule(fire: () => void, ms: number): () => void {
        order += 1;
        const waiting = { at: now + ms, order, fire };
        timers.push(waiting);
        return () => {
          const index = timers.indexOf(waiting);
          if (index !== -1) timers.splice(index, 1);
        };
      },
    },
    /** How far off each pending timer is, in ms. */
    delays: () => timers.map((timer) => timer.at - now),
    advance,
    /** Fire whatever is due now. */
    flush: () => { advance(0); },
  };
}

/** The text a control shows: what the SVG drawn on it writes, read back out of its data URL. */
function textOn(element: FakeElement): string | undefined {
  const match = /^url\("data:image\/svg\+xml;base64,([A-Za-z0-9+/=]+)"\)$/.exec(element.style["backgroundImage"] ?? "");
  if (match?.[1] === undefined) return undefined;
  return Buffer.from(match[1], "base64").toString("utf8").replace(/<[^>]+>/g, "").trim();
}

/** A key with a counter: shows the count, a tap adds one, a hold resets. */
function counterKey() {
  const count = state({ initial: 0, on: { bump: (n: number) => n + 1, reset: () => 0 } });
  return key({ read: (view) => view.state(count), show: (n) => <Words text={String(n)} />, tap: count.bump(), hold: count.reset() });
}

/** A dial with a counter: shows what it was turned by, a turn adds the ticks, a press adds one, a touch resets. */
function counterDial() {
  const turned = state({ initial: 0, on: { add: (n: number, { payload }: Message<number>) => n + payload, reset: () => 0 } });
  return dial({
    read: (view) => view.state(turned),
    show: (n) => <Lines lines={[String(n)]} />,
    turn: (ticks) => turned.add(ticks),
    press: () => turned.add(1),
    tap: () => turned.reset(),
  });
}

/** A key that is always moving: a label breathing. */
const spinning = key({ show: () => <Breathe period={2000}><Words text="x" /></Breathe> });

/** Two pages: a counter key on `a`, a key showing "b" on `b`, and a counter on dial 2. */
const twoPages = () =>
  defineDeck({
    device: STREAM_DECK_PLUS_XL,
    pages: [page("a", [at(0, 0, counterKey())]), page("b", [at(0, 0, key({ show: () => <Words text="b" /> }))])],
    dials: { 2: counterDial() },
  });

/** Mount a deck into a stand-in page, with the clock and timers in the test's hands. */
function shown(deck: Deck, width = 1600, world: World = nowhere) {
  const doc = new FakeDocument();
  doc.documentElement.clientWidth = width;
  const root = doc.createElement("main");
  const time = fakeTime();
  const logged: string[] = [];
  const viewer = mountDeckViewer(root as unknown as HTMLElement, deck, {
    world,
    now: time.now,
    timer: time.timer,
    log: (line) => { logged.push(line); },
  });
  const elements = root.all();
  const find = (match: (element: FakeElement) => boolean): FakeElement => {
    const found = elements.find(match);
    if (found === undefined) throw new Error("no such element");
    return found;
  };
  const slice = (dial: number) => find((e) => e.dataset["slice"] === String(dial));
  return {
    doc,
    root,
    viewer,
    time,
    logged,
    key: (row: number, column: number) => find((e) => e.dataset["row"] === String(row) && e.dataset["column"] === String(column)),
    knob: (dial: number) => find((e) => e.dataset["dial"] === String(dial)),
    slice,
    arrow: (direction: "previous" | "next") => find((e) => e.dataset["swipe"] === direction),
    banner: () => find((e) => e.className === "liquideck-violation"),
    /** The page marked as the one the device shows, or `undefined` when none is. */
    devicePage: () => elements.find((e) => e.className === "liquideck-page" && e.getAttribute("aria-current") === "page")?.dataset["page"],
    /** Press and release a key or knob, with `ms` between on the clock, as the pointer would. */
    press: (element: FakeElement, ms = 0) => {
      element.fire("pointerdown", { pointerId: 7 });
      time.advance(ms);
      element.fire("pointerup", { pointerId: 7 });
    },
    /** Drag on the strip from slice `dial`, starting at page x `from`, through each x in `through`, then let go. */
    drag: (dial: number, from: number, through: readonly number[]) => {
      const start = slice(dial);
      start.fire("pointerdown", { pointerId: 3, clientX: from });
      for (const x of through) start.fire("pointermove", { pointerId: 3, clientX: x });
      start.fire("pointerup", { pointerId: 3, clientX: through.at(-1) ?? from });
    },
  };
}

/** {@link shown}, with the install played and the first frame drawn. */
function installed(deck: Deck, width?: number, world?: World) {
  const viewer = shown(deck, width, world);
  viewer.time.flush();
  return viewer;
}

/** Compile the real page with only the supplied, synthetic user deck. */
async function buildPageFixture(deck: string): Promise<string> {
  const bundled = await build({
    entryPoints: [fileURLToPath(new URL("../src/page/main.ts", import.meta.url))],
    bundle: true, platform: "node", format: "esm", write: false,
    plugins: [{ name: "deck", setup(builder) {
      builder.onResolve({ filter: /^liquideck:deck$/ }, () => ({ path: "deck", namespace: "fixture" }));
      builder.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({ resolveDir: process.cwd(), loader: "js", contents: deck }));
    } }],
  });
  const output = bundled.outputFiles[0];
  if (output === undefined) throw new Error("The simulator page did not build.");
  return output.text;
}

/** Execute a fresh bootstrap for each synthetic browser document. */
function runPageFixture(source: string, scenario: string): Promise<unknown> {
  return import(/* @vite-ignore */ `data:text/javascript;base64,${Buffer.from(source).toString("base64")}#${encodeURIComponent(scenario)}`);
}

/** Window exceptions carry the thrown value, unlike a resource error. */
class BrowserErrorEvent extends Event {
  readonly error: unknown;

  constructor(error: unknown) {
    super("error");
    this.error = error;
  }
}

/** Install the actual classic script before any synthetic module can run. */
function previewWindow(document: FakeDocument, root: FakeElement, status?: FakeElement): { window: EventTarget; entry: FakeElement } {
  const classic = /<script>([\s\S]*?)<\/script>/.exec(PAGE_HTML);
  const module = /<script id="([^"]+)" type="module" src="\/main\.js">/.exec(PAGE_HTML);
  if (classic?.[1] === undefined || module?.[1] === undefined) {
    throw new Error("The preview needs a classic error listener and a parser-inserted module.");
  }
  expect(classic.index).toBeLessThan(module.index);
  const entry = document.createElement("script");
  Object.defineProperty(document, "getElementById", {
    value: (id: string) => id === "deck" ? root : id === "preview-status" ? status ?? null : id === module[1] ? entry : null,
  });
  const window = new EventTarget();
  runInNewContext(classic[1], { AbortController, Error, ErrorEvent: BrowserErrorEvent, document, window });
  return { window, entry };
}

describe("the browser bootstrap", () => {
  it.each([
    ["a readable evaluation error", 'throw new Error("A preview dependency failed to load.");\nexport default {};', "A preview dependency failed to load."],
    ["a thrown string", 'throw "The deck refused to load.";\nexport default {};', "The deck refused to load."],
    ["an empty error", 'throw new Error("");\nexport default {};', "The deck could not start."],
    ["an unprintable value", "throw Object.create(null);\nexport default {};", "The deck could not start."],
    ["a mount refusal", "export default {};", "This deck was not made by defineDeck(...)."],
  ])("shows %s in the deck area", async (scenario, deck, message) => {
    const source = await buildPageFixture(deck);
    const doc = new FakeDocument();
    const root = doc.createElement("main");
    const { window } = previewWindow(doc, root);
    vi.stubGlobal("window", window);
    vi.stubGlobal("document", doc);
    vi.stubGlobal("location", new URL("http://127.0.0.1:5173/"));
    vi.stubGlobal("sessionStorage", { getItem: () => null });
    try {
      await expect(runPageFixture(source, scenario).catch((error: unknown) => {
        // A parser-inserted module reports its rejection to the window.
        window.dispatchEvent(new BrowserErrorEvent(error));
        throw error;
      })).rejects.toBeDefined();
      expect(root.children[0]?.textContent).toBe(message);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("shows a module link error reported to the window", () => {
    const doc = new FakeDocument();
    const root = doc.createElement("main");
    const { window } = previewWindow(doc, root);
    const message = "The requested module does not provide an export named 'resolve'";
    window.dispatchEvent(new BrowserErrorEvent(new SyntaxError(message)));
    expect(root.children[0]?.textContent).toBe(message);
  });

  it("shows the fallback for a failed module graph fetch", () => {
    const doc = new FakeDocument();
    const root = doc.createElement("main");
    const { window, entry } = previewWindow(doc, root);
    for (const target of [doc.createElement("img"), entry]) {
      const error = new Event("error");
      // The stand-in has no DOM tree through which to send a capture event.
      Object.defineProperty(error, "target", { value: target });
      window.dispatchEvent(error);
      expect(root.children[0]?.textContent).toBe(target === entry ? "The deck could not start." : undefined);
    }
  });
});

describe("the deck viewer", () => {
  it.each(["available", "getter blocked", "write blocked", "blocked on reload"])("mounts the page with storage %s and uses the launch credential when available", async (storage) => {
    const token = "fixture-simulator-world-read";
    const credential = "a".repeat(64);
    const output = await buildPageFixture(`
import { STREAM_DECK_PLUS_XL, at, defineDeck, defineFeed, key, page } from "@liquideck/core";
const feed = defineFeed({ name: "feed", keep: 1, shape: { n: "integer" }, secrets: ["simulatorWorldToken"], connect: ({ secrets, emit }) => { emit({ n: secrets.simulatorWorldToken }); return new Promise(() => undefined); } });
// The named export must never be called when the bootstrap loads the deck.
export function then() { throw new Error("The deck's then export was invoked."); }
export default defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [at(0, 0, key({ read: view => view.data(feed), show: () => null }))])] });
`);
    const worldBinding = "world: liveWorld({ secrets })";
    const viewerBinding = "\nmountDeckViewer(root, ";
    expect(output).toContain(worldBinding);
    expect(output).toContain(viewerBinding);
    const source = output
      .replace(worldBinding, "world: ((inner) => ({ ...inner, connect: (source, connection) => inner.connect(source, { emit: connection.emit, signal: new AbortController().signal }) }))(liveWorld({ secrets }))")
      .replace(viewerBinding, "\nglobalThis.__guardViewer = mountDeckViewer(root, ");
    const doc = new FakeDocument();
    const root = doc.createElement("main");
    const status = doc.createElement("aside");
    const { window } = previewWindow(doc, root, status);
    vi.stubGlobal("window", window);
    vi.stubGlobal("document", doc);
    // Run the real page bootstrap with the URL and browser APIs of a privately launched tab.
    const launched = storage !== "blocked on reload";
    vi.stubGlobal("location", new URL(launched ? `http://127.0.0.1:5173/#preview=${credential}` : "http://127.0.0.1:5173/"));
    vi.stubGlobal("sessionStorage", {
      getItem: () => null,
      setItem: () => { if (storage === "write blocked") throw new DOMException("Storage quota", "QuotaExceededError"); },
    });
    if (storage === "getter blocked" || storage === "blocked on reload") {
      Object.defineProperty(globalThis, "sessionStorage", { configurable: true, get: () => { throw new DOMException("Policy denied storage", "SecurityError"); } });
    }
    vi.stubGlobal("history", { replaceState: vi.fn() });
    const authorizations: (string | null)[] = [];
    vi.stubGlobal("fetch", (path: string, options: RequestInit) => {
      if (!path.endsWith("simulatorWorldToken")) return Promise.resolve(new Response("missing", { status: 404 }));
      authorizations.push(new Headers(options.headers).get("Authorization"));
      if (!launched) return Promise.resolve(new Response("Open a new preview.", { status: 404 }));
      // The first read seeds the log scrubber. Keep later reads pending so the test also checks its deadline.
      return authorizations.length === 1 ? Promise.resolve(new Response(token)) : new Promise<Response>(() => undefined);
    });
    const logs = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.useFakeTimers();
    try {
      // Each browser state gets a new document even though the bundled code is the same.
      await runPageFixture(source, storage);
      await vi.advanceTimersByTimeAsync(1_001);
      window.dispatchEvent(new BrowserErrorEvent(new Error("Unrelated error after mount.")));
      expect(root.children[0]?.className).toBe("liquideck-fit");
      expect(status.textContent).toBe(storage === "available" ? "" : launched
        ? "The simulator can use stored secrets until this page reloads. Restart the simulator to open a preview with stored secrets again."
        : "The browser has blocked preview storage. If you need stored secrets, restart the simulator to open a new preview.");
      expect(authorizations.length).toBeGreaterThan(0);
      expect(new Set(authorizations)).toEqual(new Set([launched ? `Bearer ${credential}` : null]));
      const lines = logs.mock.calls.map(call => String(call[0])).join("\n");
      if (launched) expect(lines).toContain("dropped");
      expect(lines).not.toContain(token);
    } finally {
      const viewer: unknown = Reflect.get(globalThis, "__guardViewer");
      if (typeof viewer === "object" && viewer !== null) {
        const stop: unknown = Reflect.get(viewer, "stop");
        if (typeof stop === "function") Reflect.apply(stop, viewer, []);
      }
      Reflect.deleteProperty(globalThis, "__guardViewer");
      logs.mockRestore();
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  it("protects a never-read secret with a rebuilt feed context", async () => {
    const token = 'fixture-viewer-"token';
    const secrets: SecretStore = { read: name => Promise.resolve(name === "viewerToken" ? token : undefined), howToStore: () => "Store it." };
    const inner = liveWorld({ secrets });
    const world: World = { secrets: inner.secrets, perform: inner.perform.bind(inner), fetch: inner.fetch.bind(inner), load: inner.load.bind(inner), keep: inner.keep.bind(inner), connect: (source, connection) => inner.connect(source, { emit: connection.emit, signal: connection.signal }) };
    const { use } = defineActions({ secrets: ["viewerToken"] }, { use: action(() => undefined) });
    const feed = defineFeed({ name: "feed", keep: 1, shape: { n: "integer" }, connect: ({ emit }) => { emit({ n: token as unknown as number }); return new Promise<void>(() => undefined); } });
    const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("a", [at(0, 0, key({ read: view => view.data(feed), show: () => null, tap: use() }))])] });
    const { viewer, logged } = shown(deck, 1600, world);
    await new Promise(resolve => { setTimeout(resolve, 0); });
    expect(logged.join("\n")).toContain("dropped");
    expect(logged.join("\n")).toContain("[secret viewerToken]");
    expect(logged.join("\n")).not.toContain(token);
    expect(logged.join("\n")).not.toContain(JSON.stringify(token).slice(1, -1));
    viewer.stop();
  });
  it("bounds retained records and repeated reports while an animated deck rotates pages and alerts", () => {
    probe.stalled = true;
    try {
      const deck = defineDeck({
        device: STREAM_DECK_PLUS_XL,
        pages: [page("a", [at(0, 0, spinning)]), page("b", [at(0, 0, spinning)])],
      });
      const { time, logged, viewer, banner } = installed(deck);
      const app = probe.app;
      if (app === undefined) throw new Error("the viewer did not create an app");
      let rotations = 0;
      const rotate = (): void => {
        const slot = app.slotAt({ kind: "key", row: 0, column: 0 });
        void app.alertSlot(slot);
        rotations += 1;
        void app.showDevicePage(app.deviceId, rotations % 2);
        if (rotations < 100) time.timer.schedule(rotate, 250);
      };
      time.timer.schedule(rotate, 250);
      time.advance(25_000);
      expect(rotations).toBe(100);
      expect(app.imageAt(app.slotAt({ kind: "key", row: 0, column: 0 }))).toMatch(/^data:image\//);
      expect(Number(banner().dataset["count"])).toBeGreaterThan(100);
      expect(logged.filter((line) => line.includes("Over the frame budget"))).toHaveLength(1);
      expect(app.imageCommands).toHaveLength(0);
      expect(app.pageRequests).toHaveLength(0);
      expect(app.alerts).toHaveLength(0);
      expect(app.pluginOperations).toHaveLength(0);
      viewer.stop();
    } finally {
      probe.stalled = false;
    }
  });

  it("reacts on entry but takes the same active data as a starting point after reload", async () => {
    const requests: string[] = [];
    let on = false;
    const source = defineSource({ name: "mode", shape: { on: "boolean" }, fetch: () => Promise.resolve({ on }) });
    const mode = state({ initial: false, on: { toggle: (value: boolean) => !value } });
    const { light } = defineActions({ light: action(() => undefined) });
    const deck = defineDeck({
      device: STREAM_DECK_PLUS_XL,
      pages: [page("home", [at(0, 0, key({ show: () => null, tap: mode.toggle() }))])],
      reactions: [reaction({ read: (view) => {
        const data = view.data(source).value;
        return view.state(mode) || data?.on ? "on" : undefined;
      }, enter: light() })],
    });
    const world: World = {
      ...nowhere,
      fetch: () => Promise.resolve({ on }),
      perform: (request) => { requests.push(request.action); on = true; return Promise.resolve(undefined); },
    };
    const first = installed(deck, undefined, world);
    await new Promise<void>(resolve => { setTimeout(resolve, 0); });
    first.press(first.key(0, 0));
    expect(requests).toEqual(["light"]);
    first.viewer.stop();
    const reload = installed(deck, undefined, world);
    await new Promise<void>(resolve => { setTimeout(resolve, 0); });
    reload.time.flush();
    expect(requests).toEqual(["light"]);
    reload.viewer.stop();
  });

  it("installs as the device does, with no wait: until the device is on the first page nothing is drawn or pressed, then every control is drawn", () => {
    const { time, key: keyAt, slice, devicePage, press } = shown(twoPages());
    expect(keyAt(0, 0).style["backgroundImage"]).toBeUndefined();
    expect(devicePage()).toBeUndefined();
    press(keyAt(0, 0));
    time.flush();
    expect(devicePage()).toBe("a");
    expect(textOn(keyAt(0, 0))).toBe("0");
    expect(keyAt(3, 8).style["backgroundImage"]).toMatch(/^url\("data:image\/svg\+xml;base64,/);
    expect(textOn(slice(2))).toBe("0");
  });

  it("passes a short press on as a tap and a long one as a hold, the deck timing them, and redraws only the key that changed", () => {
    const { time, key: keyAt, press } = installed(twoPages());
    const still = keyAt(3, 8).style["backgroundImage"];
    press(keyAt(0, 0), HOLD_MS - 1);
    expect(keyAt(0, 0).captured).toBe(7);
    time.flush();
    expect(textOn(keyAt(0, 0))).toBe("1");
    expect(keyAt(3, 8).style["backgroundImage"]).toBe(still);
    press(keyAt(0, 0), HOLD_MS);
    time.flush();
    expect(textOn(keyAt(0, 0))).toBe("0");
  });

  it("gathers wheel ticks within one grid interval into one turn, and passes a knob's press on", () => {
    const { time, knob, slice, press } = installed(twoPages());
    // The input grid is measured after install's complete frame has drained.
    time.advance(BEAT_MS);
    const wheel = knob(2);
    wheel.fire("wheel", { deltaY: 53 });
    wheel.fire("wheel", { deltaY: 120 });
    wheel.fire("wheel", { deltaY: -4 });
    time.advance(49);
    expect(textOn(slice(2))).toBe("0");
    time.advance(1);
    expect(textOn(slice(2))).toBe("1");
    press(wheel);
    time.advance(BEAT_MS);
    expect(textOn(slice(2))).toBe("2");
  });

  it("takes a press on the strip that moves less than a slice's width as a touch on the slice it went down on", () => {
    const { time, knob, slice, drag, devicePage } = installed(twoPages());
    time.advance(BEAT_MS);
    knob(2).fire("wheel", { deltaY: 1 });
    time.advance(50);
    expect(textOn(slice(2))).toBe("1");
    drag(2, 500, [450, 500 - (SLICE_WIDTH - 1)]);
    time.advance(BEAT_MS);
    expect(textOn(slice(2))).toBe("0");
    expect(devicePage()).toBe("a");
  });

  it("swipes as a drag crosses a slice's width, before the pointer lets go, and takes the swipe for no touch: right to left is next, left to right previous, both wrapping", () => {
    const { time, knob, slice, devicePage } = installed(twoPages());
    time.advance(BEAT_MS);
    knob(2).fire("wheel", { deltaY: 1 });
    time.advance(50);
    const start = slice(2);
    start.fire("pointerdown", { pointerId: 3, clientX: 900 });
    start.fire("pointermove", { pointerId: 3, clientX: 900 - (SLICE_WIDTH - 1) });
    expect(devicePage()).toBe("a");
    start.fire("pointermove", { pointerId: 3, clientX: 900 - SLICE_WIDTH });
    expect(devicePage()).toBe("b");
    start.fire("pointermove", { pointerId: 3, clientX: 900 - SLICE_WIDTH * 3 });
    start.fire("pointerup", { pointerId: 3, clientX: 900 - SLICE_WIDTH * 3 });
    expect(devicePage()).toBe("b");
    time.advance(BEAT_MS);
    expect(textOn(slice(2))).toBe("1");
    start.fire("pointerdown", { pointerId: 4, clientX: 100 });
    start.fire("pointermove", { pointerId: 4, clientX: 100 + SLICE_WIDTH });
    start.fire("pointerup", { pointerId: 4, clientX: 100 + SLICE_WIDTH });
    expect(devicePage()).toBe("a");
    start.fire("pointerdown", { pointerId: 5, clientX: 100 });
    start.fire("pointermove", { pointerId: 5, clientX: 100 + SLICE_WIDTH });
    start.fire("pointerup", { pointerId: 5, clientX: 100 + SLICE_WIDTH });
    expect(devicePage()).toBe("b");
  });

  it("measures a drag on a shrunk device in the device's own px: half a slice on the page is a whole slice at half scale", () => {
    const { root, doc, drag, devicePage } = installed(twoPages(), 750);
    const frame = root.all().find((e) => e.className === "liquideck-deck");
    if (frame === undefined) throw new Error("the frame was not drawn");
    frame.offsetWidth = 1500;
    frame.offsetHeight = 700;
    doc.resizeTo(750);
    drag(3, 400, [400 - (SLICE_WIDTH / 2 - 1)]);
    expect(devicePage()).toBe("a");
    drag(3, 400, [400 - SLICE_WIDTH / 2]);
    expect(devicePage()).toBe("b");
  });

  it("swipes from the ‹ › buttons and the ← → keys, wrapping, and leaves the keys alone when a modifier is held", () => {
    const { doc, arrow, devicePage } = installed(twoPages());
    arrow("next").fire("click");
    expect(devicePage()).toBe("b");
    arrow("next").fire("click");
    expect(devicePage()).toBe("a");
    arrow("previous").fire("click");
    expect(devicePage()).toBe("b");
    doc.press({ key: "ArrowRight" });
    expect(devicePage()).toBe("a");
    doc.press({ key: "ArrowLeft" });
    expect(devicePage()).toBe("b");
    doc.press({ key: "ArrowLeft", metaKey: true });
    doc.press({ key: "ArrowRight", altKey: true });
    doc.press({ key: "Enter" });
    expect(devicePage()).toBe("b");
  });

  it("sends a key's page through the device's page request: the deck draws it on the slots shown at once, and the marked page moves when the device flips", () => {
    const deck = defineDeck({
      device: STREAM_DECK_PLUS_XL,
      pages: [page("a", [at(0, 0, key({ show: () => <Words text="to b" />, tap: showPage("b") }))]), page("b", [at(0, 0, key({ show: () => <Words text="on b" /> }))])],
    });
    const { time, key: keyAt, press, devicePage } = installed(deck);
    press(keyAt(0, 0), 100);
    time.flush();
    expect(textOn(keyAt(0, 0))).toBe("on b");
    expect(devicePage()).toBe("a");
    time.advance(SWITCH_MS - 1);
    expect(devicePage()).toBe("a");
    time.advance(1);
    expect(devicePage()).toBe("b");
    time.flush();
    expect(textOn(keyAt(0, 0))).toBe("on b");
  });

  it("keeps unused physical dials blank on a one-page deck when swiped or pressed", () => {
    const { doc, time, arrow, knob, slice, drag, devicePage, logged, press } = installed(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("only", [at(0, 0, counterKey())])] }));
    arrow("next").fire("click");
    doc.press({ key: "ArrowLeft" });
    drag(1, 600, [600 - SLICE_WIDTH]);
    drag(1, 600, [600]);
    press(knob(1));
    knob(1).fire("wheel", { deltaY: 1 });
    time.advance(1_000);
    expect(devicePage()).toBe("only");
    expect(slice(1).style["backgroundImage"]).toBeDefined();
    expect(textOn(slice(1))).toBe("");
    expect(logged).toEqual([]);
  });

  it("shows in a banner what the real app would get wrong, logs it once, and goes on: here a key let go after a swipe flipped its page away", () => {
    const { doc, time, key: keyAt, banner, logged, devicePage, press } = installed(twoPages());
    expect(banner().hidden).toBe(true);
    keyAt(0, 0).fire("pointerdown", { pointerId: 7 });
    doc.press({ key: "ArrowRight" });
    expect(devicePage()).toBe("b");
    keyAt(0, 0).fire("pointerup", { pointerId: 7 });
    expect(banner().hidden).toBe(false);
    expect(banner().textContent).toMatch(/^On the device: The key 0,0 was released after its page flipped away/);
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatch(/^On the device: The key 0,0 was released after its page flipped away/);
    doc.press({ key: "ArrowLeft" });
    press(keyAt(0, 0));
    time.advance(BEAT_MS);
    expect(textOn(keyAt(0, 0))).toBe("1");
  });

  it("comes back on the frame tick after install's frame budget drains, and waits for what is next due while nothing moves", () => {
    const moving = installed(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("a", [at(1, 1, spinning)])] }));
    const first = moving.time.delays()[0];
    if (first === undefined) throw new Error("Animation must schedule a draw");
    // The physical install frame has 36 keys and six slices: its 42 images
    // consume ceil(42 / 540 * 1000) = 78 ms. Motion then returns to the
    // clock's next frame at 125 ms, rather than adding 62.5 ms of drift.
    const physicalFrameMs = Math.ceil(42 * 1000 / IMAGES_PER_SECOND);
    expect(first).toBe(physicalFrameMs);
    expect(first).toBeLessThanOrEqual(BEAT_MS);
    moving.time.advance(first);
    expect(moving.time.delays()).toEqual([2 * FRAME_MS - physicalFrameMs]);
    const still = installed(twoPages());
    expect(still.time.delays()).toEqual([]);
  });

  it("logs what the deck refuses at a press and goes on", () => {
    const refusing = key({ show: () => <Words text="x" />, tap: () => { throw new Error("no"); } });
    const { logged, key: keyAt, press } = installed(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("a", [at(0, 0, refusing)])] }));
    press(keyAt(0, 0));
    expect(logged).toEqual(["A key coming up was refused"]);
  });

  it("stops drawing and listening once stopped: no timer stays, and neither a press, a swipe nor a key reaches the device", () => {
    const { viewer, doc, time, key: keyAt, arrow, knob, devicePage, press } = installed(twoPages());
    const before = keyAt(0, 0).style["backgroundImage"];
    knob(2).fire("wheel", { deltaY: 1 });
    viewer.stop();
    expect(time.delays()).toEqual([]);
    expect(doc.keyListeners()).toBe(0);
    press(keyAt(0, 0));
    arrow("next").fire("click");
    time.advance(1_000);
    expect(keyAt(0, 0).style["backgroundImage"]).toBe(before);
    expect(devicePage()).toBe("a");
  });
});

describe("the deck viewer's kept sources", () => {
  const tally = defineKeptSource({ name: "tally", shape: { n: "integer" }, initial: { n: 0 } });
  const { bumpTally } = defineActions({ bumpTally: action(() => undefined, { expect: () => tally.patch(({ n }) => ({ n: n + 1 })) }) });
  const counting = () =>
    defineDeck({
      device: STREAM_DECK_PLUS_XL,
      pages: [page("a", [at(0, 0, key({ read: (view) => view.data(tally).value?.n, show: (n) => <Words text={n === undefined ? "loading" : String(n)} />, tap: bumpTally() }))])],
    });

  /** Let the world's promises settle, then move the clock a second on, past the image budget, so the redraw is drawn. */
  async function settle(viewer: ReturnType<typeof installed>): Promise<void> {
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    viewer.time.advance(1_000);
  }

  // The page mounts the viewer on a live world with no kept store (design §3
  // and question 3), so it holds kept data in memory for the page's life and
  // a reload starts over. This covers the viewer on such a memory-backed
  // world; the page's own choice of world is in src/page/main.ts.
  it("holds kept data in memory on a live world with no kept store: a press writes it, and a new viewer starts from initial", async () => {
    const first = installed(counting(), undefined, liveWorld({ secrets: noSecrets }));
    await settle(first);
    expect(textOn(first.key(0, 0))).toBe("0");
    first.press(first.key(0, 0));
    await settle(first);
    expect(textOn(first.key(0, 0))).toBe("1");
    first.viewer.stop();
    const reloaded = installed(counting(), undefined, liveWorld({ secrets: noSecrets }));
    await settle(reloaded);
    expect(textOn(reloaded.key(0, 0))).toBe("0");
  });

  it("keeps two kept sources whose names differ only by case apart, as the device does", async () => {
    const Tally = defineKeptSource({ name: "Tally", shape: { n: "integer" }, initial: { n: 0 } });
    const { bumpBig } = defineActions({ bumpBig: action(() => undefined, { expect: () => Tally.patch(({ n }) => ({ n: n + 10 })) }) });
    const twins = defineDeck({
      device: STREAM_DECK_PLUS_XL,
      pages: [
        page("a", [
          at(0, 0, key({ read: (view) => view.data(tally).value?.n, show: (n) => <Words text={String(n)} />, tap: bumpTally() })),
          at(0, 1, key({ read: (view) => view.data(Tally).value?.n, show: (n) => <Words text={String(n)} />, tap: bumpBig() })),
        ]),
      ],
    });
    const viewer = installed(twins, undefined, liveWorld({ secrets: noSecrets }));
    await settle(viewer);
    viewer.press(viewer.key(0, 0));
    viewer.press(viewer.key(0, 1));
    await settle(viewer);
    expect(textOn(viewer.key(0, 0))).toBe("1");
    expect(textOn(viewer.key(0, 1))).toBe("10");
  });
});

describe("the deck viewer in a window narrower than the device", () => {
  /**
   * Mount in a window `width` px wide, then lay the frame out `natural` px by
   * `height` px, as a browser does once the frame is in the page, and tell
   * the viewer the window resized so it measures.
   */
  function inWindow(width: number, natural = 1500, height = 700) {
    const { doc, root, viewer } = shown(twoPages(), width);
    const all = root.all();
    const frame = all.find((e) => e.className === "liquideck-deck");
    const fit = all.find((e) => e.className === "liquideck-fit");
    if (frame === undefined || fit === undefined) throw new Error("the frame or its fit box was not drawn");
    frame.offsetWidth = natural;
    frame.offsetHeight = height;
    doc.resizeTo(width);
    return { doc, viewer, frame, fit };
  }

  it("shrinks the whole frame to the window's width, keeping its proportions, and sizes the page to what is drawn", () => {
    const { frame, fit } = inWindow(1000);
    // Window 1000 px, frame 1500 x 700: one scale of 1000/1500 on both axes.
    expect(frame.style["transform"]).toBe(`scale(${String(1000 / 1500)})`);
    expect(Number.parseFloat(fit.style["width"] ?? "")).toBeCloseTo(1000, 6);
    expect(Number.parseFloat(fit.style["height"] ?? "")).toBeCloseTo(700 * (1000 / 1500), 6);
  });

  it("leaves the frame at its natural size when the window is wide enough, and never enlarges it", () => {
    const { doc, frame, fit } = inWindow(1600);
    doc.resizeTo(2400);
    expect(frame.style["transform"]).toBe("");
    expect(fit.style["width"]).toBe("1500px");
    expect(fit.style["height"]).toBe("700px");
  });

  it("follows the window: narrower, then wide again", () => {
    const { doc, frame } = inWindow(1600);
    doc.resizeTo(750);
    expect(frame.style["transform"]).toBe("scale(0.5)");
    doc.resizeTo(1800);
    expect(frame.style["transform"]).toBe("");
  });

  it("draws at natural size where nothing can be measured, as a page not yet laid out", () => {
    const { frame } = inWindow(1000, 0, 0);
    expect(frame.style["transform"]).toBeUndefined();
  });

  it("stops listening for the window's resize once stopped", () => {
    const { doc, viewer } = inWindow(1000);
    expect(doc.resizeListeners()).toBe(1);
    viewer.stop();
    expect(doc.resizeListeners()).toBe(0);
  });
});

/** The viewer's native timer uses the same elapsed clock for scheduling and budget debt. */
it("paces the viewer's production default in monotonic milliseconds through a wall-clock step", () => {
  let viewer: ReturnType<typeof mountDeckViewer> | undefined;
  try {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    vi.setSystemTime(1800000000000);
    const doc = new FakeDocument();
    doc.documentElement.clientWidth = 1600;
    const root = doc.createElement("main");
    const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("a", [at(0, 0, counterKey())])] });
    viewer = mountDeckViewer(root as unknown as HTMLElement, deck, {  world: nowhere });
    const control = root.all().find(e => e.dataset["row"] === "0" && e.dataset["column"] === "0");
    if (control === undefined) throw new Error("The counter key must exist before installation");
    let firstFrameAt: number | undefined;
    let picture: string | undefined;
    // Observe the first picture's time so nested native timeout rounding
    // does not become a guessed install timestamp in the budget assertion.
    Object.defineProperty(control.style, "backgroundImage", {
      get: () => picture,
      set(value: string) { picture = value; firstFrameAt ??= performance.now(); },
    });
    vi.advanceTimersByTime(10);
    if (firstFrameAt === undefined) throw new Error("The install must draw the counter");
    expect(textOn(control)).toBe("0");
    vi.advanceTimersByTime(firstFrameAt + 20 - performance.now());
    vi.setSystemTime(Date.now() + 5000);
    control.fire("pointerdown", { pointerId: 7 }); control.fire("pointerup", { pointerId: 7 });
    vi.advanceTimersByTime(57);
    expect(textOn(control)).toBe("0");
    vi.advanceTimersByTime(1);
    expect(textOn(control)).toBe("1");
  } finally { viewer?.stop(); vi.restoreAllMocks(); vi.useRealTimers(); }
});


it("shows and operates a 15-key deck without a strip or dials", () => {
  const deck = defineDeck({ device: STREAM_DECK, pages: [page("home", [at(2, 4, counterKey())])] });
  const view = installed(deck);
  expect(view.root.all().filter(element => element.dataset["row"] !== undefined)).toHaveLength(15);
  expect(view.root.all().some(element => element.className === "liquideck-strip" || element.className === "liquideck-dials")).toBe(false);
  expect(textOn(view.key(2, 4))).toBe("0");
  view.press(view.key(2, 4));
  view.time.advance(BEAT_MS);
  expect(textOn(view.key(2, 4))).toBe("1");
  view.viewer.stop();
});


it("offers no swipe navigation for a keys-only device", () => {
  const deck = defineDeck({ device: STREAM_DECK, pages: [page("one", []), page("two", [])] });
  const view = installed(deck);
  expect(view.root.all().some(element => element.dataset["swipe"] !== undefined)).toBe(false);
  view.doc.press({ key: "ArrowRight" });
  expect(view.devicePage()).toBe("one");
  view.viewer.stop();
});
