/**
 * The data schema: what a source says about the shape of its data.
 *
 * A polled source publishes a JSON Schema for the data it
 * delivers, so that tools can inspect the contract and every report is checked against
 * the same rules before it becomes visible to a view. This
 * module holds the small, hand-written subset of JSON Schema the framework
 * uses: scalar kinds, closed string choices and dates, closed objects nested as deep
 * as a source likes, lists of such objects, and fields that may be missing.
 * It is deliberately not a general JSON Schema implementation; the subset
 * describes the data a source may deliver, independently of controls and
 * presentation.
 *
 * A source author never writes the schema itself. They write a
 * {@link DataShape}, the shorthand `{ overdue: "integer" }`, and
 * `defineSource` compiles it into the {@link DataSchema} that is published
 * and checked against the inferred data type. The three are one fact in three forms:
 * the shorthand an author reads, the standard document a tool reads, and the
 * type the compiler checks a fetch against.
 *
 * The data itself never leaves the process: a source's data reaches its keys
 * as the very values the fetch returned. A date is therefore a `Date` in the
 * data and the type, and the published schema describes it as JSON writes a
 * `Date`, an ISO 8601 date-time string.
 */

import { listSlots } from "./list-slots.js";
import { diagnostic, renderDiagnostic, type Diagnostic } from "./diagnostic.js";
import { isOneOf } from "./one-of-shape.js";
import type { DataShape, ListShape, ScalarKind } from "./shape.js";

/**
 * A JSON Schema for one scalar value.
 */
export interface ScalarSchema {
  /** The JSON Schema type of the value. */
  readonly type: ScalarKind;
  /** Allowed string values, when the shape names a closed choice. */
  readonly enum?: readonly string[];
}

/**
 * A JSON Schema for a date: a string in the ISO 8601 date-time form of
 * RFC 3339, as JSON writes a JavaScript `Date`. This is what a `"date"`
 * field of a {@link DataShape} compiles to.
 *
 * In the data a source delivers the value is a `Date`, and
 * {@link schemaViolations} checks it as one: a `Date` naming a real moment
 * conforms, and a string, even a well-formed one, does not.
 */
export interface DateSchema {
  /**
   * The JSON type of the value, a string, as JSON carries a date. This is
   * the same `type` as a {@link ScalarSchema} for a string, so `type` alone
   * does not tell the two apart; `format` does.
   */
  readonly type: "string";
  /**
   * The string is an RFC 3339 date-time, such as `2026-11-02T17:00:00.000Z`.
   * This is what tells a date from a {@link ScalarSchema} of type
   * `"string"`, which has no `format`: narrow a {@link DataSchema} with
   * `"format" in schema`.
   */
  readonly format: "date-time";
}

/**
 * A JSON Schema for a closed object: the properties in `required` must be
 * present, the rest may be missing, and no other property is allowed. This
 * is the shape every source publishes at its root, and the shape a nested
 * {@link DataShape} compiles to.
 */
export interface ObjectSchema {
  /** Discriminates an object schema from a scalar one. */
  readonly type: "object";
  /** The schema of each property, by name: every property the value may carry. */
  readonly properties: Readonly<Record<string, DataSchema>>;
  /**
   * The properties a value must carry, in declaration order: every field of
   * the shape but those whose name ends in `?`. A property listed here may
   * not be missing; one in `properties` alone may be absent.
   */
  readonly required: readonly string[];
  /** Properties outside `properties` make a value non-conforming. */
  readonly additionalProperties: false;
}

/**
 * A JSON Schema for a list of records: any number of items, each a closed
 * object. This is what a {@link ListShape} compiles to.
 */
export interface ArraySchema {
  /** Discriminates a list from a scalar and an object. */
  readonly type: "array";
  /** The schema every item conforms to. */
  readonly items: ObjectSchema;
}

/**
 * The subset of JSON Schema a source's data is described in: a scalar, a
 * date, a closed object of scalars, dates, objects and lists, or a list of
 * such objects. A document in this subset is a valid JSON Schema any
 * standard tool can read; the runtime validates reports using only this subset.
 */
export type DataSchema = ScalarSchema | DateSchema | ObjectSchema | ArraySchema;

/**
 * Whether a field's shape is a list: the one-item tuple, as against the
 * object a nested shape is. `Array.isArray` alone cannot narrow a readonly
 * tuple, so the check is named here.
 */
function isListShape(kind: DataShape | ListShape): kind is ListShape {
  return Array.isArray(kind);
}

/** The mark at the end of a field's name in a shape that says the field may be missing. */
const MAY_BE_MISSING = "?";

/**
 * Compile a source's shorthand shape into the JSON Schema it publishes.
 *
 * @param shape - The shape a source author wrote.
 * @returns A closed object schema whose `required` lists every field not
 * marked as possibly missing, nested shapes compiled the same way.
 * @throws RangeError when a field's name is only the `?`, or the same name
 * is given twice, once with the `?` and once without.
 */
export function schemaFor(shape: DataShape): ObjectSchema {
  const properties = new Map<string, DataSchema>();
  const required: string[] = [];
  for (const [written, kind] of Object.entries(shape)) {
    const mayBeMissing = written.endsWith(MAY_BE_MISSING);
    const field = mayBeMissing ? written.slice(0, -MAY_BE_MISSING.length) : written;
    if (field === "") {
      throw new RangeError(`A data shape names a field ${JSON.stringify(written)}; a field needs a name before its "?".`);
    }
    if (properties.has(field)) {
      throw new RangeError(`A data shape names the field ${JSON.stringify(field)} twice, with and without "?"; name it once.`);
    }
    properties.set(field, schemaOfKind(kind));
    if (!mayBeMissing) {
      required.push(field);
    }
  }
  // fromEntries defines own properties, so a field named like an inherited
  // name (`toString`, `__proto__`) is a field, not a prototype write.
  return { type: "object", properties: Object.fromEntries(properties), required, additionalProperties: false };
}

/** The schema one field's kind compiles to. */
function schemaOfKind(kind: DataShape[string]): DataSchema {
  if (kind === "date") {
    return { type: "string", format: "date-time" };
  }
  if (typeof kind === "string") {
    return { type: kind };
  }
  if (isOneOf(kind)) {
    return { type: "string", enum: [...kind.oneOf] };
  }
  return isListShape(kind) ? { type: "array", items: schemaFor(kind[0]) } : schemaFor(kind);
}

/**
 * Check a value against a schema and name every way it departs from it.
 *
 * Each violation names the place in the value (`$` is the root, `$.a.b` a
 * nested field, `$.a[2]` the third item of a list) and what was expected
 * there, so a failure message can quote the list as it is. A conforming
 * value yields an empty list.
 *
 * The value is checked as a source delivers it, not as JSON carries it: a
 * date-time field holds a `Date` naming a real moment, and an invalid
 * `Date` or a string is a violation. A property `required` does not list
 * may be absent or `undefined`; `null` is never a missing value.
 *
 * @example
 * ```ts
 * schemaViolations(taskCounts.schema, { overdue: 1.5 });
 * // ["$.overdue: expected an integer, got 1.5", "$.dueToday: missing"]
 * schemaViolations(tasks.schema, { title: "Pay rent", due: new Date("soon") });
 * // ["$.due: expected a date, got Date(invalid)"]
 * ```
 *
 * @param schema - The schema to check against.
 * @param value - Any value, usually data a source is about to deliver.
 * @param protect - Protect complete diagnostic values before they are shortened.
 * @returns The violations found, in document order; empty when the value
 * conforms.
 */
export function schemaViolations(schema: DataSchema, value: unknown, protect: (text: string) => string = text => text): readonly string[] {
  return schemaDiagnostics(schema, value).map(value => renderDiagnostic(value, protect));
}

/** Check a value while retaining complete diagnostic values for later rendering. */
export function schemaDiagnostics(schema: DataSchema, value: unknown): readonly Diagnostic[] {
  const violations: Diagnostic[] = [];
  collectViolations(schema, value, "$", violations);
  return violations;
}

/**
 * Capture the shaped parts of a report before checking it. Each declared
 * property is read once, so validation and a consumer see the same values.
 * Unknown string properties remain visible to validation; symbol keys are
 * outside the shape and do not become part of the captured report.
 * @internal
 */
export function snapshotReport(schema: DataSchema, value: unknown, protect: (text: string) => string = text => text): { readonly value: unknown; readonly violations: readonly string[] } {
  const snapshot = snapshotDiagnostics(schema, value);
  return { value: snapshot.value, violations: snapshot.violations.map(value => renderDiagnostic(value, protect)) };
}

/** Capture a report and retain complete unreadable-value diagnostics for later rendering. */
export function snapshotDiagnostics(schema: DataSchema, value: unknown): { readonly value: unknown; readonly violations: readonly Diagnostic[] } {
  const violations: Diagnostic[] = [];
  const captured = captureValue(schema, value, "$", violations);
  return { value: captured, violations };
}

/** Copy shaped containers, retaining the path of any unreadable property. */
function captureValue(schema: DataSchema, value: unknown, path: string, violations: Diagnostic[]): unknown {
  if (schema.type === "object" && typeof value === "object" && value !== null && !Array.isArray(value) && !(value instanceof Date)) {
    const result: Record<string, unknown> = {};
    for (const field of Object.keys(value)) {
      const property = Object.hasOwn(schema.properties, field) ? schema.properties[field] : undefined;
      let fieldValue: unknown;
      if (property !== undefined) {
        try {
          fieldValue = (value as Record<string, unknown>)[field];
        } catch (error: unknown) {
          const detail = thrownDiagnostic(error);
          violations.push(diagnostic(`${path}.${field}: unreadable (getter threw: `, detail, ")"));
          continue;
        }
        fieldValue = captureValue(property, fieldValue, `${path}.${field}`, violations);
      }
      Object.defineProperty(result, field, { value: fieldValue, enumerable: true, configurable: true, writable: true });
    }
    return result;
  }
  if (schema.type === "array" && Array.isArray(value)) {
    const result: unknown[] = new Array(value.length);
    for (const index of listSlots(value)) {
      if (!Object.hasOwn(value, index)) continue;
      const itemPath = `${path}[${String(index)}]`;
      let item: unknown;
      try {
        item = value[index];
      } catch (error: unknown) {
        const detail = thrownDiagnostic(error);
        violations.push(diagnostic(`${itemPath}: unreadable (getter threw: `, detail, ")"));
        continue;
      }
      Object.defineProperty(result, index, { value: captureValue(schema.items, item, itemPath, violations), enumerable: true, configurable: true, writable: true });
    }
    return result;
  }
  if ("format" in schema && value instanceof Date && isMoment(value)) {
    return new Date(Date.prototype.getTime.call(value));
  }
  return value;
}

/** Walk a value beside its schema, appending each violation found. */
function collectViolations(schema: DataSchema, value: unknown, path: string, violations: Diagnostic[]): void {
  if (schema.type === "object") {
    if (typeof value !== "object" || value === null || Array.isArray(value) || value instanceof Date) {
      const detail = showDiagnostic(value);
      violations.push(diagnostic(`${path}: expected an object, got `, detail));
      return;
    }
    const record = value as Record<string, unknown>;
    const fields = Object.keys(record);
    for (const [field, property] of Object.entries(schema.properties)) {
      const present = fields.includes(field);
      if (!present) {
        if (schema.required.includes(field)) violations.push(diagnostic(`${path}.${field}: missing`));
        continue;
      }
      const fieldPath = `${path}.${field}`;
      let fieldValue: unknown;
      try {
        fieldValue = record[field];
      } catch (error: unknown) {
        const detail = thrownDiagnostic(error);
        violations.push(diagnostic(`${fieldPath}: unreadable (getter threw: `, detail, ")"));
        continue;
      }
      if (!schema.required.includes(field) && fieldValue === undefined) continue;
      collectViolations(property, fieldValue, fieldPath, violations);
    }
    for (const field of fields) {
      if (!Object.hasOwn(schema.properties, field)) {
        violations.push(diagnostic(`${path}.${field}: not in the schema`));
      }
    }
    return;
  }
  if (schema.type === "array") {
    if (!Array.isArray(value)) {
      const detail = showDiagnostic(value);
      violations.push(diagnostic(`${path}: expected a list, got `, detail));
      return;
    }
    // One missing position explains a sparse list without walking its
    // declared length. Inherited positions never supply missing data.
    for (const index of listSlots(value)) {
      const itemPath = `${path}[${String(index)}]`;
      let item: unknown;
      try {
        item = Object.hasOwn(value, index) ? value[index] : undefined;
      } catch (error: unknown) {
        const detail = thrownDiagnostic(error);
        violations.push(diagnostic(`${itemPath}: unreadable (getter threw: `, detail, ")"));
        continue;
      }
      collectViolations(schema.items, item, itemPath, violations);
    }
    return;
  }
  if ("format" in schema) {
    if (!isMoment(value)) {
      const detail = showDiagnostic(value);
      violations.push(diagnostic(`${path}: expected a date, got `, detail));
    }
    return;
  }
  if (!isScalar(schema.type, value)) {
    const detail = showDiagnostic(value);
    violations.push(diagnostic(`${path}: expected ${describeKind(schema.type)}, got `, detail));
  } else if (schema.enum !== undefined && typeof value === "string" && !schema.enum.includes(value)) {
    const choices = schema.enum.map((each) => JSON.stringify(each)).join(", ");
    const detail = showDiagnostic(value);
    violations.push(diagnostic(`${path}: expected one of ${choices}, got `, detail));
  }
}

/** Whether a value is a `Date` that names a real moment, not the invalid `Date` a bad parse makes. */
function isMoment(value: unknown): value is Date {
  if (!(value instanceof Date)) return false;
  try {
    return !Number.isNaN(Date.prototype.getTime.call(value));
  } catch {
    // A Date prototype does not give a forged instance or Proxy a time value.
    return false;
  }
}

/** Whether a value is one JSON value of the given scalar kind. */
function isScalar(kind: ScalarKind, value: unknown): boolean {
  switch (kind) {
    case "integer":
      return Number.isInteger(value);
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "string":
      return typeof value === "string";
    case "boolean":
      return typeof value === "boolean";
  }
}

/** The kind as it reads in a violation: "an integer", "a number". */
function describeKind(kind: ScalarKind): string {
  return kind === "integer" ? "an integer" : `a ${kind}`;
}

/** Maximum number of formatted characters retained from a diagnostic value. */
const SHOWN_PREFIX_LENGTH = 80;

/** End a JSON prefix before any escape that would be cut in half. */
function jsonPrefix(text: string, limit: number): string {
  let end = 0;
  while (end < text.length && end < limit) {
    const width = text[end] === "\\" ? (text[end + 1] === "u" ? 6 : 2) : 1;
    if (end + width > limit) break;
    end += width;
  }
  return text.slice(0, end);
}

/** Retain a whole redaction marker when it crosses the display boundary. */
function shortenedPrefix(text: string, json: boolean): string {
  const take = (value: string, length: number) => json ? jsonPrefix(value, length) : value.slice(0, length);
  for (const match of text.matchAll(/\[secret [^\]]+\]/g)) {
    const start = match.index;
    const marker = match[0];
    if (start < SHOWN_PREFIX_LENGTH && start + marker.length > SHOWN_PREFIX_LENGTH) {
      if (marker.length > SHOWN_PREFIX_LENGTH) return "";
      return take(text.slice(0, start), SHOWN_PREFIX_LENGTH - marker.length) + marker;
    }
  }
  return take(text, SHOWN_PREFIX_LENGTH);
}

/** Protect the complete text before shortening it and retain its original length. */
function abbreviated(text: string, safe: string, json = false): string {
  return text.length > SHOWN_PREFIX_LENGTH || safe.length > SHOWN_PREFIX_LENGTH
    ? `${shortenedPrefix(safe, json)}… (${String(text.length)} characters)` : safe;
}

/** Describe a thrown value without allowing its conversion to throw again. @internal */
export function describeThrown(error: unknown, protect: (text: string) => string = text => text): string {
  return renderDiagnostic(thrownDiagnostic(error), protect);
}

/** Capture a thrown value before its eventual recipient formats it. */
export function thrownDiagnostic(error: unknown): Diagnostic {
  try {
    const text = error instanceof Error ? error.message : String(error);
    return { parts: [{ text, format: safe => abbreviated(text, safe) }] };
  } catch {
    return diagnostic("<unprintable value>");
  }
}

/**
 * Render a diagnostic value in its actual form, shortening long text with its
 * original length and providing a fallback for values that cannot be printed.
 */
function showDiagnostic(value: unknown): Diagnostic {
  try {
    if (typeof value === "string") {
      const encoded = JSON.stringify(value).slice(1, -1);
      const text = `"${encoded}"`;
      return { parts: [{ text, quoted: true, format: safe => {
        const opening = safe.startsWith('"') ? '"' : "";
        const closing = safe.endsWith('"') ? '"' : "";
        const content = safe.slice(opening.length, closing === "" ? undefined : -1);
        return value.length > SHOWN_PREFIX_LENGTH || content.length > SHOWN_PREFIX_LENGTH
          ? `${opening}${shortenedPrefix(content, true)}…${closing} (${String(value.length)} characters)` : safe;
      } }] };
    }
    if (typeof value === "bigint") { const text = `${String(value)}n`; return { parts: [{ text, format: safe => abbreviated(text, safe) }] }; }
    if (typeof value === "symbol") { const text = String(value); return { parts: [{ text, format: safe => abbreviated(text, safe) }] }; }
    if (value instanceof Date) {
      const text = `Date(${isMoment(value) ? Date.prototype.toISOString.call(value) : "invalid"})`;
      return { parts: [{ text, format: safe => abbreviated(text, safe) }] };
    }
    if (value === undefined || (typeof value === "number" && !Number.isFinite(value))) {
      const text = String(value);
      return diagnostic(text);
    }
    const json: unknown = JSON.stringify(value);
    return typeof json === "string"
      ? { parts: [{ text: json, format: safe => abbreviated(json, safe, true) }] }
      : diagnostic("<unprintable value>");
  } catch {
    try {
      const text = String(value) || "<unprintable value>";
      return { parts: [{ text, format: safe => abbreviated(text, safe) }] };
    } catch {
      return diagnostic("<unprintable value>");
    }
  }
}
