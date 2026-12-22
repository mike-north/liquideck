/** Synthetic consumers isolate mapping vocabulary; world bodies always throw if run. */
import { createHash } from "node:crypto";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { isRecord } from "../fixtures/scenario.ts";
import { createWholeDeckFixture } from "./whole-deck-fixture.ts";
import { FRAMEWORK_CADENCE_FILE } from "./whole-deck-translation.ts";
import type { MappingCitation } from "./whole-deck-translation.ts";
import { decodeValue, encodeValue } from "./wire.ts";

/**
 * Guard mutable synthetic JSON so mutations never assume trusted mapping input.
 * @internal
 */
export function object(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) throw new Error("Synthetic record missing.");
  return value;
}
/**
 * Every fixture retains the mandatory app accounting even when only one key is needed.
 * @internal
 */
export function entries(raw: Record<string, unknown>): Record<string, unknown>[] {
  if (!Array.isArray(raw["sources"])) throw new Error("Synthetic sources missing.");
  return raw["sources"].map(object);
}
/**
 * Witnesses pin whole-file bytes and the exact selected line range.
 * @internal
 */
export function witness(file: string, text: string, firstLine = 1, quote = text.trimEnd()): MappingCitation {
  return { file, firstLine, quote, sha256: createHash("sha256").update(text).digest("hex") };
}
/**
 * The framework default is cited from this checkout, independently of any consumer's literals.
 * @internal
 */
export async function defaultWitness(): Promise<MappingCitation> {
  const file = FRAMEWORK_CADENCE_FILE;
  const text = await readFile(new URL(`../../${file}`, import.meta.url), "utf8");
  const lines = text.split("\n");
  const index = lines.findIndex((line) => line.startsWith("export const DEFAULT_CADENCE_MS ="));
  if (index < 0) throw new Error("Framework default missing.");
  return witness(file, text, index + 1, lines[index]);
}
/**
 * Read bindings and converted-instant bindings are the only dynamic composition inputs.
 * @internal
 */
export function composedId(citation: MappingCitation): Record<string, unknown> {
  return { op: "compose", bindings: { id: { op: "read", path: ["id"] }, start: { op: "instant", path: ["start"], format: "iso" } }, parts: [{ field: "id" }, { text: "@", citation }, { instant: "start" }] };
}
/**
 * Each form has a small two-page deck; the combined form reads polling, feed and kept data together.
 * @internal
 */
export async function expressivenessFixture(form: "default" | "composition" | "kept" | "combined") {
  const fixture = await createWholeDeckFixture();
  try {
    return await decorateFixture(fixture, form);
  } catch (error) {
    await rm(fixture.dir, { recursive: true, force: true });
    throw error;
  }
}

/** Populate a base fixture; its caller retains ownership until this succeeds. */
async function decorateFixture(fixture: Awaited<ReturnType<typeof createWholeDeckFixture>>, form: "default" | "composition" | "kept" | "combined") {
  const raw = object(JSON.parse(await readFile(fixture.mappingFile, "utf8")));
  let sourceText = await readFile(join(fixture.project, "src/sources.ts"), "utf8");
  const sources = entries(raw);
  if (form === "default" || form === "combined") {
    const entry = sources.find((entry) => entry["family"] === "settings");
    if (entry === undefined) throw new Error("Synthetic settings missing.");
    const declaration = object(entry["declaration"]);
    const old = String(declaration["quote"]);
    const quote = old.replace("cadenceMs: 60_000, ", "");
    sourceText = sourceText.replace(old, quote);
    declaration["quote"] = quote;
    entry["cadenceMs"] = 30_000;
    entry["cadence"] = await defaultWitness();
  }
  if (form === "composition" || form === "combined") {
    const text = '/** Synthetic authored report transformation; never called by the observer. */\nexport const eventId = (raw, start) => `${raw.id}@${start.toISOString()}`;\n';
    await writeFile(join(fixture.project, "src/representation.ts"), text);
    const cite = witness("src/representation.ts", text);
    const entry = sources.find((entry) => entry["family"] === "calendar");
    if (entry === undefined) throw new Error("Synthetic calendar missing.");
    const fields = Object.fromEntries(["title", "start", "end", "calendar", "answer", "video", "allDay"].map((name) => [name, { op: "read", path: [name] }]));
    entry["plan"] = { value: { op: "record", fields: { events: { op: "list", path: ["events"], filter: null, sort: [], item: { op: "record", fields: { ...fields, id: composedId(cite) } } } } }, omitted: [], counts: [] };
    for (const report of Object.values(object(entry["variants"])).map(object)) {
      const value = object(decodeValue(report["value"]));
      if (!Array.isArray(value["events"])) throw new Error("Synthetic events missing.");
      for (const event of value["events"].map(object)) {
        const start = event["start"];
        if (!(start instanceof Date)) throw new Error("Synthetic instant missing.");
        event["id"] = `${String(event["id"])}@${start.toISOString()}`;
      }
      report["value"] = encodeValue(value);
    }
  }
  if (form === "kept" || form === "combined") {
    sourceText = sourceText.replace('import { defineSource }', 'import { defineSource, defineKeptSource, defineFeed }');
    const quote = 'export const memory = defineKeptSource({ name: "memory", shape: { count: "integer", label: "string" }, initial: { count: 0, label: "ready" } });';
    const firstLine = sourceText.split("\n").length;
    sourceText += `${quote}\n`;
    const declaration = witness("src/sources.ts", sourceText, firstLine, quote);
    sources.push({ family: "record", purpose: "kept", kind: "kept", name: "memory", shape: { count: "integer", label: "string" }, cadenceMs: null, cadence: null, keep: null, declaration, plan: { value: { op: "read", path: [] }, omitted: [], counts: [] }, variants: { Normal: { value: { count: 0, label: "ready" }, citations: [declaration] } } });
    if (form === "combined") {
      const feed = 'export const signal = defineFeed({ name: "signal", shape: { on: "boolean" }, keep: 2, connect: () => { throw new Error("SYNTHETIC FEED MUST NEVER RUN"); } });';
      const line = sourceText.split("\n").length;
      sourceText += `${feed}\n`;
      const declaration = witness("src/sources.ts", sourceText, line, feed);
      // An additional app handle must consume its complete declared input,
      // including when the author receives it as a feed event.
      const settings = sources.find((entry) => entry["family"] === "settings");
      if (settings === undefined) throw new Error("Synthetic settings missing.");
      const shape = settings["shape"];
      const report = object(object(settings["variants"])["Normal"]);
      const value = report["value"];
      const feedQuote = feed.replace('{ on: "boolean" }', JSON.stringify(shape));
      sourceText = sourceText.replace(feed, feedQuote);
      const cite = { ...declaration, quote: feedQuote };
      sources.push({ ...structuredClone(settings), name: "signal", shape, keep: 2, cadenceMs: null, cadence: null, declaration: cite, plan: { value: { op: "sequence", items: [{ op: "read", path: [] }] }, omitted: [], counts: [] }, variants: { Normal: { value: [value], citations: [cite] } } });
    }
  }
  const hash = createHash("sha256").update(sourceText).digest("hex");
  for (const entry of sources) {
    object(entry["declaration"])["sha256"] = hash;
    const cadence = entry["cadence"];
    if (isRecord(cadence) && cadence["file"] === "src/sources.ts") cadence["sha256"] = hash;
    for (const report of Object.values(object(entry["variants"])).map(object)) {
      if (Array.isArray(report["citations"])) for (const cite of report["citations"].map(object)) if (cite["file"] === "src/sources.ts") cite["sha256"] = hash;
    }
  }
  await writeFile(join(fixture.project, "src/sources.ts"), sourceText);
  const kept = form === "kept" || form === "combined";
  const deck = `/** A synthetic counter's press writes kept data; its run and nested effects remain forbidden. */
import { STREAM_DECK_PLUS_XL, action, at, defineActions, defineDeck, key, Lines, page } from "@liquideck/core";
import * as sources from "./sources.js";
${kept ? 'const actions = defineActions({ increment: action(() => { throw new Error("SYNTHETIC ACTION MUST NEVER RUN"); }, { expect: () => sources.memory.patch((value) => ({ ...value, count: value.count + 1 })) }) });' : ''}
const control = () => key({ read: (view) => ({ ${kept ? 'memory: view.data(sources.memory),' : ''} settings: view.data(sources.settings) ${form === "combined" ? ', signal: view.data(sources.signal)' : ''} }), show: (it) => Lines({ lines: [${kept ? 'String(it.memory.value?.count)' : '"synthetic"'}] }) ${kept ? ', tap: () => actions.increment()' : ''} });
export default defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("Work", [at(0, 0, control()), at(1, 0, control())]), page("Home", [])] });
`;
  await writeFile(join(fixture.project, "src/deck.ts"), deck);
  raw["layout"] = witness("src/deck.ts", deck);
  raw["sources"] = sources;
  await writeFile(fixture.mappingFile, JSON.stringify(raw));
  return { ...fixture, raw };
}
