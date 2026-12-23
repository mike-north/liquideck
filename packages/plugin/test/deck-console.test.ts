/**
 * Regression (#70): on the device, an action body's `console.log` went
 * nowhere, because the plugin sent only the deck's own log to the SDK's
 * logger and the app keeps no console for the plugin. With the console
 * routed as the plugin's entry point routes it, a deck hosted on the
 * emulated app with the live world writes its action's console output to
 * the same logger as its own failures, at the console method's level, with
 * nothing added: no secret the action's group was handed appears unless
 * the action wrote it. A logger that itself writes to the console (the
 * SDK's in debug mode) does not loop.
 *
 * @see https://docs.elgato.com/streamdeck/sdk/guides/logging
 */
import { STREAM_DECK_PLUS_XL, action, at, defineActions, defineDeck, defineFeed, describeDeck, key, liveWorld, page, type Deck, type Node, type SecretStore } from "@liquideck/core";
import { emulateStreamDeckApp, hostDeck, profileLayout, type HostedDeck } from "@liquideck/stream-deck-app";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { deckLog, routeConsole, type ConsoleLevel, type DeckLogger } from "../src/deck-console.js";
import fifteen from "./model-15-deck.js";

/** A value no real secret looks like. */
const SENTINEL = "sentinel-91d4-not-a-real-key";

/** A tree that shows one string. */
const label = (text: string): Node => ({ type: "text", x: 72, y: 72, children: [text] });

/** One entry the logger was handed: its level and the values. */
interface Entry {
  readonly level: ConsoleLevel;
  readonly data: readonly unknown[];
}

/** A logger standing in for the SDK's, keeping what it is handed; with `echo`, it also writes each entry to the console, as the SDK's does in debug mode. */
function recordingLogger(echo = false): { readonly logger: DeckLogger; readonly entries: Entry[] } {
  const entries: Entry[] = [];
  const at = (level: ConsoleLevel) => (...data: unknown[]) => {
    entries.push({ level, data });
    if (echo) console.log(...data);
  };
  return { entries, logger: { debug: at("debug"), info: at("info"), warn: at("warn"), error: at("error") } };
}

const store: SecretStore = { read: (name) => Promise.resolve(name === "omniKey" ? SENTINEL : undefined), howToStore: (name) => `Store ${name}.` };

const { openOmniFocus } = defineActions(
  { secrets: ["omniKey"] },
  {
    openOmniFocus: action((due: string) => {
      console.log(`omnifocus: open ${due}`);
    }),
  },
);
const { warnLoudly } = defineActions({ warnLoudly: action(() => { console.warn("careful", 2); }) });
const { needsMissing } = defineActions({ secrets: ["absentKey"] }, { needsMissing: action(() => undefined) });

const deck: Deck = defineDeck({
  device: STREAM_DECK_PLUS_XL,
  pages: [
    page("home", [
      at(0, 0, key({ show: () => label("open"), tap: openOmniFocus("pastDue") })),
      at(0, 1, key({ show: () => label("warn"), tap: warnLoudly() })),
      at(0, 2, key({ show: () => label("missing"), tap: needsMissing() })),
    ]),
  ],
});

describe("an action's console output on the device (#70)", () => {
  let restore: (() => void) | undefined;
  let hosted: HostedDeck | undefined;

  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    hosted?.stop();
    restore?.();
    vi.useRealTimers();
  });

  it("hosts the packed 15-key project on the emulated app", async () => {
    const app = emulateStreamDeckApp({ profile: profileLayout(describeDeck(fifteen)), collapseInstallWait: true });
    hosted = hostDeck(app, fifteen, { world: liveWorld({ secrets: store }), log: () => undefined });
    app.install();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(app.imageAt(app.slotAt({ kind: "key", row: 2, column: 4 }))).toMatch(/^data:image\/svg\+xml;base64,/);
    app.tap({ row: 2, column: 4 });
  });

  it("protects a never-read secret through a rebuilt feed context", async () => {
    const token = 'fixture-plugin-"token';
    const secrets: SecretStore = { read: name => Promise.resolve(name === "pluginToken" ? token : undefined), howToStore: () => "Store it." };
    const inner = liveWorld({ secrets });
    const world = { secrets: inner.secrets, perform: inner.perform.bind(inner), fetch: inner.fetch.bind(inner), load: inner.load.bind(inner), keep: inner.keep.bind(inner), connect: (source: Parameters<typeof inner.connect>[0], connection: Parameters<typeof inner.connect>[1]) => inner.connect(source, { emit: connection.emit, signal: connection.signal }) };
    const { use } = defineActions({ secrets: ["pluginToken"] }, { use: action(() => undefined) });
    const feed = defineFeed({ name: "feed", keep: 1, shape: { n: "integer" }, connect: ({ emit }) => { emit({ n: token as unknown as number }); return new Promise<void>(() => undefined); } });
    const definition = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [at(0, 0, key({ read: view => view.data(feed), show: () => null, tap: use() }))])] });
    const { logger, entries } = recordingLogger();
    const { log } = deckLog(logger);
    const app = emulateStreamDeckApp({ profile: profileLayout(describeDeck(definition)), collapseInstallWait: true });
    const options = { world,  log };
    hosted = hostDeck(app, definition, options);
    app.install();
    await vi.advanceTimersByTimeAsync(1_000);
    const output = JSON.stringify(entries);
    expect(output).toContain("dropped");
    expect(output).toContain("[secret pluginToken]");
    expect(output).not.toContain(token);
    expect(output).not.toContain(JSON.stringify(token).slice(1, -1));
  });

  /** Host the deck on the emulated app with the live world, logging and routing the console as the plugin's entry point does. */
  async function hostAsThePluginDoes(logger: DeckLogger) {
    const { log, write } = deckLog(logger);
    restore = routeConsole(console, write);
    const app = emulateStreamDeckApp({ profile: profileLayout(describeDeck(deck)), collapseInstallWait: true });
    hosted = hostDeck(app, deck, {  world: liveWorld({ secrets: store }), log });
    app.install();
    await vi.advanceTimersByTimeAsync(1_000);
    return app;
  }

  it("reaches the deck's log, at the console method's level, beside the deck's own failures", async () => {
    const { logger, entries } = recordingLogger();
    const app = await hostAsThePluginDoes(logger);

    for (const column of [0, 1, 2]) {
      app.tap({ row: 0, column });
      await vi.advanceTimersByTimeAsync(1_000);
    }

    expect(entries).toEqual([
      { level: "info", data: ["omnifocus: open pastDue"] },
      { level: "warn", data: ["careful", 2] },
      { level: "warn", data: ['needsMissing failed: needsMissing needs the secret "absentKey", which is not stored. Store absentKey.'] },
    ]);
  });

  it("adds no secret the action's group was handed", async () => {
    const { logger, entries } = recordingLogger();
    const app = await hostAsThePluginDoes(logger);

    app.tap({ row: 0, column: 0 });
    await vi.advanceTimersByTimeAsync(1_000);

    expect(entries).toHaveLength(1);
    expect(JSON.stringify(entries)).not.toContain(SENTINEL);
  });

  it("does not loop when the logger writes to the console itself, and that write reaches the console as it was", async () => {
    const written: unknown[][] = [];
    const original = console.log;
    console.log = (...data: unknown[]) => { written.push(data); };
    try {
      const { logger, entries } = recordingLogger(true);
      const app = await hostAsThePluginDoes(logger);

      app.tap({ row: 0, column: 0 });
      await vi.advanceTimersByTimeAsync(1_000);

      expect(entries).toEqual([{ level: "info", data: ["omnifocus: open pastDue"] }]);
      expect(written).toEqual([["omnifocus: open pastDue"]]);
    } finally {
      restore?.();
      restore = undefined;
      console.log = original;
    }
  });
});

describe("routeConsole", () => {
  it("puts the console's own methods back when undone", () => {
    const target = { debug: () => undefined, log: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined };
    const own = { ...target };
    const undo = routeConsole(target, () => undefined);
    expect(target.log).not.toBe(own.log);
    undo();
    expect(target).toEqual(own);
  });
});
