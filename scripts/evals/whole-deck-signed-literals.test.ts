/**
 * Numeric provenance belongs to the complete signed literal. An operand
 * inside a negative literal cannot witness the contradictory positive value.
 * Quotations are synthetic data and must never become executable source.
 */
import { createHash } from "node:crypto";

import { describe, expect, it } from "vitest";

import { citedScalars, parseTranslationPlan, translateReport } from "./whole-deck-translation.ts";
import type { MappingCitation } from "./whole-deck-translation.ts";

/** Synthetic citation bytes carry no project, account or delivered-study data. */
function citation(quote: string): MappingCitation {
  return { file: "src/synthetic.ts", firstLine: 1, quote, sha256: createHash("sha256").update(quote).digest("hex") };
}

/** A finite scalar plan isolates witness admission from unrelated app fields. */
function plan(value: number, witness: MappingCitation) {
  return { value: { op: "record", fields: { offset: { op: "literal", value, citation: witness } } }, omitted: [], counts: [] };
}

describe("signed numeric scalar provenance", () => {
  it.each([
    { literal: "-1", value: -1 },
    { literal: "-1_024", value: -1024 },
    { literal: "-0.5", value: -0.5 },
    { literal: "-0x10", value: -16 },
    { literal: "-1e3", value: -1000 },
    { literal: "-0", value: -0 },
  ])("retains $literal as one numeric witness without separately collecting its operand", ({ literal, value }) => {
    expect(citedScalars(citation(`const offset = ${literal};`))).toEqual([value]);
  });

  it.each([
    { literal: "1", value: 1 },
    { literal: "1_024", value: 1024 },
    { literal: "0x10", value: 16 },
    { literal: "+1", value: 1 },
    { literal: "+1_024", value: 1024 },
    { literal: "+0.5", value: 0.5 },
    { literal: "+0x10", value: 16 },
  ])("keeps the positive $literal control as exactly one witness", ({ literal, value }) => {
    expect(citedScalars(citation(`const offset = ${literal};`))).toEqual([value]);
  });

  it("keeps separately authored values while visiting each signed literal once", () => {
    expect(citedScalars(citation("const missing = -1; const present = 2; const explicit = +3;"))).toEqual([-1, 2, 3]);
  });

  it("rejects an unsigned operand that is absent as an authored positive literal", () => {
    const witness = citation("const offset = -1;");
    expect(() => parseTranslationPlan(plan(1, witness), "settings")).toThrow(/Scalar witness/);
  });

  it.each([
    { literal: "-1", value: -1, forged: 1 },
    { literal: "+1", value: 1, forged: -1 },
    { literal: "1", value: 1, forged: -1 },
  ])("admits the $literal plan and rejects its single contradictory value mutation", ({ literal, value, forged }) => {
    const witness = citation(`const offset = ${literal};
export function fetch() { throw new Error("SYNTHETIC FETCH MUST NEVER RUN"); }
export function action() { throw new Error("SYNTHETIC ACTION MUST NEVER RUN"); }
throw new Error("SYNTHETIC QUOTE MUST NEVER EXECUTE");`);
    const original = plan(value, witness);
    const admitted = parseTranslationPlan(original, "settings");
    expect(translateReport(admitted, {}, { start: new Date(0), report: new Date(0) }).value).toEqual({ offset: value });
    original.value.fields.offset.value = forged;
    expect(() => parseTranslationPlan(original, "settings")).toThrow(/Scalar witness/);
  });
});
