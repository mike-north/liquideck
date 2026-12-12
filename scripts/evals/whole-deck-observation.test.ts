/** Coverage denominators follow the accepted corpus, never a missing observation or a static key. */
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { loadDeck } from "../fixtures/load-deck.ts";
import { createWholeDeckFixture } from "./whole-deck-fixture.ts";
import { readWholeDeckMapping } from "./whole-deck-mapping.ts";
import { parseWholeDeckObservations, wholeDeckCoverage } from "./whole-deck-observation.ts";
import { observeWholeDeck } from "./whole-deck-observer.ts";
import type { WholeDeckObservations } from "./whole-deck-observer.ts";
import { emptyResults, resultsProblems } from "./results.ts";
import { readAgentScenario } from "./scenario.ts";
import { inScoringZone } from "./truth.ts";

let fixture: Awaited<ReturnType<typeof createWholeDeckFixture>>;
let observed: WholeDeckObservations;
let mappingBytes: string;
beforeAll(async () => {
  fixture = await createWholeDeckFixture();
  mappingBytes = await readFile(fixture.mappingFile, "utf8");
  observed = await inScoringZone(async () => {
    const loaded = await loadDeck(fixture.project, join(fixture.dir, "observation.mjs"));
    const admitted = await readWholeDeckMapping(fixture.mappingFile, fixture.project, loaded);
    return observeWholeDeck(loaded, admitted);
  });
});
afterAll(async () => { await rm(fixture.dir, { recursive: true, force: true }); });

describe("retained whole-deck corpus and coverage", () => {
  it("reports original67/70, cross27/27 and RT234/4 observations beside zero hand-scored parts", () => {
    const parsed = parseWholeDeckObservations(observed, mappingBytes);
    expect(wholeDeckCoverage(parsed)).toMatchObject({ original: { eligible: 70, observed: 67, scored: 0, right: 0, coverage: 67 / 70, accuracy: null }, cross: { eligible: 27, observed: 27 }, rt23: { eligible: 4, observed: 4 } });
    const grades = parsed.questions.flatMap((question) => question.parts).map((part) => ({ part: part.id, right: part.status === "observed" ? part.id !== "RT01.shows.1" : null, evidence: "Retained part and reader answer compared by hand." }));
    expect(wholeDeckCoverage(parsed, grades)).toMatchObject({ original: { eligible: 70, observed: 67, scored: 67, right: 66, accuracy: 66 / 67 }, cross: { eligible: 27, scored: 27, right: 26 }, rt23: { eligible: 4, scored: 4, right: 4 } });
    expect(() => wholeDeckCoverage(parsed, [{ part: "RT16.fires.1", right: true, evidence: "unrun body" }])).toThrow(/unobserved/);
  });
  it.each(["missing-question", "missing-part", "wrong-mapping", "wrong-kind", "missing-trees", "extra-field", "world-as-observed", "arbitrary-unobserved", "wrong-clock", "wrong-zone"])("rejects %s before retaining a score", (failure) => {
    const changed = structuredClone(observed) as unknown as { contract: string; mappingSha256: string; questions: { id: string; traces: { event: Record<string, unknown>; snapshot: Record<string, unknown> }[]; parts: Record<string, unknown>[] }[] };
    const first = changed.questions[0]; if (first === undefined) throw new Error("fixture question missing");
    if (failure === "missing-question") changed.questions.pop();
    if (failure === "missing-part") first.parts.pop();
    if (failure === "wrong-zone") Object.assign(changed, { zone: "America/Los_Angeles" });
    if (failure === "wrong-mapping") changed.mappingSha256 = "0".repeat(64);
    if (failure === "wrong-kind" && first.parts[0]) first.parts[0]["kind"] = "world";
    if (failure === "missing-trees" && first.traces[0]) delete first.traces[0].snapshot["pictures"];
    if (failure === "extra-field" && first.parts[0]) first.parts[0]["correct"] = true;
    if (failure === "arbitrary-unobserved" && first.parts[0]) { first.parts[0]["status"] = "unobserved"; first.parts[0]["reason"] = "observer skipped it"; }
    if (failure === "world-as-observed") {
      const part = changed.questions[15]?.parts.at(-1); if (part) { part["status"] = "observed"; part["reason"] = null; }
    }
    if (failure === "wrong-clock" && first.traces[0]) first.traces[0].event["at"] = "2026-11-02T11:40:00";
    expect(() => parseWholeDeckObservations(changed, mappingBytes)).toThrow();
  });
  it("validates explicit coverage in prospective results without extending historical result shapes", async () => {
    const scenario = await readAgentScenario(fileURLToPath(new URL("../../scenarios/whole-deck", import.meta.url)));
    const empty = emptyResults(scenario);
    if (!("readingTest" in empty)) throw new Error("whole-deck required");
    const coverage = wholeDeckCoverage(observed);
    const result = { ...empty, readingTest: { ...empty.readingTest, coverage } };
    expect(resultsProblems(result, scenario)).toEqual([]);
    expect(resultsProblems({ ...result, readingTest: { ...result.readingTest, right: 70, parts: 70, accuracy: 1 } }, scenario).join("\n")).toMatch(/coverage|scored|observed/);
    expect(resultsProblems({ ...result, readingTest: { ...result.readingTest, coverage: { ...coverage, original: { ...coverage.original, eligible: 64 } } } }, scenario).join("\n")).toMatch(/coverage|70/);
    expect(await readFile(fixture.mappingFile, "utf8")).not.toContain("grader key");
  });
});
