/**
 * Retained whole-deck observations are a closed evidence corpus, not a bag
 * of optional grader claims. Supported parts must all have actual complete
 * snapshots; only the accepted world-effect portions are unobserved.
 */
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

import { isRecord } from "../fixtures/scenario.ts";
import { WHOLE_DECK_PARTS } from "./whole-deck-observer.ts";
import type { WholeDeckEvent, WholeDeckObservations, WholeDeckObservedPart, WholeDeckQuestionObservation, WholeDeckTrace } from "./whole-deck-observer.ts";
import { wholeDeckPageRoles } from "./whole-deck-mapping.ts";
import { SCORING_ZONE } from "./truth.ts";
import { WHOLE_DECK_CONTRACT } from "./whole-deck-protocol.ts";
import { encodeValue, parseRequest, parseSnapshot } from "./wire.ts";

/** Coverage and accuracy have separate denominators; unknown truth never contributes a zero or a correct answer. */
export interface WholeDeckCoveragePartition {
  readonly eligible: number;
  readonly observed: number;
  readonly scored: number;
  readonly right: number;
  readonly coverage: number;
  readonly accuracy: number | null;
  readonly unobserved: readonly { readonly part: string; readonly reason: string }[];
}
/** Original, cross-layer and RT23 results stay independently visible. */
export interface WholeDeckCoverage {
  readonly original: WholeDeckCoveragePartition;
  readonly cross: WholeDeckCoveragePartition;
  readonly rt23: WholeDeckCoveragePartition;
}
/** A hand comparison refers to a retained part and reader answer, never an authored/static key. */
export interface WholeDeckPartGrade {
  readonly part: string;
  readonly right: boolean | null;
  readonly evidence: string;
}

/** Unknown fields cannot silently change an evidence identity. */
function closed(value: unknown, fields: readonly string[], where: string): asserts value is Record<string, unknown> {
  if (!isRecord(value) || !isDeepStrictEqual(Object.keys(value).sort(), [...fields].sort())) throw new Error(`${where}: malformed whole-deck observations.`);
}
/** Validate inert trace events with the private transport's existing bounds and value rules. */
function event(raw: unknown): WholeDeckEvent {
  if (!isRecord(raw) || typeof raw["op"] !== "string") throw new Error("Malformed observation event.");
  const fields: Record<string, readonly string[]> = {
    start: ["at"], serve: ["source", "family", "variant", "value"], emit: ["source", "family", "variant", "value"], fail: ["source", "message"], disconnect: ["source", "message"], refresh: ["reason"], tap: ["row", "column"], hold: ["row", "column"], dialPress: ["number"], dialHold: ["number"], dialTurn: ["number", "ticks"], advance: ["ms"], flipTo: ["page"], failRun: ["action", "message", "outcome", "error"],
  };
  const expected = Object.hasOwn(fields, raw["op"]) ? fields[raw["op"]] : undefined;
  if (expected === undefined) throw new Error("Unknown observation operation.");
  closed(raw, ["op", ...expected], "event");
  const op = raw["op"];
  if (op === "serve" || op === "emit") {
    if (["source", "family", "variant"].some((key) => typeof raw[key] !== "string" || raw[key].length === 0)) throw new Error("Malformed delivered report identity.");
    parseRequest(JSON.stringify({ id: 0, op, deck: 0, source: 0, value: encodeValue(raw["value"]) }));
  } else if (op === "fail" || op === "disconnect") {
    if (typeof raw["source"] !== "string" || raw["source"].length === 0 || typeof raw["message"] !== "string" || raw["message"].length === 0) throw new Error("Malformed failed source identity.");
  } else if (op === "refresh") {
    if (typeof raw["reason"] !== "string" || raw["reason"].length === 0) throw new Error("An observation refresh needs its preserved-state reason.");
  } else if (op === "failRun") {
    if (raw["outcome"] !== "injected" && raw["outcome"] !== "unavailable" || raw["outcome"] === "injected" && raw["error"] !== null || raw["outcome"] === "unavailable" && typeof raw["error"] !== "string") throw new Error("Malformed recorded action-failure injection outcome.");
    parseRequest(JSON.stringify({ id: 0, op, deck: 0, action: raw["action"], message: raw["message"] }));
  } else {
    parseRequest(JSON.stringify({ id: 0, ...(op === "start" ? {} : { deck: 0 }), ...raw }));
  }
  return raw as unknown as WholeDeckEvent;
}

/** Validate a complete retained corpus before recovery or a final hand comparison can consume it. */
export function parseWholeDeckObservations(raw: unknown, mappingBytes: string): WholeDeckObservations {
  const mappingSha256 = createHash("sha256").update(mappingBytes).digest("hex");
  const pages = wholeDeckPageRoles(JSON.parse(mappingBytes));
  closed(raw, ["contract", "zone", "mappingSha256", "questions"], "observations");
  if (raw["contract"] !== WHOLE_DECK_CONTRACT || raw["zone"] !== SCORING_ZONE || raw["mappingSha256"] !== mappingSha256 || !Array.isArray(raw["questions"]) || raw["questions"].length !== 23) throw new Error("The observations corpus must bind the admitted mapping and all 23 questions.");
  const questions = raw["questions"].map((question: unknown, index): WholeDeckQuestionObservation => {
    const id = `RT${String(index + 1).padStart(2, "0")}`;
    closed(question, ["id", "traces", "parts"], id);
    if (question["id"] !== id || !Array.isArray(question["traces"]) || question["traces"].length === 0 || !Array.isArray(question["parts"])) throw new Error(`${id}: incomplete observation identity/trace/parts.`);
    const traces = question["traces"].map((entry: unknown, step): WholeDeckTrace => {
      closed(entry, ["event", "snapshot"], `${id} trace`);
      const delivered = event(entry["event"]);
      if ((step === 0) !== (delivered.op === "start")) throw new Error("Every question requires exactly one independent initial start.");
      const snapshot = parseSnapshot(entry["snapshot"]);
      if (snapshot.pictures === undefined) throw new Error("Whole-deck observations need complete key/dial/strip trees.");
      return { event: delivered, snapshot };
    });
    const started = traces[0]?.event;
    const expectedAt = id === "RT13" ? "2026-11-02T13:35:00" : id === "RT14" ? "2026-11-02T11:27:00" : id === "RT21" ? "2026-11-07T10:00:00" : "2026-11-02T10:40:00";
    if (started?.op !== "start" || started.at !== expectedAt) throw new Error(`${id}: observation clock does not match the preserved setup.`);
    const wanted = WHOLE_DECK_PARTS.filter((part) => part.question === id);
    if (question["parts"].length !== wanted.length) throw new Error(`${id}: incomplete observed parts.`);
    const parts = question["parts"].map((part: unknown, position): WholeDeckObservedPart => {
      closed(part, ["id", "question", "kind", "ordinal", "cross", "worldLimited", "status", "reason", "trace", "targets", "dispatches"], `${id} part`);
      const spec = wanted[position];
      const reason = part["reason"];
      const subjectUnavailable = part["status"] === "unobserved" && typeof reason === "string" && reason.length > 0 && (
        spec?.id === "RT10.shows.2" && (
          reason.startsWith("No floor-toggle dispatch was emitted") && traces.some((entry, at) => entry.event.op === "tap" && entry.event.row === 0 && entry.event.column === 3 && isDeepStrictEqual(entry.snapshot.fired, traces[at - 1]?.snapshot.fired)) ||
          reason.startsWith("The emitted floor-toggle run was not open to fail") && traces.some((entry) => entry.event.op === "failRun" && entry.event.outcome === "unavailable")
        ) ||
        spec?.question === "RT23" && spec.kind === "shows" && traces[0]?.snapshot.page !== pages.Work && reason.startsWith("The fresh deck started on ") && traces.every((entry) => entry.snapshot.page === traces[0]?.snapshot.page && entry.event.op !== "flipTo")
      );
      if (spec === undefined || !isDeepStrictEqual({ id: part["id"], question: part["question"], kind: part["kind"], ordinal: part["ordinal"], cross: part["cross"], worldLimited: part["worldLimited"] }, spec) || (spec.worldLimited ? part["status"] !== "unobserved" || typeof reason !== "string" || reason.length === 0 : !subjectUnavailable && (part["status"] !== "observed" || reason !== null)) || typeof part["trace"] !== "number" || !Number.isSafeInteger(part["trace"]) || part["trace"] < 0 || part["trace"] >= traces.length || !Array.isArray(part["targets"]) || !part["targets"].every((target: unknown) => typeof target === "string" && target.length > 0) || !Array.isArray(part["dispatches"])) throw new Error(`${id}: part differs from the accepted observed/unobserved manifest.`);
      const snapshot = traces[part["trace"]]?.snapshot;
      if (snapshot === undefined) throw new Error("Part trace is unavailable.");
      const dispatches = part["dispatches"];
      const actual = snapshot.fired;
      if (spec.kind === "shows" ? part["targets"].length === 0 || dispatches.length !== 0 : part["targets"].length !== 0 || !Array.from({ length: actual.length + 1 }, (_, offset) => isDeepStrictEqual(actual.slice(offset, offset + dispatches.length), dispatches)).some(Boolean)) throw new Error("Part dispatch/picture references do not match their actual trace.");
      return { ...spec, status: spec.worldLimited || subjectUnavailable ? "unobserved" : "observed", reason: spec.worldLimited || subjectUnavailable ? String(reason) : null, trace: part["trace"], targets: part["targets"] as string[], dispatches: dispatches as WholeDeckObservedPart["dispatches"] };
    });
    return { id, traces, parts };
  });
  return { contract: WHOLE_DECK_CONTRACT, zone: SCORING_ZONE, mappingSha256, questions };
}

/** Compute independent coverage/score partitions from actual observations and explicit optional hand judgments. */
export function wholeDeckCoverage(observations: WholeDeckObservations, grades: readonly WholeDeckPartGrade[] = []): WholeDeckCoverage {
  const parts = observations.questions.flatMap((question) => question.parts);
  const scored = new Map<string, WholeDeckPartGrade>();
  for (const grade of grades) {
    const part = parts.find((entry) => entry.id === grade.part);
    if (part === undefined || scored.has(grade.part) || typeof grade.evidence !== "string" || grade.evidence.trim() === "" || grade.right !== null && typeof grade.right !== "boolean" || part.status === "unobserved" && grade.right !== null) throw new Error("Part grades must identify retained truth exactly once; unobserved parts cannot be scored.");
    scored.set(grade.part, grade);
  }
  const total = (group: readonly WholeDeckObservedPart[]): WholeDeckCoveragePartition => {
    const judged = group.filter((part) => typeof scored.get(part.id)?.right === "boolean");
    const right = judged.filter((part) => scored.get(part.id)?.right === true).length;
    const observed = group.filter((part) => part.status === "observed").length;
    return { eligible: group.length, observed, scored: judged.length, right, coverage: observed / group.length, accuracy: judged.length === 0 ? null : right / judged.length, unobserved: group.flatMap((part) => part.reason === null ? [] : [{ part: part.id, reason: part.reason }]) };
  };
  return { original: total(parts.filter((part) => part.question !== "RT23")), cross: total(parts.filter((part) => part.cross)), rt23: total(parts.filter((part) => part.question === "RT23")) };
}

/** Validate prospective result summaries without letting a truncated denominator redefine the study. */
export function wholeDeckCoverageProblems(raw: unknown): string[] {
  if (!isRecord(raw) || Object.keys(raw).sort().join(",") !== "cross,original,rt23") return ["results.readingTest.coverage must retain original, cross and RT23 partitions."];
  const problems: string[] = [];
  for (const [name, eligible] of [["original", 70], ["cross", 27], ["rt23", 4]] as const) {
    const value = raw[name];
    if (!isRecord(value) || Object.keys(value).sort().join(",") !== "accuracy,coverage,eligible,observed,right,scored,unobserved" || value["eligible"] !== eligible) {
      problems.push(`results.readingTest.coverage.${name} must retain ${String(eligible)} eligible parts.`); continue;
    }
    const { observed, scored, right, coverage, accuracy, unobserved } = value;
    if (typeof observed !== "number" || !Number.isSafeInteger(observed) || typeof scored !== "number" || !Number.isSafeInteger(scored) || typeof right !== "number" || !Number.isSafeInteger(right) || right < 0 || right > scored || scored > observed || observed > eligible || coverage !== observed / eligible || accuracy !== (scored === 0 ? null : right / scored) || !Array.isArray(unobserved) || unobserved.length !== eligible - observed) {
      problems.push(`results.readingTest.coverage.${name} has inconsistent observed/scored/eligible counts.`); continue;
    }
    const ids = new Set<string>();
    const allowed = WHOLE_DECK_PARTS.filter((part) => name === "original" ? part.question !== "RT23" : name === "cross" ? part.cross : part.question === "RT23");
    for (const entry of unobserved) {
      if (!isRecord(entry) || Object.keys(entry).sort().join(",") !== "part,reason" || typeof entry["part"] !== "string" || !allowed.some((part) => part.id === entry["part"]) || ids.has(entry["part"]) || typeof entry["reason"] !== "string" || entry["reason"].trim() === "") problems.push(`results.readingTest.coverage.${name} must identify each unobserved part/reason once.`);
      else ids.add(entry["part"]);
    }
  }
  return problems;
}
