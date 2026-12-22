/** Record data for synthetic scoring tests that start at the completed-turn boundary. */
import { TURN_CLAIM_PROTOCOL, writeRunRecord } from "./run-dir.ts";
import type { RunPaths, RunRecord } from "./run-dir.ts";
import { freezeSubject } from "./subject-end.ts";

/** One clean synthetic turn establishes the provenance expected by production readers. @internal */
export async function syntheticTurn(paths: RunPaths): Promise<Pick<RunRecord, "turnClaimProtocol" | "turns"> & { readonly subjectEnd: NonNullable<RunRecord["subjectEnd"]> }> {
  const at = new Date().toISOString();
  return {
    turnClaimProtocol: TURN_CLAIM_PROTOCOL,
    turns: [{ line: "synthetic prompt", startedAt: at, durationMs: 0, costUsd: 0, modelTurns: 1, isError: false }],
    subjectEnd: { ...await freezeSubject(paths, at), turnNumber: 1 },
  };
}

/** Publish a minimal synthetic run for tests concerned only with source evidence. @internal */
export async function recordSyntheticTurn(paths: RunPaths): Promise<RunRecord> {
  const evidence = await syntheticTurn(paths);
  const record: RunRecord = { scenario: "omnifocus-counts", arm: "jsx", fixture: "counter-only", commit: "synthetic-source", preparedAt: evidence.subjectEnd.at, ...evidence };
  await writeRunRecord(paths, record);
  return record;
}
