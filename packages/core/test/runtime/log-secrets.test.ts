/** Values read during a mount must not reach its runtime log lines. */
import { noSecrets } from "../../src/index.js";
import { readFileSync, readdirSync } from "node:fs";
import { format } from "node:util";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";

import { action, defineActions, defineFeed, defineKeptSource, defineSource, key, liveWorld, mountDeck } from "../../src/index.js";
import { scrubberOf } from "../../src/source-client.js";
import { logSink } from "../../src/log-sink.js";
import { logSecretReads } from "../../src/log-secret-reads.js";
import { declareSecretNames } from "../../src/secret-names.js";
import { MONDAY, flush, later, oneKey, onePage, storeWith, tap } from "./helpers.js";

describe("runtime log protection", () => {
  it("records a feed's world read before a rebuilt connection delivers its value", async () => {
    vi.useFakeTimers();
    try {
      const token = "fixture-world-read";
      let calls = 0;
      const secrets = { read: (name: string) => name !== "worldReadToken" ? Promise.resolve(undefined) : ++calls === 1 ? Promise.resolve(token) : new Promise<string | undefined>(() => undefined), howToStore: () => "Store it." };
      const inner = liveWorld({ secrets });
      const world = { ...inner, connect: (source: Parameters<typeof inner.connect>[0], connection: Parameters<typeof inner.connect>[1]) => inner.connect(source, { emit: connection.emit, signal: connection.signal }) };
      const feed = defineFeed({ name: "feed", keep: 1, shape: { n: "integer" }, secrets: ["worldReadToken"], connect: ({ secrets: values, emit }) => { emit({ n: values.worldReadToken as unknown as number }); return new Promise<void>(() => undefined); } });
      const lines: string[] = [];
      const deck = mountDeck(oneKey(key({ read: view => view.data(feed), show: () => null })), { at: MONDAY, world, log: line => lines.push(line) });
      await vi.advanceTimersByTimeAsync(1_001);
      expect(lines.join("\n")).toContain("[secret worldReadToken]");
      expect(lines.join("\n")).not.toContain(token);
      deck.stop();
    } finally { vi.useRealTimers(); }
  });

  it.each(["forwarded", "copied"] as const)("protects a feed violation through a world with %s context", async mode => {
    const token = 'dummy-tok"en';
    const lines: string[] = [];
    const store = storeWith({ token });
    const inner = liveWorld({ secrets: store });
    const world = { ...inner, connect: (source: Parameters<typeof inner.connect>[0], connection: Parameters<typeof inner.connect>[1]) => inner.connect(source, mode === "copied" ? { ...connection } : connection) };
    const feed = defineFeed({ name: "push", keep: 1, shape: { n: "integer" }, secrets: ["token"], connect: ({ secrets, emit }) => { emit({ n: secrets.token as unknown as number }); return new Promise<void>(() => undefined); } });
    const deck = mountDeck(oneKey(key({ read: view => view.data(feed), show: () => null })), {  at: MONDAY, world, log: line => lines.push(line) });
    await flush();
    expect(lines.join("\n")).toContain("event outside its shape was dropped");
    expect(lines.join("\n")).not.toContain(JSON.stringify(token).slice(1, -1));
    deck.stop();
  });

  it.each(["forwarded", "copied"] as const)("protects a write failure through a world with %s context", async mode => {
    const token = 'dummy-tok"en';
    const lines: string[] = [];
    const store = storeWith({ token });
    const inner = liveWorld({ secrets: store });
    const world = { ...inner, perform: (request: Parameters<typeof inner.perform>[0]) => inner.perform(mode === "copied" ? { ...request, context: { ...request.context } } : request) };
    const counter = defineKeptSource({ name: "counter", shape: { n: "integer" }, initial: { n: 0 } });
    const { change } = defineActions({ secrets: ["token"] }, { change: action(async (_: undefined, { secrets, write }) => {
      await write(counter, () => { throw new Error(`write refused ${secrets.token}`); });
    }) });
    const deck = mountDeck(oneKey(key({ show: () => null, tap: change() })), {  at: MONDAY, world, log: line => lines.push(line) });
    tap(deck, 0, 0);
    await flush();
    expect(lines.some(line => line.includes("write") && line.includes("refused"))).toBe(true);
    expect(lines.join("\n")).not.toContain(token);
    deck.stop();
  });

  it.each(["forwarded", "copied"] as const)("protects a polled secret through a world with %s context", async mode => {
    const token = 'fixture-tok"en';
    const lines: string[] = [];
    let emit: ((event: { n: number }) => void) | undefined;
    const store = storeWith({ token });
    const inner = liveWorld({ secrets: store });
    const world = { ...inner, fetch: (source: Parameters<typeof inner.fetch>[0], reads: Parameters<typeof inner.fetch>[1]) => inner.fetch(source, mode === "copied" ? { ...reads } : reads) };
    const poll = defineSource({ name: "poll", shape: { n: "integer" }, secrets: ["token"], fetch: () => Promise.resolve({ n: 1 }) });
    const feed = defineFeed({ name: "push", keep: 1, shape: { n: "integer" }, connect: connection => { emit = connection.emit; return new Promise<void>(() => undefined); } });
    const deck = mountDeck(oneKey(key({ read: view => { view.data(poll); return view.data(feed); }, show: () => null })), {  at: MONDAY, world, log: line => lines.push(line) });
    await flush();
    emit?.({ n: token as unknown as number });
    await flush();
    expect(lines.join("\n")).toContain("dropped");
    expect(lines.join("\n")).not.toContain(JSON.stringify(token).slice(1, -1));
    deck.stop();
  });

  it("keeps concurrent mounts' secret reads with their own requests", async () => {
    const a = Promise.withResolvers<string | undefined>();
    const b = Promise.withResolvers<string | undefined>();
    const store = { read: (name: string) => name === "a" ? a.promise : name === "b" ? b.promise : Promise.resolve(undefined), howToStore: () => "Store it." };
    const inner = liveWorld({ secrets: store });
    const world = { ...inner, connect: (source: Parameters<typeof inner.connect>[0], connection: Parameters<typeof inner.connect>[1]) => inner.connect(source, connection) };
    const firstLines: string[] = [];
    const secondLines: string[] = [];
    const first = defineFeed({ name: "first", keep: 1, shape: { n: "integer" }, secrets: ["a"], connect: ({ secrets, emit }) => { emit({ n: secrets.a as unknown as number }); return new Promise<void>(() => undefined); } });
    const second = defineFeed({ name: "second", keep: 1, shape: { n: "integer" }, secrets: ["b"], connect: ({ secrets, emit }) => { emit({ n: secrets.b as unknown as number }); return new Promise<void>(() => undefined); } });
    const deckA = mountDeck(oneKey(key({ read: view => view.data(first), show: () => null })), {  at: MONDAY, world, log: line => firstLines.push(line) });
    const deckB = mountDeck(oneKey(key({ read: view => view.data(second), show: () => null })), {  at: MONDAY, world, log: line => secondLines.push(line) });
    b.resolve("fixture-second-token");
    await flush();
    a.resolve("fixture-first-token");
    await flush();
    expect(firstLines.join("\n")).toContain("dropped");
    expect(secondLines.join("\n")).toContain("dropped");
    expect(firstLines.join("\n")).not.toContain("fixture-first-token");
    expect(secondLines.join("\n")).not.toContain("fixture-second-token");
    deckA.stop();
    deckB.stop();
  });
  it("ignores empty values when matching", () => {
    expect(scrubberOf({ empty: "" }).text("ordinary text")).toBe("ordinary text");
  });

  it("keeps a distinct redaction label for each value a secret rotates through", () => {
    const lines: string[] = [];
    const sink = logSink({ log: line => lines.push(line) });
    sink.record("token", "fixture-first");
    sink.record("token", "fixture-second");
    sink.record("token", "fixture-first");
    sink.record("token", "fixture-third");
    sink.write("fixture-third fixture-first fixture-second");
    expect(lines).toEqual(["[secret token__] [secret token] [secret token_]"]);
  });

  it("holds runtime lines until pending secret reads finish, in order", () => {
    const lines: string[] = [];
    const sink = logSink({ log: line => lines.push(line) });
    const release = sink.hold();
    sink.write("first fixture-pending");
    sink.write("second fixture-pending");
    expect(lines).toEqual([]);
    sink.record("token", "fixture-pending");
    release();
    expect(lines).toEqual(["first [secret token]", "second [secret token]"]);
  });

  it("waits for every outstanding hold before writing", () => {
    const lines: string[] = [];
    const sink = logSink({ log: line => lines.push(line) });
    const first = sink.hold();
    const second = sink.hold();
    sink.write("a line");
    first();
    first();
    expect(lines).toEqual([]);
    second();
    expect(lines).toEqual(["a line"]);
  });

  it("returns an immediate formatting failure to the caller that submitted the line", () => {
    const lines: string[] = [];
    const sink = logSink({ log: line => lines.push(line) });
    const failure = new Error("cannot format this line");
    expect(() => { sink.write({ parts: [{ text: "a line", format: () => { throw failure; } }] }); }).toThrow(failure);
    sink.write("the next line");
    expect(lines).toEqual(["the next line"]);
  });

  it("does not delay an earlier line for a read started afterward", () => {
    const lines: string[] = [];
    const sink = logSink({ log: line => lines.push(line) });
    const first = sink.hold();
    sink.write("first line");
    const second = sink.hold();
    sink.write("second line");
    first();
    expect(lines).toEqual(["first line"]);
    second();
    expect(lines).toEqual(["first line", "second line"]);
  });

  it("does not wait for the empty store's declared-name reads", () => {
    const lines: string[] = [];
    const sink = logSink({ log: line => lines.push(line) });
    declareSecretNames(["emptyStoreToken"]);
    const reads = logSecretReads(noSecrets, sink);
    sink.write("a line");
    expect(lines).toEqual(["a line"]);
    reads.close();
  });

  it("releases an older failed read when a newer read already succeeded", async () => {
    const first = Promise.withResolvers<string | undefined>();
    let count = 0;
    const store = { read: (name: string) => name === "raceToken" ? ++count === 1 ? first.promise : Promise.resolve("fixture-race-token") : Promise.resolve(undefined), howToStore: () => "Store it." };
    const lines: string[] = [];
    const sink = logSink({ log: line => lines.push(line) });
    declareSecretNames(["raceToken"]);
    const reads = logSecretReads(store, sink);
    await flush();
    reads.refresh();
    await flush();
    sink.write("failed fixture-race-token");
    first.reject(new Error("unavailable"));
    await flush();
    expect(lines).toEqual(["failed [secret raceToken]"]);
    reads.close();
  });

  it("scrubs the text rendered when the log callback throws", () => {
    const output = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const sink = logSink({ log: () => {
      // A log callback may throw any value, including one the console quotes.
      // eslint-disable-next-line @typescript-eslint/only-throw-error
      throw ["\n"];
    } });
    try {
      sink.record("token", "\\n");
      sink.write("a diagnostic");
      expect(output).toHaveBeenCalled();
      expect(format(...output.mock.calls[0] ?? [])).not.toContain("\\n");
    } finally {
      output.mockRestore();
    }
  });

  it("reports a callback error without exposing recorded values", () => {
    const output = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const sink = logSink({});
    try {
      sink.record("token", "fixture-token");
      sink.report(new Error("late failure fixture-token"));
      expect(output).toHaveBeenCalled();
      expect(format(...output.mock.calls[0] ?? [])).toContain("late failure");
      expect(format(...output.mock.calls[0] ?? [])).not.toContain("fixture-token");
    } finally {
      output.mockRestore();
    }
  });

  it("logs a save failure after stop without exposing the secrets read during the mount", async () => {
    const token = 'fixture-tok"en';
    const save = Promise.withResolvers<undefined>();
    const writes: string[] = [];
    const lines: string[] = [];
    const poll = defineSource({ name: "poll", shape: { n: "integer" }, secrets: ["token"], fetch: () => Promise.resolve({ n: 1 }) });
    const counter = defineKeptSource({ name: "counter", shape: { n: "integer" }, initial: { n: 0 } });
    const { update } = defineActions({ update: action(() => undefined, { expect: () => counter.patch(() => ({ n: 1 })) }) });
    const world = liveWorld({ secrets: storeWith({ token }), kept: {
      read: () => Promise.resolve(undefined),
      write: (name) => { writes.push(name); return save.promise; },
    } });
    const deck = mountDeck(onePage(), {  at: MONDAY, world, log: line => lines.push(line) });
    deck.read(poll);
    deck.read(counter);
    await flush();
    deck.perform(update());
    await flush();
    expect(writes).toEqual(["counter"]);
    deck.stop();
    save.reject(new Error(`disk refused ${token} and ${JSON.stringify(token)}`));
    await flush();
    expect(lines.some(line => line.includes("counter: could not be kept: disk refused"))).toBe(true);
    expect(lines.join("\n")).not.toContain(token);
    expect(lines.join("\n")).not.toContain(JSON.stringify(token).slice(1, -1));
  });

  it.each(["stored later", "rotated"] as const)("protects values %s after a refresh", async change => {
    const old = "fixture-old-token";
    const current = "fixture-new-token";
    const values: Record<string, string> = {};
    if (change === "rotated") values["token"] = old;
    const lines: string[] = [];
    let emit: ((event: { n: number }) => void) | undefined;
    const poll = defineSource({ name: "poll", cadenceMs: 1_000, shape: { n: "integer" }, secrets: ["token"], fetch: () => Promise.resolve({ n: 1 }) });
    const push = defineFeed({ name: "push", keep: 1, shape: { n: "integer" }, connect: connection => { emit = connection.emit; return new Promise<void>(() => undefined); } });
    const mountStore1 = storeWith(values);
    const deck = mountDeck(oneKey(key({ read: view => { view.data(poll); return view.data(push); }, show: () => null })), {  at: MONDAY, world: liveWorld({ secrets: mountStore1 }), log: line => lines.push(line) });
    await flush();
    values["token"] = current;
    deck.advanceTo(later(1_000));
    await flush();
    emit?.({ n: current as unknown as number });
    if (change === "rotated") emit?.({ n: old as unknown as number });
    await flush();
    expect(lines.filter(line => line.includes("dropped"))).toHaveLength(change === "rotated" ? 2 : 1);
    expect(lines.join("\n")).not.toContain(current);
    expect(lines.join("\n")).not.toContain(old);
    deck.stop();
  });

  it.each(["polled", "pushed"] as const)("protects a %s callback failure", async kind => {
    const token = 'dummy-tok"en';
    const lines: string[] = [];
    const poll = defineSource({ name: "poll", shape: { n: "integer" }, secrets: ["token"], fetch: ({ secrets }) => { throw new Error(`failure ${secrets.token}`); } });
    const push = defineFeed({ name: "push", keep: 1, shape: { n: "integer" }, secrets: ["token"], connect: ({ secrets }) => { throw new Error(`failure ${secrets.token}`); } });
    const mountStore2 = storeWith({ token });
    const deck = mountDeck(oneKey(key({ read: view => kind === "polled" ? view.data(poll) : view.data(push), show: () => null })), {  at: MONDAY, world: liveWorld({ secrets: mountStore2 }), log: line => lines.push(line) });
    await flush();
    expect(lines.join("\n")).toContain("failure");
    expect(lines.join("\n")).not.toContain(token);
    deck.stop();
  });

  it.each(["polled", "pushed"] as const)("protects an escaped value in a %s shape violation", async kind => {
    const token = 'dummy-tok"en';
    const lines: string[] = [];
    const poll = defineSource({ name: "poll", shape: { n: "integer" }, secrets: ["token"], fetch: ({ secrets }) => Promise.resolve({ n: secrets.token as unknown as number }) });
    const push = defineFeed({ name: "push", keep: 1, shape: { n: "integer" }, secrets: ["token"], connect: ({ secrets, emit }) => { emit({ n: secrets.token as unknown as number }); return new Promise<void>(() => undefined); } });
    const mountStore3 = storeWith({ token });
    const deck = mountDeck(oneKey(key({ read: view => kind === "polled" ? view.data(poll) : view.data(push), show: () => null })), {  at: MONDAY, world: liveWorld({ secrets: mountStore3 }), log: line => lines.push(line) });
    await flush();
    expect(lines.join("\n")).toContain("expected an integer");
    expect(lines.join("\n")).not.toContain(token);
    expect(lines.join("\n")).not.toContain(JSON.stringify(token).slice(1, -1));
    deck.stop();
  });

  it("keeps all runtime output behind its log sink", () => {
    const runtime = readFileSync(new URL("../../src/runtime.ts", import.meta.url), "utf8");
    const file = ts.createSourceFile("runtime.ts", runtime, ts.ScriptTarget.Latest, true);
    const directWriters: string[] = [];
    const logAssignments: string[] = [];
    function visit(node: ts.Node): void {
      if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) && (node.expression.text === "console" || node.expression.text === "process" || (node.expression.text === "options" && node.name.text === "log"))) directWriters.push(node.getText(file));
      if (ts.isElementAccessExpression(node) && ts.isIdentifier(node.expression) && (node.expression.text === "console" || node.expression.text === "process" || (node.expression.text === "options" && ts.isStringLiteral(node.argumentExpression) && node.argumentExpression.text === "log"))) directWriters.push(node.getText(file));
      if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && node.left.getText(file) === "this.log") logAssignments.push(node.right.getText(file));
      ts.forEachChild(node, visit);
    }
    visit(file);
    expect(directWriters).toEqual([]);
    expect(logAssignments).toEqual(["line => { secretReads.refresh(); sink.write(line); }"]);
  });

  it("keeps console access confined to the sink and standalone source logger", () => {
    const root = new URL("../../src/", import.meta.url);
    const accesses: string[] = [];
    const standaloneReferences: string[] = [];
    for (const name of readdirSync(root, { recursive: true, encoding: "utf8" }).filter(name => name.endsWith(".ts") && name !== "log-sink.ts")) {
      const source = readFileSync(new URL(name, root), "utf8");
      const file = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true);
      function visit(node: ts.Node): void {
        if ((ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) && ts.isIdentifier(node.expression) && (node.expression.text === "console" || node.expression.text === "process" || (node.expression.text === "options" && node.getText(file) === "options.log"))) accesses.push(`${name}: ${node.getText(file)}`);
        if (ts.isIdentifier(node) && node.text === "logSourceToConsole") standaloneReferences.push(name);
        ts.forEachChild(node, visit);
      }
      visit(file);
    }
    expect(accesses).toEqual(["source-client.ts: options.log", "source-console.ts: console.error", "source-console.ts: console.debug"]);
    expect(standaloneReferences).toEqual(["source-client.ts", "source-client.ts", "source-console.ts"]);
  });

  it("keeps standalone source logging disconnected from the live world", () => {
    const world = readFileSync(new URL("../../src/world.ts", import.meta.url), "utf8");
    const source = readFileSync(new URL("../../src/source-client.ts", import.meta.url), "utf8");
    const worldFile = ts.createSourceFile("world.ts", world, ts.ScriptTarget.Latest, true);
    const sourceFile = ts.createSourceFile("source-client.ts", source, ts.ScriptTarget.Latest, true);
    const sourceLogs: string[] = [];
    const liveLogs: string[] = [];
    const directStandaloneWrites: string[] = [];
    function visitWorld(node: ts.Node): void {
      if (ts.isCallExpression(node) && node.expression.getText(worldFile) === "createSource") {
        const options = node.arguments[1];
        if (options !== undefined && ts.isObjectLiteralExpression(options)) {
          for (const property of options.properties) {
            if (ts.isPropertyAssignment(property) && property.name.getText(worldFile) === "log") liveLogs.push(property.initializer.getText(worldFile));
          }
        }
      }
      if (ts.isIdentifier(node) && node.text === "logSourceToConsole") directStandaloneWrites.push(node.getText(worldFile));
      ts.forEachChild(node, visitWorld);
    }
    function visitSource(node: ts.Node): void {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "log") sourceLogs.push(node.expression.getText(sourceFile));
      ts.forEachChild(node, visitSource);
    }
    visitWorld(worldFile);
    visitSource(sourceFile);
    expect(liveLogs).toEqual(["() => undefined"]);
    expect(sourceLogs).toEqual(["log"]);
    expect(directStandaloneWrites).toEqual([]);
  });
});
