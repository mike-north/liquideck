/** A world may rebuild a connection while forwarding it to the live world. */
import { describe, expect, it, vi } from "vitest";
import * as core from "../src/index.js";
import { action, defineActions, defineFeed, defineKeptSource, defineSource, key, liveWorld, mountDeck } from "../src/index.js";
import { flush, MONDAY, oneKey, storeWith, tap } from "./runtime/helpers.js";

it("scrubs a never-read secret that a shortened diagnostic would cut", async () => {
  vi.useFakeTimers();
  try {
    const token = "fixture-never-read-value-123";
    const secrets = { read: (name: string) => name === "nrCut" ? new Promise<string>(resolve => { setTimeout(() => { resolve(token); }, 20); }) : Promise.resolve(undefined), howToStore: () => "Store it." };
    const { use } = defineActions({ secrets: ["nrCut"] }, { use: action(() => undefined) });
    const feed = defineFeed({ name: "nf", keep: 1, shape: { n: "integer" }, connect: ({ emit }) => { emit({ n: `${"p".repeat(70)}${token}` as unknown as number }); return new Promise<void>(() => undefined); } });
    const lines: string[] = [];
    const deck = mountDeck(oneKey(key({ read: view => view.data(feed), show: () => null, tap: use() })), { at: MONDAY, world: liveWorld({ secrets }), log: line => { lines.push(line); } });
    try {
      await vi.advanceTimersByTimeAsync(0);
      expect(lines).toEqual([]);
      await vi.advanceTimersByTimeAsync(20);
      expect(lines.join("\n")).toContain("event outside its shape was dropped");
      expect(lines.join("\n")).toContain("[secret nrCut]");
      expect(lines.join("\n")).toContain(`(${String(70 + token.length)} characters)`);
      for (const line of lines) {
        for (let length = 6; length <= token.length; length += 1) expect(line).not.toContain(token.slice(0, length));
      }
    } finally { deck.stop(); }
  } finally { vi.useRealTimers(); }
});

it("protects a secret that crosses into a shortened diagnostic value", async () => {
  vi.useFakeTimers();
  try {
    const token = `got "${"p".repeat(90)}`;
    const secrets = { read: (name: string) => name === "crossingToken" ? new Promise<string>(resolve => { setTimeout(() => { resolve(token); }, 20); }) : Promise.resolve(undefined), howToStore: () => "Store it." };
    const { use } = defineActions({ secrets: ["crossingToken"] }, { use: action(() => undefined) });
    const feed = defineFeed({ name: "crossing", keep: 1, shape: { n: "integer" }, connect: ({ emit }) => { emit({ n: "p".repeat(100) as unknown as number }); return new Promise<void>(() => undefined); } });
    const lines: string[] = [];
    const deck = mountDeck(oneKey(key({ read: view => view.data(feed), show: () => null, tap: use() })), { at: MONDAY, world: liveWorld({ secrets }), log: line => { lines.push(line); } });
    try {
      await vi.advanceTimersByTimeAsync(20);
      expect(lines.length).toBeGreaterThan(0);
      expect(lines.join("\n")).toContain("(100 characters)");
      for (const line of lines) expect(line).not.toContain(token.slice(0, 12));
    } finally { deck.stop(); }
  } finally { vi.useRealTimers(); }
});

it.each(["polled", "getter"] as const)("protects a delayed secret in a shortened %s diagnostic", async kind => {
  vi.useFakeTimers();
  try {
    const token = `fixture-delayed-${kind}-secret`;
    const secrets = { read: (name: string) => name === "delayedDiagnostic" ? new Promise<string>(resolve => { setTimeout(() => { resolve(token); }, 20); }) : Promise.resolve(undefined), howToStore: () => "Store it." };
    const { use } = defineActions({ secrets: ["delayedDiagnostic"] }, { use: action(() => undefined) });
    const text = `${"p".repeat(70)}${token}`;
    const polled = defineSource({ name: "polled", shape: { n: "integer" }, fetch: () => Promise.resolve({ n: text as unknown as number }) });
    const feed = defineFeed({ name: "getter", keep: 1, shape: { n: "integer" }, connect: ({ emit }) => { emit({ get n(): number { throw new Error(text); } }); return new Promise<void>(() => undefined); } });
    const lines: string[] = [];
    const deck = mountDeck(oneKey(key({ read: view => kind === "polled" ? view.data(polled) : view.data(feed), show: () => null, tap: use() })), { at: MONDAY, world: liveWorld({ secrets }), log: line => { lines.push(line); } });
    try {
      await vi.advanceTimersByTimeAsync(20);
      expect(lines.length).toBeGreaterThan(0);
      for (const line of lines) {
        for (let length = 6; length <= token.length; length += 1) expect(line).not.toContain(token.slice(0, length));
      }
    } finally { deck.stop(); }
  } finally { vi.useRealTimers(); }
});

it("protects a delayed secret in a shortened kept-data diagnostic", async () => {
  vi.useFakeTimers();
  try {
    const token = "fixture-kept-delayed-value";
    const secrets = { read: (name: string) => name === "keptDelayed" ? new Promise<string>(resolve => { setTimeout(() => { resolve(token); }, 20); }) : Promise.resolve(undefined), howToStore: () => "Store it." };
    const { use } = defineActions({ secrets: ["keptDelayed"] }, { use: action(() => undefined) });
    const kept = defineKeptSource({ name: "kept", shape: { n: "integer" }, initial: { n: 0 } });
    const store = { read: () => Promise.resolve(JSON.stringify({ n: `${"p".repeat(70)}${token}` })), write: () => Promise.resolve() };
    const lines: string[] = [];
    const deck = mountDeck(oneKey(key({ read: view => view.data(kept), show: () => null, tap: use() })), { at: MONDAY, world: liveWorld({ secrets, kept: store }), log: line => { lines.push(line); } });
    try {
      await vi.advanceTimersByTimeAsync(20);
      expect(lines.join("\n")).toContain("what was kept does not fit its shape");
      for (const line of lines) {
        for (let length = 6; length <= token.length; length += 1) expect(line).not.toContain(token.slice(0, length));
      }
    } finally { deck.stop(); }
  } finally { vi.useRealTimers(); }
});

it("protects a delayed secret in a refused kept-data write", async () => {
    const token = "fixture-write-delayed-value";
    const pending = Promise.withResolvers<string | undefined>();
    const secrets = { read: (name: string) => name === "writeDelayed" ? pending.promise : Promise.resolve(undefined), howToStore: () => "Store it." };
    defineActions({ secrets: ["writeDelayed"] }, { unused: action(() => undefined) });
    const kept = defineKeptSource({ name: "keptWrite", shape: { n: "integer" }, initial: { n: 0 } });
    const { write } = defineActions({}, { write: action(async (_: undefined, context) => { await context.write(kept, () => ({ n: `${"p".repeat(70)}${token}` as unknown as number })); }) });
    const lines: string[] = [];
    const deck = mountDeck(oneKey(key({ read: view => view.data(kept), show: () => null, tap: write() })), { at: MONDAY, world: liveWorld({ secrets }), log: line => { lines.push(line); } });
    try {
      await flush();
      tap(deck, 0, 0);
      await flush();
      pending.resolve(token);
      await flush();
      expect(lines.join("\n")).toContain("a write outside its shape was refused");
      for (const line of lines) {
        for (let length = 6; length <= token.length; length += 1) expect(line).not.toContain(token.slice(0, length));
      }
    } finally { deck.stop(); }
});

it("scrubs a value the world read when a wrapper rebuilds the request with its own signal", async () => {
  vi.useFakeTimers();
  try {
    const token = "fixture-tok-rebuiltSignal";
    let reads = 0;
    const secrets = { read: (name: string) => name !== "rebuiltSignalToken" ? Promise.resolve(undefined) : ++reads === 1 ? Promise.resolve(token) : new Promise<string | undefined>(() => undefined), howToStore: () => "Store it." };
    const inner = liveWorld({ secrets });
    const world = { ...inner, secrets: inner.secrets, connect: (source: Parameters<typeof inner.connect>[0], connection: Parameters<typeof inner.connect>[1]) => inner.connect(source, { emit: connection.emit, signal: new AbortController().signal }) };
    const feed = defineFeed({ name: "feed", keep: 1, shape: { n: "integer" }, secrets: ["rebuiltSignalToken"], connect: ({ secrets: values, emit }) => { emit({ n: values.rebuiltSignalToken as unknown as number }); return new Promise<void>(() => undefined); } });
    const lines: string[] = [];
    const deck = mountDeck(oneKey(key({ read: view => view.data(feed), show: () => null })), { at: MONDAY, world, log: line => { lines.push(line); } });
    await vi.advanceTimersByTimeAsync(1_001);
    expect(lines.join("\n")).toContain("event outside its shape was dropped");
    expect(lines.join("\n")).not.toContain(token);
    deck.stop();
  } finally { vi.useRealTimers(); }
});

it("exposes the store the live world reads", () => {
  const secrets = storeWith({ token: "fixture-store" });
  expect(liveWorld({ secrets }).secrets).toBe(secrets);
});

it("releases held log lines when a secret read passes its deadline or the deck stops", async () => {
  vi.useFakeTimers();
  try {
    for (const end of ["deadline", "stop"] as const) {
      const name = end === "deadline" ? "deadlineToken" : "stopToken";
      const secrets = { read: (key: string) => key === name ? new Promise<string | undefined>(() => undefined) : Promise.resolve(undefined), howToStore: () => "Store it." };
      const { use } = defineActions({ secrets: [name] }, { use: action(() => undefined) });
      const feed = defineFeed({ name: "push", keep: 1, shape: { n: "integer" }, connect: ({ emit }) => { emit({ n: "fixture-bad" as unknown as number }); return new Promise<void>(() => undefined); } });
      const lines: string[] = [];
      const options = { at: MONDAY, world: liveWorld({ secrets }), log: (line: string) => { lines.push(line); } };
      const deck = mountDeck(oneKey(key({ read: view => view.data(feed), show: () => null, tap: use() })), options);
      await vi.advanceTimersByTimeAsync(0);
      expect(lines).toEqual([]);
      if (end === "deadline") await vi.advanceTimersByTimeAsync(2_000);
      else deck.stop();
      expect(lines.join("\n")).toContain("event outside its shape was dropped");
      deck.stop();
    }
  } finally { vi.useRealTimers(); }
});

it("scrubs a secret value that arrives late from the lines after it", async () => {
  vi.useFakeTimers();
  try {
    const pending = Promise.withResolvers<string | undefined>();
    const token = "fixture-arrives-late";
    const secrets = { read: (name: string) => name === "lateValueToken" ? pending.promise : Promise.resolve(undefined), howToStore: () => "Store it." };
    const { use } = defineActions({ secrets: ["lateValueToken"] }, { use: action(() => undefined) });
    let emit: ((event: { n: number }) => void) | undefined;
    const feed = defineFeed({ name: "push", keep: 1, shape: { n: "integer" }, connect: connection => { emit = connection.emit; return new Promise<void>(() => undefined); } });
    const lines: string[] = [];
    const options = { at: MONDAY, world: liveWorld({ secrets }), log: (line: string) => { lines.push(line); } };
    const deck = mountDeck(oneKey(key({ read: view => view.data(feed), show: () => null, tap: use() })), options);
    await vi.advanceTimersByTimeAsync(2_000);
    emit?.({ n: 1.5 });
    await vi.advanceTimersByTimeAsync(2_000);
    expect(lines).toHaveLength(1);
    pending.resolve(token);
    await vi.advanceTimersByTimeAsync(0);
    emit?.({ n: token as unknown as number });
    await vi.advanceTimersByTimeAsync(0);
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain("[secret lateValueToken]");
    expect(lines[1]).not.toContain(token);
    deck.stop();
  } finally { vi.useRealTimers(); }
});

it("holds no log line under noSecrets when another deck declares secrets", async () => {
  const { use } = defineActions({ secrets: ["otherDeckToken"] }, { use: action(() => undefined) });
  const otherDeck = oneKey(key({ show: () => null, tap: use() }));
  expect(otherDeck).toBeDefined();
  let emit: ((event: { n: number }) => void) | undefined;
  const feed = defineFeed({ name: "push", keep: 1, shape: { n: "integer" }, connect: connection => { emit = connection.emit; return new Promise<void>(() => undefined); } });
  const lines: string[] = [];
  const options = { at: MONDAY, world: liveWorld({ secrets: core.noSecrets }), log: (line: string) => { lines.push(line); } };
  const deck = mountDeck(oneKey(key({ read: view => view.data(feed), show: () => null })), options);
  await flush();
  emit?.({ n: 1.5 });
  expect(lines.join("\n")).toContain("event outside its shape was dropped");
  deck.stop();
});

it("core protects a never-read secret through a rebuilt feed context", async () => {
  const token = 'fixture-core-"token';
  const secrets = { read: (name: string) => Promise.resolve(name === "coreToken" ? token : undefined), howToStore: () => "Store it." };
  const inner = liveWorld({ secrets });
  const world = { secrets: inner.secrets, perform: inner.perform.bind(inner), fetch: inner.fetch.bind(inner), load: inner.load.bind(inner), keep: inner.keep.bind(inner), connect: (source: Parameters<typeof inner.connect>[0], connection: Parameters<typeof inner.connect>[1]) => inner.connect(source, { emit: connection.emit, signal: connection.signal }) };
  const { use } = defineActions({ secrets: ["coreToken"] }, { use: action(() => undefined) });
  const feed = defineFeed({ name: "push", keep: 1, shape: { n: "integer" }, connect: ({ emit }) => { emit({ n: token as unknown as number }); return new Promise<void>(() => undefined); } });
  const lines: string[] = [];
  const options = { at: MONDAY, world, log: (line: string) => { lines.push(line); } };
  const deck = mountDeck(oneKey(key({ read: view => view.data(feed), show: () => null, tap: use() })), options);
  try {
    await flush();
    expect(lines.some(line => line.includes("event outside its shape was dropped"))).toBe(true);
    for (const line of lines) {
      expect(line).not.toContain(token);
      expect(line).not.toContain(JSON.stringify(token).slice(1, -1));
    }
  } finally {
    deck.stop();
  }
});

describe("runtime log protection", () => {
  it.each(["forwarded", "copied", "rebuilt"] as const)("protects a feed violation through a world with %s context", async mode => {
    const token = 'dummy-tok"en';
    const lines: string[] = [];
    const secrets = storeWith({ token });
    const inner = liveWorld({ secrets });
    const world = { secrets: inner.secrets, perform: inner.perform.bind(inner), fetch: inner.fetch.bind(inner), load: inner.load.bind(inner), keep: inner.keep.bind(inner), connect: (source: Parameters<typeof inner.connect>[0], connection: Parameters<typeof inner.connect>[1]) => inner.connect(source, mode === "copied" ? { ...connection } : mode === "rebuilt" ? { emit: connection.emit, signal: connection.signal } : connection) };
    const { use } = defineActions({ secrets: ["token"] }, { use: action(() => undefined) });
    const feed = defineFeed({ name: "push", keep: 1, shape: { n: "integer" }, connect: ({ emit }) => { emit({ n: token as unknown as number }); return new Promise<void>(() => undefined); } });
    const options = { at: MONDAY, world,  log: (line: string) => { lines.push(line); } };
    const deck = mountDeck(oneKey(key({ read: view => view.data(feed), show: () => null, tap: use() })), options);
    await flush();
    expect(lines.join("\n")).toContain("event outside its shape was dropped");
    expect(lines.join("\n")).toContain("[secret token]");
    expect(lines.join("\n")).not.toContain(JSON.stringify(token).slice(1, -1));
    deck.stop();
  });
});
