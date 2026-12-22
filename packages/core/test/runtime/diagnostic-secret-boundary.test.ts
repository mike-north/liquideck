/** Source diagnostics must protect whole secrets before shortening values. */
import { describe, expect, it } from "vitest";

import { defineFeed, defineKeptSource, defineSource, key, liveWorld, mountDeck } from "../../src/index.js";
import { schemaFor, schemaViolations } from "../../src/schema.js";
import { MONDAY, flush, oneKey, storeWith } from "./helpers.js";

describe("secrets across a diagnostic length boundary", () => {
  it("protects an earlier secret when a world rebuilds the fetch context", async () => {
    const token = "dummy-secret-value-123";
    const lines: string[] = [];
    const reader = defineSource({ name: "reader", shape: { n: "integer" }, secrets: ["token"], fetch: () => Promise.resolve({ n: 1 }) });
    const malformed = defineSource({ name: "malformed", shape: { n: "integer" }, fetch: () => Promise.resolve({ n: `${"p".repeat(70)}${token}` as unknown as number }) });
    const inner = liveWorld({ secrets: storeWith({ token }) });
    const world = { ...inner, fetch: (source: Parameters<typeof inner.fetch>[0], context: Parameters<typeof inner.fetch>[1]) => inner.fetch(source, { read: context.read }) };
    const deck = mountDeck(oneKey(key({ read: view => view.data(reader), show: () => null })), { at: MONDAY, world, log: line => lines.push(line) });
    try {
      await flush();
      deck.read(malformed);
      await flush();
      expect(lines.join("\n")).toContain("[secret token]");
      expect(lines.join("\n")).not.toContain("dummy-secr");
    } finally { deck.stop(); }
  });
  it("omits a redaction marker too long to fit rather than inventing new marker text", () => {
    const marker = `[secret ${"a".repeat(80)}]`;
    const input = "x".repeat(92);
    expect(schemaViolations(schemaFor({ n: "integer" }), { n: input }, () => marker)).toEqual([
      '$.n: expected an integer, got "…" (92 characters)',
    ]);
  });
  it.each([
    ["polled", "dummy-secret-value-123"], ["pushed", "dummy-secret-value-123"],
    ["polled", 'dummy-secr"et-value-123'], ["pushed", 'dummy-secr"et-value-123'],
  ] as const)("protects a malformed value from a %s source", async (kind, token) => {
    const input = `${"p".repeat(70)}${token}`;
    const lines: string[] = [];
    const poll = defineSource({ name: "poll", shape: { n: "integer" }, secrets: ["token"], fetch: ({ secrets }) => Promise.resolve({ n: `${"p".repeat(70)}${secrets.token}` as unknown as number }) });
    const push = defineFeed({ name: "push", keep: 1, shape: { n: "integer" }, secrets: ["token"], connect: ({ secrets, emit }) => { emit({ n: `${"p".repeat(70)}${secrets.token}` as unknown as number }); return new Promise<void>(() => undefined); } });
    const deck = mountDeck(oneKey(key({ read: view => kind === "polled" ? view.data(poll) : view.data(push), show: () => null })),
      { at: MONDAY, world: liveWorld({ secrets: storeWith({ token }) }), log: line => lines.push(line) });
    try {
      await flush();
      const text = lines.join("\n");
      expect(text).toContain("$.n: expected an integer");
      expect(text).toContain("[secret token]");
      expect(text).not.toContain("dummy-secr");
      expect(text).toContain(`(${String(input.length)} characters)`);
      expect(text.length).toBeLessThan(250);
    } finally { deck.stop(); }
  });

  it.each([
    ["polled", "dummy-secret-value-123"], ["pushed", "dummy-secret-value-123"],
    ["polled", 'dummy-secr"et-value-123'], ["pushed", 'dummy-secr"et-value-123'],
  ] as const)("protects an unreadable field from a %s source", async (kind, token) => {
    const message = `${"q".repeat(70)}${token}`;
    const lines: string[] = [];
    const poll = defineSource({ name: "poll", shape: { n: "integer" }, secrets: ["token"], fetch: ({ secrets }) => Promise.resolve({ get n(): number { throw new Error(`${"q".repeat(70)}${secrets.token}`); } }) });
    const push = defineFeed({ name: "push", keep: 1, shape: { n: "integer" }, secrets: ["token"], connect: ({ secrets, emit }) => { emit({ get n(): number { throw new Error(`${"q".repeat(70)}${secrets.token}`); } }); return new Promise<void>(() => undefined); } });
    const deck = mountDeck(oneKey(key({ read: view => kind === "polled" ? view.data(poll) : view.data(push), show: () => null })),
      { at: MONDAY, world: liveWorld({ secrets: storeWith({ token }) }), log: line => lines.push(line) });
    try {
      await flush();
      const text = lines.join("\n");
      expect(text).toContain("$.n: unreadable (getter threw:");
      expect(text).toContain("[secret token]");
      expect(text).not.toContain("dummy-secr");
      expect(text).toContain(`(${String(message.length)} characters)`);
      expect(text.length).toBeLessThan(250);
    } finally { deck.stop(); }
  });

  it("protects an earlier source's secret in another source's malformed report", async () => {
    const token = 'dummy-secr"et-value-123';
    const input = `${"p".repeat(70)}${token}`;
    const lines: string[] = [];
    const reader = defineSource({ name: "reader", shape: { n: "integer" }, secrets: ["token"], fetch: () => Promise.resolve({ n: 1 }) });
    const malformed = defineSource({ name: "malformed", shape: { n: "integer" }, fetch: () => Promise.resolve({ n: input as unknown as number }) });
    const deck = mountDeck(oneKey(key({ read: view => view.data(reader), show: () => null })),
      { at: MONDAY, world: liveWorld({ secrets: storeWith({ token }) }), log: line => lines.push(line) });
    try {
      await flush();
      deck.read(malformed);
      await flush();
      const text = lines.join("\n");
      expect(text).toContain("[secret token]");
      expect(text).not.toContain("dummy-secr");
      expect(text).toContain(`(${String(input.length)} characters)`);
    } finally { deck.stop(); }
  });

  it("protects overlapping secrets before a source formats its report", async () => {
    const previous = "prior-dummy-secret-value-123";
    const token = "secret-value-123";
    const lines: string[] = [];
    const reader = defineSource({ name: "reader", shape: { n: "integer" }, secrets: ["previous"], fetch: () => Promise.resolve({ n: 1 }) });
    const malformed = defineSource({ name: "malformed", shape: { n: "integer" }, secrets: ["token"], fetch: () => Promise.resolve({ n: `${"p".repeat(70)}${previous}` as unknown as number }) });
    const deck = mountDeck(oneKey(key({ read: view => view.data(reader), show: () => null })),
      { at: MONDAY, world: liveWorld({ secrets: storeWith({ previous, token }) }), log: line => lines.push(line) });
    try {
      await flush();
      deck.read(malformed);
      await flush();
      const text = lines.join("\n");
      expect(text).toContain("[secret previous]");
      expect(text).not.toContain("prior-dummy");
    } finally { deck.stop(); }
  });

  it("protects an earlier source's secret in a kept source's malformed reading", async () => {
    const token = "dummy-secret-value-123";
    const input = `${"p".repeat(70)}${token}`;
    const lines: string[] = [];
    const reader = defineSource({ name: "reader", shape: { n: "integer" }, secrets: ["token"], fetch: () => Promise.resolve({ n: 1 }) });
    const kept = defineKeptSource({ name: "kept", shape: { n: "integer" }, initial: { n: 0 } });
    const deck = mountDeck(oneKey(key({ read: view => view.data(reader), show: () => null })), {
      at: MONDAY, world: liveWorld({ secrets: storeWith({ token }), kept: { read: () => Promise.resolve(JSON.stringify({ n: input })), write: () => Promise.resolve() } }),
      log: line => lines.push(line),
    });
    try {
      await flush();
      deck.read(kept);
      await flush();
      const text = lines.join("\n");
      expect(text).toContain("[secret token]");
      expect(text).not.toContain("dummy-secr");
      expect(text).toContain(`(${String(input.length)} characters)`);
    } finally { deck.stop(); }
  });
});
