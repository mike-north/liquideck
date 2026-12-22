/**
 * The source base: a live source turns each refresh into exactly one event
 * for its subscribers, a data event when the client's fetch delivers data
 * inside its schema and a failure event otherwise, and logs each outcome in
 * one shape. Nothing a client's fetch does, throwing included, reaches a
 * subscriber as anything but an event.
 */
import { afterEach, describe, expect, expectTypeOf, it, vi } from "vitest";

import type { defineSource } from "../src/index.js";
import { DEFAULT_CADENCE_MS, createSource, compileSource } from "../src/source-client.js";
import type { SourceDefinition } from "../src/source-client.js";
import type { SourceEvent, SourceLogEntry } from "../src/types.js";

/** A client whose fetch is scripted per test. */
function client(fetch: () => Promise<{ readonly overdue: number }>): SourceDefinition<{ readonly overdue: number }> {
  return compileSource({ name: "overdue", shape: { overdue: "integer" }, fetch });
}

/** A log sink that keeps every entry. */
function recordingLog(): { readonly entries: SourceLogEntry[]; readonly log: (entry: SourceLogEntry) => void } {
  const entries: SourceLogEntry[] = [];
  return { entries, log: (entry) => entries.push(entry) };
}

describe("compileSource", () => {
  it("accepts the same polled-source spec as defineSource", () => {
    type Shape = Readonly<{ overdue: "integer"; "next?": "date" }>;
    expectTypeOf(compileSource<Shape, "taskApiKey">).parameter(0)
      .toEqualTypeOf<Parameters<typeof defineSource<Shape, "taskApiKey">>[0]>();
  });

  it("keeps the client's name and fetch beside the published schema", async () => {
    const definition = client(() => Promise.resolve({ overdue: 4 }));

    expect(definition.name).toBe("overdue");
    expect(definition.schema.type).toBe("object");
    await expect(definition.fetch({ secrets: {}, read: () => Promise.reject(new Error("no deck")) })).resolves.toEqual({ overdue: 4 });
  });

  it("gives a client that names no cadence the default, and keeps the cadence a client names", () => {
    const quiet = client(() => Promise.resolve({ overdue: 4 }));
    const brisk = compileSource({ name: "brisk", shape: { overdue: "integer" }, cadenceMs: 5_000, fetch: () => Promise.resolve({ overdue: 4 }) });

    expect(quiet.cadenceMs).toBe(DEFAULT_CADENCE_MS);
    expect(brisk.cadenceMs).toBe(5_000);
    expect(createSource(brisk).cadenceMs).toBe(5_000);
  });

  it("refuses a cadence that is not a positive number of ms", () => {
    for (const cadenceMs of [0, -1, Number.NaN]) {
      expect(() => compileSource({ name: "odd", shape: {}, cadenceMs, fetch: () => Promise.resolve({}) })).toThrow(
        new RangeError(`Source "odd" needs a positive number of ms as its cadence; got ${String(cadenceMs)}.`),
      );
    }
  });
});

describe("createSource", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("turns a fetch into one data event, delivered to subscribers and returned", async () => {
    const { entries, log } = recordingLog();
    const source = createSource(
      client(() => Promise.resolve({ overdue: 4 })),
      { log },
    );
    const heard: SourceEvent<{ readonly overdue: number }>[] = [];
    source.subscribe((event) => heard.push(event));

    const event = await source.refresh();

    expect(event).toEqual({ type: "data", data: { overdue: 4 } });
    expect(heard).toEqual([event]);
    expect(entries).toEqual([{ source: "overdue", event }]);
  });

  it("turns a rejected fetch into a failure event carrying the error's message, never a throw", async () => {
    const { entries, log } = recordingLog();
    const error = new Error("OmniFocus is not running");
    const source = createSource(
      client(() => Promise.reject(error)),
      { log },
    );
    const heard: SourceEvent<{ readonly overdue: number }>[] = [];
    source.subscribe((event) => heard.push(event));

    const event = await source.refresh();

    expect(event).toEqual({ type: "failure", message: "OmniFocus is not running" });
    expect(heard).toEqual([event]);
    expect(entries).toEqual([{ source: "overdue", event, cause: error }]);
  });

  it("catches a fetch that throws synchronously too", async () => {
    const source = createSource(
      client(() => {
        throw new TypeError("no bridge");
      }),
      { log: () => undefined },
    );

    await expect(source.refresh()).resolves.toEqual({ type: "failure", message: "no bridge" });
  });

  it("describes a thrown non-Error as text", async () => {
    const source = createSource(
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the point is a client that throws something other than an Error
      client(() => Promise.reject("just a string")),
      { log: () => undefined },
    );

    await expect(source.refresh()).resolves.toEqual({ type: "failure", message: "just a string" });
  });

  it("turns data outside the client's own schema into a failure naming the violation", async () => {
    const { entries, log } = recordingLog();
    const source = createSource(
      client(() => Promise.resolve({ overdue: Number.NaN })),
      { log },
    );

    const event = await source.refresh();

    expect(event).toEqual({
      type: "failure",
      message: "overdue returned data outside its schema: $.overdue: expected an integer, got NaN",
    });
    expect(entries).toEqual([{ source: "overdue", event, cause: ["$.overdue: expected an integer, got NaN"] }]);
  });

  it("reports a sparse list hole without comparing the length for an already visited key", async () => {
    const items: { n: number }[] = [{ n: 1 }];
    items.length = 2;
    let comparisons = 0;
    // The two positions use up the available comparisons, including the hole.
    const length = {
      valueOf(): number {
        comparisons += 1;
        if (comparisons > 2) {
          throw new Error("length unavailable");
        }
        return 2;
      },
    };
    const rows = new Proxy(items, {
      get(target, field, receiver): unknown {
        return field === "length" ? length : Reflect.get(target, field, receiver);
      },
    });
    const source = createSource(compileSource({
      name: "rows",
      shape: { rows: [{ n: "integer" }] },
      fetch: () => Promise.resolve({ rows }),
    }), { log: () => undefined });

    await expect(source.refresh()).resolves.toEqual({
      type: "failure",
      message: "rows returned data outside its schema: $.rows[1]: expected an object, got undefined",
    });
  });

  it("reports an exception while inspecting a report to its subscribers", async () => {
    const { entries, log } = recordingLog();
    const source = createSource(client(() => Promise.resolve({
      get overdue(): number { throw new Error("unreadable field"); },
    })), { log });
    const heard: SourceEvent<{ readonly overdue: number }>[] = [];
    source.subscribe((event) => heard.push(event));

    const event = await source.refresh();
    expect(event).toEqual({ type: "failure", message: "overdue returned data outside its schema: $.overdue: unreadable (getter threw: unreadable field)" });
    expect(heard).toEqual([event]);
    expect(entries[0]?.event).toEqual(event);
  });

  it("stops delivering to a listener once it unsubscribes", async () => {
    const source = createSource(
      client(() => Promise.resolve({ overdue: 1 })),
      { log: () => undefined },
    );
    const heard: SourceEvent<{ readonly overdue: number }>[] = [];
    const unsubscribe = source.subscribe((event) => heard.push(event));

    await source.refresh();
    unsubscribe();
    await source.refresh();

    expect(heard).toHaveLength(1);
  });

  it("logs to the console when no log is given", async () => {
    const debug = vi.spyOn(console, "debug").mockImplementation(() => undefined);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const ok = createSource(client(() => Promise.resolve({ overdue: 1 })));
    const broken = createSource(client(() => Promise.reject(new Error("down"))));

    await ok.refresh();
    await broken.refresh();

    expect(debug).toHaveBeenCalledWith("[liquideck] source overdue delivered data");
    expect(error).toHaveBeenCalledWith("[liquideck] source overdue failed: down", expect.any(Error));
  });
});
