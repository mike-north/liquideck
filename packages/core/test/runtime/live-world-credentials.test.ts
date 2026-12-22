/** Credential-bearing callbacks must not leak values or start after cancellation. */
import { describe, expect, it } from "vitest";

import { action, across, defineActions, defineFeed, defineSource, key, liveWorld, mountDeck } from "../../src/index.js";
import { MONDAY, flush, oneKey, onePage, storeWith, tap } from "./helpers.js";

describe("live world credential-bearing callbacks", () => {
  it("gives action and feed callbacks only their declared secrets, without the world", async () => {
    const store = storeWith({ actionToken: "fixture-action", feedToken: "fixture-feed", fetchToken: "fixture-fetch", otherToken: "fixture-other" });
    const contexts: { readonly kind: string; readonly keys: readonly PropertyKey[]; readonly names: readonly string[]; readonly undeclared: unknown }[] = [];
    const { run } = defineActions({ secrets: ["actionToken"] }, { run: action((_: undefined, context) => {
      contexts.push({ kind: "action", keys: Reflect.ownKeys(context), names: Object.keys(context.secrets), undeclared: Reflect.get(context.secrets, "otherToken") });
    }) });
    const feed = defineFeed({ name: "feed", keep: 1, shape: {}, secrets: ["feedToken"], connect: context => {
      contexts.push({ kind: "feed", keys: Reflect.ownKeys(context), names: Object.keys(context.secrets), undeclared: Reflect.get(context.secrets, "otherToken") });
      return new Promise<void>(() => undefined);
    } });
    const poll = defineSource({ name: "poll", shape: {}, secrets: ["fetchToken"], fetch: context => {
      contexts.push({ kind: "fetch", keys: Reflect.ownKeys(context), names: Object.keys(context.secrets), undeclared: Reflect.get(context.secrets, "otherToken") });
      return Promise.resolve({});
    } });
    const world = liveWorld({ secrets: store });
    const deck = mountDeck(oneKey(key({ read: view => { view.data(poll); return view.data(feed); }, show: () => null, tap: run() })), { at: MONDAY, world,  log: () => undefined });
    tap(deck, 0, 0);
    await flush();
    expect(contexts).toEqual(expect.arrayContaining([
      { kind: "action", keys: ["now", "signal", "after", "read", "write", "secrets"], names: ["actionToken"], undeclared: undefined },
      { kind: "feed", keys: ["emit", "signal", "secrets"], names: ["feedToken"], undeclared: undefined },
      { kind: "fetch", keys: ["secrets", "read"], names: ["fetchToken"], undeclared: undefined },
    ]));
    expect(contexts).toHaveLength(3);
    deck.stop();
  });

  it("scrubs all declared values from action and feed failures in the deck log", async () => {
    const lines: string[] = [];
    const values = { first: "dummy-credential", second: "secret first" };
    const { fail } = defineActions({ secrets: ["first", "second"] }, {
      fail: action((_: undefined, { secrets }) => { throw new Error(`action rejected ${secrets.first} and ${secrets.second}`); }),
    });
    const feed = defineFeed({ name: "updates", keep: 1, shape: {}, secrets: ["first", "second"], connect: ({ secrets }) => { throw new Error(`feed rejected ${secrets.first} and ${secrets.second}`); } });
    const mountStore1 = storeWith(values);
    const deck = mountDeck(oneKey(key({ read: view => view.data(feed), show: () => null, tap: fail() })), {  at: MONDAY, world: liveWorld({ secrets: mountStore1 }), log: line => lines.push(line) });
    tap(deck, 0, 0);
    await flush();
    expect(lines.some(line => line.includes("action rejected"))).toBe(true);
    expect(lines.some(line => line.includes("feed rejected"))).toBe(true);
    for (const value of Object.values(values)) expect(lines.join("\n")).not.toContain(value);
    deck.stop();
  });

  it("does not introduce a secret through a replacement label", async () => {
    const lines: string[] = [];
    const { fail } = defineActions({ secrets: ["first", "second"] }, {
      fail: action((_: undefined, { secrets }) => { throw new Error(`rejected ${secrets.second}`); }),
    });
    const mountStore2 = storeWith({ first: "secret second", second: "dummy-value" });
    const deck = mountDeck(oneKey(key({ show: () => null, tap: fail() })), {  at: MONDAY, world: liveWorld({ secrets: mountStore2 }), log: line => lines.push(line) });
    tap(deck, 0, 0);
    await flush();
    expect(lines.join("\n")).toContain("rejected");
    expect(lines.join("\n")).not.toContain("secret second");
    expect(lines.join("\n")).not.toContain("dummy-value");
    deck.stop();
  });

  it("does not start a superseded action while its secrets are being read", async () => {
    const first = Promise.withResolvers<string | undefined>();
    let reads = 0;
    const calls: string[] = [];
    const { run } = defineActions({ exclusive: true, secrets: ["token"] }, { run: action((value: string) => { calls.push(value); }) });
    const mountStore3 = { read: () => ++reads === 1 ? first.promise : Promise.resolve("dummy"), howToStore: () => "store token" };
    const deck = mountDeck(onePage(across(0, 0, [key({ show: () => null, tap: run("old") }), key({ show: () => null, tap: run("new") })])), {
      at: MONDAY, world: liveWorld({ secrets: mountStore3 }), log: () => undefined,
    });
    tap(deck, 0, 0);
    tap(deck, 0, 1);
    await flush();
    first.resolve("dummy");
    await flush();
    expect(calls).toEqual(["new"]);
    deck.stop();
  });

  it("does not connect a stopped feed while its secrets are being read", async () => {
    const secret = Promise.withResolvers<string | undefined>();
    let calls = 0;
    const feed = defineFeed({ name: "updates", keep: 1, shape: {}, secrets: ["token"], connect: () => { calls += 1; return Promise.resolve(); } });
    const mountStore4 = { read: () => secret.promise, howToStore: () => "store token" };
    const deck = mountDeck(oneKey(key({ read: view => view.data(feed), show: () => null })), {  at: MONDAY, world: liveWorld({ secrets: mountStore4 }), log: () => undefined });
    deck.stop();
    secret.resolve("dummy");
    await flush();
    expect(calls).toBe(0);
  });
});
