/**
 * The data schema subset: `compileSource` compiles a source's shape into a
 * JSON Schema, and `schemaViolations` checks a value against one, naming
 * every place the value departs from it.
 *
 * @see https://json-schema.org/draft/2020-12/json-schema-validation for the
 * keywords used: `type`, `properties`, `required`, `additionalProperties`,
 * `items`.
 */
import { runInNewContext } from "node:vm";

import { describe, expect, it } from "vitest";

import { schemaFor, schemaViolations, snapshotReport } from "../src/schema.js";
import { oneOf } from "../src/shape.js";
import { compileSource } from "../src/source-client.js";
import type { DataSchema } from "../src/schema.js";
import type { DataShape } from "../src/shape.js";

/** A schema with every scalar kind and one nested object. */
const everyKind: DataSchema = {
  type: "object",
  properties: {
    count: { type: "integer" },
    ratio: { type: "number" },
    label: { type: "string" },
    on: { type: "boolean" },
    nested: {
      type: "object",
      properties: { inner: { type: "integer" } },
      required: ["inner"],
      additionalProperties: false,
    },
  },
  required: ["count", "ratio", "label", "on", "nested"],
  additionalProperties: false,
};

describe("compileSource's published schema", () => {
  it("publishes closed string choices at every depth and checks the same choices on delivery", () => {
    const source = compileSource({
      name: "lights",
      shape: { state: oneOf("on", "off"), rooms: [{ "mode?": oneOf("dim", "bright") }] },
      fetch: () => Promise.resolve({ state: "on", rooms: [{ mode: "dim" }] } as const),
    });
    expect(source.schema.properties["state"]).toEqual({ type: "string", enum: ["on", "off"] });
    expect(schemaViolations(source.schema, { state: "off", rooms: [{}] })).toEqual([]);
    expect(schemaViolations(source.schema, { state: "unknown", rooms: [{ mode: "dark" }] })).toEqual([
      '$.state: expected one of "on", "off", got "unknown"',
      '$.rooms[0].mode: expected one of "dim", "bright", got "dark"',
    ]);
    expect(schemaViolations(source.schema, { state: 1, rooms: [] })).toEqual(["$.state: expected a string, got 1"]);
  });

  it("is a JSON Schema object with every field required and no others allowed", () => {
    const source = compileSource({
      name: "counts",
      shape: { overdue: "integer", dueToday: "integer" },
      fetch: () => Promise.resolve({ overdue: 0, dueToday: 0 }),
    });

    expect(source.schema).toEqual({
      type: "object",
      properties: { overdue: { type: "integer" }, dueToday: { type: "integer" } },
      required: ["overdue", "dueToday"],
      additionalProperties: false,
    });
  });

  it("compiles a nested shape into a nested object schema", () => {
    const source = compileSource({
      name: "nested",
      shape: { name: "string", counts: { overdue: "integer" }, ok: "boolean", load: "number" },
      fetch: () => Promise.resolve({ name: "", counts: { overdue: 0 }, ok: true, load: 0.5 }),
    });

    expect(source.schema.properties["counts"]).toEqual({
      type: "object",
      properties: { overdue: { type: "integer" } },
      required: ["overdue"],
      additionalProperties: false,
    });
    expect(source.schema.properties["name"]).toEqual({ type: "string" });
    expect(source.schema.properties["ok"]).toEqual({ type: "boolean" });
    expect(source.schema.properties["load"]).toEqual({ type: "number" });
  });

  it("compiles a list item declared in another realm the same way under either field name", () => {
    // The literal item has the same declaration fields but a different Object.prototype.
    const foreignItem = runInNewContext('({ label: "string" })') as DataShape;
    const localItem = { label: "string" } as const;
    const schema = schemaFor({ choice: { oneOf: [foreignItem], other: [foreignItem] } });

    expect(schema).toEqual(schemaFor({ choice: { oneOf: [localItem], other: [localItem] } }));
    expect(schemaViolations(schema, { choice: { oneOf: [{ label: "example" }], other: [] } })).toEqual([]);
  });

  it("compiles a list shape into an array schema of closed objects", () => {
    const source = compileSource({
      name: "tasks",
      shape: { tasks: [{ id: "string", title: "string" }] },
      fetch: () => Promise.resolve({ tasks: [{ id: "t1", title: "Pay rent" }] }),
    });

    // JSON Schema validation §10.3.1.2: `items` applies to every element.
    expect(source.schema.properties["tasks"]).toEqual({
      type: "array",
      items: {
        type: "object",
        properties: { id: { type: "string" }, title: { type: "string" } },
        required: ["id", "title"],
        additionalProperties: false,
      },
    });
  });

  it("types a list field as a readonly array of the item shape", () => {
    compileSource({
      name: "tasks",
      shape: { tasks: [{ id: "string" }] },
      // @ts-expect-error a list field holds an array, not one item
      fetch: () => Promise.resolve({ tasks: { id: "t1" } }),
    });
    compileSource({
      name: "tasks",
      shape: { tasks: [{ id: "string" }] },
      // @ts-expect-error every item carries every field of the item shape
      fetch: () => Promise.resolve({ tasks: [{}] }),
    });
  });

  it("types the fetched data from the shape", () => {
    compileSource({
      name: "typed",
      shape: { overdue: "integer" },
      // @ts-expect-error a string is not what an integer field holds
      fetch: () => Promise.resolve({ overdue: "three" }),
    });
    compileSource({
      name: "typed",
      shape: { overdue: "integer" },
      // @ts-expect-error every field in the shape must be fetched
      fetch: () => Promise.resolve({}),
    });
  });
});

/** A schema with one list of closed objects. */
const taskList: DataSchema = {
  type: "object",
  properties: {
    tasks: { type: "array", items: { type: "object", properties: { id: { type: "string" } }, required: ["id"], additionalProperties: false } },
  },
  required: ["tasks"],
  additionalProperties: false,
};

describe("schemaViolations", () => {
  it("finds nothing wrong with a conforming value", () => {
    const value = { count: 2, ratio: 0.5, label: "x", on: false, nested: { inner: 1 } };
    expect(schemaViolations(everyKind, value)).toEqual([]);
  });

  it("names a field of the wrong type", () => {
    const value = { count: 2.5, ratio: "half", label: 1, on: "yes", nested: { inner: 1 } };
    expect(schemaViolations(everyKind, value)).toEqual([
      "$.count: expected an integer, got 2.5",
      '$.ratio: expected a number, got "half"',
      "$.label: expected a string, got 1",
      '$.on: expected a boolean, got "yes"',
    ]);
  });

  it("names a missing field and an unexpected one", () => {
    const value = { count: 2, ratio: 0.5, label: "x", nested: { inner: 1 }, extra: true };
    expect(schemaViolations(everyKind, value)).toEqual([
      "$.on: missing",
      "$.extra: not in the schema",
    ]);
  });

  it("names a violation inside a nested object", () => {
    const value = { count: 2, ratio: 0.5, label: "x", on: true, nested: { inner: "one" } };
    expect(schemaViolations(everyKind, value)).toEqual(['$.nested.inner: expected an integer, got "one"']);
  });

  it("rejects a non-object where an object is expected", () => {
    expect(schemaViolations(everyKind, null)).toEqual(["$: expected an object, got null"]);
    expect(schemaViolations(everyKind, [1])).toEqual(["$: expected an object, got [1]"]);
    expect(schemaViolations(everyKind, undefined)).toEqual(["$: expected an object, got undefined"]);
  });

  it("captures enumerable fields from report objects with custom or null prototypes", () => {
    const schema = schemaFor({ count: "integer" });
    // SDK report objects can carry their own data alongside inherited members.
    const sdkRecord = { count: 3 };
    Object.setPrototypeOf(sdkRecord, { inherited: "metadata" });
    const dictionary = { count: 3 };
    Object.setPrototypeOf(dictionary, null);

    for (const record of [sdkRecord, dictionary]) {
      expect(schemaViolations(schema, record)).toEqual([]);
      const captured = snapshotReport(schema, record);
      expect(captured).toEqual({ value: { count: 3 }, violations: [] });
      expect(captured.value).not.toBe(record);
    }
  });

  it("keeps arrays and dates outside the object schema even when they carry matching fields", () => {
    const schema = schemaFor({ count: "integer" });
    const list = Object.assign([1], { count: 3 });
    const date = Object.assign(new Date("2026-11-02T17:00:00Z"), { count: 3 });

    expect(snapshotReport(schema, list).value).toBe(list);
    expect(snapshotReport(schema, date).value).toBe(date);
    expect(schemaViolations(schema, list)).toEqual(["$: expected an object, got [1]"]);
    expect(schemaViolations(schema, date)).toEqual(["$: expected an object, got Date(2026-11-02T17:00:00.000Z)"]);
  });

  it("accepts a conforming list, including an empty one", () => {
    expect(schemaViolations(taskList, { tasks: [] })).toEqual([]);
    expect(schemaViolations(taskList, { tasks: [{ id: "t1" }, { id: "t2" }] })).toEqual([]);
  });

  it("rejects a non-array where a list is expected", () => {
    expect(schemaViolations(taskList, { tasks: { id: "t1" } })).toEqual(['$.tasks: expected a list, got {"id":"t1"}']);
  });

  it("names the item a violation is in, by its index", () => {
    expect(schemaViolations(taskList, { tasks: [{ id: "t1" }, { id: 2 }] })).toEqual(["$.tasks[1].id: expected a string, got 2"]);
  });

  it("reports unreadable fields and list items in order during capture and validation", () => {
    const tasks = [{ get id(): string { throw new Error("unreadable id"); } }];
    Object.defineProperty(tasks, 1, { get() { throw new Error("unreadable task"); } });
    const expected = [
      "$.tasks[0].id: unreadable (getter threw: unreadable id)",
      "$.tasks[1]: unreadable (getter threw: unreadable task)",
    ];

    expect(snapshotReport(taskList, { tasks }).violations).toEqual(expected);
    expect(schemaViolations(taskList, { tasks })).toEqual(expected);
  });

  it("captures each diagnostic value before protecting and shortening it", () => {
    const calls: string[] = [];
    const message = "m".repeat(90);
    // The encoded newline starts at character 80, so the JSON prefix ends before it.
    const letters = "x".repeat(77);
    const list = [letters + "\n"];
    const value = {
      get first(): number {
        calls.push("read first");
        throw new Error(message);
      },
      get second(): readonly string[] {
        calls.push("read second");
        return list;
      },
    };
    const violations = schemaViolations(schemaFor({ first: "integer", second: "integer" }), value, text => {
      calls.push(text);
      return text.replaceAll("m", "M").replaceAll("x", "X");
    });

    expect(calls).toEqual(["read first", "read second", message, JSON.stringify(list)]);
    expect(violations).toEqual([
      `$.first: unreadable (getter threw: ${"M".repeat(80)}… (90 characters))`,
      `$.second: expected an integer, got ["${"X".repeat(77)}… (83 characters)`,
    ]);
  });

  it("rejects non-finite numbers, which JSON cannot carry", () => {
    const schema: DataSchema = { type: "number" };
    expect(schemaViolations(schema, Number.NaN)).toEqual(["$: expected a number, got NaN"]);
    expect(schemaViolations(schema, Number.POSITIVE_INFINITY)).toEqual(["$: expected a number, got Infinity"]);
    expect(schemaViolations(schema, 1.5)).toEqual([]);
  });
});

/**
 * Names every object inherits (`Object.prototype`): a shape may use any of
 * them as a field, since a field's name is the author's, not the language's.
 */
const INHERITED_NAMES = ["toString", "constructor", "valueOf", "hasOwnProperty"] as const;

/** A shape of one string field with the given name. */
const shapeOf = (name: string): DataShape => Object.fromEntries([[name, "string"]]);

describe("fields named like an inherited property (#159: defineSource read inherited names)", () => {
  it("compiles a shape with fields named toString and constructor", () => {
    const schema = schemaFor(Object.fromEntries([["toString", "string"], ["constructor", "integer"], ["valueOf?", "boolean"]]));
    expect(Object.keys(schema.properties)).toEqual(["toString", "constructor", "valueOf"]);
    expect(schema.required).toEqual(["toString", "constructor"]);
  });

  it("still refuses a field named twice, with and without the ?", () => {
    expect(() => schemaFor({ ...shapeOf("toString"), "toString?": "string" })).toThrow(RangeError);
  });

  it("compiles a source whose shape names such fields", () => {
    const source = compileSource({ name: "odd", shape: { toString: "string", constructor: "integer" }, fetch: () => Promise.resolve({ toString: "a", constructor: 1 }) });
    expect(Object.keys(source.schema.properties)).toEqual(["toString", "constructor"]);
  });

  it.each(INHERITED_NAMES)("reports a missing required field named %s", (name) => {
    const schema = schemaFor(shapeOf(name));
    expect(schemaViolations(schema, {})).toEqual([`$.${name}: missing`]);
  });

  it.each(INHERITED_NAMES)("accepts a value that supplies a field named %s", (name) => {
    const schema = schemaFor(shapeOf(name));
    expect(schemaViolations(schema, { [name]: "here" })).toEqual([]);
  });

  it.each(INHERITED_NAMES)("reports an own field named %s that the schema does not list", (name) => {
    const schema = schemaFor({ other: "string" });
    expect(schemaViolations(schema, { other: "x", [name]: 1 })).toEqual([`$.${name}: not in the schema`]);
  });

  it.each(INHERITED_NAMES)("accepts an absent optional field named %s, and one present as undefined", (name) => {
    const schema = schemaFor(shapeOf(`${name}?`));
    expect(schemaViolations(schema, {})).toEqual([]);
    expect(schemaViolations(schema, { [name]: undefined })).toEqual([]);
    expect(schemaViolations(schema, { [name]: "here" })).toEqual([]);
    expect(schemaViolations(schema, { [name]: 1 })).toEqual([`$.${name}: expected a string, got 1`]);
  });
});
