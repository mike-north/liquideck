/** Declared secrets remain private even before an action reads them. */
import { describe, expect, it } from "vitest";
import { action, defineActions, defineFeed, defineKeptSource, defineSource, key, liveWorld, mountDeck } from "../../src/index.js";
import { flush, later, MONDAY, oneKey, storeWith } from "./helpers.js";

describe("declared secrets in runtime logs", () => {
  it("writes a held line with successful values scrubbed when another read fails", async () => {
    const token = "fixture-readable-token";
    const failed = Promise.withResolvers<string | undefined>();
    const secrets = { read: (name: string) => name === "readableToken" ? Promise.resolve(token) : name === "unavailableToken" ? failed.promise : Promise.resolve(undefined), howToStore: () => "Store it." };
    defineActions({ secrets: ["readableToken", "unavailableToken"] }, { use: action(() => undefined) });
    const feed = defineFeed({ name: "feed", keep: 1, shape: { n: "integer" }, connect: ({ emit }) => { emit({ n: token as unknown as number }); return new Promise<void>(() => undefined); } });
    const lines: string[] = [];
    const deck = mountDeck(oneKey(key({ read: view => view.data(feed), show: () => null })), { at: MONDAY, world: liveWorld({ secrets }),  log: line => lines.push(line) });
    await flush();
    expect(lines).toEqual([]);
    failed.reject(new Error("unavailable"));
    await flush();
    expect(lines).toHaveLength(1);
    expect(lines.join("\n")).toContain("[secret readableToken]");
    expect(lines.join("\n")).not.toContain(token);
    deck.stop();
  });

  it("holds lines in order until an initial secret read completes", async () => {
    const token = "fixture-waiting-token";
    const read = Promise.withResolvers<string | undefined>();
    const lines: string[] = [];
    defineActions({ secrets: ["waitingToken"] }, { use: action(() => undefined) });
    const feed = defineFeed({ name: "feed", keep: 1, shape: { n: "integer" }, connect: ({ emit }) => { emit({ n: token as unknown as number }); emit({ n: "second-violation" as unknown as number }); return new Promise<void>(() => undefined); } });
    const secrets = { read: (name: string) => name === "waitingToken" ? read.promise : Promise.resolve(undefined), howToStore: () => "Store it." };
    const world = liveWorld({ secrets });
    const deck = mountDeck(oneKey(key({ read: view => view.data(feed), show: () => null })), { at: MONDAY, world,  log: line => lines.push(line) });
    await flush();
    expect(lines).toEqual([]);
    read.resolve(token);
    await flush();
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain("[secret waitingToken]");
    expect(lines[1]).toContain("second-violation");
    deck.stop();
  });

  it("protects a kept-data violation before a declared secret is used", async () => {
    const token = 'fixture-kept-"token';
    const lines: string[] = [];
    defineActions({ secrets: ["keptToken"] }, { use: action(() => undefined) });
    const kept = defineKeptSource({ name: "kept", shape: { n: "integer" }, initial: { n: 0 } });
    const secrets = storeWith({ keptToken: token });
    const world = liveWorld({ secrets, kept: { read: () => Promise.resolve(JSON.stringify({ n: token })), write: () => Promise.resolve() } });
    const deck = mountDeck(oneKey(key({ read: view => view.data(kept), show: () => null })), { at: MONDAY, world,  log: line => lines.push(line) });
    await flush();
    expect(lines.join("\n")).toContain("[secret keptToken]");
    expect(lines.join("\n")).not.toContain(JSON.stringify(token).slice(1, -1));
    deck.stop();
  });
  it.each(["direct", "callback"] as const)("protects an unread action secret reached by %s", async reach => {
    const token = 'fixture-unread-"token';
    const lines: string[] = [];
    const { use } = defineActions({ secrets: ["unreadToken"] }, { use: action(() => undefined) });
    const feed = defineFeed({ name: "feed", keep: 1, shape: { n: "integer" }, connect: ({ emit }) => { emit({ n: token as unknown as number }); return new Promise<void>(() => undefined); } });
    const secrets = storeWith({ unreadToken: token });
    const deck = mountDeck(oneKey(key({ read: view => view.data(feed), show: () => null, tap: reach === "direct" ? use() : () => use() })), { at: MONDAY, world: liveWorld({ secrets }),  log: line => lines.push(line) });
    await flush();
    expect(lines.join("\n")).toContain("dropped");
    expect(lines.join("\n")).not.toContain(JSON.stringify(token).slice(1, -1));
    deck.stop();
  });

  it.each(["stored", "rotated"] as const)("protects a %s unread secret after refresh", async change => {
    const old = "fixture-old-unread";
    const token = "fixture-new-unread";
    const values: Record<string, string> = {};
    if (change === "rotated") values["refreshToken"] = old;
    defineActions({ secrets: ["refreshToken"] }, { use: action(() => undefined) });
    let emit: ((event: { n: number }) => void) | undefined;
    const feed = defineFeed({ name: "feed", keep: 1, shape: { n: "integer" }, connect: connection => { emit = connection.emit; return new Promise<void>(() => undefined); } });
    const poll = defineSource({ name: "clock", cadenceMs: 1000, shape: {}, fetch: () => Promise.resolve({}) });
    const lines: string[] = [];
    const secrets = storeWith(values);
    const deck = mountDeck(oneKey(key({ read: view => { view.data(poll); return view.data(feed); }, show: () => null })), { at: MONDAY, world: liveWorld({ secrets }),  log: line => lines.push(line) });
    await flush();
    values["refreshToken"] = token;
    deck.advanceTo(later(1000));
    await flush();
    emit?.({ n: token as unknown as number });
    if (change === "rotated") emit?.({ n: old as unknown as number });
    await flush();
    expect(lines.filter(line => line.includes("dropped"))).toHaveLength(change === "rotated" ? 2 : 1);
    expect(lines.join("\n")).not.toContain(token);
    expect(lines.join("\n")).not.toContain(old);
    deck.stop();
  });

  it("protects a rotated secret echoed before the next scheduled refresh", async () => {
    const values: Record<string, string> = { earlyToken: "fixture-early-old" };
    const secrets = storeWith(values);
    const lines: string[] = [];
    let emit: ((event: { n: number }) => void) | undefined;
    defineActions({ secrets: ["earlyToken"] }, { use: action(() => undefined) });
    const feed = defineFeed({ name: "feed", keep: 1, shape: { n: "integer" }, connect: connection => { emit = connection.emit; return new Promise<void>(() => undefined); } });
    const deck = mountDeck(oneKey(key({ read: view => view.data(feed), show: () => null })), { at: MONDAY, world: liveWorld({ secrets }),  log: line => lines.push(line) });
    await flush();
    values["earlyToken"] = "fixture-early-new";
    emit?.({ n: values["earlyToken"] as unknown as number });
    await flush();
    expect(lines.join("\n")).toContain("dropped");
    expect(lines.join("\n")).not.toContain("fixture-early-new");
    deck.stop();
  });

  it("protects a name declared after mounting", async () => {
    const token = "fixture-late-unread";
    const lines: string[] = [];
    let emit: ((event: { n: number }) => void) | undefined;
    const feed = defineFeed({ name: "feed", keep: 1, shape: { n: "integer" }, connect: connection => { emit = connection.emit; return new Promise<void>(() => undefined); } });
    const secrets = storeWith({ lateToken: token });
    const deck = mountDeck(oneKey(key({ read: view => view.data(feed), show: () => null })), { at: MONDAY, world: liveWorld({ secrets }),  log: line => lines.push(line) });
    await flush();
    defineActions({ secrets: ["lateToken"] }, { use: action(() => undefined) });
    emit?.({ n: token as unknown as number });
    await flush();
    expect(lines.join("\n")).toContain("dropped");
    expect(lines.join("\n")).not.toContain(token);
    deck.stop();
  });
});
