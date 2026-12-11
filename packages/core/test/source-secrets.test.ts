/**
 * A source that needs a secret names it, and the live source hands its value
 * to the fetch from the store the source was mounted with; the fetch reads
 * nothing itself. A secret that is not stored, or a store that cannot be read, is a
 * failure like any other, naming the secret and how to store it, and the
 * fetch never runs. A secret's value never reaches a failure, a log line or
 * a logged cause, whatever the fetch throws. Every secret here is a sentinel
 * written for the test, in a store written for the test.
 */
import { inspect } from "node:util";
import { describe, expect, expectTypeOf, it } from "vitest";

import { defineActions } from "../src/actions.js";
import { createSource, compileSource } from "../src/source-client.js";
import { defineFeed } from "../src/source.js";
import type { SecretStore } from "../src/secret-store.js";
import type { SourceLogEntry } from "../src/types.js";

/** The value the test stores; no real secret looks like it. */
const SENTINEL = "sentinel-7f3c-not-a-real-key";

/** A store holding the given values, which records each name it is asked for. */
function storeWith(values: Readonly<Record<string, string>>): SecretStore & { readonly reads: string[] } {
  const reads: string[] = [];
  return {
    reads,
    read: (name) => {
      reads.push(name);
      return Promise.resolve(values[name]);
    },
    howToStore: (name) => `Run: store-it ${name}`,
  };
}

/** A log sink that keeps every entry. */
function recordingLog(): { readonly entries: SourceLogEntry[]; readonly log: (entry: SourceLogEntry) => void } {
  const entries: SourceLogEntry[] = [];
  return { entries, log: (entry) => entries.push(entry) };
}

/** Everything a failure put where a person or a file could read it: the event, and the log line as the console would print it. */
function everythingSaid(entries: readonly SourceLogEntry[]): string {
  return entries.map((entry) => `${JSON.stringify(entry.event)} ${inspect(entry.cause, { depth: null, showHidden: true })}`).join("\n");
}

describe("a source that declares a secret", () => {
  it("hands its fetch the stored value, and the fetch's data is delivered", async () => {
    const handed: string[] = [];
    const tasks = compileSource({
      name: "tasks",
      shape: { pastDue: "integer" },
      secrets: ["mactsApiKey"],
      fetch: ({ secrets }) => {
        handed.push(secrets.mactsApiKey);
        return Promise.resolve({ pastDue: 3 });
      },
    });
    const store = storeWith({ mactsApiKey: SENTINEL });

    const event = await createSource(tasks, { secretStore: store, log: () => undefined }).refresh();

    expect(tasks.secrets).toEqual(["mactsApiKey"]);
    expect(handed).toEqual([SENTINEL]);
    expect(store.reads).toEqual(["mactsApiKey"]);
    expect(event).toEqual({ type: "data", data: { pastDue: 3 } });
  });

  it("reads the store on every refresh, so a secret stored while the deck runs is used from the next one", async () => {
    const values: Record<string, string> = {};
    const store = storeWith(values);
    const tasks = compileSource({
      name: "tasks",
      shape: { pastDue: "integer" },
      secrets: ["mactsApiKey"],
      fetch: () => Promise.resolve({ pastDue: 3 }),
    });
    const source = createSource(tasks, { secretStore: store, log: () => undefined });

    expect((await source.refresh()).type).toBe("failure");
    values["mactsApiKey"] = SENTINEL;
    expect((await source.refresh()).type).toBe("data");
  });

  it("types the fetch's secrets by the names declared, and a client that declares none is handed none", () => {
    compileSource({
      name: "typed",
      shape: {},
      secrets: ["mactsApiKey"],
      fetch: ({ secrets }) => {
        expectTypeOf<keyof typeof secrets>().toEqualTypeOf<"mactsApiKey">();
        expectTypeOf(secrets.mactsApiKey).toBeString();
        return Promise.resolve({});
      },
    });
    compileSource({
      name: "plain",
      shape: {},
      fetch: ({ secrets }) => {
        expectTypeOf(secrets).not.toHaveProperty("mactsApiKey");
        return Promise.resolve({});
      },
    });
    expect(compileSource({ name: "plain", shape: {}, fetch: () => Promise.resolve({}) }).secrets).toEqual([]);
  });

  it("refuses a secret's name that is not letters and digits, and a name declared twice", () => {
    for (const name of ["macts-api-key", "../key", "", "1key", ".key"]) {
      expect(() => compileSource({ name: "odd", shape: {}, secrets: [name], fetch: () => Promise.resolve({}) })).toThrow(
        new RangeError(
          `Source "odd" declares the secret ${JSON.stringify(name)}; a secret's name is letters and digits, starting with a letter, such as "mactsApiKey".`,
        ),
      );
    }
    expect(() => compileSource({ name: "odd", shape: {}, secrets: ["key", "key"], fetch: () => Promise.resolve({}) })).toThrow(
      new RangeError('Source "odd" declares the secret "key" twice.'),
    );
  });
});

describe("an action group's secret names", () => {
  it("accepts distinct portable names and reports the first invalid declaration", () => {
    const longest = "A".repeat(64);
    expect(() => defineActions({ secrets: [longest, "key1", "Key1"] }, {})).not.toThrow();
    const tooLong = longest + "1";
    expect(() => defineActions({ secrets: [tooLong, "key", "key"] }, {})).toThrow(
      new RangeError(`A group of actions declares the secret "${tooLong}"; a secret's name is letters and digits, starting with a letter, such as "goveeApiKey".`),
    );
    expect(() => defineActions({ secrets: ["key", "key", tooLong] }, {})).toThrow(new RangeError('A group of actions declares the secret "key" twice.'));
  });
});

describe("a feed's secret names", () => {
  // Bug: defineFeed did not check the names it declared, so a malformed name failed only when the live world read it.
  it("refuses a name that is not letters and digits, and a name declared twice, as a polled source does", () => {
    const connect = () => Promise.resolve();
    for (const name of ["api-key", "", "1key"]) {
      expect(() => defineFeed({ name: "odd", keep: 1, shape: {}, secrets: [name], connect })).toThrow(
        new RangeError(`Feed "odd" declares the secret ${JSON.stringify(name)}; a secret's name is letters and digits, starting with a letter, such as "mactsApiKey".`),
      );
    }
    expect(() => defineFeed({ name: "odd", keep: 1, shape: {}, secrets: ["key", "key"], connect })).toThrow(new RangeError('Feed "odd" declares the secret "key" twice.'));
  });

  it("accepts well-formed names", () => {
    expect(() => defineFeed({ name: "fine", keep: 1, shape: {}, secrets: ["pushToken"], connect: () => Promise.resolve() })).not.toThrow();
  });
});

describe("a source whose secret is missing", () => {
  /** A client needing `mactsApiKey` whose fetch records that it ran. */
  function needingKey(ran: string[]) {
    return compileSource({
      name: "tasks",
      shape: { pastDue: "integer" },
      secrets: ["mactsApiKey"],
      fetch: () => {
        ran.push("fetch");
        return Promise.resolve({ pastDue: 3 });
      },
    });
  }

  it("fails without fetching, naming the secret and how to store it", async () => {
    const ran: string[] = [];
    const { entries, log } = recordingLog();

    const event = await createSource(needingKey(ran), { secretStore: storeWith({}), log }).refresh();

    expect(ran).toEqual([]);
    expect(event).toEqual({
      type: "failure",
      message: 'tasks needs the secret "mactsApiKey", which is not stored. Run: store-it mactsApiKey',
      missingSecret: { name: "mactsApiKey", howToStore: "Run: store-it mactsApiKey" },
    });
    expect(entries).toEqual([{ source: "tasks", event }]);
  });

  it("treats an empty value as not stored", async () => {
    const ran: string[] = [];
    const event = await createSource(needingKey(ran), { secretStore: storeWith({ mactsApiKey: "" }), log: () => undefined }).refresh();

    expect(ran).toEqual([]);
    expect(event).toMatchObject({ type: "failure", message: expect.stringContaining('needs the secret "mactsApiKey", which is not stored') as unknown });
  });

  it("fails, naming the secret, when the store cannot be read", async () => {
    const ran: string[] = [];
    const broken: SecretStore = { read: () => Promise.reject(new Error("permission denied")), howToStore: () => "" };

    const event = await createSource(needingKey(ran), { secretStore: broken, log: () => undefined }).refresh();

    expect(ran).toEqual([]);
    expect(event).toEqual({ type: "failure", message: 'tasks could not read the secret "mactsApiKey": permission denied' });
  });

  it("fails on every refresh when mounted with no store", async () => {
    const ran: string[] = [];
    const event = await createSource(needingKey(ran), { log: () => undefined }).refresh();

    expect(ran).toEqual([]);
    expect(event).toEqual({
      type: "failure",
      message: 'tasks needs the secret "mactsApiKey", which is not stored. This source was mounted with no secret store, so nothing can hand it one.',
      missingSecret: { name: "mactsApiKey", howToStore: "This source was mounted with no secret store, so nothing can hand it one." },
    });
  });
});

describe("a secret's value", () => {
  /** A source handed the sentinel whose fetch does what `fetch` does with it. */
  function handedSentinel(fetch: (key: string) => Promise<{ readonly pastDue: number }>) {
    const { entries, log } = recordingLog();
    const definition = compileSource({
      name: "tasks",
      shape: { pastDue: "integer" },
      secrets: ["mactsApiKey"],
      fetch: ({ secrets }) => fetch(secrets.mactsApiKey),
    });
    return { entries, source: createSource(definition, { secretStore: storeWith({ mactsApiKey: SENTINEL }), log }) };
  }

  it("is scrubbed from a failure that quotes it, and from the logged cause and its chain", async () => {
    const { entries, source } = handedSentinel((key) => {
      const error = new Error(`401 for key ${key}`, { cause: new Error(`header Bearer ${key}`) });
      Object.assign(error, { request: { headers: { authorization: `Bearer ${key}` } } });
      return Promise.reject(error);
    });

    const event = await source.refresh();

    expect(event).toEqual({ type: "failure", message: "401 for key [secret mactsApiKey]" });
    expect(everythingSaid(entries)).not.toContain(SENTINEL);
    expect(inspect(entries[0]?.cause)).toContain("header Bearer [secret mactsApiKey]");
  });

  it("is scrubbed from a thrown value that is not an error", async () => {
    // A fetch may throw anything; this one throws a plain object holding the key.
    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
    const { entries, source } = handedSentinel((key) => Promise.reject({ key }));

    await source.refresh();

    expect(everythingSaid(entries)).not.toContain(SENTINEL);
  });

  it("is scrubbed from a failure for data outside the schema", async () => {
    const { entries, source } = handedSentinel((key) => Promise.resolve({ pastDue: key } as unknown as { readonly pastDue: number }));

    const event = await source.refresh();

    expect(event.type).toBe("failure");
    expect(everythingSaid(entries)).not.toContain(SENTINEL);
  });

  it("appears in nothing a refresh that delivers data logs", async () => {
    const { entries, source } = handedSentinel(() => Promise.resolve({ pastDue: 3 }));

    await source.refresh();

    expect(everythingSaid(entries)).not.toContain(SENTINEL);
  });
});
