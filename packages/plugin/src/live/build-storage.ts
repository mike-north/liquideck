/**
 * Ownership of published build storage, independent of which generations the
 * shell knows are obsolete. Producers pin new and reused directories through
 * integrity checks, selection and acknowledgement. Pruning accepts explicit eligibility,
 * claims unowned storage under a short per-hash metadata transaction, and then
 * removes that unique claimed path outside the transaction. Republishing the
 * same hash never joins an older directory's removal I/O.
 */
import { createHash, randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { lstat, readFile, readdir, rm } from "node:fs/promises";
import { join, relative } from "node:path";
import { setImmediate as yieldTurn } from "node:timers/promises";

import { hasCode } from "./error-code.js";
import { buildId, refusalDiagnostic } from "./live-folder.js";

/**
 * A build id commits to the sorted relative paths and bytes of its regular
 * files. Use the same encoding when naming a build and checking a published
 * directory so an installed shell can verify ids produced by older versions.
 * @internal
 */
export async function hashBuild(directory: string): Promise<string> {
  if (!(await lstat(directory)).isDirectory()) throw new BuildIntegrityError(directory);
  const entries = await readdir(directory, { recursive: true, withFileTypes: true });
  if (entries.some(entry => !entry.isDirectory() && !entry.isFile())) throw new BuildIntegrityError(directory);
  const files = entries.filter(entry => entry.isFile()).map(entry => relative(directory, join(entry.parentPath, entry.name)));
  const hash = createHash("sha256");
  for (const file of files.sort()) {
    hash.update(file);
    hash.update(await readFile(join(directory, file)));
  }
  return hash.digest("hex");
}

/** A published build could not be verified, so it cannot be acknowledged or packed as recovery for this push. @internal */
export class BuildIntegrityError extends Error {
  /** Missing or changed files require rebuilding the directory. Other I/O errors give the underlying diagnosis. */
  constructor(directory: string, cause?: unknown) {
    super(cause === undefined
      ? 'The published build does not match the staged build. Delete "' + directory + '" and push again.'
      : 'Could not verify the published build at "' + directory + '". Check access to its files and push again.\n' + refusalDiagnostic(cause), { cause });
  }
}

/** Recheck immutable storage at acknowledgement, when there is no longer a private staging tree to compare. @internal */
export async function verifyPublishedBuild(folder: string, id: string): Promise<void> {
  const directory = join(folder, buildId(id));
  let actual: string;
  try { actual = await hashBuild(directory); }
  catch (error) {
    if (error instanceof BuildIntegrityError) throw error;
    if (hasCode(error, "ENOENT") || hasCode(error, "ENOTDIR") || hasCode(error, "EISDIR")) throw new BuildIntegrityError(directory);
    throw new BuildIntegrityError(directory, error);
  }
  if (actual !== id) throw new BuildIntegrityError(directory);
}

/** Milliseconds allowed for short metadata contention, never a build-age or deletion-eligibility heuristic. */
const CLAIM_WAIT_MS = 10_000;

/** A successful metadata claim is distinct from a callback that legitimately returns undefined. */
interface Claimed<T> { readonly value: T }

/** Release this metadata claim and only an empty owner directory; concurrent/new producer state remains intact. */
function releaseClaim(claim: string, owners: string): void {
  rmdirSync(claim);
  try { rmdirSync(owners); }
  catch (error) { if (!hasCode(error, "ENOTEMPTY") && !hasCode(error, "ENOENT")) throw error; }
}

/**
 * Attempt one synchronous metadata transaction for a content hash. No await,
 * worker retirement or recursive removal occurs while the claim is held.
 * Producers for other hashes are independent; a busy pruner simply defers.
 */
function tryClaim<T>(folder: string, id: string, work: (owners: string) => T): Claimed<T> | undefined {
  const owners = join(folder, ".build-owners", buildId(id));
  const claim = join(owners, ".claim");
  mkdirSync(owners, { recursive: true });
  try { mkdirSync(claim); }
  catch (error) {
    // An empty parent can disappear as its preceding owner releases it.
    if (hasCode(error, "EEXIST") || hasCode(error, "ENOENT")) return undefined;
    throw error;
  }
  try { return { value: work(owners) }; }
  finally { releaseClaim(claim, owners); }
}

/**
 * Producers yield only for another short same-hash metadata transaction, never
 * for settling or deletion I/O. Unknown ownership is reported after a bound;
 * it is never guessed stale, removed by age or bypassed after a denial.
 */
async function producerClaim<T>(folder: string, id: string, work: (owners: string) => T): Promise<T> {
  const deadline = Date.now() + CLAIM_WAIT_MS;
  for (;;) {
    const claimed = tryClaim(folder, id, work);
    if (claimed !== undefined) return claimed.value;
    if (Date.now() >= deadline) throw new Error("This build's publication metadata is still claimed; publication cannot proceed safely.");
    await yieldTurn();
  }
}

/** Read absence as absence only; unreadable or malformed state cannot authorize deletion. */
function optional(path: string): string | undefined {
  try { return readFileSync(path, "utf8"); }
  catch (error) { if (hasCode(error, "ENOENT")) return undefined; throw error; }
}

/** Current/request references protect pending activation even after its producer has finished or timed out. */
function selected(folder: string, id: string): boolean {
  const current = optional(join(folder, "current"));
  if (current !== undefined && buildId(current.trim()) === id) return true;
  const contents = optional(join(folder, "request.json"));
  if (contents === undefined) return false;
  const request: unknown = JSON.parse(contents);
  if (typeof request !== "object" || request === null || !("id" in request) || typeof request.id !== "string") throw new Error("The live request does not identify a complete build.");
  return buildId(request.id) === id;
}

/** The integrity observation and ownership of one published hash directory. */
interface BuildPublication {
  /** Whether the published tree matched the staged paths, entry kinds and bytes at publication. */
  readonly matchesStaging: boolean;
  /** Idempotent release after the producer finishes selection, packing and acknowledgement. */
  readonly release: () => Promise<void>;
}

/** A hash names the intended build, while cached storage can have missing or altered entries. */
async function matchesStagedBuild(staging: string, candidate: string): Promise<boolean> {
  try {
    const staged = await readdir(staging, { withFileTypes: true });
    const published = new Map((await readdir(candidate, { withFileTypes: true })).map(entry => [entry.name, entry]));
    if (staged.length !== published.size) return false;
    for (const entry of staged) {
      const existing = published.get(entry.name);
      const source = join(staging, entry.name);
      const target = join(candidate, entry.name);
      if (entry.isDirectory() && existing?.isDirectory() === true) {
        if (!await matchesStagedBuild(source, target)) return false;
      } else if (entry.isFile() && existing?.isFile() === true) {
        if (!(await readFile(source)).equals(await readFile(target))) return false;
      } else {
        return false;
      }
    }
    return true;
  } catch (error) {
    // The pin prevents pruning. Changes made outside publication can still invalidate the comparison.
    if (hasCode(error, "ENOENT") || hasCode(error, "ENOTDIR") || hasCode(error, "EISDIR")) return false;
    throw error;
  }
}

/**
 * Publish new storage or observe existing storage without changing it. Pin
 * registration and publication share pruning's same-hash metadata claim. The
 * pin protects both paths from pruning while the comparison runs outside it.
 *
 * @param folder - The project's live folder.
 * @param staging - Complete private staging storage, on the same filesystem.
 * @param id - Its content hash.
 * @returns The integrity observation and producer ownership of the publication.
 * @internal
 */
export async function publishBuild(folder: string, staging: string, id: string): Promise<BuildPublication> {
  const token = `producer-${randomUUID()}`;
  const candidate = join(folder, id);
  const reused = await producerClaim(folder, id, owners => {
    const pin = join(owners, token);
    writeFileSync(pin, "", { flag: "wx" });
    try {
      // The rename can replace an empty directory. Preserve that cache hit too.
      if (lstatSync(candidate, { throwIfNoEntry: false })?.isDirectory() === true) return true;
      renameSync(staging, candidate);
      return false;
    } catch (error) {
      if (hasCode(error, "EEXIST") || hasCode(error, "ENOTEMPTY")) return true;
      unlinkSync(pin);
      throw error;
    }
  });
  let released = false;
  const release = async (): Promise<void> => {
    if (released) return;
    await producerClaim(folder, id, owners => {
      try { unlinkSync(join(owners, token)); }
      catch (error) { if (!hasCode(error, "ENOENT")) throw error; }
      released = true;
    });
  };
  try {
    return { matchesStaging: !reused || await matchesStagedBuild(staging, candidate), release };
  } catch (error) {
    await release();
    throw error;
  }
}

/** One eligibility decision: unknown/protected storage remains, absence is complete, or a uniquely claimed directory is owned for removal. */
type Removal = { readonly kind: "retained" | "missing" } | { readonly kind: "claimed"; readonly path: string };

/**
 * Filesystem removal for builds the shell has independently proved obsolete.
 * Directory inventory alone never grants eligibility. Failed removals stay
 * owned by this instance and can be retried without touching a newer canonical
 * directory that happens to carry the same hash.
 *
 * @internal
 */
export class BuildPruner {
  /** One project's immutable storage and private ownership metadata. */
  private readonly folder: string;
  /** Only paths this instance atomically claimed belong to its deletion queue. */
  private readonly pending = new Set<string>();

  /**
   * Create the project's private removal owner; it discovers no garbage itself.
   * @param folder - The live folder whose accepted-build history the caller owns.
   * @internal
   */
  constructor(folder: string) { this.folder = folder; }

  /**
   * Claim explicit obsolete accepted builds, then finish owned removals. Busy
   * metadata, producer pins, current/request references and unrelated file kinds
   * retain the canonical directory. No producer waits for the recursive I/O.
   *
   * @param eligible - Accepted build ids outside the caller's current/previous retained pair.
   * @returns Ids whose canonical storage was claimed or was already absent in this call; old pending-job completion says nothing about a fresh same-hash directory.
   * @throws Error for failed filesystem work or unreadable selection state; claimed storage remains owned for a later retry.
   * @internal
   */
  async prune(eligible: readonly string[]): Promise<readonly string[]> {
    const claimed: string[] = [];
    for (const id of eligible) {
      const result = tryClaim<Removal>(this.folder, id, owners => {
        if (readdirSync(owners).some(name => name !== ".claim") || selected(this.folder, id)) return { kind: "retained" };
        const canonical = join(this.folder, id);
        try { if (!lstatSync(canonical).isDirectory()) return { kind: "retained" }; }
        catch (error) { if (hasCode(error, "ENOENT")) return { kind: "missing" }; throw error; }
        const path = join(this.folder, `.prune-${id}-${randomUUID()}`);
        renameSync(canonical, path);
        return { kind: "claimed", path };
      });
      if (result === undefined || result.value.kind === "retained") continue;
      if (result.value.kind === "claimed") this.pending.add(result.value.path);
      claimed.push(id);
    }
    // Claim ownership is already released. A producer can publish/reselect the
    // same id while this I/O waits; only the old uniquely named storage is freed.
    for (const path of this.pending) {
      await rm(path, { recursive: true, force: true });
      this.pending.delete(path);
    }
    return claimed;
  }
}
