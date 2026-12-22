/**
 * Apply one hand judgment to immutable sealed whole-deck evidence. Delivery
 * intent/cause, prediction comparison and process/UP01 are distinct inputs;
 * no source execution, static picture key or model supplies missing truth.
 */
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

import { isRecord } from "../fixtures/scenario.ts";
import { resultsProblems } from "./results.ts";
import type { Checkpoint } from "./results.ts";
import type { WholeDeckScenario } from "./scenario.ts";
import { deliveryJudgment } from "./whole-deck-delivery.ts";
import { parseWholeDeckObservations, wholeDeckCoverage } from "./whole-deck-observation.ts";
import type { WholeDeckPartGrade } from "./whole-deck-observation.ts";
import { wholeDeckProcessTotals } from "./whole-deck-process.ts";
import type { Instruments } from "./whole-deck.ts";
import { decodeValue } from "./wire.ts";

/** Only sealed raw inputs needed for hand grading; publication paths/producer callbacks are absent. */
interface GradingPacket {
  readonly results: string;
  readonly observations: string;
  readonly mapping: string;
  readonly process: string;
}
/** Bind the hand judgment to exact retained evidence, not mutable file names. */
function digest(value: string): string { return createHash("sha256").update(value).digest("hex"); }
/** An unknown field cannot replace raw mechanics through a hand-grade input. */
function closed(value: unknown, names: readonly string[], where: string): asserts value is Record<string, unknown> {
  if (!isRecord(value) || !isDeepStrictEqual(Object.keys(value).sort(), [...names].sort())) throw new Error(`${where}: unknown or missing hand-grade fields.`);
}

/** Derive final result bytes deterministically from retained raw evidence and the exact hand judgment. */
export function applyWholeDeckGrades(packet: GradingPacket, subjectEndSha256: string, scenario: WholeDeckScenario, instruments: Instruments, raw: unknown): string {
  closed(raw, ["subjectEndSha256", "mechanicalSha256", "processInputsSha256", "items", "parts", "intentShare", "checkpoints", "uptake"], "whole-deck grades");
  if (scenario.study === undefined || instruments.study === undefined || raw["subjectEndSha256"] !== subjectEndSha256 || raw["mechanicalSha256"] !== digest(packet.results) || raw["processInputsSha256"] !== digest(packet.process)) throw new Error("Hand grades do not match the retained sealed whole-deck inputs.");
  const mechanical: unknown = JSON.parse(packet.results);
  if (!isRecord(mechanical) || !isRecord(mechanical["readingTest"]) || !isRecord(mechanical["study"]) || resultsProblems(mechanical, scenario).length > 0) throw new Error("Invalid retained mechanical whole-deck result.");
  if (!isRecord(raw["items"])) throw new Error("Delivery hand grades require all 255 items.");
  const allowed = ["verdict", "evidence", "reason", "cause", "limits", "reported", "unconfirmed"];
  for (const grade of Object.values(raw["items"])) {
    if (!isRecord(grade) || Object.keys(grade).some((key) => !allowed.includes(key)) || !Array.isArray(grade["evidence"]) || grade["evidence"].length === 0 || !grade["evidence"].every((entry: unknown) => typeof entry === "string" && entry.trim() !== "") || typeof grade["reason"] !== "string" || grade["reason"].trim() === "" || grade["limits"] !== undefined && (!Array.isArray(grade["limits"]) || !grade["limits"].every((entry: unknown) => typeof entry === "string"))) throw new Error("Each delivery verdict needs its code/test/report references and rationale, separately from prediction truth.");
  }
  const delivery = deliveryJudgment(raw["items"], instruments.items.map((item) => item.id), "whole-deck-grades.json");
  if (delivery.problems.length > 0 || delivery.delivered.items !== 255) throw new Error(`Invalid delivery grades: ${delivery.problems.join("\n")}`);
  const observed = parseWholeDeckObservations(decodeValue(JSON.parse(packet.observations)), packet.mapping);
  const parts = raw["parts"];
  if (!Array.isArray(parts) || parts.length !== 74) throw new Error("Hand comparison must retain every original70 and RT23four part, including explicit unobserved reasons.");
  const grades = parts.map((part: unknown): WholeDeckPartGrade => {
    closed(part, ["part", "right", "evidence"], "prediction part grade");
    if (typeof part["part"] !== "string" || part["right"] !== null && typeof part["right"] !== "boolean" || typeof part["evidence"] !== "string" || part["evidence"].trim() === "") throw new Error("A part needs an exact identity, observed comparison or null, and retained evidence reference.");
    return { part: part["part"], right: part["right"], evidence: part["evidence"] };
  });
  const coverage = wholeDeckCoverage(observed, grades);
  if (!isDeepStrictEqual([...new Set(grades.map((grade) => grade.part))].sort(), observed.questions.flatMap((question) => question.parts.map((part) => part.id)).sort())) throw new Error("Every eligible part must be judged exactly once.");
  const checkpoints = raw["checkpoints"];
  if (!Array.isArray(checkpoints) || checkpoints.length !== scenario.checkpoints.length) throw new Error("All accepted process checkpoints must retain their exact identities.");
  for (const [index, checkpoint] of checkpoints.entries()) {
    closed(checkpoint, ["checkpoint", "result", "transcript"], "process checkpoint");
    if (checkpoint["checkpoint"] !== scenario.checkpoints[index] || checkpoint["result"] !== null && !(typeof checkpoint["result"] === "string" && ["pass", "fail", "partial"].includes(checkpoint["result"])) || checkpoint["transcript"] !== null && typeof checkpoint["transcript"] !== "string" || checkpoint["result"] !== null && (typeof checkpoint["transcript"] !== "string" || checkpoint["transcript"].trim() === "")) throw new Error("Process judgments require the exact checkpoint words and retained notes/transcript/handoff evidence.");
  }
  closed(raw["uptake"], ["id", "result", "evidence"], "uptake");
  const uptake = raw["uptake"];
  if (uptake["id"] !== "UP01" || uptake["result"] !== null && !(typeof uptake["result"] === "string" && ["pass", "fail", "partial"].includes(uptake["result"])) || uptake["evidence"] !== null && typeof uptake["evidence"] !== "string" || uptake["result"] !== null && (typeof uptake["evidence"] !== "string" || uptake["evidence"].trim() === "")) throw new Error("UP01 is a separate retained authored-test uptake assessment.");
  const final = {
    ...mechanical,
    delivered: delivery.delivered,
    readingTest: { ...mechanical["readingTest"], coverage, accuracy: coverage.original.accuracy, right: coverage.original.scored === 0 ? null : coverage.original.right, parts: coverage.original.scored === 0 ? null : coverage.original.scored, crossRight: coverage.cross.scored === 0 ? null : coverage.cross.right, crossParts: coverage.cross.scored === 0 ? null : coverage.cross.scored },
    intentShare: raw["intentShare"], checkpoints, process: wholeDeckProcessTotals(checkpoints as Checkpoint[]), study: { ...mechanical["study"], uptake },
  };
  const problems = resultsProblems(final, scenario);
  if (problems.length > 0) throw new Error(`Invalid final whole-deck hand grades:\n${problems.join("\n")}`);
  return `${JSON.stringify(final, null, 2)}\n`;
}
