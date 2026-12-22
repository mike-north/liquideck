/**
 * Finite inert translations relate raw app inputs to authored source reports.
 * They never execute client code or supply predicted pictures. Exact citations
 * prove bytes and scalar provenance; the operator separately reviews whether a
 * plan describes those bytes' semantics before pinning the mapping digest.
 * Composition witnesses establish segment provenance, not their order or
 * pairing with fields/instants; those relationships require mapping review.
 * An optionalRead preserves a missing final own key as an absent report field.
 * Its destination must be declared optional; present values keep ordinary read
 * provenance, and missing intermediate steps never become optional.
 */
import { isDeepStrictEqual } from "node:util";

import ts from "typescript";

import { isOneOf } from "../../packages/core/src/one-of-shape.ts";
import { isRecord } from "../fixtures/scenario.ts";
import { SCORING_ZONE } from "./truth.ts";

/**
 * The sole framework file accepted for default-cadence provenance; authored numeric citations keep their existing path.
 * @internal
 */
export const FRAMEWORK_CADENCE_FILE = "packages/core/src/source-client.ts";

/** A field path is inert own data, never executable JavaScript. */
export type DataPath = readonly (string | number)[];
/** Quotes locate authored declarations/fixtures and the framework cadence without making them prediction truth. */
export interface MappingCitation {
  readonly file: string;
  readonly firstLine: number;
  readonly quote: string;
  readonly sha256: string;
}
/** Only source-owned scalar literals can extend raw app data. */
type Scalar = string | number | boolean;
/** Predicates compare inert relative fields, never callbacks or regular expressions. */
type Predicate = { readonly path: DataPath } & (
  | { readonly equals: Scalar }
  | { readonly not: Scalar }
  | { readonly suffix: string; readonly trimEnd: boolean }
);
/** Sorting retains every identity; a finite rank table can express authored state order. */
interface SortKey { readonly of: "input" | "output"; readonly path: DataPath; readonly direction: "ascending" | "descending"; readonly order: readonly Scalar[] }
/** Each expression has one bounded responsibility; there is no executable escape hatch. */
type Expression =
  | { readonly op: "read" | "emptyAbsent" | "optionalRead"; readonly path: DataPath }
  | { readonly op: "instant"; readonly path: DataPath; readonly format: "iso" | "epoch" }
  | { readonly op: "record"; readonly fields: Readonly<Record<string, Expression>> }
  | { readonly op: "list"; readonly path: DataPath; readonly filter: Predicate | null; readonly sort: readonly SortKey[]; readonly item: Expression }
  | { readonly op: "sequence"; readonly items: readonly Expression[] }
  | { readonly op: "cases"; readonly path: DataPath; readonly cases: readonly { readonly is: Scalar; readonly value: Expression }[] }
  | { readonly op: "choose"; readonly when: Predicate; readonly yes: Expression; readonly no: Expression }
  | { readonly op: "literal"; readonly value: Scalar; readonly citation: MappingCitation }
  | { readonly op: "compose"; readonly bindings: Readonly<Record<string, StringBinding>>; readonly parts: readonly StringPart[] }
  | { readonly op: "context"; readonly clock: "start" | "report" }
  | { readonly op: "exclusiveEnd"; readonly start: DataPath; readonly end: DataPath; readonly allDay: DataPath; readonly citation: MappingCitation };
/** Composition only reuses explicit field reads or instant conversions from its own plan. */
type StringBinding = { readonly op: "read"; readonly path: DataPath } | Extract<Expression, { readonly op: "instant" }>;
/** Text has source provenance; dynamic segments name a binding of the corresponding kind. */
type StringPart = { readonly text: string; readonly citation: MappingCitation } | { readonly field: string } | { readonly instant: string };
/** Counts can disappear only when they agree with the complete grouped task membership. */
interface CountCheck { readonly path: DataPath; readonly list: DataPath; readonly where: Predicate }
/** One plan governs every variant of a source, preventing per-variant semantic drift. */
export interface TranslationPlan {
  readonly value: Expression;
  readonly omitted: readonly DataPath[];
  readonly counts: readonly CountCheck[];
}
/** Context belongs to the unchanged question lifecycle, not an observer-entered timestamp. */
export interface TranslationClock { readonly start: Date; readonly report: Date }
/** Input coverage remains inspectable even for rows the authored source excludes. */
export interface TranslationResult { readonly value: unknown; readonly consumed: ReadonlySet<string>; readonly delivered: ReadonlySet<string>; readonly membership: ReadonlySet<string> }

/** Closed forms make misspellings and unsupported semantics admission errors. */
export function closedData(value: unknown, keys: readonly string[], where: string): asserts value is Record<string, unknown> {
  if (!isRecord(value) || !isDeepStrictEqual(Object.keys(value).sort(), [...keys].sort())) throw new Error(`${where}: malformed mapping fields.`);
}
/** Own data paths cannot name prototypes or executable properties. */
export function dataPath(value: unknown): DataPath {
  if (!Array.isArray(value) || !value.every((part: unknown) => typeof part === "string" && !["__proto__", "prototype", "constructor"].includes(part) || typeof part === "number" && Number.isSafeInteger(part) && part >= 0)) throw new Error("Mapping paths must be data field/index lists.");
  return value as DataPath;
}
/** Mapping input arrives as decoded inert JSON, with Dates as the sole instance type. */
export function dataAt(value: unknown, steps: DataPath): unknown {
  let found = value;
  for (const step of steps) {
    if (typeof found !== "object" || found === null || !Object.hasOwn(found, step)) throw new Error(`Mapped report lacks ${JSON.stringify(steps)}.`);
    found = (found as Record<string | number, unknown>)[step];
  }
  return found;
}
/** Lists carry a length datum as well as all row fields, so omissions remain visible. */
export function dataLeaves(value: unknown, prefix: DataPath = []): DataPath[] {
  if (value instanceof Date || value === null || typeof value !== "object") return [prefix];
  if (Array.isArray(value)) return [[...prefix, "length"], ...value.flatMap((item: unknown, index) => dataLeaves(item, [...prefix, index]))];
  return Object.entries(value).flatMap(([key, item]) => dataLeaves(item, [...prefix, key]));
}
/** Citations identify regular frozen source/test bytes; they do not establish semantic equivalence. */
export function mappingCitation(value: unknown): MappingCitation {
  return parseCitation(value, false);
}
/**
 * Only cadence admission may cite the framework constant, never arbitrary framework literals.
 * @internal
 */
export function cadenceCitation(value: unknown): MappingCitation {
  return parseCitation(value, true);
}
/** Framework provenance is a closed permission separate from source/test report provenance. */
function parseCitation(value: unknown, framework: boolean): MappingCitation {
  closedData(value, ["file", "firstLine", "quote", "sha256"], "citation");
  if (typeof value["file"] !== "string" || (!/^(?:src|test)\//.test(value["file"]) && !(framework && value["file"] === FRAMEWORK_CADENCE_FILE)) || value["file"].includes("\\") || value["file"].split("/").some((part) => part === "" || part === "." || part === "..") || typeof value["firstLine"] !== "number" || !Number.isSafeInteger(value["firstLine"]) || value["firstLine"] < 1 || typeof value["quote"] !== "string" || value["quote"].trim() === "" || typeof value["sha256"] !== "string" || !/^[a-f0-9]{64}$/.test(value["sha256"])) throw new Error("Malformed mapping citation.");
  return value as unknown as MappingCitation;
}
/** Parse scalar syntax with TypeScript's lexer/AST; never import or evaluate the quotation. */
export function citedScalars(citation: MappingCitation): Scalar[] {
  const scalars: Scalar[] = [];
  const visit = (node: ts.Node): void => {
    // A direct numeric sign belongs to its literal witness. Revisiting the
    // operand would also admit an unsigned value the author did not write.
    if (ts.isPrefixUnaryExpression(node) && ts.isNumericLiteral(node.operand) && (node.operator === ts.SyntaxKind.MinusToken || node.operator === ts.SyntaxKind.PlusToken)) {
      const magnitude = Number(node.operand.text.replaceAll("_", ""));
      scalars.push(node.operator === ts.SyntaxKind.MinusToken ? -magnitude : magnitude);
      return;
    }
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) scalars.push(node.text);
    else if (ts.isNumericLiteral(node)) scalars.push(Number(node.text.replaceAll("_", "")));
    else if (node.kind === ts.SyntaxKind.TrueKeyword) scalars.push(true);
    else if (node.kind === ts.SyntaxKind.FalseKeyword) scalars.push(false);
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(citation.file, citation.quote, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS));
  return scalars;
}
/** Template punctuation is a text segment, never a witness for a forged complete composed value. */
function citedText(citation: MappingCitation): readonly string[] {
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
      found.push(node.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(citation.file, citation.quote, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS));
  return found;
}
/** Composition bindings are closed and local: no callbacks, context, nested operators or implicit conversions. */
function composition(raw: Record<string, unknown>): Extract<Expression, { readonly op: "compose" }> {
  closedData(raw, ["op", "bindings", "parts"], "composition");
  if (!isRecord(raw["bindings"]) || !Array.isArray(raw["parts"]) || raw["parts"].length === 0 || raw["parts"].length > 64) throw new Error("Malformed string composition.");
  const bindings = Object.fromEntries(Object.entries(raw["bindings"]).map(([name, value]): [string, StringBinding] => {
    dataPath([name]);
    if (!isRecord(value) || value["op"] !== "read" && value["op"] !== "instant") throw new Error("Composition bindings must read fields or convert instants.");
    if (value["op"] === "read") { closedData(value, ["op", "path"], "composition read"); return [name, { op: "read", path: dataPath(value["path"]) }]; }
    closedData(value, ["op", "path", "format"], "composition instant");
    if (value["format"] !== "iso" && value["format"] !== "epoch") throw new Error("Unsupported composition instant.");
    return [name, { op: "instant", path: dataPath(value["path"]), format: value["format"] }];
  }));
  const used = new Set<string>();
  const parts = raw["parts"].map((part: unknown): StringPart => {
    if (!isRecord(part)) throw new Error("Malformed composition segment.");
    if (Object.hasOwn(part, "text")) {
      closedData(part, ["text", "citation"], "composition text");
      const citation = mappingCitation(part["citation"]);
      if (typeof part["text"] !== "string" || !citedText(citation).includes(part["text"])) throw new Error("Composition text lacks an authored segment witness.");
      return { text: part["text"], citation };
    }
    const key = Object.hasOwn(part, "field") ? "field" : "instant";
    closedData(part, [key], "composition reference");
    const name = part[key];
    if (typeof name !== "string" || !Object.hasOwn(bindings, name) || bindings[name]?.op !== (key === "field" ? "read" : "instant")) throw new Error("Composition names an unread field or unconverted instant.");
    used.add(name);
    return key === "field" ? { field: name } : { instant: name };
  });
  if (used.size === 0) throw new Error("Composition needs a dynamic field or converted instant; text alone cannot disguise a whole literal.");
  if (Object.keys(bindings).some((name) => !used.has(name))) throw new Error("Composition has an unused read/instant binding.");
  return { op: "compose", bindings, parts };
}
/** A literal needs actual scalar syntax, not a matching word in a comment or identifier. */
function scalar(value: unknown): Scalar {
  if (typeof value === "string" || typeof value === "boolean" || typeof value === "number" && Number.isFinite(value)) return value;
  throw new Error("Translation choices must be finite scalars.");
}
/** Predicates have exactly one supported comparison and an own-data path. */
function predicate(raw: unknown): Predicate {
  if (!isRecord(raw)) throw new Error("Malformed translation predicate.");
  const path = dataPath(raw["path"]);
  if (Object.hasOwn(raw, "equals")) { closedData(raw, ["path", "equals"], "predicate"); return { path, equals: scalar(raw["equals"]) }; }
  if (Object.hasOwn(raw, "not")) { closedData(raw, ["path", "not"], "predicate"); return { path, not: scalar(raw["not"]) }; }
  closedData(raw, ["path", "suffix", "trimEnd"], "predicate");
  if (typeof raw["suffix"] !== "string" || typeof raw["trimEnd"] !== "boolean") throw new Error("Malformed suffix predicate.");
  return { path, suffix: raw["suffix"], trimEnd: raw["trimEnd"] };
}
/** Parse every branch, including branches unused by current variants. Depth is structural, not a runtime deadline. */
function expression(raw: unknown, depth = 0): Expression {
  if (depth > 16 || !isRecord(raw)) throw new Error("Unsupported or excessively nested translation.");
  const op = raw["op"];
  if (op === "read" || op === "emptyAbsent") { closedData(raw, ["op", "path"], "expression"); return { op, path: dataPath(raw["path"]) }; }
  if (op === "optionalRead") {
    closedData(raw, ["op", "path"], "optional read");
    const path = dataPath(raw["path"]);
    if (path.length === 0) throw new Error("Optional reads require a final field key.");
    return { op, path };
  }
  if (op === "instant") {
    closedData(raw, ["op", "path", "format"], "instant");
    if (raw["format"] !== "iso" && raw["format"] !== "epoch") throw new Error("Unsupported instant representation.");
    return { op, path: dataPath(raw["path"]), format: raw["format"] };
  }
  if (op === "context") {
    closedData(raw, ["op", "clock"], "context");
    if (raw["clock"] !== "start" && raw["clock"] !== "report") throw new Error("Unknown context clock.");
    return { op, clock: raw["clock"] };
  }
  if (op === "literal") {
    closedData(raw, ["op", "value", "citation"], "literal");
    const value = scalar(raw["value"]); const citation = mappingCitation(raw["citation"]);
    if (!citedScalars(citation).includes(value)) throw new Error("Scalar witness differs from authored literal syntax.");
    return { op, value, citation };
  }
  if (op === "compose") return composition(raw);
  if (op === "record") {
    closedData(raw, ["op", "fields"], "record");
    if (!isRecord(raw["fields"])) throw new Error("Translation fields must be a record.");
    return { op, fields: Object.fromEntries(Object.entries(raw["fields"]).map(([key, value]) => { dataPath([key]); return [key, expression(value, depth + 1)]; })) };
  }
  if (op === "sequence") {
    closedData(raw, ["op", "items"], "sequence");
    if (!Array.isArray(raw["items"]) || raw["items"].length > 64) throw new Error("Malformed event sequence.");
    return { op, items: raw["items"].map((value: unknown) => expression(value, depth + 1)) };
  }
  if (op === "choose") {
    closedData(raw, ["op", "when", "yes", "no"], "choice");
    return { op, when: predicate(raw["when"]), yes: expression(raw["yes"], depth + 1), no: expression(raw["no"], depth + 1) };
  }
  if (op === "cases") {
    closedData(raw, ["op", "path", "cases"], "classification");
    if (!Array.isArray(raw["cases"]) || raw["cases"].length === 0) throw new Error("Classification needs explicit cases.");
    const cases = raw["cases"].map((entry: unknown) => { closedData(entry, ["is", "value"], "case"); return { is: scalar(entry["is"]), value: expression(entry["value"], depth + 1) }; });
    if (new Set(cases.map((entry) => entry.is)).size !== cases.length) throw new Error("Repeated classification case.");
    return { op, path: dataPath(raw["path"]), cases };
  }
  if (op === "exclusiveEnd") {
    closedData(raw, ["op", "start", "end", "allDay", "citation"], "inclusive dates");
    return { op, start: dataPath(raw["start"]), end: dataPath(raw["end"]), allDay: dataPath(raw["allDay"]), citation: mappingCitation(raw["citation"]) };
  }
  if (op !== "list") throw new Error("Unknown report translation.");
  closedData(raw, ["op", "path", "filter", "sort", "item"], "list");
  if (!Array.isArray(raw["sort"])) throw new Error("Malformed list order.");
  const sort = raw["sort"].map((entry: unknown): SortKey => {
    closedData(entry, ["of", "path", "direction", "order"], "sort");
    if (entry["of"] !== "input" && entry["of"] !== "output" || entry["direction"] !== "ascending" && entry["direction"] !== "descending" || !Array.isArray(entry["order"])) throw new Error("Malformed sort key.");
    const order = entry["order"].map(scalar);
    if (new Set(order).size !== order.length) throw new Error("Repeated sort rank.");
    return { of: entry["of"], path: dataPath(entry["path"]), direction: entry["direction"], order };
  });
  return { op, path: dataPath(raw["path"]), filter: raw["filter"] === null ? null : predicate(raw["filter"]), sort, item: expression(raw["item"], depth + 1) };
}
/** Only an absent Music album can be explicitly unreported; task/identity losses need real filtering/grouping. */
export function parseTranslationPlan(raw: unknown, family: string): TranslationPlan {
  closedData(raw, ["value", "omitted", "counts"], "plan");
  if (!Array.isArray(raw["omitted"]) || !Array.isArray(raw["counts"])) throw new Error("Malformed input accounting.");
  const omitted = raw["omitted"].map(dataPath);
  if (omitted.length > 1 || omitted.some((path) => family !== "music" || !isDeepStrictEqual(path, ["album"]))) throw new Error("Unsupported raw-data omission.");
  const counts = raw["counts"].map((check: unknown): CountCheck => {
    closedData(check, ["path", "list", "where"], "count");
    if (family !== "omnifocus") throw new Error("Derived counts belong to complete task groups.");
    return { path: dataPath(check["path"]), list: dataPath(check["list"]), where: predicate(check["where"]) };
  });
  return { value: expression(raw["value"]), omitted, counts };
}
/**
 * Only declared optional record fields may receive optional reads, including in
 * unused branches. List elements and complete reports are never optional fields;
 * feed sequences each carry the source's report shape. String choices
 * have no child report fields.
 * @internal
 */
export function validateOptionalReads(plan: TranslationPlan, shape: unknown): void {
  const visit = (expr: Expression, target: unknown, optional = false): void => {
    if (expr.op === "optionalRead" && !optional) throw new Error("Optional reads require a declared optional report field.");
    if (expr.op === "record") for (const [field, value] of Object.entries(expr.fields)) {
      const record = isRecord(target) && !isOneOf(target) ? target : {};
      // A required spelling takes precedence: an optional alias cannot make a
      // required destination disappear in an ambiguous source shape.
      const required = Object.hasOwn(record, field);
      const optionalKey = `${field}?`;
      visit(value, record[required ? field : optionalKey], !required && Object.hasOwn(record, optionalKey));
    }
    if (expr.op === "list") visit(expr.item, Array.isArray(target) ? target[0] : undefined);
    if (expr.op === "sequence") expr.items.forEach((item) => { visit(item, target); });
    if (expr.op === "choose") { visit(expr.yes, target, optional); visit(expr.no, target, optional); }
    if (expr.op === "cases") expr.cases.forEach((entry) => { visit(entry.value, target, optional); });
  };
  visit(plan.value, shape);
}
/** All literals/end conventions remain part of exact frozen citation validation. */
export function planCitations(plan: TranslationPlan): readonly MappingCitation[] {
  const found: MappingCitation[] = [];
  const visit = (value: Expression): void => {
    if (value.op === "literal" || value.op === "exclusiveEnd") found.push(value.citation);
    if (value.op === "compose") for (const part of value.parts) if ("text" in part) found.push(part.citation);
    if (value.op === "record") Object.values(value.fields).forEach(visit);
    if (value.op === "list") visit(value.item);
    if (value.op === "choose") { visit(value.yes); visit(value.no); }
    if (value.op === "cases") value.cases.forEach((entry) => { visit(entry.value); });
    if (value.op === "sequence") value.items.forEach(visit);
  };
  visit(plan.value); return found;
}

/** Apply only the parsed data vocabulary, retaining full input accounting separately from output. */
export function translateReport(plan: TranslationPlan, input: unknown, clock: TranslationClock): TranslationResult {
  const consumed = new Set<string>();
  const delivered = new Set<string>();
  const membership = new Set<string>();
  // Predicate reads and excluded rows explain source decisions, but do not
  // prove that another output group delivered a task's identity or payload.
  const deliver = (value: unknown, prefix: DataPath): void => { for (const path of dataLeaves(value, prefix)) delivered.add(JSON.stringify(path)); };
  const mark = (value: unknown, prefix: DataPath): void => { for (const path of dataLeaves(value, prefix)) consumed.add(JSON.stringify(path)); };
  const read = (scope: unknown, path: DataPath, prefix: DataPath): unknown => { const value = dataAt(scope, path); mark(value, [...prefix, ...path]); return value; };
  const matches = (rule: Predicate, scope: unknown, prefix: DataPath): boolean => {
    const value = read(scope, rule.path, prefix);
    if ("equals" in rule) return isDeepStrictEqual(value, rule.equals);
    if ("not" in rule) return !isDeepStrictEqual(value, rule.not);
    if (typeof value !== "string") throw new Error("A suffix predicate requires text.");
    return (rule.trimEnd ? value.trimEnd() : value).endsWith(rule.suffix);
  };
  const evaluate = (expr: Expression, scope: unknown, prefix: DataPath): unknown => {
    switch (expr.op) {
      case "read": { const value = read(scope, expr.path, prefix); deliver(value, [...prefix, ...expr.path]); return structuredClone(value); }
      case "optionalRead": {
        // Only the final own key may be absent. dataAt retains the ordinary
        // failure for a missing parent; a non-record parent is also invalid.
        const parent = dataAt(scope, expr.path.slice(0, -1));
        const key = expr.path.at(-1);
        if (typeof parent !== "object" || parent === null || key === undefined) throw new Error(`Mapped report lacks ${JSON.stringify(expr.path)}.`);
        if (!Object.hasOwn(parent, key)) return undefined;
        const value = read(scope, expr.path, prefix);
        deliver(value, [...prefix, ...expr.path]);
        return structuredClone(value);
      }
      case "emptyAbsent": { const value = read(scope, expr.path, prefix); deliver(value, [...prefix, ...expr.path]); return value === "" ? undefined : structuredClone(value); }
      case "instant": {
        const value = read(scope, expr.path, prefix);
        if (!(value instanceof Date) || !Number.isFinite(value.getTime())) throw new Error("Instant conversion requires an explicit valid input Date.");
        deliver(value, [...prefix, ...expr.path]);
        return expr.format === "iso" ? value.toISOString() : value.getTime();
      }
      case "compose": {
        const values = Object.fromEntries(Object.entries(expr.bindings).map(([name, binding]) => [name, evaluate(binding, scope, prefix)]));
        return expr.parts.map((part) => {
          if ("text" in part) return part.text;
          const value = values["field" in part ? part.field : part.instant];
          if (typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean" || typeof value === "number" && !Number.isFinite(value)) throw new Error("Composition requires scalar fields or converted instants.");
          return String(value);
        }).join("");
      }
      case "literal": return expr.value;
      case "context": return new Date(clock[expr.clock]);
      case "record": return Object.fromEntries(Object.entries(expr.fields).flatMap(([field, value]) => { const translated = evaluate(value, scope, prefix); return translated === undefined ? [] : [[field, translated]]; }));
      case "sequence": return expr.items.map((item) => evaluate(item, scope, prefix));
      case "choose": return evaluate(matches(expr.when, scope, prefix) ? expr.yes : expr.no, scope, prefix);
      case "cases": {
        const value = read(scope, expr.path, prefix); const chosen = expr.cases.find((entry) => isDeepStrictEqual(entry.is, value));
        if (chosen === undefined) throw new Error("Unclassified input datum.");
        return evaluate(chosen.value, scope, prefix);
      }
      case "exclusiveEnd": {
        const start = read(scope, expr.start, prefix); const end = read(scope, expr.end, prefix); const allDay = read(scope, expr.allDay, prefix);
        const midnight = (value: Date): boolean => new Intl.DateTimeFormat("en-GB", { timeZone: SCORING_ZONE, hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).format(value) === "00:00:00" && value.getMilliseconds() === 0;
        if (allDay !== true || !(start instanceof Date) || !(end instanceof Date) || !midnight(start) || !midnight(end) || start > end) throw new Error("Exclusive ends require an inclusive date-only all-day interval.");
        // The fixed scoring zone has no DST. This is a calendar-day step in
        // that existing zone, never an adjustment to a timed event endpoint.
        const result = new Date(end.getTime() + 86_400_000);
        const supported = citedScalars(expr.citation).some((value) => {
          if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T00:00(?::00)?$/.test(value)) return false;
          return new Date(`${value.length === 16 ? `${value}:00` : value}+14:00`).getTime() === result.getTime();
        });
        if (!supported) throw new Error("Exclusive endpoint lacks an authored fixture witness.");
        return result;
      }
      case "list": {
        const value = dataAt(scope, expr.path);
        if (!Array.isArray(value)) throw new Error("A list translation requires an input list.");
        consumed.add(JSON.stringify([...prefix, ...expr.path, "length"]));
        const rows = value.flatMap((item: unknown, index) => {
          const location = [...prefix, ...expr.path, index];
          if (expr.filter !== null && !matches(expr.filter, item, location)) { mark(item, location); return []; }
          // A containing task group can carry its canonical list label.
          // Other predicate reads establish inclusion, never payload delivery.
          if (expr.filter !== null && isDeepStrictEqual([...prefix, ...expr.path], ["tasks"]) && isDeepStrictEqual(expr.filter.path, ["list"]) && "equals" in expr.filter && ["past due", "due today", "due soon"].includes(String(expr.filter.equals))) membership.add(JSON.stringify([...location, "list"]));
          return [{ item, location, output: evaluate(expr.item, item, location) }];
        });
        rows.sort((left, right) => {
          for (const key of expr.sort) {
            const a = key.of === "input" ? read(left.item, key.path, left.location) : dataAt(left.output, key.path);
            const b = key.of === "input" ? read(right.item, key.path, right.location) : dataAt(right.output, key.path);
            const comparable = (datum: unknown): string | number => {
              if (key.order.length > 0) { const rank = key.order.findIndex((entry) => isDeepStrictEqual(entry, datum)); if (rank < 0) throw new Error("Unknown ordered datum."); return rank; }
              if (datum instanceof Date) return datum.getTime();
              if (typeof datum === "string" || typeof datum === "number") return datum;
              throw new Error("Unsupported sort datum.");
            };
            const av = comparable(a); const bv = comparable(b);
            const difference = av < bv ? -1 : av > bv ? 1 : 0;
            if (difference !== 0) return key.direction === "ascending" ? difference : -difference;
          }
          return 0;
        });
        return rows.map(({ output }) => output);
      }
    }
  };
  for (const path of plan.omitted) {
    if (isRecord(input) && Object.hasOwn(input, String(path[0]))) mark(dataAt(input, path), path);
  }
  for (const check of plan.counts) {
    const count = read(input, check.path, []); const list = dataAt(input, check.list);
    if (!Array.isArray(list) || count !== list.filter((item: unknown, index) => matches(check.where, item, [...check.list, index])).length) throw new Error("Derived task count differs from its complete membership.");
  }
  const value = evaluate(plan.value, input, []);
  return { value, consumed, delivered, membership };
}
