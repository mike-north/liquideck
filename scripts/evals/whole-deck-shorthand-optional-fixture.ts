/** Synthetic declaration edits retain exact citation bytes; fetch and action bodies remain forbidden. */
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { entries, expressivenessFixture, object, witness } from "./whole-deck-expressiveness-fixture.ts";
import { createWholeDeckFixture } from "./whole-deck-fixture.ts";

/**
 * A concrete consumer and its detached mapping are edited together, never a study artifact.
 * @internal
 */
export type OptionalFixture = Awaited<ReturnType<typeof expressivenessFixture>>;

/**
 * Re-cite every reference into a changed source file, including shifted declaration lines.
 * @internal
 */
export async function rewriteDeclaration(fixture: OptionalFixture, entry: Record<string, unknown>, quote: string, before = "", after = ""): Promise<string> {
  const file = join(fixture.project, "src/sources.ts");
  const old = String(object(entry["declaration"])["quote"]);
  const text = (await readFile(file, "utf8")).replace(old, `${before}${quote}${after}`);
  const recite = (value: unknown): void => {
    if (Array.isArray(value)) value.forEach(recite);
    else if (typeof value === "object" && value !== null) {
      const cite = object(value);
      if (cite["file"] === "src/sources.ts") {
        const updated = cite["quote"] === old ? quote : String(cite["quote"]);
        Object.assign(cite, witness("src/sources.ts", text, text.slice(0, text.indexOf(updated)).split("\n").length, updated));
      } else Object.values(cite).forEach(recite);
    }
  };
  recite(fixture.raw);
  await writeFile(file, text);
  await writeFile(fixture.mappingFile, JSON.stringify(fixture.raw));
  return text;
}

/**
 * Plant declaration syntax after the test has loaded valid public handles, so rejection belongs to admission.
 * @internal
 */
export async function shorthandFixture(fixture: OptionalFixture, form: "default" | "kept", binding?: string, tail = "", property = "shape,") {
  const entry = entries(fixture.raw).find((entry) => entry["name"] === (form === "kept" ? "memory" : "fixture-settings"));
  if (entry === undefined) throw new Error("Synthetic shorthand source missing.");
  const old = String(object(entry["declaration"])["quote"]);
  const quote = old.replace(`shape: ${JSON.stringify(entry["shape"])}`, property.replace(/,$/, ""));
  // The kept declaration uses spaced literal syntax; replace that authored form too.
  const keptQuote = form === "kept" ? old.replace('shape: { count: "integer", label: "string" }', property.replace(/,$/, "")) : quote;
  const text = await rewriteDeclaration(fixture, entry, keptQuote, `${binding ?? `const shape = ${JSON.stringify(entry["shape"])} as const;`}\n`, `\n${tail}`);
  return { ...fixture, entry, text };
}

/**
 * Music's synthetic variants include both an own album value and an absent album key.
 * @internal
 */
export async function optionalFieldFixture() {
  const base = await createWholeDeckFixture();
  try {
    return await decorateOptionalFixture(base);
  } catch (error) {
    await rm(base.dir, { recursive: true, force: true });
    throw error;
  }
}

/** Populate the base while its caller retains ownership of its directory. */
async function decorateOptionalFixture(base: Awaited<ReturnType<typeof createWholeDeckFixture>>) {
  const fixture = { ...base, raw: object(JSON.parse(await readFile(base.mappingFile, "utf8"))) };
  const entry = entries(fixture.raw).find((entry) => entry["family"] === "music");
  if (entry === undefined) throw new Error("Synthetic optional source missing.");
  const fields: Record<string, unknown> = Object.fromEntries(Object.keys(object(entry["shape"])).map((key) => {
    const field = key.replace(/\?$/, "");
    return [field, { op: field === "album" ? "optionalRead" : "read", path: [field] }];
  }));
  entry["plan"] = { value: { op: "record", fields }, omitted: [], counts: [] };
  await writeFile(fixture.mappingFile, JSON.stringify(fixture.raw));
  return { ...fixture, entry, fields };
}
