/** Exclusive ownership of the mutable output shared by pack and push. */
import { randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, readdirSync, renameSync, rmdirSync, rmSync, unlinkSync, writeFileSync, type Dirent } from "node:fs";
import { join } from "node:path";

/** Recognize expected claim races without hiding unrelated I/O failures. */
function hasCode(error: unknown, code: string): boolean {
  return error instanceof Error && "code" in error && error.code === code;
}

/** Filesystem authorization failures leave the claim unusable at inspection, publication or takeover. */
function isClaimAccessDenied(error: unknown): boolean {
  return hasCode(error, "EACCES") || hasCode(error, "EPERM");
}

/**
 * One live-folder producer owns selection, the active push request and any
 * shared installable staging and archive writes until release. Keep the
 * on-disk claim name and owner format shared with existing push commands.
 * A prepared directory publishes ownership atomically. Only ESRCH proves an
 * owner dead; reclaiming its exact entry and releasing only our own entry
 * prevent a competing producer from losing its claim. An empty claim can be
 * replaced atomically. Reused process ids remain busy because they cannot
 * safely establish that the owner has exited.
 *
 * @param folder - The existing live folder for the output directory.
 * @returns Ownership to release or the reason this producer must stop.
 * @internal
 */
export function claimProducer(folder: string): { readonly release: () => void } | { readonly busy: string } {
  const token = randomUUID();
  const owner = `owner-${String(process.pid)}-${token}`;
  const claim = join(folder, ".push-claim");
  const prepared = `${claim}.${token}.tmp`;
  const uncheckable = { busy: `The owner of "${claim}" cannot be checked. If no pack or push is running, remove it and retry.` };
  mkdirSync(prepared);
  try {
    writeFileSync(join(prepared, owner), "");
    // A release or takeover can change the claim between observations. Give
    // that race one retry, then report contention so a producer always ends.
    for (let attempt = 0; ; attempt++) {
      if (attempt === 2) return { busy: `The producer claim at "${claim}" changed while acquiring it. Retry the command.` };
      try { renameSync(prepared, claim); break; }
      catch (error) {
        if (isClaimAccessDenied(error)) return uncheckable;
        if (!hasCode(error, "EEXIST") && !hasCode(error, "ENOTEMPTY") && !hasCode(error, "ENOTDIR") && !hasCode(error, "EISDIR")) throw error;
      }
      let entries: Dirent[];
      try {
        // A producer owns this directory itself. A link can name another
        // directory whose contents give no authority to reclaim the claim.
        const entry = lstatSync(claim, { throwIfNoEntry: false });
        if (entry === undefined) continue;
        if (!entry.isDirectory()) return uncheckable;
        entries = readdirSync(claim, { withFileTypes: true });
      } catch (error) {
        if (hasCode(error, "ENOENT")) continue;
        if (hasCode(error, "ENOTDIR") || isClaimAccessDenied(error)) return uncheckable;
        throw error;
      }
      if (entries.length === 0) continue;
      const entry = entries[0];
      const match = entries.length === 1 && entry?.isFile() === true ? /^owner-(\d+)-([a-zA-Z0-9-]+)$/.exec(entry.name) : null;
      const pid = Number(match?.[1]);
      if (match === null || !Number.isSafeInteger(pid) || pid <= 0) {
        return { busy: `This live folder has an unrecognized claim. If no pack or push is running, remove "${claim}" and retry.` };
      }
      const busy = `This live folder is busy with producer process ${String(pid)} (pack or push). If no pack or push is running, remove "${claim}" and retry.`;
      try {
        process.kill(pid, 0);
        return { busy };
      } catch (error) {
        if (hasCode(error, "EPERM")) return { busy };
        if (!hasCode(error, "ESRCH")) return uncheckable;
      }
      try { renameSync(join(claim, match[0]), join(claim, owner)); break; }
      catch (error) {
        if (hasCode(error, "ENOENT")) continue;
        if (isClaimAccessDenied(error)) return uncheckable;
        throw error;
      }
    }
  } finally { rmSync(prepared, { recursive: true, force: true }); }
  return {
    release() {
      try { unlinkSync(join(claim, owner)); }
      catch (error) { if (hasCode(error, "ENOENT")) return; throw error; }
      try { rmdirSync(claim); }
      catch (error) { if (!hasCode(error, "ENOENT") && !hasCode(error, "ENOTEMPTY")) throw error; }
    },
  };
}
