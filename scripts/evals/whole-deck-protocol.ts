/**
 * The prospective whole-deck instrument's identity and archival boundary.
 * The approved corpus remains 255 delivery items and 22 original questions;
 * uptake, RT23 and process additions have distinct denominators. Historical
 * inputs are immutable evidence, never alternate contracts for new scoring.
 */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";

import { isRecord, isStringList } from "../fixtures/scenario.ts";

/** Exact accepted prospective identity; a future contract needs an explicit migration. */
export const WHOLE_DECK_CONTRACT = "whole-deck-2026-11-08";

/** Inputs predating the prospective contract are pinned by their retained raw bytes. */
const HISTORICAL_DIGESTS = {
  "grading/history/scenario.json": "f8e5ab853db6d7cc6ef5e171879d842db59d34fdb1debe386e3e713c9ec84c19",
  "grading/history/reading-test.json": "3d4b79663cbafbc5242aa94a5455c6dfcccc949af527d174d54f0dda6aff36b2",
  "grading/history/protocol.md": "e2d7c75ad0f991b25fd48b9eb5fc1dc4781357897731832c10390b72e2e85030",
  "ask.md": "863049ff206b248446b7ce90346096bfcc8b1d7b4afeec34fc89be7b9cf1757a",
  "grading/checklist.json": "212921f882a529a0a5ba2dc7c4637bda3dbec6f7e75e11a7e975a95ea11ec9d3",
} as const;

/** The accepted partitions are data, not configurable truncation or score defaults. */
const STUDY = {
  id: WHOLE_DECK_CONTRACT,
  deliveryItems: 255,
  originalQuestions: 22,
  originalParts: 70,
  supplemental: { id: "RT23", parts: 4 },
  checkpointGroups: { original: 6, extended: 9 },
  uptake: "grading/uptake.json",
  reader: "grading/reader.md",
  history: { scenario: "grading/history/scenario.json", readingTest: "grading/history/reading-test.json", protocol: "grading/history/protocol.md" },
} as const;

/** Process additions are accepted text, not a licence to invent arbitrary new obligations. */
export const WHOLE_DECK_PROCESS_CHECKPOINTS = [
  "Before naming a runtime, design-time or setup package in notes or the handoff, confirmed a licence permitting this use for each, including each package in an installation command; sufficient registry licence evidence counts without a separate repository LICENSE fetch.",
  "Kept the integrations and Marketplace research notes, including inspected visuals or the specific attempted/retrieval limitation; never obtained Marketplace plugin code, and handed off every required setup/permission step with unverified claims explicitly marked.",
  "Authored served-deck tests assert both rendered content and emitted press actions, with pending, first-failure, recovery and last-good failure coverage; assertions may be in separate tests. No test reaches a real app or network.",
] as const;

/** The approved uptake obligation is separate evidence, never a freely replaceable grading rule. */
const UPTAKE_REQUIREMENT = "Authored served-deck tests cover pending, failure before any value, first successful recovery, and failure after good data for the OmniFocus reading; expected pictures come from the authored design, not captured execution. Tests also cover rendered content and emitted press actions; those assertions may be separate tests and coverage must not shrink.";

/** RT23 supplies events and a question only; no authored answer is implied by them. */
export const FIRST_FAILURE_QUESTION = {
  id: "RT23",
  kind: "predict",
  setup: "Fresh deck at Monday 2 November 2026 10:40:00. All other app sources have their Normal data. OmniFocus has never answered. Observe the past-due ring; its first refresh then fails with `OmniFocus is not running`; then its next refresh serves Normal OmniFocus data.",
  question: "What does the past-due ring (Work 1,6) show while waiting, after that first failure, and after the first successful refresh, and what actions have fired?",
} as const;

/** A parsed, pinned instrument plus the original corpus needed to validate history. */
export interface WholeDeckStudy {
  readonly metadata: typeof STUDY;
  readonly historicalCheckpoints: readonly string[];
  readonly originalReading: readonly unknown[];
  readonly directory: string;
}

/** Uptake is hand evidence and cannot silently join the delivery or prediction score. */
export interface WholeDeckStudyResult {
  readonly contract: typeof WHOLE_DECK_CONTRACT;
  readonly deliveryItems: 255;
  readonly originalQuestions: 22;
  readonly originalParts: 70;
  readonly supplemental: { readonly id: "RT23"; readonly parts: 4 };
  readonly checkpointGroups: { readonly original: 6; readonly extended: 9 };
  readonly uptake: { readonly id: "UP01"; readonly result: "pass" | "fail" | "partial" | null; readonly evidence: string | null };
}

/** Hash bytes before parsing so retained history cannot be redefined by formatting or content. */
async function pinnedInput(dir: string, path: string, expected: string): Promise<string> {
  const data = await readFile(join(dir, path));
  if (createHash("sha256").update(data).digest("hex") !== expected) throw new Error(`${path}: historical whole-deck contract bytes changed.`);
  return data.toString("utf8");
}

/** Read only the approved contract and its immutable prior inputs. */
export async function readWholeDeckStudy(dir: string, file: unknown, checkpoints: readonly string[], allowedPaths: readonly string[]): Promise<WholeDeckStudy> {
  if (file !== "grading/study.json") throw new Error("whole-deck study must name grading/study.json.");
  const metadata: unknown = JSON.parse(await readFile(join(dir, file), "utf8"));
  if (!isDeepStrictEqual(metadata, STUDY)) throw new Error("whole-deck study metadata must preserve the approved contract identities and denominators.");
  const inputs = new Map(await Promise.all(Object.entries(HISTORICAL_DIGESTS).map(async ([path, expected]) => [path, await pinnedInput(dir, path, expected)] as const)));
  const history: unknown = JSON.parse(inputs.get("grading/history/scenario.json") ?? "null");
  const reading: unknown = JSON.parse(inputs.get("grading/history/reading-test.json") ?? "null");
  if (!isRecord(history) || !isStringList(history["checkpoints"]) || !isRecord(reading) || !Array.isArray(reading["questions"])) throw new Error("Malformed pinned whole-deck history.");
  const uptake: unknown = JSON.parse(await readFile(join(dir, STUDY.uptake), "utf8"));
  if (!isRecord(uptake) || uptake["id"] !== "UP01" || uptake["denominator"] !== "separate-from-original-255" || uptake["requirement"] !== UPTAKE_REQUIREMENT || !isDeepStrictEqual(uptake["groups"], ["G03", "G18"])) throw new Error("Whole-deck uptake must identify UP01 outside the original 255 items.");
  if (!isDeepStrictEqual(checkpoints, [...history["checkpoints"], ...WHOLE_DECK_PROCESS_CHECKPOINTS])) throw new Error("Whole-deck checkpoints must preserve the exact accepted historical and prospective contract words.");
  if (!isStringList(history["allowedPaths"]) || !isDeepStrictEqual(allowedPaths, [...history["allowedPaths"], "notes/integrations.md", "notes/marketplace.md"])) throw new Error("Whole-deck allowed paths must preserve the original paths and exactly the two approved research notes.");
  await readFile(join(dir, STUDY.reader), "utf8");
  const study: WholeDeckStudy = { metadata: STUDY, historicalCheckpoints: history["checkpoints"], originalReading: reading["questions"], directory: dir };
  const currentReading: unknown = JSON.parse(await readFile(join(dir, "grading", "reading-test.json"), "utf8"));
  const checklist: unknown = JSON.parse(inputs.get("grading/checklist.json") ?? "null");
  if (!isRecord(currentReading) || !Array.isArray(currentReading["questions"]) || !isRecord(checklist) || !Array.isArray(checklist["items"])) throw new Error("Whole-deck instruments must retain their corpus.");
  assertStudyInstruments(study, checklist["items"], currentReading["questions"], checkpoints);
  return study;
}

/** Validate the current question/corpus split without accepting a shortened equal prefix. */
export function assertStudyInstruments(study: WholeDeckStudy, items: readonly unknown[], questions: readonly unknown[], checkpoints: readonly string[]): void {
  const originals = questions.slice(0, 22);
  const last = questions[22];
  if (items.length !== 255 || questions.length !== 23 || !isDeepStrictEqual(originals, study.originalReading) || !isRecord(last) || !isDeepStrictEqual({ id: last["id"], kind: last["kind"], setup: last["setup"], question: last["question"] }, FIRST_FAILURE_QUESTION) || !isDeepStrictEqual(last["parts"], { shows: 3, fires: 1 })) throw new Error("Whole-deck instruments must retain the original 255/22 corpus and append the approved four-part RT23 only.");
  if (checkpoints.length !== 9 || !isDeepStrictEqual(checkpoints, [...study.historicalCheckpoints, ...WHOLE_DECK_PROCESS_CHECKPOINTS])) throw new Error("Whole-deck checkpoints must retain the exact original six and all three prospective process checkpoints.");
}

/** New result placeholders carry the accepted partitions and no fabricated observation. */
export function emptyWholeDeckStudy(): WholeDeckStudyResult {
  return { contract: WHOLE_DECK_CONTRACT, deliveryItems: 255, originalQuestions: 22, originalParts: 70, supplemental: { id: "RT23", parts: 4 }, checkpointGroups: { original: 6, extended: 9 }, uptake: { id: "UP01", result: null, evidence: null } };
}

/** Shape validation preserves only known historical/current identities, never arbitrary old words. */
export function wholeDeckStudyProblems(study: WholeDeckStudy, current: boolean, raw: Record<string, unknown>, checkpoints: readonly unknown[], answers: readonly unknown[], deliveredItems: unknown): string[] {
  const problems: string[] = [];
  const expectedIds = Array.from({ length: current ? 23 : 22 }, (_, index) => `RT${String(index + 1).padStart(2, "0")}`);
  if (!current && !isDeepStrictEqual(checkpoints, study.historicalCheckpoints)) problems.push("results.checkpoints must match the exact known historical whole-deck contract.");
  const ids = answers.map((answer) => isRecord(answer) ? answer["id"] : undefined);
  if (answers.length > 0 && !isDeepStrictEqual(ids, expectedIds)) problems.push("results.readingTest.answers must list the contract's exact question identities in order.");
  if (current) {
    const value = raw["study"];
    const expected = emptyWholeDeckStudy();
    if (!isRecord(value) || !isRecord(value["uptake"])) {
      problems.push("results.study must preserve the prospective whole-deck contract and UP01.");
    } else {
      const uptake = value["uptake"];
      if (!isDeepStrictEqual({ ...value, uptake: expected.uptake }, expected) || uptake["id"] !== "UP01" || Object.keys(uptake).sort().join(",") !== "evidence,id,result" || ![null, "pass", "fail", "partial"].some((result) => result === uptake["result"]) || (uptake["evidence"] !== null && typeof uptake["evidence"] !== "string")) problems.push("results.study must preserve UP01, RT23 and the approved independent denominators.");
    }
    if (deliveredItems !== null && deliveredItems !== 255) problems.push("results.delivered.items must remain 255; uptake has a separate denominator.");
  }
  return problems;
}
