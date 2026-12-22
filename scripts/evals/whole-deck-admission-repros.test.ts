/**
 * Authored data transformations are distinct from both raw app data and
 * observed pictures. Synthetic plans preserve the author's representation,
 * including non-ideal behavior, while planted mapping errors must fail.
 * No study code or captured study output contributes to these fixtures.
 */
import { createHash } from "node:crypto";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { action, at, defineActions, defineDeck, defineSource, key, Lines, page, STREAM_DECK_PLUS_XL } from "@liquideck/core";
import { startDeck } from "@liquideck/testing";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import type { LoadedDeck, RuntimeSource, Shape } from "../fixtures/deck.ts";
import { loadDeck } from "../fixtures/load-deck.ts";
import { isRecord } from "../fixtures/scenario.ts";
import * as declaredData from "./whole-deck-data.ts";
import type { WholeDeckFamily } from "./whole-deck-data.ts";
import { createWholeDeckFixture } from "./whole-deck-fixture.ts";
import { mappedWholeDeckReport, readWholeDeckMapping, validateWholeDeckMapping } from "./whole-deck-mapping.ts";
import type { DataPath } from "./whole-deck-translation.ts";
import { observeWholeDeck, observeWholeDeckQuestions, WHOLE_DECK_PARTS } from "./whole-deck-observer.ts";
import { inScoringZone } from "./truth.ts";
import * as declaredClock from "./truth.ts";
import { decodeValue, encodeValue } from "./wire.ts";

/** A validator unit fixture carries inert source faces; it cannot fetch data. */
interface Repro {
  readonly raw: Record<string, unknown>;
  sources: readonly RuntimeSource[];
}
let fixture: Awaited<ReturnType<typeof createWholeDeckFixture>>;
let baseline: Record<string, unknown>;
let loaded: LoadedDeck;
let ruleCitation: Record<string, unknown>;
const temporary: string[] = [];
beforeAll(async () => {
  fixture = await createWholeDeckFixture();
  const ruleText = `/** A synthetic client's authored transformation and scalar vocabulary. */
export function stateOf(event, message) {
  if (event === "permission") return "allow";
  if (event === "running") return "working";
  if (event === "stop_failure") return "failed";
  return message.trimEnd().endsWith("?") ? "asks" : "done";
}
/** Some clients deliberately classify permission as working; admission preserves this defect. */
export const permissionDefect = "working";
/** The source excludes only declined events; group membership uses these exact labels. */
export const excluded = "declined";
export const groups = ["past due", "due today", "due soon"];
/** Records start neutral; startup/read clocks come from the deck context. */
export const initiallyOn = false;
export const lightName = "North desk";
/** Authored fixtures use exclusive local midnight for inclusive single/multi-day dates. */
export const exclusiveEnds = ["2026-11-03T00:00", "2026-11-05T00:00"];
`;
  await writeFile(join(fixture.project, "src/representation.ts"), ruleText);
  ruleCitation = { file: "src/representation.ts", firstLine: 1, quote: ruleText.trimEnd(), sha256: createHash("sha256").update(ruleText).digest("hex") };
  baseline = record(JSON.parse(await readFile(fixture.mappingFile, "utf8")));
  loaded = await loadDeck(fixture.project, join(fixture.dir, "admission-repros.mjs"));
});
afterEach(() => { vi.restoreAllMocks(); });
afterAll(async () => {
  await Promise.all([fixture.dir, ...temporary].map((dir) => rm(dir, { recursive: true, force: true })));
});

/** Untrusted fixture edits use guards instead of assuming an input's shape. */
function record(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) throw new Error("Synthetic record missing.");
  return value;
}
/** Negative fixtures remove semantic fields without mutating another case's objects. */
function without(value: Record<string, unknown>, field: string): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).filter(([name]) => name !== field));
}
/** Each repro detaches values and bindings so no negative contaminates another. */
function copy(): Repro {
  return { raw: structuredClone(baseline), sources: [...loaded.sources] };
}
/** Family identity is independent of the synthetic source's export spelling. */
function source(repro: Repro, family: WholeDeckFamily): Record<string, unknown> {
  const sources = repro.raw["sources"];
  if (!Array.isArray(sources)) throw new Error("Synthetic sources missing.");
  return record(sources.find((entry: unknown) => isRecord(entry) && entry["family"] === family));
}
/** Variants retain every existing raw input, not just the convenient Normal case. */
function reports(repro: Repro, family: WholeDeckFamily): Record<string, unknown>[] {
  return Object.values(record(source(repro, family)["variants"])).map(record);
}
/** Schema changes here model an independently authored synthetic source face. */
function shape(repro: Repro, family: WholeDeckFamily, value: Shape): void {
  const entry = source(repro, family);
  entry["shape"] = value;
  repro.sources = repro.sources.map((each) => each.name === entry["name"] ? { ...each, shape: value } : each);
}
/** Input lists contain records, preserving complete identities and fields. */
function rows(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) throw new Error("Synthetic list missing.");
  return value.map(record);
}
/**
 * This synthetic author's classifier has explicit finite cases. The broken
 * permission choice is deliberate authored behavior: admission must preserve
 * it for delivery grading, rather than silently fixing the subject.
 */
function classified(repro: Repro, permission: "allow" | "working" = "allow"): void {
  const sessionShape = { id: "string", name: "string", state: { oneOf: ["allow", "asks", "done", "failed", "working"] }, message: "string", since: "date" };
  shape(repro, "claude", { sessions: [sessionShape] });
  for (const report of reports(repro, "claude")) {
    const raw = record(decodeValue(report["value"]));
    const original = rows(raw["sessions"]);
    const translated = original.map((each) => {
      const { event, ...rest } = each;
      const state = event === "permission" ? permission : event === "running" ? "working" : event === "stop_failure" ? "failed" : String(each["message"]).trimEnd().endsWith("?") ? "asks" : "done";
      return { ...rest, state };
    }).reverse();
    report["value"] = encodeValue({ sessions: translated });

  }
  const choices = choose("event", [
    ["permission", literal(permission)], ["running", literal("working")], ["stop_failure", literal("failed")],
    ["stop", { op: "choose", when: { path: ["message"], suffix: "?", trimEnd: true }, yes: literal("asks"), no: literal("done") }],
  ]);
  planned(repro, "claude", { op: "record", fields: { sessions: { op: "list", path: ["sessions"], filter: null, sort: [{ of: "input", path: ["id"], direction: "descending", order: [] }], item: { op: "record", fields: { id: read(["id"]), name: read(["name"]), state: choices, message: read(["message"]), since: read(["since"]) } } } } });
}

/** The synthetic calendar author excludes declined input rows and retains all other fields. */
function filtered(repro: Repro): void {
  for (const report of reports(repro, "calendar")) {
    const raw = record(decodeValue(report["value"]));
    const original = rows(raw["events"]);
    const included = original.filter((event) => event["answer"] !== "declined");
    report["value"] = encodeValue({ events: included });

  }
  planned(repro, "calendar", { op: "record", fields: { events: { op: "list", path: ["events"], filter: { path: ["answer"], not: "declined" }, sort: [], item: read([]) } } });
}

/** Full groups retain every task; list membership lives in the containing field. */
function grouped(repro: Repro): void {
  const task = { id: "string", title: "string", "project?": "string", due: "date", flagged: "boolean" };
  shape(repro, "omnifocus", { pastDue: [task], dueToday: [task], dueSoon: [task] });
  const names: Readonly<Record<string, string>> = { "past due": "pastDue", "due today": "dueToday", "due soon": "dueSoon" };
  for (const report of reports(repro, "omnifocus")) {
    const raw = record(decodeValue(report["value"]));
    const tasks = rows(raw["tasks"]);
    const groups = Object.fromEntries(Object.values(names).map((name) => [name, [] as Record<string, unknown>[]]));
    for (const each of tasks) {
      const { list, ...rest } = each;
      if (rest["project"] === "") delete rest["project"];
      groups[String(names[String(list)])]?.push(rest);
    }
    report["value"] = encodeValue(groups);

  }
  const fields = Object.fromEntries(Object.entries(names).map(([label, name]) => [name, { op: "list", path: ["tasks"], filter: { path: ["list"], equals: label }, sort: [], item: { op: "record", fields: { id: read(["id"]), title: read(["title"]), project: { op: "emptyAbsent", path: ["project"] }, flagged: read(["flagged"]), due: read(["due"]) } } }]));
  planned(repro, "omnifocus", { op: "record", fields }, [], Object.entries(names).map(([label, name]) => ({ path: [name], list: ["tasks"], where: { path: ["list"], equals: label } })));
}

/** Read paths are inert relative data addresses. */
function read(path: DataPath): unknown { return { op: "read", path }; }
/** Scalar witnesses name exact synthetic authored bytes; their semantic relation is reviewed separately. */
function literal(value: string): unknown { return { op: "literal", value, citation: ruleCitation }; }
/** Finite classification rejects inputs absent from its reviewed cases. */
function choose(field: string, cases: readonly (readonly [string, unknown])[]): unknown {
  return { op: "cases", path: [field], cases: cases.map(([is, value]) => ({ is, value })) };
}
/** Explicit plans bind the entire authored output, not only convenient matching leaves. */
function planned(repro: Repro, family: WholeDeckFamily, value: unknown, omitted: readonly DataPath[] = [], counts: readonly unknown[] = []): void {
  const entry = source(repro, family);
  entry["plan"] = { value, omitted, counts };
}

describe("authored representation admission", () => {
  it("control: admits unchanged full raw reports and retains all 74/27 partitions", () => {
    const repro = copy();
    expect(validateWholeDeckMapping(repro.raw, repro.sources).sources).toHaveLength(7);
    expect(WHOLE_DECK_PARTS).toHaveLength(74);
    expect(WHOLE_DECK_PARTS.filter((part) => part.cross)).toHaveLength(27);
  });

  it("admits classified session states with complete reordered identities, not invented raw event fields", () => {
    const repro = copy(); classified(repro);
    expect(() => validateWholeDeckMapping(repro.raw, repro.sources)).not.toThrow();
  });

  it("preserves an author's non-ideal permission classification for later delivery grading", () => {
    const repro = copy(); classified(repro, "working");
    expect(() => validateWholeDeckMapping(repro.raw, repro.sources)).not.toThrow();
  });

  it("admits a source-filtered calendar without reinserting the authored excluded event", () => {
    const repro = copy(); filtered(repro);
    expect(() => validateWholeDeckMapping(repro.raw, repro.sources)).not.toThrow();
  });

  it("admits complete grouped task lists with derived counts and optional absent project", () => {
    const repro = copy(); grouped(repro);
    expect(() => validateWholeDeckMapping(repro.raw, repro.sources)).not.toThrow();
  });

  it("admits absent optional no-project data without inventing an empty-string report field", () => {
    const repro = copy();
    const entry = source(repro, "omnifocus");
    const existing = record(entry["shape"]);
    const taskShape = record(rows(existing["tasks"])[0]);
    const { project, ...rest } = taskShape;
    shape(repro, "omnifocus", { ...existing, tasks: [{ ...rest, "project?": project }] });
    for (const report of reports(repro, "omnifocus")) {
      const raw = record(decodeValue(report["value"]));
      const tasks = rows(raw["tasks"]);
      const absent = tasks.findIndex((task) => task["project"] === "");
      if (absent < 0) throw new Error("Synthetic Inbox task missing.");
      delete record(tasks[absent])["project"];
      raw["tasks"] = tasks;
      report["value"] = encodeValue(raw);
    }
    planned(repro, "omnifocus", { op: "record", fields: { pastDue: read(["pastDue"]), dueToday: read(["dueToday"]), dueSoon: read(["dueSoon"]), tasks: { op: "list", path: ["tasks"], filter: null, sort: [], item: { op: "record", fields: { list: read(["list"]), id: read(["id"]), title: read(["title"]), project: { op: "emptyAbsent", path: ["project"] }, due: read(["due"]), flagged: read(["flagged"]) } } } } });
    expect(() => validateWholeDeckMapping(repro.raw, repro.sources)).not.toThrow();
  });

  it("accounts for a raw album that the author's Music source does not deliver", () => {
    const repro = copy();
    const fields = { ...record(source(repro, "music")["shape"]) }; delete fields["album"];
    shape(repro, "music", fields);
    for (const report of reports(repro, "music")) {
      const raw = record(decodeValue(report["value"])); delete raw["album"];
      report["value"] = encodeValue(raw);
    }
    planned(repro, "music", { op: "record", fields: { state: read(["state"]), title: read(["title"]), artist: read(["artist"]), position: read(["position"]), duration: read(["duration"]), loved: read(["loved"]) } }, [["album"]]);
    expect(() => validateWholeDeckMapping(repro.raw, repro.sources)).not.toThrow();
  });

  it.each(["misclassified", "included-event-lost", "group-title-forged", "group-flag-forged", "group-member-lost"])("rejects a mapping contradicting its synthetic authored report: %s", (negative) => {
    const repro = copy();
    if (negative === "misclassified") {
      classified(repro);
      expect(() => validateWholeDeckMapping(repro.raw, repro.sources)).not.toThrow();
      for (const report of reports(repro, "claude")) {
        const raw = record(decodeValue(report["value"]));
        const session = rows(raw["sessions"]).find((each) => each["id"] === "s-1");
        if (session === undefined) throw new Error("Synthetic permission session missing.");
        session["state"] = "done"; report["value"] = encodeValue(raw);
      }
    } else if (negative === "included-event-lost") {
      filtered(repro);
      expect(() => validateWholeDeckMapping(repro.raw, repro.sources)).not.toThrow();
      const report = reports(repro, "calendar")[0];
      if (report === undefined) throw new Error("Synthetic calendar report missing.");
      const raw = record(decodeValue(report["value"]));
      raw["events"] = rows(raw["events"]).filter((event) => event["id"] !== "ev-2"); report["value"] = encodeValue(raw);
    } else {
      grouped(repro);
      expect(() => validateWholeDeckMapping(repro.raw, repro.sources)).not.toThrow();
      for (const report of reports(repro, "omnifocus")) {
        const raw = record(decodeValue(report["value"]));
        const tasks = rows(raw["dueToday"]); const first = record(tasks[0]);
        if (negative === "group-title-forged") first["title"] = "A title this author did not report";
        if (negative === "group-flag-forged") first["flagged"] = !first["flagged"];
        raw["dueToday"] = negative === "group-member-lost" ? tasks.slice(1) : tasks;
        report["value"] = encodeValue(raw);
      }
    }
    expect(() => validateWholeDeckMapping(repro.raw, repro.sources)).toThrow();
  });

  it.each(["title", "flagged"])("rejects grouped task %s loss even when another group's exclusion reads it", (field) => {
    const repro = copy(); grouped(repro);
    expect(() => validateWholeDeckMapping(repro.raw, repro.sources)).not.toThrow();
    const entry = source(repro, "omnifocus");
    const sourceShape = record(entry["shape"]);
    for (const [name, value] of Object.entries(sourceShape)) {
      const task = record(rows(value)[0]);
      sourceShape[name] = [{ ...without(task, field), [`${field}?`]: task[field] }];
    }
    shape(repro, "omnifocus", sourceShape);
    const planFields = record(record(record(entry["plan"])["value"])["fields"]);
    for (const value of Object.values(planFields)) {
      const item = record(record(value)["item"]); item["fields"] = without(record(item["fields"]), field);
    }
    for (const report of reports(repro, "omnifocus")) {
      const raw = record(decodeValue(report["value"]));
      for (const [name, tasks] of Object.entries(raw)) raw[name] = rows(tasks).map((task) => without(task, field));
      report["value"] = encodeValue(raw);
    }
    expect(() => validateWholeDeckMapping(repro.raw, repro.sources)).toThrow(/task|deliver|provenance/);
  });

  it("rejects count constants after reading full tasks only in a predicate", () => {
    const repro = copy();
    expect(() => validateWholeDeckMapping(repro.raw, repro.sources)).not.toThrow();
    const cite = reports(repro, "omnifocus")[0]?.["citations"];
    if (!Array.isArray(cite)) throw new Error("Synthetic count witness missing.");
    const witness: unknown = cite[0];
    const number = (value: number): unknown => ({ op: "literal", value, citation: witness });
    shape(repro, "omnifocus", { pastDue: "integer", dueToday: "integer", dueSoon: "integer" });
    for (const report of reports(repro, "omnifocus")) {
      const raw = record(decodeValue(report["value"])); delete raw["tasks"]; report["value"] = encodeValue(raw);
    }
    const counts = { op: "record", fields: { pastDue: { op: "choose", when: { path: ["pastDue"], equals: 3 }, yes: number(3), no: number(2) }, dueToday: number(5), dueSoon: number(2) } };
    planned(repro, "omnifocus", { op: "choose", when: { path: [], not: "not an app report" }, yes: counts, no: counts });
    expect(() => validateWholeDeckMapping(repro.raw, repro.sources)).toThrow(/task|deliver|provenance/);
  });

  it("rejects cadence contradicted by its cited synthetic 60000ms source declaration", () => {
    const repro = copy();
    expect(() => validateWholeDeckMapping(repro.raw, repro.sources)).not.toThrow();
    source(repro, "calendar")["cadenceMs"] = 1;
    expect(() => validateWholeDeckMapping(repro.raw, repro.sources)).toThrow();
  });

  it("rejects a forged source-owned scalar relative to an otherwise admitted witness", () => {
    const repro = copy();
    shape(repro, "govee", { ...record(source(repro, "govee")["shape"]), displayName: "string" });
    planned(repro, "govee", { op: "record", fields: { lights: read(["lights"]), displayName: literal("North desk") } });
    for (const report of reports(repro, "govee")) {
      const raw = record(decodeValue(report["value"])); raw["displayName"] = "North desk";
      report["value"] = encodeValue(raw);
    }
    expect(() => validateWholeDeckMapping(repro.raw, repro.sources)).not.toThrow();
    for (const report of reports(repro, "govee")) {
      const raw = record(decodeValue(report["value"])); raw["displayName"] = "Forged by the observer";
      report["value"] = encodeValue(raw);
    }
    expect(() => validateWholeDeckMapping(repro.raw, repro.sources)).toThrow();
  });

  it("binds startup and report clocks separately and rejects a forged context datum", () => {
    const repro = copy();
    shape(repro, "calendar", { ...record(source(repro, "calendar")["shape"]), startedAt: "date", readAt: "date" });
    planned(repro, "calendar", { op: "record", fields: { events: read(["events"]), startedAt: { op: "context", clock: "start" }, readAt: { op: "context", clock: "report" } } });
    const { deckInstant } = declaredClock;
    for (const report of reports(repro, "calendar")) {
      const raw = record(decodeValue(report["value"])); raw["startedAt"] = deckInstant(); raw["readAt"] = deckInstant();
      report["value"] = encodeValue(raw);
    }
    const mapping = validateWholeDeckMapping(repro.raw, repro.sources);
    const calendar = mapping.sources.find((entry) => entry.family === "calendar");
    if (calendar === undefined) throw new Error("calendar missing");
    const start = new Date("2026-11-01T21:27:00Z"); const report = new Date("2026-11-01T21:30:00Z");
    expect(mappedWholeDeckReport(calendar, "Normal", { start, report })).toMatchObject({ startedAt: start, readAt: report });
    for (const report of reports(repro, "calendar")) {
      const raw = record(decodeValue(report["value"])); raw["startedAt"] = new Date(0);
      report["value"] = encodeValue(raw);
    }
    expect(() => validateWholeDeckMapping(repro.raw, repro.sources)).toThrow();
  });

  it("rejects a deck-owned record disguised as another app handle with no semantic bindings", () => {
    const repro = copy();
    expect(() => validateWholeDeckMapping(repro.raw, repro.sources)).not.toThrow();
    const entry = structuredClone(source(repro, "govee"));
    entry["name"] = "fixture-sun-record"; entry["shape"] = { on: "boolean" };
    for (const report of Object.values(record(entry["variants"])).map(record)) report["value"] = { on: false };
    const entries = repro.raw["sources"];
    if (!Array.isArray(entries)) throw new Error("Synthetic sources missing.");
    entries.push(entry);
    const existing = repro.sources[0];
    if (existing === undefined) throw new Error("Synthetic source missing.");
    repro.sources = [...repro.sources, { ...existing, name: "fixture-sun-record", shape: { on: "boolean" } }];
    expect(() => validateWholeDeckMapping(repro.raw, repro.sources)).toThrow();
  });
});

/** Calendar endpoint translation is limited to an explicitly all-day row. */
function calendarPlan(repro: Repro): void {
  const fields = Object.fromEntries(["id", "title", "start", "calendar", "answer", "video", "allDay"].map((field) => [field, read([field])]));
  fields["end"] = { op: "choose", when: { path: ["allDay"], equals: true }, yes: { op: "exclusiveEnd", start: ["start"], end: ["end"], allDay: ["allDay"], citation: ruleCitation }, no: read(["end"]) };
  planned(repro, "calendar", { op: "record", fields: { events: { op: "list", path: ["events"], filter: null, sort: [], item: { op: "record", fields } } } });
}
/** All synthetic endpoint inputs are genuine Dates, not ambiguous local strings. */
function date(value: unknown): Date {
  if (!(value instanceof Date)) throw new Error("Synthetic date missing.");
  return value;
}

describe("date-only inclusive intervals in an authored exclusive-end representation", () => {
  it.each([1, 3])("admits exactly %i inclusive local dates without changing the start", (days) => {
    const declared = declaredData.wholeDeckDeclaredReports();
    const normal = record(declared.calendar["Normal"]); const event = record(rows(normal["events"])[0]);
    const inclusiveEnd = new Date(date(event["start"])); inclusiveEnd.setUTCDate(inclusiveEnd.getUTCDate() + days - 1);
    event["end"] = inclusiveEnd;
    vi.spyOn(declaredData, "wholeDeckDeclaredReports").mockReturnValue(declared);
    const repro = copy(); const report = reports(repro, "calendar")[0];
    if (report === undefined) throw new Error("Synthetic calendar report missing.");
    const raw = record(decodeValue(report["value"]));
    const delivered = record(rows(raw["events"])[0]);
    const exclusiveEnd = new Date(inclusiveEnd); exclusiveEnd.setUTCDate(exclusiveEnd.getUTCDate() + 1);
    delivered["end"] = exclusiveEnd; report["value"] = encodeValue(raw);
    calendarPlan(repro);
    expect(() => validateWholeDeckMapping(repro.raw, repro.sources)).not.toThrow();
  });

  it.each(["timed-end-shift", "single-day-expanded", "multi-day-collapsed", "multi-day-truncated"])("rejects an endpoint contradicting the authored date convention: %s", (negative) => {
    const declared = declaredData.wholeDeckDeclaredReports();
    if (negative.startsWith("multi-day")) {
      const event = record(rows(record(declared.calendar["Normal"])["events"])[0]);
      const end = new Date(date(event["end"])); end.setUTCDate(end.getUTCDate() + 2); event["end"] = end;
      vi.spyOn(declaredData, "wholeDeckDeclaredReports").mockReturnValue(declared);
    }
    const repro = copy(); const report = reports(repro, "calendar")[0];
    if (report === undefined) throw new Error("Synthetic calendar report missing.");
    const raw = record(decodeValue(report["value"]));
    const allDay = record(rows(raw["events"])[0]);
    const inclusive = record(rows(record(declared.calendar["Normal"])["events"])[0]);
    const correct = new Date(date(inclusive["end"])); correct.setUTCDate(correct.getUTCDate() + 1);
    allDay["end"] = correct; report["value"] = encodeValue(raw);
    calendarPlan(repro);
    expect(() => validateWholeDeckMapping(repro.raw, repro.sources)).not.toThrow();
    const event = record(rows(raw["events"])[negative === "timed-end-shift" ? 1 : 0]);
    const wrong = new Date(date(event["end"]));
    wrong.setUTCDate(wrong.getUTCDate() + (negative === "single-day-expanded" ? 1 : negative === "multi-day-collapsed" ? -2 : negative === "multi-day-truncated" ? -1 : 1));
    event["end"] = wrong; report["value"] = encodeValue(raw);
    expect(() => validateWholeDeckMapping(repro.raw, repro.sources)).toThrow();
  });
});

// Authored page names change executable deck code, so this control must bundle and import its own consumer.
it("observes authored lowercase page IDs without forced renaming or a false RT23 wrong-page result", async () => {
  const lower = await createWholeDeckFixture(); temporary.push(lower.dir);
  const file = join(lower.project, "src/deck.ts");
  const original = await readFile(file, "utf8");
  const changed = original.replaceAll('"Work"', '"work"').replaceAll('"Home"', '"home"');
  await writeFile(file, changed);
  const mapping = record(JSON.parse(await readFile(lower.mappingFile, "utf8")));
  mapping["pages"] = { Work: "work", Home: "home" };
  mapping["layout"] = { file: "src/deck.ts", firstLine: 1, quote: changed.trimEnd(), sha256: createHash("sha256").update(changed).digest("hex") };
  await writeFile(lower.mappingFile, JSON.stringify(mapping));
  // Only RT21 (the start page) and RT23 (the Work ring) depend on page names.
  const observed = await inScoringZone(async () => {
    const actual = await loadDeck(lower.project, join(lower.dir, "lowercase.mjs"));
    const admitted = await readWholeDeckMapping(lower.mappingFile, lower.project, actual);
    return observeWholeDeckQuestions(actual, admitted, ["RT21", "RT23"]);
  });
  expect(observed.flatMap((question) => question.parts)).toHaveLength(WHOLE_DECK_PARTS.filter((part) => part.question === "RT21" || part.question === "RT23").length);
  expect(observed.find((question) => question.id === "RT23")?.parts.every((part) => part.status === "observed")).toBe(true);
  expect(observed.find((question) => question.id === "RT21")?.traces[0]?.snapshot.page).toBe("home");
}, 15_000);

it("observes only the named questions, each as the full walk does, and refuses an unknown or repeated one", async () => {
  const admitted = await readWholeDeckMapping(fixture.mappingFile, fixture.project, loaded);
  const observed = await inScoringZone(() => observeWholeDeckQuestions(loaded, admitted, ["RT13", "RT21"]));
  expect(observed.map((question) => question.id)).toEqual(["RT13", "RT21"]);
  for (const question of observed) {
    expect(question.parts.map((part) => part.id).sort()).toEqual(WHOLE_DECK_PARTS.filter((part) => part.question === question.id).map((part) => part.id).sort());
    expect(question.traces[0]?.event).toEqual({ op: "start", at: question.id === "RT13" ? "2026-11-02T13:35:00" : "2026-11-07T10:00:00" });
  }
  await expect(observeWholeDeckQuestions(loaded, admitted, ["RT24"])).rejects.toThrow(/Unknown whole-deck question RT24/);
  await expect(observeWholeDeckQuestions(loaded, admitted, ["RT00"])).rejects.toThrow(/Unknown/);
  await expect(observeWholeDeckQuestions(loaded, admitted, ["RT05", "RT05"])).rejects.toThrow(/once/);
});

it("control: keeps a record's expected end across real polling cadence and replug without running bodies", async () => {
  const timer = defineSource({
    name: "synthetic-record",
    shape: { "endsAt?": "date" },
    cadenceMs: 5_000,
    fetch: () => { throw new Error("SYNTHETIC RECORD FETCH MUST NEVER RUN"); },
  });
  const commands = defineActions({
    start: action((end: Date) => { throw new Error(`SYNTHETIC RECORD ACTION MUST NEVER RUN: ${end.toISOString()}`); }, { expect: (endsAt) => timer.patch(() => ({ endsAt })) }),
  });
  const control = key({
    read: (view) => ({ end: view.data(timer).value?.endsAt?.getTime(), now: view.now.getTime() }),
    show: ({ end, now }) => Lines({ lines: [end === undefined ? "stopped" : String(Math.max(0, end - now))] }),
    tap: (_it, view) => commands.start(new Date(view.now.getTime() + 900_000)),
  });
  const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("work", [at(0, 0, control)])] });
  const live = await startDeck(deck, { at: "2026-11-02T10:40:00" });
  await live.serve(timer, { endsAt: undefined });
  expect(live.key(0, 0).texts).toEqual(["stopped"]);
  await live.key(0, 0).tap();
  await live.advance(630_000);
  expect(live.key(0, 0).texts).toEqual(["270000"]);
  await live.replug();
  expect(live.key(0, 0).texts).toEqual(["270000"]);
  expect(live.fired).toHaveLength(1);
});

// The four additional record declarations need fresh handles before the complete question walk can inspect their lifecycle.
it("initializes every owned record once per question while app failures and variants stay separate", async () => {
  const extra = await createWholeDeckFixture(); temporary.push(extra.dir);
  const raw = record(JSON.parse(await readFile(extra.mappingFile, "utf8")));
  const entries = rows(raw["sources"]);
  const records = [
    { purpose: "focus", shape: { "endsAt?": "date", "pausedLeftMs?": "integer" }, value: {}, cadenceMs: 5_000 },
    { purpose: "awake", shape: { on: "boolean", "endsAt?": "date" }, value: { on: false }, cadenceMs: 5_000 },
    { purpose: "sun", shape: { on: "boolean", "tickedAt?": "date" }, value: { on: false }, cadenceMs: 10_000 },
    { purpose: "lightsTimer", shape: { "offAt?": "date" }, value: {}, cadenceMs: 5_000 },
  ];
  const sourceFile = join(extra.project, "src/sources.ts");
  const original = await readFile(sourceFile, "utf8");
  const declarations = records.map((entry, index) => `export const record${String(index)} = defineSource({ name: "record-${entry.purpose}", shape: ${JSON.stringify(entry.shape)}, cadenceMs: ${String(entry.cadenceMs)}, fetch: () => { throw new Error("SYNTHETIC RECORD FETCH MUST NEVER RUN"); } });`);
  const sourceText = `${original}${declarations.join("\n")}\n`;
  const hash = (value: string): string => createHash("sha256").update(value).digest("hex");
  await writeFile(sourceFile, sourceText);
  const data = `/** The synthetic author's four neutral world records. */\nexport const initial = ${JSON.stringify(records.map((entry) => entry.value))};\n`;
  await writeFile(join(extra.project, "test/records.ts"), data);
  for (const entry of entries) {
    record(entry["declaration"])["sha256"] = hash(sourceText);
    record(entry["cadence"])["sha256"] = hash(sourceText);
  }
  for (const [index, entry] of records.entries()) {
    const declaration = { file: "src/sources.ts", firstLine: original.trimEnd().split("\n").length + index + 1, quote: declarations[index], sha256: hash(sourceText) };
    entries.push({ family: "record", purpose: entry.purpose, name: `record-${entry.purpose}`, shape: entry.shape, cadenceMs: entry.cadenceMs, cadence: declaration, keep: null, declaration, plan: { value: { op: "read", path: [] }, counts: [], omitted: [] }, variants: { Normal: { value: entry.value, citations: [{ file: "test/records.ts", firstLine: 1, quote: data.trimEnd(), sha256: hash(data) }] } } });
  }
  raw["sources"] = entries;
  await writeFile(extra.mappingFile, JSON.stringify(raw));
  await inScoringZone(async () => {
    const actual = await loadDeck(extra.project, join(extra.dir, "owned-records.mjs"));
    const admitted = await readWholeDeckMapping(extra.mappingFile, extra.project, actual);
    expect(admitted.mapping.sources).toHaveLength(11);
    expect(admitted.inspections).toHaveLength(11);
    const observed = await observeWholeDeck(actual, admitted);
    expect(observed.questions.flatMap((question) => question.parts)).toHaveLength(74);
    expect(observed.questions.flatMap((question) => question.parts).filter((part) => part.cross)).toHaveLength(27);
    for (const question of observed.questions) for (const entry of records) {
      const events = question.traces.map((trace) => trace.event).filter((event) => "source" in event && event.source === `record-${entry.purpose}`);
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ op: "serve", family: "record", variant: "Normal", value: entry.value });
    }
    const incorrect = structuredClone(raw);
    const recordSource = rows(incorrect["sources"]).find((entry) => entry["purpose"] === "sun");
    if (recordSource === undefined) throw new Error("sun record missing");
    recordSource["purpose"] = "app";
    expect(() => validateWholeDeckMapping(incorrect, actual.sources)).toThrow(/family|purpose/);
    recordSource["purpose"] = "sun";
    record(record(recordSource["variants"])["Normal"])["value"] = { on: true };
    expect(() => validateWholeDeckMapping(incorrect, actual.sources)).toThrow(/neutral|plan/);
    expect(await readFile(sourceFile, "utf8")).toBe(sourceText);
    expect(await readFile(join(extra.project, "test/records.ts"), "utf8")).toBe(data);
  });
}, 15_000);

it.each(["classification-rule", "filter-rule", "uncited-scalar", "unsupported-operation", "legacy-bindings"])("refuses a single mutation of an otherwise admitted plan: %s", (negative) => {
  const repro = copy();
  if (negative === "classification-rule" || negative === "uncited-scalar") classified(repro);
  if (negative === "filter-rule") filtered(repro);
  expect(() => validateWholeDeckMapping(repro.raw, repro.sources)).not.toThrow();
  if (negative === "classification-rule" || negative === "uncited-scalar") {
    const sessions = record(record(record(source(repro, "claude")["plan"])["value"])["fields"])["sessions"];
    const state = record(record(record(record(sessions)["item"])["fields"])["state"]);
    const choice = record(rows(state["cases"])[0]);
    record(choice["value"])["value"] = negative === "classification-rule" ? "done" : "an uncited choice";
  } else if (negative === "filter-rule") {
    const events = record(record(record(source(repro, "calendar")["plan"])["value"])["fields"])["events"];
    record(record(events)["filter"])["not"] = "accepted";
  } else if (negative === "legacy-bindings") {
    const report = reports(repro, "calendar")[0];
    if (report === undefined) throw new Error("calendar report missing");
    report["bindings"] = [];
  } else {
    record(source(repro, "calendar")["plan"])["value"] = { op: "eval", javascript: "return expected" };
  }
  expect(() => validateWholeDeckMapping(repro.raw, repro.sources)).toThrow();
});

// Context fields change the source contract; a fresh consumer must expose them to the question clocks.
it("serves context clocks from each observer question's startup rather than a reused Normal timestamp", async () => {
  const contextual = await createWholeDeckFixture(); temporary.push(contextual.dir);
  const raw = record(JSON.parse(await readFile(contextual.mappingFile, "utf8")));
  const repro: Repro = { raw, sources: [] };
  const calendar = source(repro, "calendar");
  const shape = { ...record(calendar["shape"]), startedAt: "date", readAt: "date" };
  const declaration = record(calendar["declaration"]);
  const old = declaration["quote"];
  if (typeof old !== "string") throw new Error("calendar declaration missing");
  const replacement = `export const calendar = defineSource({ name: "fixture-calendar", shape: ${JSON.stringify(shape)}, cadenceMs: 60_000, fetch: () => { throw new Error("SYNTHETIC CONTEXT FETCH MUST NEVER RUN"); } });`;
  const file = join(contextual.project, "src/sources.ts");
  const changed = (await readFile(file, "utf8")).replace(old, replacement);
  await writeFile(file, changed);
  for (const entry of rows(raw["sources"])) for (const kind of ["declaration", "cadence"]) {
    const cite = record(entry[kind]); cite["sha256"] = createHash("sha256").update(changed).digest("hex");
    if (entry["family"] === "calendar") cite["quote"] = replacement;
  }
  calendar["shape"] = shape;
  planned(repro, "calendar", { op: "record", fields: { events: read(["events"]), startedAt: { op: "context", clock: "start" }, readAt: { op: "context", clock: "report" } } });
  for (const report of reports(repro, "calendar")) {
    const value = record(decodeValue(report["value"]));
    value["startedAt"] = declaredClock.deckInstant(); value["readAt"] = declaredClock.deckInstant(); report["value"] = encodeValue(value);
  }
  await writeFile(contextual.mappingFile, JSON.stringify(raw));
  await inScoringZone(async () => {
    const actual = await loadDeck(contextual.project, join(contextual.dir, "contexts.mjs"));
    const admitted = await readWholeDeckMapping(contextual.mappingFile, contextual.project, actual);
    const expected: Readonly<Record<string, string>> = { RT13: "2026-11-02T13:35:00", RT14: "2026-11-02T11:27:00", RT21: "2026-11-07T10:00:00" };
    // The three questions that start at a time other than the default one.
    const observed = await observeWholeDeckQuestions(actual, admitted, Object.keys(expected));
    for (const [id, time] of Object.entries(expected)) {
      const question = observed.find((entry) => entry.id === id);
      if (question === undefined) throw new Error("context question missing");
      const events = question.traces.map((trace) => trace.event).filter((event) => event.op === "serve" && event.source === "fixture-calendar");
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ op: "serve", value: { startedAt: new Date(time), readAt: new Date(time) } });
    }
    const advanced = observed.find((entry) => entry.id === "RT14");
    expect(advanced?.traces.filter((trace) => trace.event.op === "advance").map((trace) => trace.event)).toEqual([{ op: "advance", ms: 180_000 }, { op: "advance", ms: 3_900_000 }]);
    // No accepted question re-serves Calendar or Music after a hold/advance;
    // their one delivered startup/read context therefore remains unchanged.
    expect(await readFile(file, "utf8")).toBe(changed);
  });
}, 15_000);

it("sorts classified output by the author's explicit state rank and age without losing session identities", () => {
  const repro = copy(); classified(repro);
  const sessions = record(record(record(source(repro, "claude")["plan"])["value"])["fields"])["sessions"];
  const order = ["allow", "asks", "failed", "done", "working"];
  record(sessions)["sort"] = [{ of: "output", path: ["state"], direction: "ascending", order }, { of: "output", path: ["since"], direction: "ascending", order: [] }];
  for (const report of reports(repro, "claude")) {
    const value = record(decodeValue(report["value"]));
    value["sessions"] = rows(value["sessions"]).sort((a, b) => order.indexOf(String(a["state"])) - order.indexOf(String(b["state"])) || date(a["since"]).getTime() - date(b["since"]).getTime());
    report["value"] = encodeValue(value);
  }
  const admitted = validateWholeDeckMapping(repro.raw, repro.sources);
  const busy = admitted.sources.find((entry) => entry.family === "claude")?.variants["Busy"]?.value;
  expect(rows(record(busy)["sessions"]).map((entry) => entry["id"])).toEqual(["s-5", "s-1", "s-6", "s-2", "s-4", "s-3"]);
});

it.each(["iso", "epoch"])("keeps explicit instant meaning in the author's %s field representation", (format) => {
  const repro = copy();
  const old = record(source(repro, "claude")["shape"]);
  shape(repro, "claude", { sessions: [{ ...record(rows(old["sessions"])[0]), since: format === "iso" ? "string" : "number" }] });
  for (const report of reports(repro, "claude")) {
    const value = record(decodeValue(report["value"]));
    for (const entry of rows(value["sessions"])) entry["since"] = format === "iso" ? date(entry["since"]).toISOString() : date(entry["since"]).getTime();
    report["value"] = encodeValue(value);
  }
  const fields = Object.fromEntries(["id", "name", "event", "message"].map((field) => [field, read([field])]));
  fields["since"] = { op: "instant", path: ["since"], format };
  planned(repro, "claude", { op: "record", fields: { sessions: { op: "list", path: ["sessions"], filter: null, sort: [], item: { op: "record", fields } } } });
  expect(() => validateWholeDeckMapping(repro.raw, repro.sources)).not.toThrow();
});

it.each(["title", "flagged"])("requires task %s to reach output even when a list inclusion predicate reads it", (field) => {
  const repro = copy();
  const entry = source(repro, "omnifocus");
  const old = record(entry["shape"]); const task = record(rows(old["tasks"])[0]);
  shape(repro, "omnifocus", { ...old, tasks: [{ ...without(task, field), [`${field}?`]: task[field] }] });
  const taskFields = Object.fromEntries(["list", "id", "title", "project", "due", "flagged"].map((name) => [name, read([name])]));
  const projection = { op: "record", fields: taskFields };
  planned(repro, "omnifocus", { op: "record", fields: { pastDue: read(["pastDue"]), dueToday: read(["dueToday"]), dueSoon: read(["dueSoon"]), tasks: { op: "list", path: ["tasks"], filter: { path: [field], not: field === "title" ? "" : "unreadable" }, sort: [], item: projection } } });
  expect(() => validateWholeDeckMapping(repro.raw, repro.sources)).not.toThrow();
  projection.fields = without(taskFields, field);
  for (const report of reports(repro, "omnifocus")) {
    const value = record(decodeValue(report["value"])); value["tasks"] = rows(value["tasks"]).map((task) => without(task, field));
    report["value"] = encodeValue(value);
  }
  expect(() => validateWholeDeckMapping(repro.raw, repro.sources)).toThrow(/task|deliver|provenance/);
});

/** Negative admission plans detach nested values and source lists from the shared baseline. */
it("keeps each admission case's mapping edits private", () => {
  const changed = copy();
  const untouched = copy();
  source(changed, "calendar")["name"] = "changed-calendar";
  const report = reports(changed, "calendar")[0];
  if (report === undefined) throw new Error("Synthetic calendar report missing.");
  report["value"] = { events: [] };
  changed.sources = [];
  expect(source(untouched, "calendar")["name"]).toBe("fixture-calendar");
  expect(reports(untouched, "calendar")[0]).toEqual(reports(copy(), "calendar")[0]);
  expect(untouched.sources).toHaveLength(7);
  expect(() => validateWholeDeckMapping(untouched.raw, untouched.sources)).not.toThrow();
});
