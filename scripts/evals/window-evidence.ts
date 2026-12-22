/**
 * Finalize explicit windows computed inside a source, beyond the served
 * data boundary. This consumes retained sealed observations and a human's
 * source inspection; it never runs a deck, calls a reader or infers source
 * semantics from syntax. Exact quotes locate that manual judgment in the
 * frozen source. All other mechanical facts retain their original values.
 */
import { constants } from "node:fs";
import { lstat, open, readFile } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";

import { isRecord } from "../fixtures/scenario.ts";
import { ARM } from "./arms.ts";
import { publishWindow, windowPublicationInput } from "./evidence-publication.ts";
import { resultsProblems } from "./results.ts";
import type { CountKeysResults } from "./results.ts";
import { readRunRecord } from "./run-dir.ts";
import type { RunPaths } from "./run-dir.ts";
import { readAgentScenario } from "./scenario.ts";
import { assertObserverCwd, assertScored, OBSERVER_CWD } from "./subject-end.ts";

/** Verify an exact line quotation, without following any symlink in its path. */
async function checkCitation(paths: RunPaths, citation: unknown): Promise<void> {
  if (!isRecord(citation)) throw new Error("A window needs source citations.");
  const { file, firstLine, lastLine, quote } = citation;
  if (typeof file !== "string" || !file.startsWith("src/sources/") || file.includes("\\") || file.split("/").some((part) => part === "" || part === "." || part === "..")) throw new Error("Citations must name a file inside src/sources without traversal.");
  if (typeof firstLine !== "number" || !Number.isInteger(firstLine) || firstLine < 1 || typeof lastLine !== "number" || !Number.isInteger(lastLine) || lastLine < firstLine || typeof quote !== "string" || quote.trim() === "") throw new Error("A citation needs a nonempty exact quote and valid line range.");
  let target = paths.project;
  for (const part of file.split("/")) {
    target = join(target, part);
    if ((await lstat(target)).isSymbolicLink()) throw new Error("A source citation must not traverse a symlink.");
  }
  const source = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW);
  let code: string;
  try { code = await source.readFile("utf8"); } finally { await source.close(); }
  const lines = code.split("\n");
  if (lastLine > lines.length || lines.slice(firstLine - 1, lastLine).join("\n") !== quote) throw new Error(`Citation does not match frozen source ${file}:${String(firstLine)}-${String(lastLine)}.`);
}

/**
 * Apply manual evidence to one prospective run. Only a pending-window key
 * verdict may become a pass; real failures and unreadable counts remain so.
 * The initial sealed record and claim manifest are never rewritten.
 */
export async function finalizeWindows(paths: RunPaths, resultsFile: string, evidence: unknown): Promise<void> {
  assertObserverCwd();
  const record = await readRunRecord(paths);
  await assertScored(paths, record.subjectEnd, resultsFile);
  if (record.arm !== ARM || record.subjectEnd === undefined) throw new Error("Historical runs cannot be finalized.");
  const scenario = await readAgentScenario(join(OBSERVER_CWD, "scenarios", record.scenario));
  if (scenario.grading !== "count-keys") throw new Error("Window finalization requires a count-keys scenario.");
  const mechanical = JSON.parse(await readFile(join(paths.dir, "mechanical-results.json"), "utf8")) as CountKeysResults;
  const before = await windowPublicationInput(paths, record.subjectEnd, resultsFile);
  const current = JSON.parse(before) as CountKeysResults;
  for (const result of [mechanical, current]) {
    if (resultsProblems(result, scenario).length > 0 || result.arm !== ARM || result.run.commit !== record.commit || result.checkpoints.some((entry, index) => entry.checkpoint !== scenario.checkpoints[index])) throw new Error("Only current prospective results from this exact run may be finalized.");
  }
  if (!isDeepStrictEqual(current.run, mechanical.run) || !isDeepStrictEqual(current.checks, mechanical.checks) || !isDeepStrictEqual(current.prediction, mechanical.prediction)) throw new Error("Result mechanics differ from the retained sealed record.");
  const manifest: unknown = JSON.parse(await readFile(join(paths.dir, "window-claims.json"), "utf8"));
  if (!isRecord(manifest) || !Array.isArray(manifest["claims"]) || manifest["claims"].length === 0 || typeof manifest["pendingOnly"] !== "boolean") throw new Error("No retained pending window claims exist.");
  if (!isRecord(evidence) || evidence["subjectEndSha256"] !== record.subjectEnd.manifestSha256 || !Array.isArray(evidence["windows"]) || evidence["windows"].length !== manifest["claims"].length) throw new Error("Window evidence does not match this subject-end digest and claims.");
  const judgments = evidence["windows"];
  const states: string[] = [];
  let matches = true;
  for (const [index, claim] of manifest["claims"].entries()) {
    const judgment: unknown = judgments[index];
    if (!isRecord(claim) || typeof claim["state"] !== "string" || !isRecord(judgment) || !isDeepStrictEqual(judgment["claim"], claim) || typeof judgment["matches"] !== "boolean" || typeof judgment["rationale"] !== "string" || judgment["rationale"].trim() === "" || !Array.isArray(judgment["citations"]) || judgment["citations"].length === 0) throw new Error("Each window needs the exact state/source/interval claim, a manual judgment, rationale and citations.");
    for (const citation of judgment["citations"]) await checkCitation(paths, citation);
    states.push(claim["state"]);
    matches &&= judgment["matches"];
  }
  const keys = current.checks.find((check) => check.check === "keys");
  if (keys === undefined) throw new Error("The sealed record has no key verdict.");
  const finalized = keys.ok === false ? keys : !matches
    ? { check: "keys", ok: false, message: `keys: manual source verification rejects the named interval for ${states.join(", ")}; see window-evidence.json and the retained sealed observations.` }
    : manifest["pendingOnly"] && keys.ok === null
      ? { check: "keys", ok: true, message: `keys: retained sealed count/render/press observations passed; explicit intervals for ${states.join(", ")} passed manual source verification (window-evidence.json).` }
      : keys;
  await assertScored(paths, record.subjectEnd, resultsFile);
  await publishWindow(paths, record.subjectEnd, resultsFile, before, `${JSON.stringify({ ...current, checks: current.checks.map((check) => check === keys ? finalized : check) }, null, 2)}\n`, `${JSON.stringify(evidence, null, 2)}\n`);
}
