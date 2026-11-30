/** Push publishes only code-compatible builds and waits for a fresh shell acknowledgement. */
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, renameSync, rmdirSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { PLUGIN_ARCHIVE_NAME } from "../manifest.js";
import { packInstallable } from "../pack/pack-deck.js";
import { buildDeck, type DeckBuild, type DeckBuildOptions } from "./build-deck.js";
import { BUILD_RECOVERY, PROTOCOL, isProfileKey, profileDifference, profileRecovery, readJson, readStatus, refusalDiagnostic, withoutProfileRecovery, writeCurrent, writeJson, type LiveStatus, type PushResponse } from "./live-folder.js";

/** Push has only the timeout in addition to the shared pack inputs.
 *
 * @internal
 */
export interface PushOptions extends DeckBuildOptions {
  /** Maximum acknowledgement wait in milliseconds; the CLI defaults to ten seconds. */
  readonly timeoutMs: number;
}

/** Command exit semantics and the human-readable outcome, including the reinstall command when needed.
 *
 * @internal
 */
export interface PushResult {
  /** 0 runs, 1 was refused, 2 got no answer, 3 found another producer. */
  readonly code: 0 | 1 | 2 | 3;
  /** The outcome to print. */
  readonly message: string;
}

/** Recognize expected claim races without hiding unrelated I/O failures. */
function hasCode(error: unknown, code: string): boolean {
  return error instanceof Error && "code" in error && error.code === code;
}

/**
 * One live-folder producer owns selection and its response until release.
 * A prepared directory publishes ownership atomically. Only ESRCH proves an
 * owner dead; reclaiming its exact entry and releasing only our own entry
 * prevent a competing producer from losing its claim. An empty claim can be
 * replaced atomically. Reused process ids remain busy because they cannot
 * safely establish that the owner has exited.
 */
function claimPush(folder: string): { readonly release: () => void } | { readonly busy: string } {
  const token = randomUUID();
  const owner = `owner-${String(process.pid)}-${token}`;
  const claim = join(folder, ".push-claim");
  const prepared = `${claim}.${token}.tmp`;
  mkdirSync(prepared);
  try {
    writeFileSync(join(prepared, owner), "");
    for (;;) {
      if (!existsSync(claim)) {
        try {
          renameSync(prepared, claim);
          break;
        } catch (error) {
          if (!hasCode(error, "EEXIST") && !hasCode(error, "ENOTEMPTY") && !hasCode(error, "ENOTDIR") && !hasCode(error, "EISDIR")) throw error;
        }
      }
      let entries: string[];
      try { entries = readdirSync(claim); }
      catch (error) {
        if (hasCode(error, "ENOENT")) continue;
        if (hasCode(error, "ENOTDIR")) return { busy: `The owner of "${claim}" cannot be checked. If no push is running, remove it and retry.` };
        throw error;
      }
      if (entries.length === 0) {
        try { renameSync(prepared, claim); break; }
        catch (error) {
          if (hasCode(error, "ENOENT") || hasCode(error, "EEXIST") || hasCode(error, "ENOTEMPTY") || hasCode(error, "ENOTDIR") || hasCode(error, "EISDIR")) continue;
          throw error;
        }
      }
      const match = entries.length === 1 ? /^owner-(\d+)-([a-zA-Z0-9-]+)$/.exec(entries[0] ?? "") : null;
      const pid = Number(match?.[1]);
      if (match === null || !Number.isSafeInteger(pid) || pid <= 0) {
        return { busy: `This live folder has an unrecognized claim. If no push is running, remove "${claim}" and retry.` };
      }
      const busy = `This live folder is busy with push process ${String(pid)}. If no push is running, remove "${claim}" and retry.`;
      try {
        process.kill(pid, 0);
        return { busy };
      } catch (error) {
        if (hasCode(error, "EPERM")) return { busy };
        if (!hasCode(error, "ESRCH")) return { busy: `The owner of "${claim}" cannot be checked. If no push is running, remove it and retry.` };
      }
      try { renameSync(join(claim, match[0]), join(claim, owner)); break; }
      catch (error) { if (hasCode(error, "ENOENT")) continue; throw error; }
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

/** Diagnose damage to the published build separately from the shell's refusal. */
async function publishedBuildDamage(built: DeckBuild): Promise<string | undefined> {
  const metadata = join(built.folder, built.id, "build.json");
  let info: unknown;
  try {
    info = await readJson(metadata);
  } catch (error) {
    // A parse failure proves damage. An I/O failure belongs in the follow-up diagnostic.
    if (!(error instanceof SyntaxError)) throw new Error(`Cannot read "${metadata}": ${refusalDiagnostic(error)}`, { cause: error });
    return `The deck build has invalid JSON in build.json. ${BUILD_RECOVERY}\n${error.message}`;
  }
  if (info === undefined) return `The deck build is missing build.json. ${BUILD_RECOVERY}`;
  if (typeof info !== "object" || info === null || !("protocol" in info) || !Number.isInteger(info.protocol)) {
    return `The deck build has invalid protocol metadata. ${BUILD_RECOVERY}`;
  }
  if (info.protocol !== PROTOCOL) return `The published deck build has different protocol metadata from this push. ${BUILD_RECOVERY}`;
  if (!("profileKey" in info) || !isProfileKey(info.profileKey)) {
    return `The deck build has invalid profile metadata. ${BUILD_RECOVERY}`;
  }
  const changed = profileDifference(built.profileKey, info.profileKey);
  return changed === undefined ? undefined : `The published deck build has different profile metadata from this push (${changed}). ${BUILD_RECOVERY}`;
}

/** A secondary failure adds its own diagnostic to the refusal the shell already supplied. */
function followUpFailure(reason: string, operation: string, error: unknown): string {
  return `${reason || "The shell refused this build."}\nCould not ${operation}: ${refusalDiagnostic(error)}`;
}

/**
 * Build and request a swap. A request file lets the shell acknowledge an
 * identical build or alert on an incompatible one without changing current.
 * Mounted status is compatibility information, never this request's answer.
 * The private response must match both the build and opaque request identity, so
 * later automatic recovery cannot erase refusal or impersonate success.
 * Producer storage ownership spans publication, selection, acknowledgement and
 * any refusal installable, so another accepted generation cannot prune it.
 *
 * @param options - The deck build inputs and maximum acknowledgement wait.
 * @returns The command exit code and outcome for the agent.
 * @throws Error when a build cannot be bundled or described, the deck has no pages, or publication fails.
 *
 * @internal
 */
export async function pushDeck(options: PushOptions): Promise<PushResult> {
  const built = await buildDeck(options);
  let refusal: string | undefined;

  /** Release producer ownership even after refusal, keeping both outcomes if release itself fails. */
  async function release(resource: string, owned: () => void | Promise<void>): Promise<void> {
    try { await owned(); }
    catch (error) {
      if (refusal === undefined) {
        throw error;
      }
      refusal = followUpFailure(refusal, `release ${resource}`, error);
    }
  }

  try {
    const deadline = performance.now() + options.timeoutMs;
    const claim = claimPush(built.folder);
    if ("busy" in claim) return { code: 3, message: claim.busy };
    try {
      const status = await readStatus(built.folder);
      const difference = status === undefined ? undefined : status.protocol !== PROTOCOL ? "This build uses another protocol" : profileDifference(status.profileKey, built.profileKey);
      const at = new Date().toISOString();
      const requestId = randomUUID();
      await writeJson(join(built.folder, "request.json"), { id: built.id, requestId, select: difference === undefined, at });
      if (difference === undefined) await writeCurrent(built.folder, built.id);
      let refusedAnswer: PushResponse | LiveStatus | undefined;
      for (;;) {
        const answer = await readJson<PushResponse>(join(built.folder, "response.json"));
        if (answer?.id === built.id && answer.protocol === PROTOCOL && answer.requestId === requestId) {
          if (answer.state === "running") return { code: 0, message: `Running deck ${built.id}.` };
          refusedAnswer = answer;
          break;
        }
        // An already-advertised unsupported peer needs a fresh matching-build
        // refusal before its protocol can justify reinstalling.
        // Current-protocol outcomes always require the exact private response.
        if (status !== undefined && status.protocol !== PROTOCOL) {
          const unsupported = await readStatus(built.folder);
          if (unsupported?.id === built.id && unsupported.protocol !== PROTOCOL && unsupported.state === "refused" && unsupported.at >= at) {
            refusedAnswer = unsupported;
            break;
          }
        }
        const remaining = deadline - performance.now();
        if (remaining <= 0) break;
        await delay(Math.min(25, Math.max(1, remaining)));
      }
      if (refusedAnswer === undefined) {
        return { code: 2, message: "No shell answered: the plugin may not be installed, may belong to another project, or may not be running." };
      }

      // The shell owns the diagnosis. Only packing can supply the install path.
      const reason = typeof refusedAnswer.reason === "string" ? refusedAnswer.reason : "";
      const diagnosis = withoutProfileRecovery(reason, resolve(options.outDir, PLUGIN_ARCHIVE_NAME));
      const shellRequestedReinstall = diagnosis !== reason;
      refusal = diagnosis;
      const protocolMismatch = refusedAnswer.protocol !== PROTOCOL;
      let reinstall = protocolMismatch;
      let pluginFile: string | undefined;
      try {
        ({ pluginFile } = await packInstallable(options, built));
        if (protocolMismatch && refusal === "") {
          refusal = "This build uses another protocol; the deck needs a reinstall.";
        }
        const damage = await publishedBuildDamage(built);
        if (damage === undefined) {
          reinstall ||= isProfileKey(refusedAnswer.profileKey) && profileDifference(refusedAnswer.profileKey, built.profileKey) !== undefined;
        } else {
          // Proven publication damage takes precedence over CLI-inferred reinstall advice.
          reinstall = false;
          refusal = diagnosis === damage ? damage : [diagnosis, damage].filter(Boolean).join("\n");
        }
      } catch (error) {
        refusal = followUpFailure(refusal, pluginFile === undefined ? "write the installable archive" : "determine recovery advice", error);
      }
      if (pluginFile !== undefined && (shellRequestedReinstall || reinstall)) {
        refusal = [refusal, profileRecovery(pluginFile)].filter(Boolean).join("\n");
      }
    } finally { await release("the push claim", claim.release); }
  } finally { await release("build ownership", built.release); }
  return { code: 1, message: refusal };
}
