/**
 * The subject's filesystem is evidence. Every entry, including installed
 * and hidden files, is frozen outside the project after a clean subject turn.
 * Continuation and grading require that snapshot and a released turn claim.
 * Identity includes contents and mutation metadata. Reads may change atime,
 * and links are recorded without following them.
 */
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, readFile, readdir, readlink, rm, rmdir, writeFile } from "node:fs/promises";
import { realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";

import { isRecord } from "../fixtures/scenario.ts";
import { readRunRecord, TURN_CLAIM_PROTOCOL } from "./run-dir.ts";
import type { RunPaths, RunRecord, SubjectEnd } from "./run-dir.ts";

/** The sole cwd for observer commands; study paths are always absolute. */
export const OBSERVER_CWD = realpathSync(new URL("../../", import.meta.url));

/** An entry's identity and mutation metadata; reads may change atime freely. */
interface Entry {
  readonly kind: "file" | "directory" | "link";
  readonly value: string;
  readonly mtime: string;
  readonly ctime: string;
  readonly mode: string;
  readonly inode: string;
}

/** Hashes evidence without retaining its bytes in the run record. */
function digest(value: string | Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

/** Refuse a command launched from anywhere but this checkout's physical root. */
export function assertObserverCwd(cwd = process.cwd()): void {
  if (realpathSync(cwd) !== OBSERVER_CWD) {
    throw new Error(`Grading and observation require worktree cwd ${OBSERVER_CWD}, with absolute study paths.`);
  }
}

/** Read all entries without following symbolic links or ignoring any subtree. */
async function entries(project: string, endedAt: string): Promise<Record<string, Entry>> {
  const found: Record<string, Entry> = {};
  const endMs = Date.parse(endedAt);
  if (!Number.isFinite(endMs)) throw new Error("Invalid subject end time.");
  const visit = async (path: string, name: string): Promise<void> => {
    const stat = await lstat(path, { bigint: true });
    // ISO timestamps record milliseconds; the snapshot retains nanosecond
    // precision to detect subsequent writes within that same millisecond.
    if (stat.mtimeNs / 1_000_000n > BigInt(endMs) || stat.ctimeNs / 1_000_000n > BigInt(endMs)) {
      throw new Error(`${path} changed after the subject ended at ${endedAt}.`);
    }
    const kind = stat.isSymbolicLink() ? "link" : stat.isDirectory() ? "directory" : stat.isFile() ? "file" : undefined;
    if (kind === undefined) throw new Error(`Cannot freeze unsupported project entry ${path}.`);
    let value = kind === "link" ? await readlink(path) : "";
    if (kind === "file") {
      // Refuse a link swapped into a regular-file path between lstat and open.
      const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
      try { value = digest(await file.readFile()); } finally { await file.close(); }
    }
    // Filenames are own data keys, never inherited setters such as __proto__.
    // Keep the ordinary object prototype so its JSON round trip compares equal.
    Object.defineProperty(found, name, { enumerable: true, value: { kind, value, mtime: String(stat.mtimeNs), ctime: String(stat.ctimeNs), mode: String(stat.mode), inode: String(stat.ino) } });
    if (kind === "directory") {
      for (const child of (await readdir(path)).sort()) await visit(join(path, child), name === "" ? child : `${name}/${child}`);
    }
    const after = await lstat(path, { bigint: true });
    if (stat.ctimeNs !== after.ctimeNs || stat.mtimeNs !== after.mtimeNs || stat.ino !== after.ino) throw new Error(`${path} changed while the subject-end inventory was read.`);
  };
  if ((await lstat(project)).isSymbolicLink()) throw new Error("The study project must not be a symlink.");
  await visit(project, "");
  return found;
}

/** Freeze a completed subject turn; a later turn replaces this reference. */
export async function freezeSubject(paths: RunPaths, at: string): Promise<SubjectEnd> {
  const manifest = JSON.stringify(await entries(paths.project, at));
  await writeFile(join(paths.dir, "subject-end.json"), manifest);
  return { at, manifestSha256: digest(manifest) };
}

/** Compare exact filesystem identity, including mutations within the snapshot's timestamp. */
async function matchesSnapshot(project: string, at: string, manifest: string): Promise<boolean> {
  return isDeepStrictEqual(await entries(project, at), JSON.parse(manifest));
}

/** Refuse contaminated or missing evidence before publishing any grading. */
export async function assertSubjectUnchanged(paths: RunPaths, end: SubjectEnd | undefined): Promise<void> {
  if (end === undefined) throw new Error("Refusing grading: no subject-end snapshot; historical runs remain unchanged.");
  const manifest = await readFile(join(paths.dir, "subject-end.json"), "utf8");
  if (digest(manifest) !== end.manifestSha256) throw new Error("The subject-end snapshot has changed.");
  if (!await matchesSnapshot(paths.project, end.at, manifest)) throw new Error("The study project changed after the subject ended.");
}

/** The presence of this claim excludes every other subject turn and all scoring. */
function turnClaim(paths: RunPaths): string {
  return join(paths.dir, "turn.lock");
}

/** Recovery never transfers ownership of a project a failed turn could still write. @internal */
export const TURN_RECOVERY = "Leave the run in place. Prepare a new run directory with prepare.ts and replay the scenario.";

/** A retained claim does not distinguish a live owner from one that failed. */
const CLAIMED_RUN = `Another invocation owns this run or left a turn.lock. Let an active turn finish. ${TURN_RECOVERY}`;

/** An active and an abandoned claim both withhold access to the project's evidence. @internal */
export async function assertRunUnclaimed(paths: RunPaths): Promise<void> {
  try {
    await lstat(turnClaim(paths));
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === "ENOENT") {
      return;
    }
    throw cause;
  }
  throw new Error(CLAIMED_RUN);
}

/** Bind a reader to the record it admitted, even if another turn made no project edits. */
async function assertCurrentRecord(paths: RunPaths, record: RunRecord): Promise<void> {
  if (!isDeepStrictEqual(await readRunRecord(paths), record)) {
    throw new Error(`The recorded run changed during admission. ${TURN_RECOVERY}`);
  }
}

/** Check the snapshot bound to the admitted record. The caller establishes that record's currency. @internal */
export async function assertRecordedSubject(paths: RunPaths, record: RunRecord): Promise<SubjectEnd> {
  const { subjectEnd, turns } = record;
  if (record.turnClaimProtocol !== TURN_CLAIM_PROTOCOL || subjectEnd?.turnNumber !== turns.length || turns.at(-1)?.isError !== false) {
    throw new Error(`The run lacks a clean subject-end snapshot from its last recorded turn. ${TURN_RECOVERY}`);
  }
  await assertSubjectUnchanged(paths, subjectEnd);
  return subjectEnd;
}

/** Check grading evidence while another invocation could claim and advance the run. @internal */
export async function assertCompletedSubject(paths: RunPaths, record: RunRecord): Promise<SubjectEnd> {
  await assertRunUnclaimed(paths);
  const subjectEnd = await assertRecordedSubject(paths, record);
  await assertCurrentRecord(paths, record);
  await assertRunUnclaimed(paths);
  return subjectEnd;
}

/** A first launch has preparation evidence and no earlier subject snapshot to compare. @internal */
export async function assertPreparedSubject(paths: RunPaths, record: RunRecord): Promise<void> {
  if (record.turnClaimProtocol !== TURN_CLAIM_PROTOCOL) {
    throw new Error(`The run lacks clean turn preparation evidence. ${TURN_RECOVERY}`);
  }
  await entries(paths.project, record.preparedAt);
}

/** Ownership is spent at process spawn. Once spent, only a clean publication releases it. @internal */
export interface TurnClaim {
  /** Mark the point at which a child can have started changing the project. */
  readonly markSpawned: () => void;
  /** Release after recording the clean turn and its snapshot. */
  readonly release: () => Promise<void>;
}

/** Hold exclusive ownership from before preflight through the attempt. Release any unspent claim on exit. @internal */
export async function withTurnClaim(paths: RunPaths, attempt: (claim: TurnClaim) => Promise<void>): Promise<void> {
  const claim = turnClaim(paths);
  try {
    await mkdir(claim, { mode: 0o700 });
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === "EEXIST") {
      throw new Error(CLAIMED_RUN, { cause });
    }
    throw cause;
  }
  const state = { spawned: false };
  const release = () => rmdir(claim);
  try {
    await attempt({ markSpawned: () => { state.spawned = true; }, release });
  } finally {
    if (!state.spawned) {
      await release();
    }
  }
}

/** Publication and final grading must still refer to the snapshot they started on. @internal */
export async function assertScoringSubject(paths: RunPaths, end: SubjectEnd | undefined): Promise<void> {
  const current = await assertCompletedSubject(paths, await readRunRecord(paths));
  if (!isDeepStrictEqual(current, end)) {
    throw new Error(`The current subject end differs from the admitted scoring evidence. ${TURN_RECOVERY}`);
  }
}

/** Invalidate previous scoring only once a new subject turn or scoring pass is admitted. */
export async function beginScoring(paths: RunPaths): Promise<void> {
  await rm(join(paths.dir, "sealed-scored.json"), { force: true });
}

/** Bind the scoring receipt to the source identity and all recorded run facts. */
async function scoredIdentity(paths: RunPaths, end: SubjectEnd | undefined) {
  const artifact = async (name: string): Promise<string | null> => readFile(join(paths.dir, name)).then(digest, (error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  });
  return { subjectEnd: end, runRecordSha256: digest(await readFile(paths.record)), mechanicalSha256: await artifact("mechanical-results.json"), claimsSha256: await artifact("window-claims.json") };
}

/** Prepare the same receipt binding for exact bytes before publishing any artifact. */
export async function prepareScored(paths: RunPaths, end: SubjectEnd, resultsFile: string, mechanical: string, claims: string): Promise<string> {
  await assertScoringSubject(paths, end);
  return JSON.stringify({ subjectEnd: end, runRecordSha256: digest(await readFile(paths.record)), mechanicalSha256: digest(mechanical), claimsSha256: digest(claims), resultsFile: resolve(resultsFile) });
}

/** Retain proof that sealed scoring completed on precisely this subject end. */
export async function recordScored(paths: RunPaths, end: SubjectEnd, resultsFile?: string): Promise<void> {
  await assertScoringSubject(paths, end);
  await writeFile(join(paths.dir, "sealed-scored.json"), JSON.stringify({ ...await scoredIdentity(paths, end), resultsFile: resultsFile === undefined ? null : resolve(resultsFile) }));
}

/** Final hand grading follows sealed scoring, never the other way round. */
export async function assertScored(paths: RunPaths, end: SubjectEnd | undefined, resultsFile?: string): Promise<void> {
  await assertScoringSubject(paths, end);
  const receipt: unknown = JSON.parse(await readFile(join(paths.dir, "sealed-scored.json"), "utf8").catch(() => "null"));
  if (!isRecord(receipt)) throw new Error("Refusing final grading: sealed scoring must finish on the current subject end first.");
  const { resultsFile: recordedFile, ...identity } = receipt;
  if (!isDeepStrictEqual(identity, await scoredIdentity(paths, end)) || (resultsFile !== undefined && recordedFile !== resolve(resultsFile))) throw new Error("Refusing final grading: sealed scoring must finish on this run, source and results file first.");
}
