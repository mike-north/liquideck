/** Shorthand and presence-aware reads expand inert mappings without weakening admission or delivery provenance. */
import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import type { LoadedDeck } from "../fixtures/deck.ts";
import { loadDeck } from "../fixtures/load-deck.ts";
import * as declaredData from "./whole-deck-data.ts";
import { entries, expressivenessFixture as createExpressivenessFixture, object, witness } from "./whole-deck-expressiveness-fixture.ts";
import { mappedWholeDeckReport, readWholeDeckMapping, validateWholeDeckMapping } from "./whole-deck-mapping.ts";
import { observeWholeDeckQuestions } from "./whole-deck-observer.ts";
import { optionalFieldFixture as optionalFieldData, rewriteDeclaration, shorthandFixture as shorthandDeclaration } from "./whole-deck-shorthand-optional-fixture.ts";
import { parseTranslationPlan, translateReport, validateOptionalReads } from "./whole-deck-translation.ts";
import { inScoringZone } from "./truth.ts";
import { decodeValue, encodeValue } from "./wire.ts";

/** Unit translations share an inert clock; their expected fields come from the specified raw inputs. */
const CLOCK = { start: new Date(0), report: new Date(0) };
/** Case fixtures are disposable as soon as each admission finishes. */
const caseDirectories: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(caseDirectories.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

/** Admission contracts have distinct source handles, including the sparse optional-field form. */
type ConsumerForm = "default" | "kept" | "optional";

/**
 * Admission-only cases share valid public handles for each source contract.
 * Each inspection mounts its own recording runtime; mutable source files and
 * mappings still belong to the individual case. Edited declarations that must
 * execute are loaded separately by the tests that assert their public behavior.
 */
const consumers = new Map<ConsumerForm, LoadedDeck>();
/** Baseline consumers stay on disk until their public module handles are no longer needed. */
const consumerDirectories: string[] = [];
/** Each contract owns a fixture and native import budget, independent of the other contracts' cumulative cost. */
for (const form of ["default", "kept", "optional"] as const) {
  beforeAll(async () => {
    const fixture = form === "optional" ? await optionalFieldData() : await createExpressivenessFixture(form);
    consumerDirectories.push(fixture.dir);
    consumers.set(form, await loadDeck(fixture.project, join(fixture.dir, form === "optional" ? "optional.mjs" : "baseline.mjs")));
  }, 15_000);
}
afterAll(async () => { await Promise.all(consumerDirectories.map((dir) => rm(dir, { recursive: true, force: true }))); });

/** Admission requires handles from the requested contract's completed setup. */
function consumer(form: ConsumerForm): LoadedDeck {
  const loaded = consumers.get(form);
  if (loaded === undefined) throw new Error("Synthetic consumer contract missing.");
  return loaded;
}

/** Keep case-specific source and mapping files until the test has finished. */
async function expressivenessFixture(form: Parameters<typeof createExpressivenessFixture>[0]) {
  const fixture = await createExpressivenessFixture(form);
  caseDirectories.push(fixture.dir);
  return fixture;
}

/** Declaration edits stay private to a case, with valid handles preceding deliberate invalid syntax. */
async function shorthandFixture(form: "default" | "kept", binding?: string, tail = "", property = "shape,") {
  const fixture = await expressivenessFixture(form);
  return { ...await shorthandDeclaration(fixture, form, binding, tail, property), loaded: consumer(form) };
}

/** Optional mapping edits stay private; the unedited consumer has the same declared source contracts. */
async function optionalFieldFixture() {
  const fixture = await optionalFieldData();
  caseDirectories.push(fixture.dir);
  return { ...fixture, loaded: consumer("optional") };
}

describe("fixture isolation", () => {
  it("keeps declaration files and mapping edits private to each case", async () => {
    const changed = await shorthandFixture("kept");
    const untouched = await shorthandFixture("kept");
    await writeFile(join(changed.project, "src/sources.ts"), "changed declaration");
    changed.entry["name"] = "changed-name";
    expect(untouched.entry["name"]).toBe("memory");
    const admitted = await readWholeDeckMapping(untouched.mappingFile, untouched.project, untouched.loaded);
    expect(admitted.mapping.sources.find((source) => source.name === "memory")?.initial).toEqual({ count: 0, label: "ready" });

    const changedOptional = await optionalFieldFixture();
    const untouchedOptional = await optionalFieldFixture();
    delete changedOptional.fields["album"];
    expect(untouchedOptional.fields["album"]).toEqual({ op: "optionalRead", path: ["album"] });
    expect(() => validateWholeDeckMapping(untouchedOptional.raw, untouchedOptional.loaded.sources)).not.toThrow();
  });
});

describe("source declaration shorthand", () => {
  // The shorthand declaration must execute in its own consumer before its default-cadence evidence is admitted.
  it("admits shorthand shape with the framework default cadence", async () => {
    const fixture = await shorthandFixture("default");
    const loaded = await loadDeck(fixture.project, join(fixture.dir, "shorthand.mjs"));
    const admitted = await readWholeDeckMapping(fixture.mappingFile, fixture.project, loaded);
    expect(admitted.mapping.sources.find((source) => source.name === "fixture-settings")?.cadenceMs).toBe(30_000);
    expect(validateWholeDeckMapping(fixture.raw, loaded.sources, admitted.inspections)).toEqual(admitted.mapping);
  }, 15_000);
  // Each const spelling must execute its edited declaration in a fresh consumer before retaining the source proof.
  it.each(["", " as const"])("admits shorthand kept shape from a literal const%s and retains its proof", async (assertion) => {
    const fixture = await shorthandFixture("kept", `const shape = { count: "integer", label: "string" }${assertion};`);
    const loaded = await loadDeck(fixture.project, join(fixture.dir, "shorthand.mjs"));
    const admitted = await readWholeDeckMapping(fixture.mappingFile, fixture.project, loaded);
    expect(admitted.mapping.sources.find((source) => source.name === "memory")?.initial).toEqual({ count: 0, label: "ready" });
    expect(admitted.inspections.find((source) => source.name === "memory")?.keptShape).toEqual({ sourceText: fixture.text });
    await writeFile(join(fixture.project, "src/sources.ts"), "changed after admission");
    expect(validateWholeDeckMapping(fixture.raw, loaded.sources, admitted.inspections)).toEqual(admitted.mapping);
  }, 15_000);
  it.each([
    { form: "default", property: "shape, cadenceMs,", binding: 'const shape = {}; const cadenceMs = 30_000;', message: "Framework default cadence cannot replace an explicit authored cadence." },
    { form: "default", property: "shape,", binding: undefined, name: true, message: "Default-cadence declaration does not name the loaded source." },
    { form: "default", property: "shape, ...{},", binding: undefined, message: "Source declaration needs one closed authored source specification." },
    { form: "default", property: 'shape, ["extra"]: 1,', binding: undefined, message: "Source declaration needs one closed authored source specification." },
    { form: "kept", property: "shape,", binding: undefined, name: true, message: "Source declaration needs one closed authored source specification." },
    { form: "kept", property: "shape, ...{},", binding: undefined, message: "Source declaration needs one closed authored source specification." },
    { form: "kept", property: 'shape, ["extra"]: 1,', binding: undefined, message: "Source declaration needs one closed authored source specification." },
  ] as const)("rejects $form $property with its exact admission reason", async ({ form, property, binding, message, ...negative }) => {
    const fixture = await shorthandFixture(form, binding, "", property);
    if ("name" in negative) {
      const old = String(object(fixture.entry["declaration"])["quote"]);
      await rewriteDeclaration(fixture, fixture.entry, old.replace(/name: "[^"]+"/, "name"), `const name = ${JSON.stringify(fixture.entry["name"])};\n`);
    }
    await expect(readWholeDeckMapping(fixture.mappingFile, fixture.project, fixture.loaded)).rejects.toThrow(message);
  });
  it.each([
    { binding: 'let shape = { count: "integer", label: "string" };', tail: "", message: "Kept shape name must identify a same-file top-level const declaration." },
    { binding: 'import { shape } from "./shape.js";', tail: "", message: "Kept shape name cannot be imported." },
    { binding: undefined, tail: "shape = {};", message: "Kept shape constant cannot be reassigned." },
    { binding: undefined, tail: "function unused(shape) { return shape; }", message: "Kept shape name cannot be shadowed anywhere in its file." },
    { binding: "const shape = makeShape();", tail: "", message: "Kept shape constant requires literal syntax, optionally wrapped once in as const." },
  ])("rejects an unsupported shorthand kept binding: $message", async ({ binding, tail, message }) => {
    const fixture = await shorthandFixture("kept", binding, tail);
    await expect(readWholeDeckMapping(fixture.mappingFile, fixture.project, fixture.loaded)).rejects.toThrow(message);
  });
});

describe("optional field reads", () => {
  it("admits present and absent fields and preserves absence through actual observer delivery", async () => {
    const fixture = await optionalFieldFixture();
    const admitted = await readWholeDeckMapping(fixture.mappingFile, fixture.project, fixture.loaded);
    const source = admitted.mapping.sources.find((source) => source.family === "music");
    if (source === undefined) throw new Error("Synthetic optional mapping missing.");
    expect(object(mappedWholeDeckReport(source, "Normal", CLOCK))["album"]).toBe("Mezzanine");
    expect(Object.hasOwn(object(mappedWholeDeckReport(source, "Long title", CLOCK)), "album")).toBe(false);
    const [question] = await inScoringZone(() => observeWholeDeckQuestions(fixture.loaded, admitted, ["RT22"]));
    const event = question?.traces.map((trace) => trace.event).find((event) => event.op === "serve" && event.family === "music");
    if (event?.op !== "serve") throw new Error("Synthetic optional delivery missing.");
    expect(Object.hasOwn(object(event.value), "album")).toBe(false);
  });
  it("reads only own final keys and accounts for a present value exactly like read", () => {
    const plan = parseTranslationPlan({ value: { op: "record", fields: { subtitle: { op: "optionalRead", path: ["raw", "subtitle"] } } }, omitted: [], counts: [] }, "music");
    const absent = translateReport(plan, { raw: { title: "A" } }, CLOCK);
    expect(absent.value).toEqual({});
    expect(Object.hasOwn(object(absent.value), "subtitle")).toBe(false);
    expect(absent.consumed.size).toBe(0);
    expect(absent.delivered.size).toBe(0);
    const input = { raw: { subtitle: "B" } };
    const present = translateReport(plan, input, CLOCK);
    const required = parseTranslationPlan({ value: { op: "record", fields: { subtitle: { op: "read", path: ["raw", "subtitle"] } } }, omitted: [], counts: [] }, "music");
    expect(present).toEqual(translateReport(required, input, CLOCK));
    expect(present.delivered).toEqual(new Set(['["raw","subtitle"]']));
    const inherited: unknown = Object.create({ subtitle: "inherited" });
    expect(translateReport(plan, { raw: inherited }, CLOCK).value).toEqual({});
  });
  it.each(["read", "emptyAbsent", "optionalRead"])("keeps %s failures for missing required path steps", (op) => {
    const path = op === "optionalRead" ? ["missing", "subtitle"] : ["subtitle"];
    const plan = parseTranslationPlan({ value: { op: "record", fields: { subtitle: { op, path } } }, omitted: [], counts: [] }, "music");
    expect(() => translateReport(plan, {}, CLOCK)).toThrow(`Mapped report lacks ${JSON.stringify(op === "optionalRead" ? ["missing"] : path)}.`);
  });
  it("rejects optional reads for required fields even in an unused branch", async () => {
    const fixture = await optionalFieldFixture();
    fixture.fields["title"] = { op: "optionalRead", path: ["title"] };
    expect(() => validateWholeDeckMapping(fixture.raw, fixture.loaded.sources)).toThrow("Optional reads require a declared optional report field.");
    fixture.fields["title"] = { op: "choose", when: { path: ["state"], equals: "playing" }, yes: { op: "read", path: ["title"] }, no: { op: "optionalRead", path: ["title"] } };
    expect(() => validateWholeDeckMapping(fixture.raw, fixture.loaded.sources)).toThrow("Optional reads require a declared optional report field.");
  });
  it("accepts an optional read beside a oneOf list and rejects it inside a string choice", () => {
    const plan = parseTranslationPlan({ value: { op: "record", fields: {
      choice: { op: "record", fields: { note: { op: "optionalRead", path: ["note"] } } },
    } }, omitted: [], counts: [] }, "music");
    expect(() => { validateOptionalReads(plan, { choice: { oneOf: [{ label: "string" }], "note?": "string" } }); }).not.toThrow();
    expect(() => { validateOptionalReads(plan, { choice: { oneOf: ["on", "off"], "note?": "string" } }); }).toThrow("Optional reads require a declared optional report field.");
  });
  it("rejects a forged literal for an absent field", async () => {
    const fixture = await optionalFieldFixture();
    object(fixture.fields)["album"] = { op: "literal", value: "forged subtitle", citation: witness("src/literal.ts", 'const label = "authored subtitle";') };
    expect(() => validateWholeDeckMapping(fixture.raw, fixture.loaded.sources)).toThrow("Scalar witness differs from authored literal syntax.");
  });
  it("rejects filling an absent field with a witnessed literal instead of reading its provenance", async () => {
    const fixture = await optionalFieldFixture();
    const reports = Object.values(object(fixture.entry["variants"])).map(object);
    const citations = reports[0]?.["citations"];
    if (!Array.isArray(citations)) throw new Error("Synthetic report citation missing.");
    fixture.fields["album"] = { op: "literal", value: "Mezzanine", citation: object(citations[0]) };
    for (const report of reports) report["value"] = encodeValue({ ...object(decodeValue(report["value"])), album: "Mezzanine" });
    expect(() => validateWholeDeckMapping(fixture.raw, fixture.loaded.sources)).toThrow("Mapping omits declared music.Normal data; task lists cannot be replaced by counts.");
  });
  it("still requires a present optional field to be accounted for", async () => {
    const fixture = await optionalFieldFixture();
    delete fixture.fields["album"];
    for (const report of Object.values(object(fixture.entry["variants"])).map(object)) {
      const value = object(decodeValue(report["value"])); delete value["album"]; report["value"] = encodeValue(value);
    }
    expect(() => validateWholeDeckMapping(fixture.raw, fixture.loaded.sources)).toThrow("Mapping omits declared music.Normal data; task lists cannot be replaced by counts.");
  });
  it("requires delivery of present optional task payload even when a predicate consumed it", async () => {
    const fixture = await optionalFieldFixture();
    const entry = entries(fixture.raw).find((entry) => entry["family"] === "omnifocus");
    if (entry === undefined) throw new Error("Synthetic task mapping missing.");
    const existing = object(entry["shape"]);
    const items = existing["tasks"];
    if (!Array.isArray(items)) throw new Error("Synthetic task shape missing.");
    const task = object(items[0]);
    const { title, ...rest } = task;
    const shape = { ...existing, tasks: [{ ...rest, "title?": title }] };
    entry["shape"] = shape;
    const sources = fixture.loaded.sources.map((source) => source.name === entry["name"] ? { ...source, shape } : source);
    const fields: Record<string, unknown> = Object.fromEntries(Object.keys(task).map((field) => [field, { op: field === "title" ? "optionalRead" : "read", path: [field] }]));
    const item = { op: "choose", when: { path: ["title"], not: "" }, yes: { op: "record", fields }, no: { op: "record", fields } };
    entry["plan"] = { value: { op: "record", fields: { pastDue: { op: "read", path: ["pastDue"] }, dueToday: { op: "read", path: ["dueToday"] }, dueSoon: { op: "read", path: ["dueSoon"] }, tasks: { op: "list", path: ["tasks"], filter: null, sort: [], item } } }, omitted: [], counts: [] };
    expect(() => validateWholeDeckMapping(fixture.raw, sources)).not.toThrow();
    delete fields["title"];
    for (const report of Object.values(object(entry["variants"])).map(object)) {
      const value = object(decodeValue(report["value"]));
      if (!Array.isArray(value["tasks"])) throw new Error("Synthetic tasks missing.");
      for (const row of value["tasks"].map(object)) delete row["title"];
      report["value"] = encodeValue(value);
    }
    expect(() => validateWholeDeckMapping(fixture.raw, sources)).toThrow("Complete task delivery provenance is required; predicates and other groups' exclusions cannot replace task payloads.");
  });
  // The renamed sparse fields change the runtime source shape, so this case must bundle/import its own edited consumer.
  it("admits a sparse list with independently renamed optional fields and complete provenance", async () => {
    const declared = declaredData.wholeDeckDeclaredReports();
    const input = { lights: [{ id: "warm", warmth: 3100 }, { id: "colour", hue: 120 }] };
    vi.spyOn(declaredData, "wholeDeckDeclaredReports").mockReturnValue({ ...declared, govee: { Normal: input } });
    const fixture = await expressivenessFixture("default");
    const entry = entries(fixture.raw).find((entry) => entry["family"] === "govee");
    if (entry === undefined) throw new Error("Synthetic sparse source missing.");
    const shape = { lights: [{ id: "string", "warmthK?": "integer", "hueDeg?": "integer" }] };
    const value = { op: "record", fields: { lights: { op: "list", path: ["lights"], filter: null, sort: [], item: { op: "record", fields: { id: { op: "read", path: ["id"] }, warmthK: { op: "optionalRead", path: ["warmth"] }, hueDeg: { op: "optionalRead", path: ["hue"] } } } } } };
    const expected = { lights: [{ id: "warm", warmthK: 3100 }, { id: "colour", hueDeg: 120 }] };
    entry["plan"] = { value, omitted: [], counts: [] };
    entry["variants"] = { Normal: { value: expected, citations: [entry["declaration"]] } };
    const old = String(object(entry["declaration"])["quote"]);
    const quote = old.replace(`shape: ${JSON.stringify(entry["shape"])}`, `shape: ${JSON.stringify(shape)}`);
    entry["shape"] = shape;
    await rewriteDeclaration(fixture, entry, quote);
    const loaded = await loadDeck(fixture.project, join(fixture.dir, "sparse.mjs"));
    const admitted = await readWholeDeckMapping(fixture.mappingFile, fixture.project, loaded);
    const source = admitted.mapping.sources.find((source) => source.family === "govee");
    if (source === undefined) throw new Error("Synthetic sparse mapping missing.");
    const translated = translateReport(source.plan, input, CLOCK);
    expect(translated.value).toStrictEqual(expected);
    expect(translated.delivered).toEqual(new Set(['["lights",0,"id"]', '["lights",0,"warmth"]', '["lights",1,"id"]', '["lights",1,"hue"]']));
  }, 15_000);
});
