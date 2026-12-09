/**
 * Kept data in its two forms: the data a key reads, with `Date`s, and the
 * plain JSON a world keeps, with dates as ISO 8601 strings and an undefined
 * optional field left out. This module turns one into the other by a kept
 * source's shape. Own data descriptors are checked before conversion can
 * evaluate an accessor, discard a field or erase class identity. Proxy
 * wrappers are unsupported: reflection invokes their traps and cannot
 * establish that later reads will return the checked values.
 * Failed raw inspections become refusals at the affected data position.
 * It is internal to core, so `"date"` keeps its single
 * public meaning: a `Date` in the data a source delivers. The runtime reads
 * what a world kept with it, and the live world uses it to tell when text it
 * read no longer fits, so it can set that text aside.
 */
import { isRealCalendarDay } from "./calendar-day.js";
import { listIndex, listSlots } from "./list-slots.js";
import { isPlainRecord } from "./plain-record.js";
import { schemaDiagnostics, type DataSchema, type ObjectSchema } from "./schema.js";
import { diagnostic, renderDiagnostic, type Diagnostic } from "./diagnostic.js";

/** What reading kept JSON by a shape comes to: the data, or why it does not fit. */
export type KeptReading = { readonly data: unknown } | { readonly violations: readonly string[] };

/**
 * Check kept data without changing what a reader would observe. Every
 * record position has enumerable string data fields; lists are dense and
 * use the built-in Array prototype, and Dates use the built-in Date
 * prototype without attached fields. Accessors, symbols and class
 * instances cannot survive the storage conversion as given.
 *
 * @param schema - The kept source's compiled shape.
 * @param value - An initial value or the result of a patch or run's write.
 * @param protect - Protect complete diagnostic values before they are shortened.
 * @returns Shape or plain-record violations; empty when the data can be kept.
 */
export function keptViolations(schema: ObjectSchema, value: unknown, protect?: (text: string) => string): readonly string[] {
  return keptDiagnostics(schema, value).map(value => renderDiagnostic(value, protect ?? (text => text)));
}

/** Check kept data while retaining complete values until a diagnostic is rendered. */
export function keptDiagnostics(schema: ObjectSchema, value: unknown): readonly Diagnostic[] {
  const plain = plainDataViolations(value);
  return plain.length > 0 ? plain.map(text => diagnostic(text)) : schemaDiagnostics(schema, value);
}

/** Explain data that storage cannot preserve without exposing its contents. */
function refusePlain(path: string, reason: string): string {
  return `${path}: kept data must be plain data matching its shape (plain objects with enumerable string data fields, dense ordinary lists of plain objects, strings, finite numbers, booleans and valid ordinary Dates without attached fields; optional fields may be absent or undefined); ${reason}`;
}

/** Check the raw graph before schema checks or conversion can evaluate or flatten it. */
function plainDataViolations(value: unknown): readonly string[] {
  const violations: string[] = [];
  checkPlainData(value, "$", violations, new Set());
  return violations;
}

/** Refuse failed reflection without exposing exception text supplied by the data. */
function checkPlainData(value: unknown, path: string, violations: string[], ancestors: Set<object>): void {
  try {
    inspectPlainData(value, path, violations, ancestors);
  } catch {
    violations.push(refusePlain(path, "the value could not be inspected"));
  }
}

/**
 * Inspect every own descriptor, including values whose kind or field name
 * does not fit the shape. Shape diagnostics must never evaluate a getter
 * while trying to explain another error. Ancestors detect cycles while
 * permitting shared, immutable subtrees.
 */
function inspectPlainData(value: unknown, path: string, violations: string[], ancestors: Set<object>): void {
  if (typeof value !== "object" || value === null) {
    if (typeof value === "bigint" || typeof value === "symbol" || typeof value === "function") violations.push(refusePlain(path, `a ${typeof value} value was given`));
    return;
  }
  if (value instanceof Date) {
    // The prototype alone cannot establish Date's internal time value:
    // forged instances and Proxy wrappers lack the built-in receiver brand.
    try {
      Date.prototype.getTime.call(value);
    } catch {
      violations.push(refusePlain(path, "an object without a Date's time value was given"));
      return;
    }
    if (Object.getPrototypeOf(value) !== Date.prototype) violations.push(refusePlain(path, "a Date with a custom prototype was given"));
    else if (Reflect.ownKeys(value).length > 0) violations.push(refusePlain(path, "a Date with attached fields was given"));
    return;
  }
  if (ancestors.has(value)) {
    violations.push(refusePlain(path, "a cyclic value was given"));
    return;
  }
  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      if (Object.getPrototypeOf(value) !== Array.prototype) {
        violations.push(refusePlain(path, "a list with a custom prototype was given"));
        return;
      }
      // JSON keeps list indices, but not attached fields or symbol keys.
      // Reject indices at or above length. An unordered comparison (for example,
      // a Proxy reporting NaN) does not by itself make a key an attached field.
      const withinLength = (index: number): boolean => !(index >= value.length);
      const extra = Reflect.ownKeys(value).some((field) =>
        field !== "length" && (typeof field === "symbol" || listIndex(field, -1, withinLength) === undefined));
      if (extra) violations.push(refusePlain(path, "a list with attached fields was given"));
      for (const index of listSlots(value)) {
        const itemPath = `${path}[${String(index)}]`;
        const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
        if (descriptor === undefined) {
          violations.push(refusePlain(itemPath, "a list item was missing"));
        } else if (!Object.hasOwn(descriptor, "value") || descriptor.enumerable !== true) {
          violations.push(refusePlain(itemPath, "a list item was not an enumerable data field"));
        } else {
          const data: unknown = descriptor.value;
          checkPlainData(data, itemPath, violations, ancestors);
        }
      }
    } else if (isPlainRecord(value)) {
      for (const field of Reflect.ownKeys(value)) {
        if (typeof field === "symbol") {
          violations.push(refusePlain(path, "a symbol-keyed field was given"));
          continue;
        }
        const descriptor = Object.getOwnPropertyDescriptor(value, field);
        if (descriptor === undefined) continue;
        const fieldPath = `${path}.${field}`;
        if (!Object.hasOwn(descriptor, "value")) violations.push(refusePlain(fieldPath, "an accessor field was given"));
        else if (descriptor.enumerable !== true) violations.push(refusePlain(fieldPath, "a non-enumerable field was given"));
        else {
          const data: unknown = descriptor.value;
          checkPlainData(data, fieldPath, violations, ancestors);
        }
      }
    } else violations.push(refusePlain(path, "a non-plain object such as a class instance was given"));
  } finally {
    ancestors.delete(value);
  }
}

/**
 * Give admitted numbers their stored meaning before keys or take-back
 * compare them. JSON writes either zero as positive zero. Copy only paths
 * that contain negative zero, preserving Dates, optional-field ownership
 * and null prototypes without mutating the caller's data.
 *
 * @param data - Already validated, acyclic kept data.
 * @returns Data whose numeric zeros agree with a save and reload.
 * @internal
 */
export function normalizeKept(data: unknown): unknown {
  if (Object.is(data, -0)) return 0;
  if (Array.isArray(data)) {
    const items: readonly unknown[] = data;
    const normalized = items.map(normalizeKept);
    return normalized.some((item, index) => !Object.is(item, items[index])) ? normalized : data;
  }
  if (!isPlainRecord(data)) return data;
  const entries = Object.entries(data);
  const normalized = entries.map(([field, value]) => [field, normalizeKept(value)] as const);
  if (!normalized.some(([, value], index) => !Object.is(value, entries[index]?.[1]))) return data;
  const record = Object.fromEntries(normalized);
  if (Object.getPrototypeOf(data) === null) Object.setPrototypeOf(record, null);
  return record;
}

/**
 * An ISO 8601 date-time with a zone, as JSON writes a `Date`
 * (`2026-11-02T11:05:00.000Z`), including the signed six-digit year native
 * Dates use outside 0000–9999; an offset is accepted too, for a hand edit.
 */
const ISO_DATE_TIME = /^(?:\d{4}|[+-]\d{6})-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

/**
 * Validate the raw stored or served value, then read it by its schema. A
 * valid ISO date-time string in a date field becomes a `Date`. An invalid
 * string stays as written so the shape check reports "expected a date" and
 * the live world can set the original text aside.
 *
 * @param schema - The kept source's compiled shape.
 * @param json - What a world kept as JSON, or unconverted test-deck starting data.
 * @param protect - Protect complete diagnostic values before they are shortened.
 * @returns The data, or the violations that keep it from fitting.
 */
export function readKept(schema: ObjectSchema, json: unknown, protect?: (text: string) => string): KeptReading {
  const reading = readKeptDiagnostics(schema, json);
  return "data" in reading ? reading : { violations: reading.violations.map(value => renderDiagnostic(value, protect ?? (text => text))) };
}

/** Read kept data without shortening the values in a failed reading. */
export function readKeptDiagnostics(schema: ObjectSchema, json: unknown): { readonly data: unknown } | { readonly violations: readonly Diagnostic[] } {
  const plain = plainDataViolations(json);
  if (plain.length > 0) return { violations: plain.map(text => diagnostic(text)) };
  const data = withDates(schema, json);
  const violations = keptDiagnostics(schema, data);
  // A test may supply Date values directly. Validate before converting,
  // then use the same JSON form as storage, including omitted optionals.
  return violations.length === 0 ? { data: withDates(schema, keptJson(data)) } : { violations };
}

/**
 * Kept data as the plain JSON a world keeps: dates as ISO strings, an
 * undefined optional field left out, exactly as `JSON.stringify` writes it.
 *
 * @param data - Data inside its kept source's shape.
 * @returns The same data as plain JSON values.
 */
export function keptJson(data: unknown): unknown {
  return JSON.parse(JSON.stringify(data)) as unknown;
}

/** A JSON value with each date-time field the schema names turned into a `Date`; anything it does not recognise is left as it is. */
function withDates(schema: DataSchema, value: unknown): unknown {
  if (schema.type === "object") {
    if (!isPlainRecord(value)) return value;
    return Object.fromEntries(
      Object.entries(value).map(([field, each]) => {
        const property = Object.hasOwn(schema.properties, field) ? schema.properties[field] : undefined;
        return [field, property === undefined ? each : withDates(property, each)];
      }),
    );
  }
  if (schema.type === "array") return Array.isArray(value) ? value.map((item: unknown) => withDates(schema.items, item)) : value;
  if ("format" in schema && typeof value === "string" && ISO_DATE_TIME.test(value) && isRealCalendarDay(value.slice(0, value.indexOf("T")))) {
    const moment = new Date(value);
    return Number.isNaN(moment.getTime()) ? value : moment;
  }
  return value;
}
