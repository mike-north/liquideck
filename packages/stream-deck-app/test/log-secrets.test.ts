/** The host carries its secret store to the runtime along with its world. */
import { setImmediate } from "node:timers/promises";
import { STREAM_DECK_PLUS_XL, action, at, defineActions, defineDeck, defineFeed, key, liveWorld, page } from "@liquideck/core";
import { expect, it, vi } from "vitest";
import { hostDeck, type StreamDeckApp } from "../src/index.js";

it("keeps a world-read secret out of the log when a wrapper rebuilds the request with its own signal", async () => {
  vi.useFakeTimers();
  try {
    const token = "fixture-host-world-read";
    let calls = 0;
    const secrets = { read: (name: string) => name !== "hostWorldToken" ? Promise.resolve(undefined) : ++calls === 1 ? Promise.resolve(token) : new Promise<string | undefined>(() => undefined), howToStore: () => "Store it." };
    const inner = liveWorld({ secrets });
    const world = { ...inner, connect: (source: Parameters<typeof inner.connect>[0], connection: Parameters<typeof inner.connect>[1]) => inner.connect(source, { emit: connection.emit, signal: new AbortController().signal }) };
    const feed = defineFeed({ name: "feed", keep: 1, shape: { n: "integer" }, secrets: ["hostWorldToken"], connect: ({ secrets: values, emit }) => { emit({ n: values.hostWorldToken as unknown as number }); return new Promise<void>(() => undefined); } });
    const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [at(0, 0, key({ read: view => view.data(feed), show: () => null }))])] });
    const app: StreamDeckApp = { listen: () => undefined, setKeyImage: () => Promise.resolve(), setSliceImage: () => Promise.resolve(), showDevicePage: () => Promise.resolve(), alertSlot: () => Promise.resolve() };
    const lines: string[] = [];
    const hosted = hostDeck(app, deck, { world, log: line => { lines.push(line); } });
    await vi.advanceTimersByTimeAsync(1_001);
    expect(lines.join("\n")).toContain("dropped");
    expect(lines.join("\n")).not.toContain(token);
    hosted.stop();
  } finally { vi.useRealTimers(); }
});

it("protects a never-read secret through a rebuilt feed context", async () => {
  const token = 'fixture-host-"token';
  const secrets = { read: (name: string) => Promise.resolve(name === "hostToken" ? token : undefined), howToStore: () => "Store it." };
  const inner = liveWorld({ secrets });
  const world = { secrets: inner.secrets, perform: inner.perform.bind(inner), fetch: inner.fetch.bind(inner), load: inner.load.bind(inner), keep: inner.keep.bind(inner), connect: (source: Parameters<typeof inner.connect>[0], connection: Parameters<typeof inner.connect>[1]) => inner.connect(source, { emit: connection.emit, signal: connection.signal }) };
  const { use } = defineActions({ secrets: ["hostToken"] }, { use: action(() => undefined) });
  const feed = defineFeed({ name: "feed", keep: 1, shape: { n: "integer" }, connect: ({ emit }) => { emit({ n: token as unknown as number }); return new Promise<void>(() => undefined); } });
  const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [at(0, 0, key({ read: view => view.data(feed), show: () => null, tap: use() }))])] });
  const app: StreamDeckApp = { listen: () => undefined, setKeyImage: () => Promise.resolve(), setSliceImage: () => Promise.resolve(), showDevicePage: () => Promise.resolve(), alertSlot: () => Promise.resolve() };
  const lines: string[] = [];
  const options = { world,  log: (line: string) => { lines.push(line); } };
  const hosted = hostDeck(app, deck, options);
  await setImmediate();
  expect(lines.join("\n")).toContain("dropped");
  expect(lines.join("\n")).toContain("[secret hostToken]");
  expect(lines.join("\n")).not.toContain(token);
  expect(lines.join("\n")).not.toContain(JSON.stringify(token).slice(1, -1));
  hosted.stop();
});
