/** Failures produced while applying an action's writes must not disclose its secrets. */
import { describe, expect, it } from "vitest";

import { action, defineActions, defineDeck, defineFeed, defineKeptSource, key, liveWorld, MissingSecretError, mountDeck, page, STREAM_DECK_PLUS_XL } from "../../src/index.js";
import { MONDAY, flush, later, oneKey, storeWith, tap } from "./helpers.js";

describe("credential-bearing failures", () => {
  it.each(["ordinary", "due"] as const)("scrubs a %s write's updater failure before it is logged", async origin => {
    const token = "fixture-write-token";
    const lines: string[] = [];
    const { change } = defineActions({ secrets: ["token"] }, { change: action(async (_: undefined, { secrets, write }) => {
      await write(counter, () => { throw new Error(`refused ${secrets.token}`); });
    }) });
    const counter = defineKeptSource({ name: "counter", shape: { n: "integer" }, initial: { n: 0 }, ...(origin === "due" ? { due: () => ({ at: later(1000), perform: () => change() }) } : {}) });
    const definition = origin === "due" ? defineDeck({ device: STREAM_DECK_PLUS_XL, dueSources: [counter], pages: [page("home", [])] }) : oneKey(key({ show: () => null, tap: change() }));
    const mountStore1 = storeWith({ token });
    const deck = mountDeck(definition, {  at: MONDAY, world: liveWorld({ secrets: mountStore1 }), log: line => lines.push(line) });
    await flush();
    if (origin === "due") deck.advanceTo(later(1000)); else tap(deck, 0, 0);
    await flush();
    expect(lines.some(line => line.includes("write") && line.includes("refused"))).toBe(true);
    expect(lines.join("\n")).not.toContain(token);
    deck.stop();
  });

  it("scrubs a secret used as an invalid field name in a write", async () => {
    const lines: string[] = [];
    const counter = defineKeptSource({ name: "counter", shape: { n: "integer" }, initial: { n: 0 } });
    const { change } = defineActions({ secrets: ["token"] }, { change: action(async (_: undefined, { secrets, write }) => {
      await write(counter, data => ({ ...data, [secrets.token]: 1 }));
    }) });
    const mountStore2 = storeWith({ token: "fixture-field-token" });
    const deck = mountDeck(oneKey(key({ show: () => null, tap: change() })), {  at: MONDAY, world: liveWorld({ secrets: mountStore2 }), log: line => lines.push(line) });
    tap(deck, 0, 0);
    await flush();
    expect(lines.some(line => line.includes("not in the schema"))).toBe(true);
    expect(lines.join("\n")).not.toContain("fixture-field-token");
    deck.stop();
  });

  it("removes the entire longer value when a declared value is its prefix", async () => {
    const lines: string[] = [];
    const { fail } = defineActions({ secrets: ["short", "long"] }, { fail: action((_: undefined, { secrets }) => { throw new Error(`refused ${secrets.long}`); }) });
    const mountStore3 = storeWith({ short: "abc", long: "abcdef123" });
    const deck = mountDeck(oneKey(key({ show: () => null, tap: fail() })), {  at: MONDAY, world: liveWorld({ secrets: mountStore3 }), log: line => lines.push(line) });
    tap(deck, 0, 0);
    await flush();
    expect(lines.join("\n")).toContain("refused");
    expect(lines.join("\n")).not.toContain("def123");
    deck.stop();
  });

  it("removes overlapping declared values without leaving either tail", async () => {
    const lines: string[] = [];
    const { fail } = defineActions({ secrets: ["first", "second"] }, { fail: action(() => { throw new Error("refused abcd"); }) });
    const mountStore4 = storeWith({ first: "abc", second: "bcd" });
    const deck = mountDeck(oneKey(key({ show: () => null, tap: fail() })), {  at: MONDAY, world: liveWorld({ secrets: mountStore4 }), log: line => lines.push(line) });
    tap(deck, 0, 0);
    await flush();
    expect(lines).toEqual(["fail failed: refused [secret first]"]);
    deck.stop();
  });

  it("keeps a feed callback's missing-secret diagnostic while scrubbing its text", async () => {
    const lines: string[] = [];
    const feed = defineFeed({ name: "updates", keep: 1, shape: {}, secrets: ["token"], connect: ({ secrets }) => { throw new MissingSecretError("updates", { name: "other", howToStore: `Store it without ${secrets.token}` }); } });
    const mountStore5 = storeWith({ token: "fixture-feed-token" });
    const deck = mountDeck(oneKey(key({ read: view => view.data(feed), show: () => null })), {  at: MONDAY, world: liveWorld({ secrets: mountStore5 }), log: line => lines.push(line) });
    await flush();
    expect(deck.read(feed).missingSecret).toEqual({ name: "other", howToStore: "Store it without [secret token]" });
    expect(lines.join("\n")).not.toContain("fixture-feed-token");
    deck.stop();
  });
});
