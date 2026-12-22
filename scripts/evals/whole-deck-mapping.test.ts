/** Mappings translate literal authored data; malformed inputs never become unobserved truths. */
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { defineKeptSource } from "@liquideck/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { isRuntimeSource } from "../fixtures/deck.ts";
import type { LoadedDeck, RuntimeSource } from "../fixtures/deck.ts";
import { loadDeck } from "../fixtures/load-deck.ts";
import { createWholeDeckFixture } from "./whole-deck-fixture.ts";
import { readWholeDeckMapping, validateWholeDeckMapping } from "./whole-deck-mapping.ts";
import { isRecord } from "../fixtures/scenario.ts";

let fixture: Awaited<ReturnType<typeof createWholeDeckFixture>>;
let raw: Record<string, unknown>;
let sources: readonly RuntimeSource[];
let loaded: LoadedDeck;
/** Building and loading a whole deck, including its read analysis, has its own budget rather than the default hook limit. */
beforeAll(async () => {
  fixture = await createWholeDeckFixture();
  raw = JSON.parse(await readFile(fixture.mappingFile, "utf8")) as Record<string, unknown>;
  loaded = await loadDeck(fixture.project, join(fixture.dir, "mapping.mjs"));
  sources = loaded.sources;
}, 15_000);
afterAll(async () => { await rm(fixture.dir, { recursive: true, force: true }); });

/** Synthetic raw mappings are intentionally manipulated as untrusted JSON. */
function first(mapping: Record<string, unknown>): Record<string, unknown> {
  const values = mapping["sources"];
  if (!Array.isArray(values) || !isRecord(values[0])) throw new Error("fixture source missing");
  return values[0];
}
function normal(source: Record<string, unknown>): Record<string, unknown> {
  const values = source["variants"];
  if (!isRecord(values) || !isRecord(values["Normal"])) throw new Error("fixture report missing");
  return values["Normal"];
}

describe("checked post-subject whole-deck mapping", () => {
  it("binds all seven families, declared variants and complete task lists to loaded source identities", async () => {
    const admitted = await readWholeDeckMapping(fixture.mappingFile, fixture.project, loaded);
    expect(admitted.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(admitted.mapping.sources).toHaveLength(7);
    const tasks = admitted.mapping.sources.find((entry) => entry.family === "omnifocus")?.variants["Normal"]?.value;
    expect(tasks).toMatchObject({ pastDue: 3 });
    if (!isRecord(tasks) || !Array.isArray(tasks["tasks"])) throw new Error("task list missing");
    const task: unknown = tasks["tasks"].find((entry: unknown) => isRecord(entry) && entry["id"] === "of-201");
    expect(task).toMatchObject({ id: "of-201", title: "Write the migration plan for the session store and circulate it to the platform team" });
  });
  it("admits the same nested oneOf list report as core and still checks closed string choices", () => {
    const name = "nestedChoice";
    const shape = { choice: { oneOf: [{ label: "string", "toString?": "string" }] }, mode: { oneOf: ["on"] } } as const;
    const initial = { choice: { oneOf: [{ label: "example" }] }, mode: "on" } as const;
    // TypeScript reads the omitted "toString" as the inherited method; at run time it is simply absent.
    const source: unknown = defineKeptSource({ name, shape, initial: initial as never });
    if (!isRuntimeSource(source)) throw new Error("kept source face missing");
    // The mapping reads the same declaration as inert text, with no subject code to execute.
    const quote = `export const memory = defineKeptSource({ name: ${JSON.stringify(name)}, shape: ${JSON.stringify(shape)}, initial: ${JSON.stringify(initial)} });`;
    const declaration = { file: "src/memory.ts", firstLine: 1, quote, sha256: "a".repeat(64) };
    const report = { value: initial, citations: [declaration] };
    const entry = {
      family: "record", purpose: "kept", kind: "kept", name, shape, cadenceMs: null, cadence: null, keep: null, declaration,
      plan: { value: { op: "read", path: [] }, omitted: [], counts: [] },
      variants: { Normal: report },
    };
    const rawSources = raw["sources"];
    if (!Array.isArray(rawSources)) throw new Error("fixture sources missing");
    const entries: readonly unknown[] = rawSources;
    const loadedSources = [...sources, source];
    const mapping = { ...raw, sources: [...entries, entry] };
    const admitted = validateWholeDeckMapping(mapping, loadedSources);
    expect(admitted.sources.find((each) => each.name === name)?.variants["Normal"]?.value).toEqual(initial);

    for (const [value, where] of [
      [{ ...initial, choice: { oneOf: [{ label: 1 }] } }, /nestedChoice\.Normal\.choice\.oneOf\[0\]\.label/],
      [{ ...initial, mode: "off" }, /nestedChoice\.Normal\.mode: report is outside the declared choice/],
    ] as const) {
      const changed = { ...entry, variants: { Normal: { ...report, value } } };
      expect(() => validateWholeDeckMapping({ ...raw, sources: [...entries, changed] }, loadedSources)).toThrow(where);
    }
  });
  /** This case builds a second whole deck, so it carries the same budget as the shared fixture. */
  it("allows two actual exported source handles in one raw-data family without another export convention", async () => {
    const { createHash } = await import("node:crypto");
    const extra = await createWholeDeckFixture();
    try {
      const changed: unknown = JSON.parse(await readFile(extra.mappingFile, "utf8"));
      if (!isRecord(changed) || !Array.isArray(changed["sources"])) throw new Error("sources missing");
      const audio: unknown = changed["sources"].find((entry: unknown) => isRecord(entry) && entry["family"] === "audio");
      if (!isRecord(audio)) throw new Error("audio missing");
      const additional = structuredClone(audio); additional["name"] = "second-audio-handle";
      const sourceFile = join(extra.project, "src/sources.ts");
      const original = await readFile(sourceFile, "utf8");
      const quote = `export const secondAudio = defineSource({ name: "second-audio-handle", shape: ${JSON.stringify(audio["shape"])}, cadenceMs: 60_000, fetch: () => { throw new Error("SYNTHETIC FETCH MUST NEVER RUN"); } });`;
      const text = `${original}${quote}\n`;
      await writeFile(sourceFile, text);
      const sha256 = createHash("sha256").update(text).digest("hex");
      for (const entry of changed["sources"]) {
        if (!isRecord(entry) || !isRecord(entry["declaration"])) throw new Error("declaration missing");
        entry["declaration"]["sha256"] = sha256;
        if (isRecord(entry["cadence"])) entry["cadence"]["sha256"] = sha256;
      }
      additional["declaration"] = { file: "src/sources.ts", firstLine: original.trimEnd().split("\n").length + 1, quote, sha256 };
      additional["cadence"] = additional["declaration"];
      changed["sources"].push(additional);
      await writeFile(extra.mappingFile, JSON.stringify(changed));
      const actual = await loadDeck(extra.project, join(extra.dir, "multiple.mjs"));
      const admitted = await readWholeDeckMapping(extra.mappingFile, extra.project, actual);
      expect(admitted.mapping.sources).toHaveLength(8);
      expect(admitted.inspections).toHaveLength(8);
    } finally { await rm(extra.dir, { recursive: true, force: true }); }
  }, 15_000);
  it.each(["unknown-source", "wrong-shape", "wrong-kind", "unknown-field", "unknown-variant", "invalid-date", "wrong-datum", "missing-tasks", "bad-binding", "negative-cadence"])("rejects %s as admission failure", (failure) => {
    expect(() => validateWholeDeckMapping(raw, sources)).not.toThrow();
    const changed = structuredClone(raw); const entry = first(changed); const report = normal(entry);
    if (failure === "unknown-source") entry["name"] = "invented";
    if (failure === "wrong-shape") entry["shape"] = { pastDue: "integer" };
    if (failure === "wrong-kind") entry["keep"] = 1;
    if (failure === "unknown-field") entry["retry"] = true;
    if (failure === "negative-cadence") entry["cadenceMs"] = -1;
    if (failure === "unknown-variant" && isRecord(entry["variants"])) entry["variants"]["Invented"] = report;
    if (failure === "wrong-datum" && isRecord(report["value"])) report["value"]["pastDue"] = 99;
    if (failure === "missing-tasks" && isRecord(report["value"])) delete report["value"]["tasks"];
    if (failure === "invalid-date" && isRecord(report["value"]) && Array.isArray(report["value"]["tasks"]) && isRecord(report["value"]["tasks"][0])) report["value"]["tasks"][0]["due"] = { $date: "not a date" };
    if (failure === "bad-binding" && isRecord(entry["plan"])) entry["plan"]["value"] = { op: "read", path: ["constructor"] };
    expect(() => validateWholeDeckMapping(changed, sources)).toThrow();
  });
  it("rejects constant count-only replacements even when they fit a loaded source shape", () => {
    expect(() => validateWholeDeckMapping(raw, sources)).not.toThrow();
    const changed = structuredClone(raw); const entry = first(changed);
    entry["shape"] = { pastDue: "integer", dueToday: "integer", dueSoon: "integer" };
    const variants = entry["variants"]; if (!isRecord(variants)) throw new Error("variants missing");
    for (const report of Object.values(variants)) {
      if (!isRecord(report) || !isRecord(report["value"])) throw new Error("fixture report missing");
      delete report["value"]["tasks"];
    }
    const actual = sources.map((source) => source.name === entry["name"] ? { ...source, shape: { pastDue: "integer", dueToday: "integer", dueSoon: "integer" } } : source);
    expect(() => validateWholeDeckMapping(changed, actual)).toThrow(/task lists cannot be replaced|omits declared|translation plan/);
  });
  it("rejects an observer mapping stored inside the study project", async () => {
    const file = join(fixture.project, "..observer-map.json"); await writeFile(file, JSON.stringify(raw));
    await expect(readWholeDeckMapping(file, fixture.project, loaded)).rejects.toThrow(/outside the study project/);
  });
  it("rejects changed source/test citations rather than trusting their labels", async () => {
    const changed = structuredClone(raw); const entry = first(changed);
    const declaration = entry["declaration"]; if (!isRecord(declaration)) throw new Error("declaration missing");
    declaration["quote"] = "a source declaration that is absent";
    const file = join(fixture.dir, "wrong-citation.json"); await writeFile(file, JSON.stringify(changed));
    await expect(readWholeDeckMapping(file, fixture.project, loaded)).rejects.toThrow(/citation differs/);
  });
});

it("rejects a source-inspection clock that differs from the fixed declared local setup", async () => {
  const admitted = await readWholeDeckMapping(fixture.mappingFile, fixture.project, loaded);
  const changed = admitted.inspections.map((inspection) => ({ ...inspection, reading: { ...inspection.reading, clock: new Date(0) } }));
  expect(() => validateWholeDeckMapping(raw, sources, changed)).toThrow(/clock|setup/i);
});
