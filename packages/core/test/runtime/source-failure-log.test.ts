/**
 * How the deck logs a failing source: once, not on every poll or reconnect
 * (`findings/08-device-checks.md`, change 7). A repeated failure with the
 * same reason is one line, a new reason is a new line, and a source that
 * works again is logged once as recovered, so a later failure is news again.
 */
import { describe, expect, it } from "vitest";

import { defineFeed, defineSource, key, mountDeck, type View, type World } from "../../src/index.js";
import { MONDAY, flush, label, later, oneKey, recordingWorld } from "./helpers.js";

describe("a polled source that fails", () => {
  const setup = () => {
    const logged: string[] = [];
    const answers: { resolve: (data: unknown) => void; reject: (error: Error) => void }[] = [];
    const counter = defineSource({ name: "counter", shape: { n: "integer" }, fetch: () => Promise.resolve({ n: 0 }) });
    const world: World = {
      ...recordingWorld().world,
      fetch: () => new Promise((resolve, reject) => { answers.push({ resolve, reject }); }),
    };
    const running = mountDeck(oneKey(key({ read: (view: View) => view.data(counter), show: () => label("x") })), {
      at: MONDAY,
      world,
      log: (line) => logged.push(line),
    });
    let at = 0;
    /** Answer the open fetch, then let the deck reach the next poll. */
    const settle = async (answer: (each: (typeof answers)[number]) => void) => {
      const open = answers.at(-1);
      if (open === undefined) throw new Error("no fetch is open");
      answer(open);
      await flush();
      at += 60_000;
      running.advanceTo(later(at));
    };
    return { logged, settle };
  };

  it("logs a failure repeated over many polls once", async () => {
    const { logged, settle } = setup();
    for (let poll = 0; poll < 10; poll += 1) await settle((each) => { each.reject(new Error("not wired")); });
    expect(logged).toEqual(["counter: not wired"]);
  });

  it("logs again when the reason changes", async () => {
    const { logged, settle } = setup();
    await settle((each) => { each.reject(new Error("not wired")); });
    await settle((each) => { each.reject(new Error("not wired")); });
    await settle((each) => { each.reject(new Error("refused")); });
    await settle((each) => { each.reject(new Error("refused")); });
    expect(logged).toEqual(["counter: not wired", "counter: refused"]);
  });

  it("logs a recovery once, and a failure after recovery again", async () => {
    const { logged, settle } = setup();
    await settle((each) => { each.reject(new Error("not wired")); });
    await settle((each) => { each.resolve({ n: 1 }); });
    await settle((each) => { each.resolve({ n: 2 }); });
    expect(logged).toEqual(["counter: not wired", "counter: recovered"]);
    await settle((each) => { each.reject(new Error("not wired")); });
    expect(logged).toEqual(["counter: not wired", "counter: recovered", "counter: not wired"]);
  });

  it("logs nothing for a source that never failed", async () => {
    const { logged, settle } = setup();
    await settle((each) => { each.resolve({ n: 1 }); });
    expect(logged).toEqual([]);
  });

  it("counts data outside the shape as a failure, logged once while it repeats", async () => {
    const { logged, settle } = setup();
    await settle((each) => { each.resolve({ n: 1.5 }); });
    await settle((each) => { each.resolve({ n: 1.5 }); });
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatch(/^counter: fetched data outside its shape: /);
  });
});

describe("a feed that fails to connect", () => {
  const setup = () => {
    const logged: string[] = [];
    const connections: { emit: (event: unknown) => void; end: (error?: Error) => void }[] = [];
    const pushed = defineFeed({ name: "pushed", keep: 2, shape: { text: "string" }, connect: () => Promise.resolve() });
    const world: World = {
      ...recordingWorld().world,
      connect: (_source, connection) =>
        new Promise<void>((resolve, reject) => {
          connections.push({ emit: connection.emit, end: (error) => { if (error === undefined) resolve(); else reject(error); } });
        }),
    };
    const running = mountDeck(oneKey(key({ read: (view: View) => view.data(pushed), show: () => label("x") })), {
      at: MONDAY,
      world,
      log: (line) => logged.push(line),
    });
    let at = 0;
    /** End the open connection, then let the backoff pass so the deck connects again. */
    const endWith = async (error: Error) => {
      connections.at(-1)?.end(error);
      await flush();
      at += 120_000;
      running.advanceTo(later(at));
    };
    return { logged, connections, endWith };
  };

  it("logs a failure repeated over many reconnects once", async () => {
    const { logged, endWith } = setup();
    for (let attempt = 0; attempt < 8; attempt += 1) await endWith(new Error("not wired"));
    expect(logged).toEqual(["pushed: not wired"]);
  });

  it("logs again when the reason changes", async () => {
    const { logged, endWith } = setup();
    await endWith(new Error("not wired"));
    await endWith(new Error("not wired"));
    await endWith(new Error("refused"));
    await endWith(new Error("refused"));
    expect(logged).toEqual(["pushed: not wired", "pushed: refused"]);
  });

  it("logs a recovery once when an event arrives, and a failure after recovery again", async () => {
    const { logged, connections, endWith } = setup();
    await endWith(new Error("not wired"));
    connections.at(-1)?.emit({ text: "a" });
    connections.at(-1)?.emit({ text: "b" });
    expect(logged).toEqual(["pushed: not wired", "pushed: recovered"]);
    await endWith(new Error("not wired"));
    expect(logged).toEqual(["pushed: not wired", "pushed: recovered", "pushed: not wired"]);
  });

  it("logs nothing for a feed that never failed", () => {
    const { logged, connections } = setup();
    connections[0]?.emit({ text: "a" });
    expect(logged).toEqual([]);
  });
});
