/** Admission controls use synthetic source bytes; no fetch, run or study is executed. */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import type { LoadedDeck } from "../fixtures/deck.ts";
import { parseSourceInspection } from "../fixtures/source-inspection.ts";
import { loadDeck } from "../fixtures/load-deck.ts";
import { composedId, entries, expressivenessFixture as createExpressivenessFixture, object, witness } from "./whole-deck-expressiveness-fixture.ts";
import { parseMappedSourceInspection, readWholeDeckMapping, validateWholeDeckMapping } from "./whole-deck-mapping.ts";
import { observeWholeDeckQuestions, WHOLE_DECK_PARTS } from "./whole-deck-observer.ts";
import { parseTranslationPlan, translateReport } from "./whole-deck-translation.ts";
import { decodeValue, encodeValue } from "./wire.ts";
import { deckInstant, inScoringZone } from "./truth.ts";

/** Only the live framework read is replaced; source files and world bodies remain inert. */
vi.mock("node:fs", async (original) => {
  const actual = await original<typeof import("node:fs")>();
  return { ...actual, readFileSync: vi.fn(actual.readFileSync) };
});
afterEach(() => { vi.mocked(readFileSync).mockReset(); });

/** Isolated plans have specified outputs independent of fixture runtime pictures. */
const CLOCK = { start: new Date(0), report: new Date(0) };
const CITE = witness("src/compose.ts", 'const report = `${raw.id}@${start.toISOString()}`;');

/** Each authored source contract needs its own inert public handles. */
type ConsumerForm = Parameters<typeof createExpressivenessFixture>[0];
/** Only module handles are shared; admission mounts a new recording runtime for each inspection. */
const consumers = new Map<ConsumerForm, LoadedDeck>();
/** Consumers and case-owned files remain available until all admissions finish. */
const consumerDirectories: string[] = [];
/** Each contract owns a fixture and native import budget, independent of the other contracts' cumulative cost. */
for (const form of ["default", "composition", "kept", "combined"] as const) {
  beforeAll(async () => {
    const fixture = await createExpressivenessFixture(form);
    consumerDirectories.push(fixture.dir);
    consumers.set(form, await loadDeck(fixture.project, join(fixture.dir, "baseline.mjs")));
  }, 15_000);
}
afterAll(async () => { await Promise.all(consumerDirectories.map((dir) => rm(dir, { recursive: true, force: true }))); });

/** Every case owns its mutable files and mapping; its unedited contract reuses only public handles. */
async function expressivenessFixture(form: ConsumerForm) {
  const fixture = await createExpressivenessFixture(form);
  consumerDirectories.push(fixture.dir);
  const loaded = consumers.get(form);
  if (loaded === undefined) throw new Error("Synthetic consumer contract missing.");
  return { ...fixture, loaded };
}

/** A single changed mapping is persisted outside the consumer for byte-level admission. */
async function admit(fixture: Awaited<ReturnType<typeof expressivenessFixture>> & { readonly text?: string }, raw = fixture.raw) {
  await writeFile(fixture.mappingFile, JSON.stringify(raw));
  // Named-shape positive controls execute their edited declarations; admission-only negatives keep valid handles.
  const loaded = fixture.text === undefined ? fixture.loaded : await loadDeck(fixture.project, join(fixture.dir, "expressiveness.mjs"));
  return { loaded, admitted: await readWholeDeckMapping(fixture.mappingFile, fixture.project, loaded) };
}

/** A malformed getter supplies a checked record first, then the runtime's captured initial value.
 * This exercises real source handles, startDeck settling and key show timing without a testing-runtime stub.
 */
async function settledKeptFixture(value: unknown) {
  const fixture = await expressivenessFixture("kept");
  const testingFile = join(fixture.project, "node_modules/@liquideck/testing/dist/index.js");
  await writeFile(join(fixture.project, "node_modules/@liquideck/testing/dist/native-testing.js"), await readFile(testingFile, "utf8"));
  // Wait for an actual native public read before returning, so the probe's
  // real show has already received the malformed data at its first snapshot.
  await writeFile(testingFile, `export * from "./native-testing.js";\nimport { startDeck as nativeStart } from "./native-testing.js";\nexport const settling = { source: undefined };\nexport async function startDeck(deck, options) { const live = await nativeStart(deck, options); if (settling.source !== undefined) await live.read(settling.source); return live; }\n`);
  // The altered testing module belongs to this malformed runtime probe, so its initial admission must be fresh too.
  const { admitted } = await admit({ ...fixture, loaded: await loadDeck(fixture.project, join(fixture.dir, "settling-admission.mjs")) });
  const memory = entries(fixture.raw).find((entry) => entry["name"] === "memory");
  if (memory === undefined) throw new Error("Synthetic kept declaration missing.");
  const old = String(object(memory["declaration"])["quote"]);
  const quote = `let initialReads = 0;\nexport const memory = defineKeptSource({ name: "memory", shape: { count: "integer", label: "string" }, get initial() { return initialReads++ === 0 ? { count: 0, label: "ready" } : ${JSON.stringify(value)}; } });`;
  const sources = join(fixture.project, "src/sources.ts");
  await writeFile(sources, (await readFile(sources, "utf8")).replace(old, quote));
  const deck = join(fixture.project, "src/deck.ts");
  await writeFile(deck, (await readFile(deck, "utf8")).replace("String(it.memory.value?.count)", "String(JSON.stringify(it.memory.value))"));
  const loaded = await loadDeck(fixture.project, join(fixture.dir, "settled-kept.mjs"));
  const source = loaded.sources.find((entry) => entry.name === "memory");
  if (source === undefined) throw new Error("Synthetic kept source missing.");
  const testing: unknown = await import(pathToFileURL(testingFile).href);
  if (typeof testing !== "object" || testing === null) throw new Error("Synthetic testing module missing.");
  const settling: unknown = Reflect.get(testing, "settling");
  object(settling)["source"] = source;
  return { ...fixture, loaded, admitted };
}

describe("framework default cadence admission", () => {
  it("admits an omitted cadence with an exact framework constant witness", async () => {
    const fixture = await expressivenessFixture("default");
    const { admitted } = await admit(fixture);
    expect(admitted.mapping.sources.find((entry) => entry.family === "settings")?.cadenceMs).toBe(30_000);
  });
  it.each(["truncated-quote", "commented-copy", "dead-code-copy", "parse-diagnostic"])("rejects a whole-file omission forgery: %s", async (negative) => {
    const fixture = await expressivenessFixture("default");
    const { loaded } = await admit(fixture);
    const raw = structuredClone(fixture.raw);
    const settings = entries(raw).find((entry) => entry["family"] === "settings");
    if (settings === undefined) throw new Error("Synthetic source missing.");
    const cite = object(settings["declaration"]);
    const old = String(cite["quote"]);
    const file = join(fixture.project, "src/sources.ts");
    let text = await readFile(file, "utf8");
    if (negative === "truncated-quote") {
      const prefix = `export const settings = defineSource({\n  name: "fixture-settings", shape: ${JSON.stringify(settings["shape"])},\n  fetch: () => { throw new Error("SYNTHETIC FETCH MUST NEVER RUN"); },`;
      text = text.replace(old, `${prefix}\n  cadenceMs: 60_000,\n});`);
      cite["quote"] = prefix;
    } else if (negative === "commented-copy" || negative === "dead-code-copy") {
      text = text.replace(old, old.replace("fetch:", "cadenceMs: 60_000, fetch:"));
      const prefix = `${text}${negative === "commented-copy" ? "/*" : "if (false) {"}\n`;
      const quote = negative === "commented-copy" ? old : old.replace("export const settings", "const unused");
      cite["firstLine"] = prefix.split("\n").length;
      cite["quote"] = quote;
      text = `${prefix}${quote}\n${negative === "commented-copy" ? "*/" : "}"}\n`;
    } else text += "const malformed = ;\n";
    const hash = createHash("sha256").update(text).digest("hex");
    for (const entry of entries(raw)) {
      object(entry["declaration"])["sha256"] = hash;
      if (entry["cadence"] !== null && object(entry["cadence"])["file"] === "src/sources.ts") object(entry["cadence"])["sha256"] = hash;
    }
    await writeFile(file, text);
    await writeFile(fixture.mappingFile, JSON.stringify(raw));
    // Already loaded handles isolate admission parsing from the bundler's own syntax checks.
    await expect(readWholeDeckMapping(fixture.mappingFile, fixture.project, loaded)).rejects.toThrow(negative === "parse-diagnostic" ? /parse diagnostics/i : negative === "truncated-quote" ? /explicit authored cadence/i : /unique.*direct.*source|direct.*source.*cited line/i);
  });
  it.each(["local-function", "foreign-import", "local-shadow", "reassigned-import", "destructured-import", "updated-import", "loop-import"])("rejects a source factory binding forgery: %s", async (negative) => {
    const fixture = await expressivenessFixture("default");
    const { loaded } = await admit(fixture);
    const raw = structuredClone(fixture.raw);
    const file = join(fixture.project, "src/sources.ts");
    let text = await readFile(file, "utf8");
    if (negative === "local-function") {
      text = text.replace("import { defineSource }", "import { defineSource as nativeSource }");
      text += "function defineSource(spec) { return nativeSource({ ...spec, cadenceMs: 60_000 }); }\n";
    } else if (negative === "foreign-import") text = text.replace('from "@liquideck/core"', 'from "./foreign.js"');
    else if (negative === "local-shadow") text += "function defineSource(spec) { return spec; }\n";
    else {
      text = text.replace("import { defineSource }", "import { defineSource, defineSource as nativeSource }");
      text += negative === "reassigned-import" ? "defineSource = (spec) => nativeSource({ ...spec, cadenceMs: 60_000 });\n" : negative === "destructured-import" ? "({ defineSource } = { defineSource: nativeSource });\n" : negative === "updated-import" ? "defineSource++;\n" : "for (defineSource of []) {}\n";
    }
    const hash = createHash("sha256").update(text).digest("hex");
    for (const entry of entries(raw)) {
      object(entry["declaration"])["sha256"] = hash;
      if (entry["cadence"] !== null && object(entry["cadence"])["file"] === "src/sources.ts") object(entry["cadence"])["sha256"] = hash;
    }
    await writeFile(file, text);
    await writeFile(fixture.mappingFile, JSON.stringify(raw));
    await expect(readWholeDeckMapping(fixture.mappingFile, fixture.project, loaded)).rejects.toThrow(negative.endsWith("import") && negative !== "foreign-import" ? /factory import.*rebound/i : /bound.*defineSource.*@liquideck\/core/i);
  });
  it("keeps an unrelated nested factory-name binding separate from the imported callee", async () => {
    const fixture = await expressivenessFixture("default");
    const { loaded } = await admit(fixture);
    const file = join(fixture.project, "src/sources.ts");
    const text = `${await readFile(file, "utf8")}const unused = (defineSource) => { defineSource = null; return defineSource; };\n`;
    const hash = createHash("sha256").update(text).digest("hex");
    const raw = structuredClone(fixture.raw);
    for (const entry of entries(raw)) {
      object(entry["declaration"])["sha256"] = hash;
      if (entry["cadence"] !== null && object(entry["cadence"])["file"] === "src/sources.ts") object(entry["cadence"])["sha256"] = hash;
    }
    await writeFile(file, text);
    await writeFile(fixture.mappingFile, JSON.stringify(raw));
    await expect(readWholeDeckMapping(fixture.mappingFile, fixture.project, loaded)).resolves.toBeDefined();
  });
  it("retains whole-file omission evidence and the exact framework witness", async () => {
    const fixture = await expressivenessFixture("default");
    const { admitted } = await admit(fixture);
    const settings = entries(fixture.raw).find((entry) => entry["family"] === "settings");
    if (settings === undefined) throw new Error("Synthetic source missing.");
    expect(admitted.inspections.find((entry) => entry.name === "fixture-settings")?.defaultCadence).toEqual({ framework: settings["cadence"], sourceText: await readFile(join(fixture.project, "src/sources.ts"), "utf8") });
  });
  it("revalidates a retained admission after the live source-client.ts bytes change", async () => {
    const fixture = await expressivenessFixture("default");
    const { loaded, admitted } = await admit(fixture);
    const packet = object(decodeValue(JSON.parse(JSON.stringify(encodeValue({ bytes: admitted.bytes, inspections: admitted.inspections })))));
    const bytes = packet["bytes"]; const rawInspections = packet["inspections"];
    if (typeof bytes !== "string" || !Array.isArray(rawInspections)) throw new Error("Retained synthetic packet missing.");
    const inspections = rawInspections.map((entry: unknown) => parseMappedSourceInspection(entry));
    const expected = validateWholeDeckMapping(JSON.parse(bytes), loaded.sources, inspections);
    vi.mocked(readFileSync).mockClear();
    vi.mocked(readFileSync).mockReturnValue("changed source-client.ts bytes after admission");
    expect(validateWholeDeckMapping(JSON.parse(bytes), loaded.sources, inspections)).toEqual(expected);
    expect(readFileSync).not.toHaveBeenCalled();
  });
  it.each(["missing-proof", "changed-source-proof", "changed-framework-witness"])("rejects a retained provenance mutation: %s", async (negative) => {
    const fixture = await expressivenessFixture("default");
    const { loaded, admitted } = await admit(fixture);
    const inspections = structuredClone(admitted.inspections);
    const changed = object(inspections.find((entry) => entry.name === "fixture-settings"));
    if (negative === "missing-proof") delete changed["defaultCadence"];
    else if (negative === "changed-source-proof") object(changed["defaultCadence"])["sourceText"] = "changed retained source bytes";
    else object(object(changed["defaultCadence"])["framework"])["sha256"] = "0".repeat(64);
    expect(() => validateWholeDeckMapping(JSON.parse(admitted.bytes), loaded.sources, inspections)).toThrow(negative === "missing-proof" ? /requires retained scoring-time provenance/ : negative === "changed-source-proof" ? /citation differs/ : /differs from its retained witness/);
  });
  it("rejects default-cadence evidence attached to an explicitly cadenced source", async () => {
    const fixture = await expressivenessFixture("default");
    const { loaded, admitted } = await admit(fixture);
    const inspections = structuredClone(admitted.inspections);
    const defaults = inspections.find((entry) => entry.name === "fixture-settings")?.defaultCadence;
    const explicit = object(inspections.find((entry) => entry.name === "fixture-omnifocus"));
    if (defaults === undefined) throw new Error("Synthetic default evidence missing.");
    explicit["defaultCadence"] = defaults;
    expect(() => validateWholeDeckMapping(fixture.raw, loaded.sources, inspections)).toThrow("Only framework-default sources may retain default-cadence evidence.");
  });
  it.each(["explicit-override", "explicit-default", "hidden-spread", "wrong-value", "forged-quote", "wrong-hash", "wrong-line"])("rejects %s", async (negative) => {
    const fixture = await expressivenessFixture("default");
    await admit(fixture);
    const raw = structuredClone(fixture.raw);
    const settings = entries(raw).find((entry) => entry["family"] === "settings");
    if (settings === undefined) throw new Error("Synthetic source missing.");
    if (negative === "wrong-value") settings["cadenceMs"] = 99_000;
    if (negative === "forged-quote") object(settings["cadence"])["quote"] = "export const DEFAULT_CADENCE_MS = 99_000;";
    if (negative === "wrong-hash") object(settings["cadence"])["sha256"] = "0".repeat(64);
    if (negative === "wrong-line") object(settings["cadence"])["firstLine"] = 1;
    if (negative === "explicit-override" || negative === "explicit-default" || negative === "hidden-spread") {
      const file = join(fixture.project, "src/sources.ts");
      const quote = String(object(settings["declaration"])["quote"]);
      const property = negative === "explicit-default" ? "cadenceMs: 30_000, " : negative === "hidden-spread" ? "...{ cadenceMs: 60_000 }, " : "cadenceMs: 60_000, ";
      const changedQuote = quote.replace("fetch:", `${property}fetch:`);
      const text = (await readFile(file, "utf8")).replace(quote, changedQuote);
      await writeFile(file, text);
      const hash = createHash("sha256").update(text).digest("hex");
      for (const entry of entries(raw)) {
        object(entry["declaration"])["sha256"] = hash;
        if (entry === settings) object(entry["declaration"])["quote"] = changedQuote;
        if (entry["cadence"] !== null && object(entry["cadence"])["file"] === "src/sources.ts") object(entry["cadence"])["sha256"] = hash;
      }
    }
    await expect(admit(fixture, raw)).rejects.toThrow(/cadence|citation|default|specification/i);
  });
});

describe("closed string composition admission", () => {
  it("joins only witnessed text, read fields and converted instants", async () => {
    const value = composedId(CITE);
    const plan = parseTranslationPlan({ value, omitted: [], counts: [] }, "calendar");
    expect(translateReport(plan, { id: "synthetic", start: new Date(0) }, CLOCK).value).toBe("synthetic@1970-01-01T00:00:00.000Z");
    const fixture = await expressivenessFixture("composition");
    const { admitted } = await admit(fixture);
    expect(admitted.mapping.sources.find((entry) => entry.family === "calendar")).toBeDefined();
  });
  it.each([new Date(0), {}, [], undefined])("refuses an unconverted or nonscalar field at translation %#", (id) => {
    const value = composedId(CITE);
    const plan = parseTranslationPlan({ value, omitted: [], counts: [] }, "calendar");
    expect(() => translateReport(plan, { id, start: new Date(0) }, CLOCK)).toThrow(/scalar|converted/);
  });
  it.each(["unread-field", "unconverted-instant", "expression", "forged-text", "forged-scalar-literal", "text-only-compose", "unused-binding"])("rejects %s before translation", (negative) => {
    let value = composedId(CITE);
    // Establish the positive control before planting one unsupported meaning.
    expect(() => parseTranslationPlan({ value, omitted: [], counts: [] }, "calendar")).not.toThrow();
    if (negative === "unread-field") value["parts"] = [{ field: "missing" }];
    if (negative === "unconverted-instant") object(value["bindings"])["start"] = { op: "read", path: ["start"] };
    if (negative === "expression") object(value["bindings"])["id"] = { op: "eval", code: "raw.id" };
    if (negative === "forged-text") value["parts"] = [{ text: "forged", citation: CITE }];
    if (negative === "forged-scalar-literal") value = { op: "literal", value: "synthetic@1970-01-01T00:00:00.000Z", citation: CITE };
    if (negative === "text-only-compose") value = { op: "compose", bindings: {}, parts: [{ text: "@", citation: CITE }] };
    if (negative === "unused-binding") object(value["bindings"])["unused"] = { op: "read", path: ["other"] };
    const reason = negative === "unread-field" || negative === "unconverted-instant" ? /unread field or unconverted instant/ : negative === "expression" ? /bindings must read fields or convert instants/ : negative === "forged-text" ? /text lacks an authored segment witness/ : negative === "forged-scalar-literal" ? /Scalar witness differs/ : negative === "text-only-compose" ? /needs a dynamic.*whole literal/ : /unused.*binding/;
    expect(() => parseTranslationPlan({ value, omitted: [], counts: [] }, "calendar")).toThrow(reason);
  });
});

describe("public source inspection preserves existing evidence", () => {
  it("retains exactly the polled unanswered fetch and the feed's ordered saturation payload", async () => {
    const fixture = await expressivenessFixture("combined");
    const loaded = await loadDeck(fixture.project, join(fixture.dir, "inspection.mjs"));
    const settings = loaded.sources.find((source) => source.name === "fixture-settings");
    const feed = loaded.sources.find((source) => source.name === "signal");
    const mapped = entries(fixture.raw).find((entry) => entry["name"] === "signal");
    if (settings === undefined || feed === undefined || mapped === undefined || loaded.inspectSource === undefined) throw new Error("Synthetic inspection missing.");
    const sequence = decodeValue(object(object(mapped["variants"])["Normal"])["value"]);
    if (!Array.isArray(sequence)) throw new Error("Synthetic feed event missing.");
    const event = object(sequence[0]);
    const common = { purpose: "whole-deck-source-admission", at: "2026-11-02T10:40", clock: deckInstant() };
    await inScoringZone(async () => {
      expect(await loaded.inspectSource?.(settings, null, null)).toEqual({ ...common, kind: "polled", retained: null, delivered: 0, before: undefined, after: undefined });
      expect(await loaded.inspectSource?.(feed, 2, event)).toEqual({ ...common, kind: "feed", retained: 2, delivered: 3, before: [], after: [{ ...event, at: deckInstant(), seq: 2 }, { ...event, at: deckInstant(), seq: 3 }] });
    });
  });
  // Each malformed getter has private read counters and a modified testing module; both its valid admission and malformed runtime must load fresh.
  it.each([{ value: [] }, { value: [1] }])("fails closed for a real settled kept array $value without claiming a source-kind signal", async ({ value }) => {
    await inScoringZone(async () => {
      const fixture = await settledKeptFixture(value);
      const { loaded, admitted } = fixture;
      const source = loaded.sources.find((entry) => entry.name === "memory");
      if (source === undefined || loaded.inspectSource === undefined) throw new Error("Synthetic kept source missing.");
      const live = await loaded.startDeck(loaded.deck, { at: "2026-11-02T10:40" });
      expect(live.key(0, 0).texts).toEqual([JSON.stringify(value)]);
      if (value.length === 0) {
        const reading = await loaded.inspectSource(source, null, null);
        expect(reading).toMatchObject({ kind: "feed", retained: 0, delivered: 0, before: [], after: [] });
        const inspections = admitted.inspections.map((entry) => entry.name === "memory" ? { ...entry, reading } : entry);
        expect(() => validateWholeDeckMapping(fixture.raw, loaded.sources, inspections)).toThrow(/Kept source kind\/initial data differs/);
      } else await expect(loaded.inspectSource(source, null, null)).rejects.toThrow("Unexpected initial public source Reading");
    });
  }, 15_000);
  // Each malformed getter has private read counters and a modified testing module; both its valid admission and malformed runtime must load fresh.
  it.each([{ value: 7, shape: "number" }, { value: "ready", shape: "string" }, { value: null, shape: "null" }])("names a settled kept source with unsupported $shape initial data", async ({ value, shape }) => {
    await inScoringZone(async () => {
      const { loaded } = await settledKeptFixture(value);
      const source = loaded.sources.find((entry) => entry.name === "memory");
      if (source === undefined || loaded.inspectSource === undefined) throw new Error("Synthetic kept source missing.");
      const live = await loaded.startDeck(loaded.deck, { at: "2026-11-02T10:40" });
      expect(live.key(0, 0).texts).toEqual([JSON.stringify(value)]);
      await expect(loaded.inspectSource(source, null, null)).rejects.toThrow(`Source "memory" has unsupported initial shape (${shape})`);
    });
  }, 15_000);
  it.each([null, 1, 3])("rejects a feed mapped with wrong retention %s at the kind/retention check", async (keep) => {
    const fixture = await expressivenessFixture("combined");
    await admit(fixture);
    const raw = structuredClone(fixture.raw);
    const feed = entries(raw).find((entry) => entry["name"] === "signal");
    if (feed === undefined) throw new Error("Synthetic feed missing.");
    // The real feed keeps two events. Each mutation preserves valid report
    // shape/translation so rejection must come from its public kind/retention.
    feed["keep"] = keep;
    if (keep === null) {
      const polled = entries(raw).find((entry) => entry["family"] === "omnifocus");
      if (polled === undefined) throw new Error("Synthetic polling witness missing.");
      feed["cadenceMs"] = polled["cadenceMs"]; feed["cadence"] = polled["cadence"];
      feed["plan"] = { value: { op: "read", path: [] }, omitted: [], counts: [] };
      for (const report of Object.values(object(feed["variants"])).map(object)) {
        if (!Array.isArray(report["value"])) throw new Error("Synthetic feed sequence missing.");
        report["value"] = report["value"][0];
      }
    }
    await expect(admit(fixture, raw)).rejects.toThrow(/kind\/retention differs/);
  });
  it("admits only stable kept initial evidence without deliveries or retention", () => {
    const valid = { purpose: "whole-deck-source-admission", at: "2026-11-02T10:40", clock: deckInstant(), kind: "kept", retained: null, delivered: 0, before: { count: 0 }, after: { count: 0 } };
    expect(parseSourceInspection(valid)).toEqual(valid);
    for (const mutation of [{ before: undefined }, { after: { count: 1 } }, { delivered: 1 }, { retained: 1 }, { extra: true }]) {
      expect(() => parseSourceInspection({ ...valid, ...mutation })).toThrow("extra" in mutation ? /malformed public source-inspection evidence/i : "before" in mutation ? /unsupported initial shape/i : /stable initial data, without deliveries/);
    }
  });
});

/** Re-cite changed synthetic bytes while retaining loaded handles for deliberately invalid syntax. */
async function namedKeptFixture(binding = 'const record = { count: "integer", label: "string" };', tail = "", shape = "record") {
  const fixture = await expressivenessFixture("kept");
  const { loaded } = await admit(fixture);
  const kept = entries(fixture.raw).find((entry) => entry["name"] === "memory");
  if (kept === undefined) throw new Error("Synthetic kept source missing.");
  const old = String(object(kept["declaration"])["quote"]);
  const quote = old.replace('{ count: "integer", label: "string" }', shape);
  const file = join(fixture.project, "src/sources.ts");
  const text = (await readFile(file, "utf8")).replace(old, `${binding}\n${quote}\n${tail}`);
  const firstLine = text.slice(0, text.indexOf(quote)).split("\n").length;
  const hash = createHash("sha256").update(text).digest("hex");
  // Every citation into this file shares its whole-file hash, including report witnesses.
  const recite = (value: unknown): void => {
    if (Array.isArray(value)) value.forEach(recite);
    else if (typeof value === "object" && value !== null) {
      const record = object(value);
      if (record["file"] === "src/sources.ts") {
        record["sha256"] = hash;
        if (record["quote"] === old) { record["quote"] = quote; record["firstLine"] = firstLine; }
      } else Object.values(record).forEach(recite);
    }
  };
  recite(fixture.raw);
  await writeFile(file, text);
  await writeFile(fixture.mappingFile, JSON.stringify(fixture.raw));
  return { ...fixture, loaded, text };
}

describe("same-file kept shape constants", () => {
  it.each(["", " as const"])("admits one top-level literal const%s using real source handles", async (assertion) => {
    const fixture = await namedKeptFixture(`const record = { count: "integer", label: "string" }${assertion};`);
    const { loaded, admitted } = await admit(fixture);
    expect(admitted.mapping.sources.find((entry) => entry.name === "memory")?.initial).toEqual({ count: 0, label: "ready" });
    expect(validateWholeDeckMapping(JSON.parse(admitted.bytes), loaded.sources, admitted.inspections)).toEqual(admitted.mapping);
  });
  it.each([
    { name: "let", binding: 'let record = { count: "integer", label: "string" };', tail: "", message: "Kept shape name must identify a same-file top-level const declaration." },
    { name: "var", binding: 'var record = { count: "integer", label: "string" };', tail: "", message: "Kept shape name must identify a same-file top-level const declaration." },
    { name: "assignment", tail: 'record = { count: "integer", label: "string" };', message: "Kept shape constant cannot be reassigned." },
    { name: "destructuring assignment", tail: '({ record } = {});', message: "Kept shape constant cannot be reassigned." },
    { name: "array assignment", tail: '[record] = [];', message: "Kept shape constant cannot be reassigned." },
    { name: "update", tail: 'record++;', message: "Kept shape constant cannot be reassigned." },
    { name: "loop write", tail: 'for (record of []) {}', message: "Kept shape constant cannot be reassigned." },
    { name: "shadow in source scope", binding: 'const record = { count: "integer", label: "string" };\nfunction local() { const record = { count: "integer", label: "string" };', tail: '}', message: "Kept shape name cannot be shadowed anywhere in its file." },
    { name: "parameter shadow", tail: 'function unused(record) { return record; }', message: "Kept shape name cannot be shadowed anywhere in its file." },
    { name: "catch shadow", tail: 'try {} catch (record) {}', message: "Kept shape name cannot be shadowed anywhere in its file." },
    { name: "class shadow", tail: 'function unused() { class record {} }', message: "Kept shape name cannot be shadowed anywhere in its file." },
    { name: "import", binding: 'import { record } from "./shape.js";', tail: "", message: "Kept shape name cannot be imported." },
    { name: "call", binding: 'const record = makeShape();', tail: "", message: "Kept shape constant requires literal syntax, optionally wrapped once in as const." },
    { name: "spread", binding: 'const record = { ...other };', tail: "", message: "Kept shape constant requires literal syntax, optionally wrapped once in as const." },
    { name: "computed key", binding: 'const record = { ["count"]: "integer", label: "string" };', tail: "", message: "Kept shape constant requires literal syntax, optionally wrapped once in as const." },
    { name: "identifier initializer", binding: 'const record = other;', tail: "", message: "Kept shape constant requires literal syntax, optionally wrapped once in as const." },
    { name: "double assertion", binding: 'const record = { count: "integer", label: "string" } as const as const;', tail: "", message: "Kept shape constant requires literal syntax, optionally wrapped once in as const." },
    { name: "type assertion", binding: 'const record = { count: "integer", label: "string" } as Shape;', tail: "", message: "Kept shape constant requires literal syntax, optionally wrapped once in as const." },
    { name: "duplicate declaration", tail: 'const record = { count: "integer", label: "string" };', message: "Kept shape name needs one unique top-level declaration." },
    { name: "nested declaration", binding: 'function unused() { const record = { count: "integer", label: "string" }; }', tail: "", message: "Kept shape name must identify a same-file top-level const declaration." },
    { name: "destructured declaration", binding: 'const { record } = { record: { count: "integer", label: "string" } };', tail: "", message: "Kept shape name requires a plain const declaration, without destructuring." },
    { name: "parse diagnostic", tail: 'const malformed = ;', message: "Kept shape source file has parse diagnostics." },
  ])("rejects $name with its admission reason", async ({ binding, tail, message }) => {
    const fixture = await namedKeptFixture(binding, tail);
    await expect(readWholeDeckMapping(fixture.mappingFile, fixture.project, fixture.loaded)).rejects.toThrow(message);
  });
  it("retains exact source text and revalidates it without live source reads", async () => {
    const fixture = await namedKeptFixture();
    const { admitted } = await admit(fixture);
    const packet = object(decodeValue(JSON.parse(JSON.stringify(encodeValue({ bytes: admitted.bytes, inspections: admitted.inspections })))));
    if (typeof packet["bytes"] !== "string" || !Array.isArray(packet["inspections"])) throw new Error("Synthetic admission packet missing.");
    const inspections = packet["inspections"].map((entry: unknown) => parseMappedSourceInspection(entry));
    expect(object(inspections.find((entry) => entry.name === "memory"))["keptShape"]).toEqual({ sourceText: fixture.text });
    await writeFile(join(fixture.project, "src/sources.ts"), "changed after admission");
    vi.mocked(readFileSync).mockClear();
    expect(validateWholeDeckMapping(JSON.parse(packet["bytes"]), fixture.loaded.sources, inspections)).toEqual(admitted.mapping);
    expect(readFileSync).not.toHaveBeenCalled();
  });
  it.each(["missing", "changed", "extra-field", "wrong-source"])("rejects %s retained shape provenance", async (negative) => {
    const fixture = await namedKeptFixture();
    const { admitted } = await admit(fixture);
    const inspections = structuredClone(admitted.inspections);
    const memory = object(inspections.find((entry) => entry.name === "memory"));
    if (negative === "missing") delete memory["keptShape"];
    else if (negative === "changed") object(memory["keptShape"])["sourceText"] = "changed retained bytes";
    else if (negative === "extra-field") object(memory["keptShape"])["extra"] = true;
    else {
      const other = object(inspections.find((entry) => entry.name === "fixture-settings"));
      other["keptShape"] = memory["keptShape"];
    }
    expect(() => validateWholeDeckMapping(JSON.parse(admitted.bytes), fixture.loaded.sources, inspections)).toThrow(negative === "missing" ? "Named kept shape requires retained scoring-time provenance." : negative === "changed" ? /citation differs/ : negative === "extra-field" ? "retained kept shape: malformed mapping fields." : "Only kept sources with named shapes may retain kept-shape evidence.");
  });
  it("does not extend named-shape resolution to initial data", async () => {
    const fixture = await namedKeptFixture('const record = { count: "integer", label: "string" };\nconst seed = { count: 0, label: "ready" };');
    const file = join(fixture.project, "src/sources.ts");
    const before = await readFile(file, "utf8");
    const text = before.replace('initial: { count: 0, label: "ready" }', 'initial: seed');
    const hash = createHash("sha256").update(text).digest("hex");
    for (const entry of entries(fixture.raw)) {
      const cite = object(entry["declaration"]); cite["sha256"] = hash;
      cite["quote"] = String(cite["quote"]).replace('initial: { count: 0, label: "ready" }', 'initial: seed');
      if (entry["cadence"] !== null) object(entry["cadence"])["sha256"] = hash;
    }
    await writeFile(file, text);
    await writeFile(fixture.mappingFile, JSON.stringify(fixture.raw));
    await expect(readWholeDeckMapping(fixture.mappingFile, fixture.project, fixture.loaded)).rejects.toThrow("Kept initial data must be explicit inert literal syntax.");
  });
});

describe("deck-owned kept source admission", () => {
  it("starts at the declaration once and keeps only the deck's press writes across refreshes", async () => {
    const fixture = await expressivenessFixture("kept");
    await inScoringZone(async () => {
      const { admitted, loaded } = await admit(fixture);
      expect(admitted.inspections.find((entry) => entry.name === "memory")?.reading).toMatchObject({ kind: "kept", before: { count: 0, label: "ready" }, after: { count: 0, label: "ready" }, delivered: 0 });
      const [question] = await observeWholeDeckQuestions(loaded, admitted, ["RT03"]);
      if (question === undefined) throw new Error("Synthetic question missing.");
      expect(question.traces.filter(({ event }) => "source" in event && event.source === "memory")).toEqual([]);
      expect(question.traces.at(-1)?.snapshot.keys[0]?.texts).toEqual(["1"]);
      const live = await loaded.startDeck(loaded.deck, { at: "2026-11-02T10:40" });
      expect(live.key(0, 0).texts).toEqual(["0"]);
      await live.key(0, 0).tap();
      await live.replug();
      await live.advance?.(90_000);
      expect(live.key(0, 0).texts).toEqual(["1"]);
      expect(live.fired).toHaveLength(1);
    });
  });
  it.each(["app-purpose", "app-variant", "failure", "different-initial", "unwritten-reading", "polling-cadence", "wrong-kind"])("rejects %s", async (negative) => {
    const fixture = await expressivenessFixture("kept");
    const { loaded, admitted } = await admit(fixture);
    const raw = structuredClone(fixture.raw);
    const kept = entries(raw).find((entry) => entry["name"] === "memory");
    if (kept === undefined) throw new Error("Synthetic kept source missing.");
    if (negative === "app-purpose") kept["purpose"] = "app";
    if (negative === "app-variant") object(kept["variants"])["Recovers"] = object(kept["variants"])["Normal"];
    if (negative === "failure") object(kept["variants"])["Failure"] = { message: "cannot save" };
    if (negative === "different-initial") object(object(kept["variants"])["Normal"])["value"] = { count: 1, label: "ready" };
    if (negative === "unwritten-reading") object(kept["variants"])["After press"] = { value: { count: 9, label: "forged" }, citations: [kept["declaration"]] };
    if (negative === "polling-cadence") { kept["cadenceMs"] = 30_000; kept["cadence"] = kept["declaration"]; }
    if (negative === "wrong-kind") {
      delete kept["kind"]; kept["purpose"] = "focus";
      const polled = entries(raw).find((entry) => entry["purpose"] === "app");
      if (polled === undefined) throw new Error("Synthetic polling witness missing.");
      kept["cadenceMs"] = polled["cadenceMs"]; kept["cadence"] = polled["cadence"];
    }
    const reason = negative === "app-purpose" || negative === "polling-cadence" ? /Kept sources cannot have app purposes, retention or polling cadence/ : negative === "different-initial" ? /Mapped report differs from its authored translation plan/ : negative === "wrong-kind" ? /Mapping source kind\/retention differs/ : /Mapping must preserve the fixed family variants/;
    expect(() => validateWholeDeckMapping(raw, loaded.sources, admitted.inspections)).toThrow(reason);
  });
  it("rejects a polled source disguised as kept and tampered public initial data", async () => {
    const fixture = await expressivenessFixture("kept");
    const { loaded, admitted } = await admit(fixture);
    for (const reading of [
      { kind: "polled", before: undefined, after: undefined },
      { kind: "kept", before: { count: 7, label: "ready" }, after: { count: 7, label: "ready" } },
      { kind: "kept", before: { count: 0, label: "ready" }, after: { count: 2, label: "ready" } },
    ]) {
      const inspections = admitted.inspections.map((entry) => entry.name === "memory" ? { ...entry, reading: { ...entry.reading, ...reading } } : entry);
      // Raw protocol input is deliberately malformed; the admission boundary must validate it.
      expect(() => validateWholeDeckMapping(fixture.raw, loaded.sources, inspections as typeof admitted.inspections)).toThrow(reading.kind === "kept" && JSON.stringify(reading.before) !== JSON.stringify(reading.after) ? /stable initial data, without deliveries/ : /Kept source kind\/initial data differs/);
    }
  });
  it("composes every source kind without fanout into kept state or wider observation coverage", async () => {
    const fixture = await expressivenessFixture("combined");
    const { loaded, admitted } = await admit(fixture);
    expect(admitted.inspections.map(({ reading }) => reading.kind)).toEqual(expect.arrayContaining(["polled", "feed", "kept"]));
    const questions = await inScoringZone(() => observeWholeDeckQuestions(loaded, admitted, ["RT08", "RT14"]));
    const limited = questions.find((question) => question.id === "RT14");
    expect(limited?.parts.find((part) => part.kind === "fires")).toMatchObject({ status: "unobserved", worldLimited: true });
    expect(questions.find((question) => question.id === "RT08")?.traces.some(({ event }) => event.op === "fail")).toBe(true);
    expect(questions.flatMap((question) => question.traces).filter(({ event }) => "source" in event && event.source === "memory")).toEqual([]);
  });
});

/** Corpus partitions are stable; legitimate changes to teaching and reader material need no observer-test edit. */
it("pins the original 70, RT23 four and cross 27 partitions", () => {
  expect(WHOLE_DECK_PARTS.filter((part) => part.question !== "RT23")).toHaveLength(70);
  expect(WHOLE_DECK_PARTS.filter((part) => part.question === "RT23")).toHaveLength(4);
  expect(WHOLE_DECK_PARTS.filter((part) => part.cross)).toHaveLength(27);
});

/** File and mapping edits belong to a case; each mount owns its kept data. */
it.each(["default", "composition", "kept", "combined"] as const)("keeps %s fixture edits and recording state private", async (form) => {
  const changed = await expressivenessFixture(form);
  const untouched = await expressivenessFixture(form);
  const text = await readFile(join(untouched.project, "src/sources.ts"), "utf8");
  object(entries(changed.raw)[0])["name"] = "changed-source";
  await writeFile(join(changed.project, "src/sources.ts"), "changed declaration");
  await writeFile(changed.mappingFile, "changed mapping");
  expect(await readFile(join(untouched.project, "src/sources.ts"), "utf8")).toBe(text);
  expect(entries(untouched.raw)[0]?.["name"]).toBe("fixture-omnifocus");
  const { loaded } = await admit(untouched);
  if (form === "kept" || form === "combined") {
    const first = await loaded.startDeck(loaded.deck, { at: "2026-11-02T10:40" });
    await first.key(0, 0).tap();
    expect(first.key(0, 0).texts).toEqual(["1"]);
    const second = await loaded.startDeck(loaded.deck, { at: "2026-11-02T10:40" });
    expect(second.key(0, 0).texts).toEqual(["0"]);
    expect(second.fired).toEqual([]);
  }
});
