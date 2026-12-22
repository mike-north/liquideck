/**
 * Publish retained grading evidence from an exact, immutable intent. An
 * interrupted publication may finish missing files, never regenerate facts
 * or replace conflicting evidence. Fixed artifact names and the caller's
 * bound results path are the only write destinations; journal paths are data.
 */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";

import { isRecord } from "../fixtures/scenario.ts";
import type { RunPaths, SubjectEnd } from "./run-dir.ts";
import { prepareScored } from "./subject-end.ts";
import { installPublicationFile as install, readPublicationFile as read } from "./immutable-file.ts";

/** Both publication boundaries retain the original and intended result bytes. */
interface Intent {
  readonly kind: "scoring" | "window";
  readonly subjectEnd: SubjectEnd;
  readonly runRecordSha256: string;
  readonly resultsFile: string;
  readonly before: string | null;
  readonly after: string;
  readonly mechanical: string;
  readonly claims: string;
  readonly proof: string;
  readonly evidence: string | null;
}

/** The journal binds exact bytes; formatting changes are conflicts too. */
function digest(value: string): string { return createHash("sha256").update(value).digest("hex"); }

/** Each boundary owns one fixed journal, never a path read from its contents. */
function journal(paths: RunPaths, kind: Intent["kind"]): string {
  return join(paths.dir, kind === "scoring" ? "scoring-publication.json" : "window-publication.json");
}

/** Parse only the closed intent shape before consulting any retained bytes. */
async function retained(paths: RunPaths, kind: Intent["kind"]): Promise<Intent | undefined> {
  const text = await read(journal(paths, kind));
  if (text === null) return undefined;
  const value: unknown = JSON.parse(text);
  const names = ["kind", "subjectEnd", "runRecordSha256", "resultsFile", "before", "after", "mechanical", "claims", "proof", "evidence"];
  if (!isRecord(value) || !isDeepStrictEqual(Object.keys(value).sort(), names.sort()) || value["kind"] !== kind || !isRecord(value["subjectEnd"]) || typeof value["runRecordSha256"] !== "string" || typeof value["resultsFile"] !== "string" || (value["before"] !== null && typeof value["before"] !== "string") || ["after", "mechanical", "claims", "proof"].some((key) => typeof value[key] !== "string") || (value["evidence"] !== null && typeof value["evidence"] !== "string")) throw new Error("Invalid publication intent.");
  return value as unknown as Intent;
}

/** Validate every existing destination and source binding before the first write. */
async function validate(paths: RunPaths, end: SubjectEnd, file: string, intent: Intent): Promise<boolean> {
  if (!isDeepStrictEqual(intent.subjectEnd, end) || intent.resultsFile !== resolve(file) || intent.runRecordSha256 !== digest(await readFile(paths.record, "utf8")) || intent.proof !== await prepareScored(paths, end, file, intent.mechanical, intent.claims)) throw new Error("Publication intent does not match this run, source and results file.");
  if ((intent.kind === "scoring" && (intent.mechanical !== intent.after || intent.evidence !== null)) || (intent.kind === "window" && (intent.evidence === null || intent.before === null))) throw new Error("Invalid publication artifact roles.");
  const [mechanical, claims, proof, result, evidence] = await Promise.all([read(join(paths.dir, "mechanical-results.json")), read(join(paths.dir, "window-claims.json")), read(join(paths.dir, "sealed-scored.json")), read(file), read(join(paths.dir, "window-evidence.json"))]);
  const complete = intent.kind === "scoring" && proof !== null;
  for (const [actual, expected] of [[mechanical, intent.mechanical], [claims, intent.claims], [proof, intent.proof]]) {
    if (actual !== expected && (actual !== null || intent.kind === "window" || complete)) throw new Error("Conflicting retained publication evidence.");
  }
  if (result !== intent.after && (complete || result !== intent.before)) throw new Error("Conflicting publication result bytes.");
  if (intent.kind === "window" && evidence !== null && evidence !== intent.evidence) throw new Error("Conflicting retained manual evidence.");
  if (intent.kind === "scoring" && evidence !== null) throw new Error("Manual evidence cannot precede sealed publication.");
  return complete;
}

/** Finish an already validated intent; every immutable existing file remains byte-identical. */
async function finish(paths: RunPaths, file: string, intent: Intent): Promise<void> {
  await install(journal(paths, intent.kind), `${JSON.stringify(intent)}\n`);
  if (intent.kind === "scoring") {
    await install(join(paths.dir, "mechanical-results.json"), intent.mechanical);
    await install(join(paths.dir, "window-claims.json"), intent.claims);
  } else {
    if (intent.evidence === null) throw new Error("Manual publication requires evidence.");
    await install(join(paths.dir, "window-evidence.json"), intent.evidence);
  }
  await install(file, intent.after, intent.before);
  if (intent.kind === "scoring") await install(join(paths.dir, "sealed-scored.json"), intent.proof);
}

/** A pending sealed intent can finish without loading a deck or asking a reader. */
export async function recoverScored(paths: RunPaths, end: SubjectEnd, file: string): Promise<boolean> {
  const intent = await retained(paths, "scoring");
  if (intent === undefined) return false;
  if (await validate(paths, end, file, intent)) return false;
  await finish(paths, file, intent);
  return true;
}

/** A composing observer carries its original admitted target bytes through this sealed publication boundary. */
export async function publishAdmittedScored(paths: RunPaths, end: SubjectEnd, file: string, results: string, claims: string, before: string | null): Promise<void> {
  const intent: Intent = { kind: "scoring", subjectEnd: end, runRecordSha256: digest(await readFile(paths.record, "utf8")), resultsFile: resolve(file), before, after: results, mechanical: results, claims, proof: await prepareScored(paths, end, file, results, claims), evidence: null };
  await validate(paths, end, file, intent);
  await finish(paths, file, intent);
}

/** Count scoring admits its target at its existing publication boundary; its caller contract remains unchanged. */
export async function publishScored(paths: RunPaths, end: SubjectEnd, file: string, results: string, claims: string): Promise<void> {
  await publishAdmittedScored(paths, end, file, results, claims, await read(file));
}

/** Recovery derives the same manual judgment from its retained pre-publication input. */
export async function windowPublicationInput(paths: RunPaths, end: SubjectEnd, file: string): Promise<string> {
  const intent = await retained(paths, "window");
  if (intent !== undefined) {
    await validate(paths, end, file, intent);
    if (intent.before === null) throw new Error("Manual publication has no original results.");
    return intent.before;
  }
  const current = await read(file);
  if (current === null) throw new Error("Manual publication requires retained results.");
  return current;
}

/** A repeated supplied judgment must reproduce the exact original publication intent. */
export async function publishWindow(paths: RunPaths, end: SubjectEnd, file: string, before: string, after: string, evidence: string): Promise<void> {
  const mechanical = await read(join(paths.dir, "mechanical-results.json"));
  const claims = await read(join(paths.dir, "window-claims.json"));
  const proof = await read(join(paths.dir, "sealed-scored.json"));
  if (mechanical === null || claims === null || proof === null) throw new Error("Manual publication requires sealed evidence.");
  const intent: Intent = { kind: "window", subjectEnd: end, runRecordSha256: digest(await readFile(paths.record, "utf8")), resultsFile: resolve(file), before, after, mechanical, claims, proof, evidence };
  const previous = await retained(paths, "window");
  if (previous !== undefined && !isDeepStrictEqual(previous, intent)) throw new Error("Manual publication differs from its retained intent.");
  await validate(paths, end, file, intent);
  await finish(paths, file, intent);
}
