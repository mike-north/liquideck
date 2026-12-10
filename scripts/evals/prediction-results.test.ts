/** Prediction summaries must describe the verdicts retained beside them. */
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { emptyResults, resultsProblems } from "./results.ts";
import { readAgentScenario } from "./scenario.ts";

describe("prediction results", () => {
  it("checks each summary field against the retained verdicts", async () => {
    const scenario = await readAgentScenario(join(fileURLToPath(new URL("../../", import.meta.url)), "scenarios/omnifocus-counts"));
    const empty = emptyResults(scenario);
    if (!("prediction" in empty)) throw new Error("Expected count-keys results.");
    const question = { id: "q", asked: "What happens?", slot: null, delivered: [], answer: null, observed: null, right: true, simulator: "not compared", note: null };
    const prediction = { ...empty.prediction, questions: [question, { ...question, right: false }, { ...question, right: null }], asked: 3, scored: 2, right: 1, accuracy: 0.5 };
    expect(resultsProblems({ ...empty, prediction }, scenario)).toEqual([]);
    for (const [field, value] of [["asked", 4], ["scored", 4], ["right", 2], ["accuracy", null]] as const) {
      const changed = { ...prediction, [field]: value, ...(field === "scored" ? { right: 2 } : {}), ...(field === "right" ? { accuracy: 1 } : {}) };
      expect(resultsProblems({ ...empty, prediction: changed }, scenario).join("\n")).toContain(`results.prediction.${field}`);
    }
    expect(resultsProblems({ ...empty, prediction: { ...prediction, asked: null } }, scenario).join("\n")).toContain("results.prediction.asked");
    expect(resultsProblems({ ...empty, prediction: { ...prediction, asked: 6, scored: 4, right: 2 } }, scenario).join("\n")).toContain("results.prediction.asked");
    expect(resultsProblems({ ...empty, prediction: { ...prediction, accuracy: 0.5001 } }, scenario).join("\n")).toContain("results.prediction.accuracy");
    expect(resultsProblems({ ...empty, prediction: { ...empty.prediction, asked: 25, scored: 25, right: 25, accuracy: 1 } }, scenario).join("\n")).toContain("results.prediction.asked");
  });

  it("accepts the empty template and an unscored set of questions", async () => {
    const scenario = await readAgentScenario(join(fileURLToPath(new URL("../../", import.meta.url)), "scenarios/omnifocus-counts"));
    const empty = emptyResults(scenario);
    if (!("prediction" in empty)) throw new Error("Expected count-keys results.");
    expect(resultsProblems(empty, scenario)).toEqual([]);
    const question = { id: "q", asked: "What happens?", slot: null, delivered: [], answer: null, observed: null, right: null, simulator: "not compared", note: null };
    const prediction = { ...empty.prediction, questions: [question], asked: 1, scored: 0, right: 0, accuracy: null };
    expect(resultsProblems({ ...empty, prediction }, scenario)).toEqual([]);
    expect(resultsProblems({ ...empty, prediction: { ...prediction, accuracy: 1 } }, scenario).join("\n")).toContain("results.prediction.accuracy");
  });
});
