/** Malformed reports fail a refresh without discarding the last reading. */
import { describe, expect, it } from "vitest";

import { BEAT_MS, defineFeed, defineSource, key, liveWorld, mountDeck, noSecrets, type View, type World } from "../../src/index.js";
import { schemaFor, schemaViolations } from "../../src/schema.js";
import { MONDAY, flush, label, later, oneKey, onePage, recordingWorld } from "./helpers.js";

describe("malformed values", () => {
  it.each(["poll", "feed"])("captures a %s in report order and reports only capture failures when a getter throws", async (delivery) => {
    const reads: string[] = [];
    const shape = {
      get count(): "integer" { reads.push("shape.count"); return "integer"; },
      get title(): "string" { reads.push("shape.title"); return "string"; },
    };
    // The report enumerates its fields in a different order from the shape.
    const report = {
      get title(): string { reads.push("report.title"); throw new Error("unavailable"); },
      get count(): string { reads.push("report.count"); return "wrong kind"; },
    };
    const source = defineSource({ name: "counts", shape, fetch: () => Promise.resolve({ count: 1, title: "" }) });
    const feed = defineFeed({ name: "counts", shape, keep: 1, connect: () => Promise.resolve() });
    const world: World = {
      ...recordingWorld().world,
      fetch: () => Promise.resolve(report),
      connect: (_feed, connection) => {
        connection.emit(report);
        return new Promise<void>(() => undefined);
      },
    };
    const logged: string[] = [];
    const running = mountDeck(onePage(), { at: MONDAY, world, log: line => logged.push(line) });
    try {
      // Count only the reads made when the world delivers this report.
      reads.length = 0;
      if (delivery === "poll") {
        running.read(source);
      } else {
        running.read(feed);
      }
      await flush();
      expect(reads).toEqual(["shape.count", "shape.title", "report.title", "report.count"]);
      const reason = delivery === "poll" ? "fetched data outside its shape" : "an event outside its shape was dropped";
      expect(logged).toEqual([`counts: ${reason}: $.title: unreadable (getter threw: unavailable)`]);
    } finally {
      running.stop();
    }
  });

  it.each(["\n", "\\", '"', "\u0001"])("does not split the JSON escape for %s", (character) => {
    const schema = schemaFor({ n: "integer" });
    const input = `${"a".repeat(79)}${character}${"b".repeat(20)}`;
    expect(schemaViolations(schema, { n: input })).toEqual([
      `$.n: expected an integer, got "${"a".repeat(79)}…" (100 characters)`,
    ]);
  });

  it("does not split a JSON escape in a formatted object", () => {
    const schema = schemaFor({ n: "integer" });
    expect(schemaViolations(schema, { n: { x: `${"a".repeat(73)}\nmore` } })).toEqual([
      `$.n: expected an integer, got {"x":"${"a".repeat(73)}… (87 characters)`,
    ]);
  });

  it("keeps a complete escape that fits at the boundary", () => {
    const schema = schemaFor({ n: "integer" });
    const input = `${"a".repeat(78)}\\${"b".repeat(20)}`;
    expect(schemaViolations(schema, { n: input })).toEqual([
      `$.n: expected an integer, got "${"a".repeat(78)}\\\\…" (99 characters)`,
    ]);
  });

  it("stores the checked feed snapshot, including nested fields, and drops symbol keys", () => {
    const source = defineFeed({ name: "events", keep: 1, shape: { n: "integer", nested: { n: "integer" }, rows: [{ n: "integer" }], due: "date" }, connect: () => Promise.resolve() });
    let emit: (event: unknown) => void = () => { throw new Error("not connected"); };
    const world: World = { ...recordingWorld().world, connect: (_source, connection) => {
      emit = connection.emit;
      return new Promise<void>(() => undefined);
    } };
    const logged: string[] = [];
    const running = mountDeck(oneKey(key({ read: (view: View) => view.data(source),
      show: ({ value }) => {
        const last = value?.at(-1);
        return label(last === undefined ? "empty" : `${String(last.n)},${String(last.nested.n)},${String(last.rows[0]?.n)},${String(last.due.getTime())},${String(Object.getOwnPropertySymbols(last).length)}`);
      },
    })), { at: MONDAY, world, log: line => logged.push(line) });
    let rootReads = 0;
    let nestedReads = 0;
    let itemReads = 0;
    const due = new Date(123);
    try {
      emit({ get n(): unknown { rootReads += 1; return rootReads === 1 ? 5 : "bad"; },
        nested: { get n(): unknown { nestedReads += 1; return nestedReads === 1 ? 6 : "bad"; } },
        rows: [{ get n(): unknown { itemReads += 1; return itemReads === 1 ? 7 : "bad"; } }], due,
        [Symbol("extra")]: "not part of the shape" });
      due.setTime(999);
      const texts = running.key(0, 0).texts;
      expect([rootReads, nestedReads, itemReads]).toEqual([1, 1, 1]);
      expect(texts).toEqual(["5,6,7,123,0"]);
      expect(logged).toEqual([]);
    } finally { running.stop(); }
  });
  it.each([[1n, "1n"], [Symbol("count"), "Symbol(count)"]])("names %s without changing its meaning", (value, expected) => {
    const schema = schemaFor({ n: "integer" });
    expect(schemaViolations(schema, { n: value })).toEqual([`$.n: expected an integer, got ${expected}`]);
  });

  it.each([
    ["string", "a".repeat(5_000_000), `"${"a".repeat(80)}…" (5000000 characters)`],
    ["array", Array<number>(1_000_000).fill(0), `[${"0,".repeat(39)}0… (2000001 characters)`],
    ["object", { text: "a".repeat(1000) }, `{"text":"${"a".repeat(71)}… (1011 characters)`],
  ])("bounds a long formatted %s", (_name, value, expected) => {
    const schema = schemaFor({ n: "integer" });
    expect(schemaViolations(schema, { n: value })[0] === `$.n: expected an integer, got ${expected}`).toBe(true);
  });

  it("does not propagate a feed event getter failure to the emitter", () => {
    const source = defineFeed({ name: "events", keep: 1, shape: { n: "integer" }, connect: () => Promise.resolve() });
    let emit: (event: unknown) => void = () => { throw new Error("not connected"); };
    const world: World = { ...recordingWorld().world, connect: (_source, connection) => {
      emit = connection.emit;
      return new Promise<void>(() => undefined);
    } };
    const logged: string[] = [];
    const running = mountDeck(oneKey(key({ read: (view: View) => view.data(source), show: () => label("x") })),
      { at: MONDAY, world, log: (line) => logged.push(line) });
    try {
      expect(() => { emit({ get n(): number { throw new Error("bad field"); } }); }).not.toThrow();
      expect(logged).toEqual(["events: an event outside its shape was dropped: $.n: unreadable (getter threw: bad field)"]);
    } finally { running.stop(); }
  });

  it("contains a validation exception whose reason cannot be converted to text", () => {
    const source = defineFeed({ name: "events", keep: 1, shape: { n: "integer" }, connect: () => Promise.resolve() });
    let emit: (event: unknown) => void = () => { throw new Error("not connected"); };
    const world: World = { ...recordingWorld().world, connect: (_source, connection) => {
      emit = connection.emit;
      return new Promise<void>(() => undefined);
    } };
    const logged: string[] = [];
    const running = mountDeck(oneKey(key({ read: (view: View) => view.data(source), show: () => label("x") })),
      { at: MONDAY, world, log: (line) => logged.push(line) });
    const reason = { toString: () => { throw new Error("unprintable"); } };
    const event = new Proxy({}, { ownKeys: () => {
      // A source may throw any JavaScript value, including one that cannot be rendered.
      // eslint-disable-next-line @typescript-eslint/only-throw-error
      throw reason;
    } });
    try {
      expect(() => { emit(event); }).not.toThrow();
      expect(logged).toEqual(["events: <unprintable value>"]);
    } finally { running.stop(); }
  });

  it("names the field whose getter cannot be read", () => {
    const schema = schemaFor({ nested: { n: "integer" } });
    expect(schemaViolations(schema, { nested: { get n(): number { throw new Error("bad field"); } } })).toEqual([
      "$.nested.n: unreadable (getter threw: bad field)",
    ]);
  });

  it("fails invalid feed events once and recovers only after a valid event", () => {
    const source = defineFeed({ name: "events", keep: 2, shape: { n: "integer" }, connect: () => Promise.resolve() });
    let emit: (event: unknown) => void = () => { throw new Error("not connected"); };
    const world: World = { ...recordingWorld().world, connect: (_source, connection) => {
      emit = connection.emit;
      return new Promise<void>(() => undefined);
    } };
    const logged: string[] = [];
    const running = mountDeck(oneKey(key({ read: (view: View) => view.data(source),
      show: ({ value, stale }) => label(`${String(value?.at(-1)?.n ?? "…")}${stale ? " (stale)" : ""}`),
    })), { at: MONDAY, world, log: (line) => logged.push(line) });
    try {
      emit({ n: 7 });
      expect(running.key(0, 0).texts).toEqual(["7"]);
      emit({ n: 1n });
      emit({ n: 1n });
      expect(running.key(0, 0).texts).toEqual(["7 (stale)"]);
      expect(logged).toEqual(["events: an event outside its shape was dropped: $.n: expected an integer, got 1n"]);
      const unreadable = { get n(): number { throw new Error("bad field"); } };
      expect(() => { emit(unreadable); }).not.toThrow();
      expect(running.key(0, 0).texts).toEqual(["7 (stale)"]);
      expect(logged).toEqual([
        "events: an event outside its shape was dropped: $.n: expected an integer, got 1n",
        "events: an event outside its shape was dropped: $.n: unreadable (getter threw: bad field)",
      ]);
      emit({ n: 8 });
      expect(running.key(0, 0).texts).toEqual(["8"]);
      expect(logged.at(-1)).toBe("events: recovered");
    } finally { running.stop(); }
  });
  it("formats values that JSON cannot serialize", () => {
    const circular: unknown[] = [];
    circular.push(circular);
    const hostile = { toJSON: () => { throw new Error("cannot serialize"); } };
    for (const value of [1n, circular, hostile, Symbol("value"), () => undefined]) {
      const violations = schemaViolations(schemaFor({ n: "integer" }), { n: value });
      expect(violations[0]).toMatch(/^\$\.n: expected an integer, got .+/);
    }
  });

  it.each(["live", "custom"])("keeps each accepted polled report independent of its producer in the %s world", async (kind) => {
    const item = { count: 1, due: new Date(123) };
    const report = { n: 7, details: { name: "first", rows: [item] } };
    let fetches = 0;
    const fetch = () => {
      fetches += 1;
      return Promise.resolve(report);
    };
    const source = defineSource({
      name: "counts", cadenceMs: 1_000,
      shape: { n: "integer", details: { name: "string", rows: [{ count: "integer", due: "date" }] } },
      fetch,
    });
    const world: World = kind === "live" ? liveWorld({ secrets: noSecrets }) : { ...recordingWorld().world, fetch };
    const running = mountDeck(oneKey(key({
      read: (view) => {
        // Read on each beat even if no source report has arrived.
        const beat = view.now.getTime() - MONDAY.getTime();
        const { value, stale } = view.data(source);
        const rows = value?.details.rows.map(({ count, due }) => [count, due.getTime()]);
        return JSON.stringify([beat, value?.n, value?.details.name, rows, stale]);
      },
      show: label,
    })), { at: MONDAY, world });
    try {
      await flush();
      const first = running.read(source).value;
      expect(running.key(0, 0).texts).toEqual(['[0,7,"first",[[1,123]],false]']);

      // Mutate every container in the report, including an integer made invalid at runtime.
      Object.defineProperty(report, "n", { value: "bad" });
      report.details.name = "second";
      item.count = 2;
      item.due.setTime(456);
      report.details.rows.push({ count: 3, due: new Date(789) });
      running.advanceTo(later(BEAT_MS));
      expect(fetches).toBe(1);
      expect(running.key(0, 0).texts).toEqual([`[${String(BEAT_MS)},7,"first",[[1,123]],false]`]);

      // A later poll can report new content from the same producer object.
      report.n = 8;
      running.advanceTo(later(1_000));
      await flush();
      expect(fetches).toBe(2);
      expect(running.key(0, 0).texts).toEqual(['[1000,8,"second",[[2,456],[3,789]],false]']);
      expect(first).toEqual({ n: 7, details: { name: "first", rows: [{ count: 1, due: new Date(123) }] } });
    } finally {
      running.stop();
    }
  });

  it.each(["polled report", "feed event"])("keeps only the shaped data from a %s", async (kind) => {
    /** A valid record with producer behavior on its prototype. */
    class Detail {
      readonly count = 7;
      double(): number { return this.count * 2; }
    }
    /** A valid instant with producer metadata on the date object. */
    class ReportDate extends Date {
      readonly zone = "UTC";
    }
    const extra = Symbol("producer metadata");
    const detail = Object.assign(new Detail(), { [extra]: "symbol" });
    // Even a declared optional field is absent when it is non-enumerable.
    Object.defineProperty(detail, "hidden", { value: "hidden", enumerable: false });
    const report = {
      first: detail,
      second: detail,
      rows: Object.assign([{ count: 8 }], { note: "list metadata" }),
      due: new ReportDate(123),
    };
    const shape = { first: { count: "integer", "hidden?": "string" }, second: { count: "integer", "hidden?": "string" }, rows: [{ count: "integer" }], due: "date" } as const;
    const source = defineSource({ name: "counts", shape, fetch: () => Promise.resolve(report) });
    const feed = defineFeed({ name: "events", shape, keep: 1, connect: ({ emit, signal }) => {
      emit(report);
      return new Promise<void>((resolve) => { signal.addEventListener("abort", () => { resolve(); }, { once: true }); });
    } });
    const running = mountDeck(oneKey(key({
      read: (view) => kind === "feed event" ? view.data(feed).value?.at(-1) : view.data(source).value,
      show: (value) => label(value === undefined ? "waiting" : `${String(value.first.count)},${String(value.second.count)},${String(value.rows[0]?.count)},${String(value.due.getTime())}`),
    })), { at: MONDAY, world: liveWorld({ secrets: noSecrets }) });
    try {
      await flush();
      expect(running.key(0, 0).texts).toEqual(["7,7,8,123"]);
      const value = kind === "feed event" ? running.read(feed).value?.at(-1) : running.read(source).value;
      if (value === undefined) throw new Error("report was not accepted");

      // Inspect the accepted objects directly so equality cannot hide extra properties.
      expect.soft(Object.getPrototypeOf(value.first)).toBe(Object.prototype);
      expect.soft("double" in value.first).toBe(false);
      expect.soft(value.first).not.toBe(value.second);
      expect.soft(Object.hasOwn(value.first, "hidden")).toBe(false);
      expect.soft(Object.getOwnPropertySymbols(value.first)).toEqual([]);
      expect.soft(Object.hasOwn(value.rows, "note")).toBe(false);
      expect.soft(Object.getPrototypeOf(value.due)).toBe(Date.prototype);
      expect.soft(Object.hasOwn(value.due, "zone")).toBe(false);
    } finally {
      running.stop();
    }
  });

  it("replaces a feed event's own at and seq fields with the deck's stamps", async () => {
    const feed = defineFeed({ name: "stamped", shape: { at: "integer", seq: "string" }, keep: 1, connect: ({ emit, signal }) => {
      emit({ at: 7, seq: "producer" });
      return new Promise<void>((resolve) => { signal.addEventListener("abort", () => { resolve(); }, { once: true }); });
    } });
    const running = mountDeck(oneKey(key({
      read: (view) => view.data(feed).value?.length,
      show: (count) => label(String(count ?? "waiting")),
    })), { at: MONDAY, world: liveWorld({ secrets: noSecrets }) });
    try {
      await flush();
      expect(running.read(feed).value).toEqual([{ at: MONDAY, seq: 1 }]);
    } finally {
      running.stop();
    }
  });

  it.each([
    ["live", { n: 1n }, /\$\.n: expected an integer/],
    ["test", { n: 1n }, /\$\.n: expected an integer/],
    ["live", { get n(): number { throw new Error("unreadable field"); } }, /\$\.n: unreadable \(getter threw: unreadable field\)/],
    ["test", { get n(): number { throw new Error("unreadable field"); } }, /\$\.n: unreadable \(getter threw: unreadable field\)/],
  ])("keeps the last reading stale in the %s world", async (kind, malformed, reason) => {
    let answer: unknown = { n: 7 };
    const counter = defineSource({
      name: "counter", cadenceMs: 1_000, shape: { n: "integer" },
      fetch: () => Promise.resolve(answer as { n: number }),
    });
    const world: World = kind === "live" ? liveWorld({ secrets: noSecrets }) : {
      ...recordingWorld().world,
      fetch: () => Promise.resolve(answer),
    };
    const logged: string[] = [];
    const running = mountDeck(oneKey(key({
      read: (view: View) => view.data(counter),
      show: ({ value, stale }) => label(`${String(value?.n ?? "…")}${stale ? " (stale)" : ""}`),
    })), { at: MONDAY, world, log: (line) => logged.push(line) });
    try {
      await flush();
      expect(running.key(0, 0).texts).toEqual(["7"]);
      answer = malformed;
      running.advanceTo(later(1_000));
      await flush();
      expect(running.key(0, 0).texts).toEqual(["7 (stale)"]);
      expect(logged.join(" ")).toMatch(reason);
      answer = { n: 8 };
      running.advanceTo(later(2_000));
      await flush();
      expect(running.key(0, 0).texts).toEqual(["8"]);
    } finally {
      running.stop();
    }
  });
});
