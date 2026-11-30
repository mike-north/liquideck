/** Push publishes only code-compatible builds and waits for a fresh shell acknowledgement. */
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, renameSync, rmdirSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { packInstallable } from "../pack/pack-deck.js";
import { buildDeck, type DeckBuild, type DeckBuildOptions } from "./build-deck.js";
import { BUILD_RECOVERY, PROTOCOL, isProfileKey, profileDifference, profileRecovery, readJson, readStatus, writeCurrent, writeJson, type LiveStatus, type PushResponse } from "./live-folder.js";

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

/**
 * Preserve the responding shell's diagnostic, including from legacy mount
 * status. Publication damage warrants its own repair advice. CLI install
 * instructions require independent evidence from the answering shell's
 * protocol or profile key.
 */
async function refusalMessage(answer: PushResponse | LiveStatus, built: DeckBuild, pluginFile: string): Promise<string> {
  const reason = typeof answer.reason === "string" ? answer.reason : "";
  // The current shell can already report the same metadata observation.
  const withAdvice = (advice: string): string => reason === "" || reason === advice ? advice : `${reason}\n${advice}`;
  const unsupportedAdvice = answer.protocol === PROTOCOL ? undefined : reason === ""
    ? `This build uses another protocol; the deck needs a reinstall.\n${profileRecovery(pluginFile)}`
    : profileRecovery(pluginFile);
  let info: unknown;
  try {
    info = await readJson(join(built.folder, built.id, "build.json"));
  } catch (error) {
    // An I/O failure gives no content evidence. A parse failure proves damage.
    if (!(error instanceof SyntaxError)) return unsupportedAdvice === undefined ? reason : withAdvice(unsupportedAdvice);
    return withAdvice(`The deck build has invalid JSON in build.json. ${BUILD_RECOVERY}\n${error.message}`);
  }
  if (info === undefined) return withAdvice(`The deck build is missing build.json. ${BUILD_RECOVERY}`);
  if (typeof info !== "object" || info === null || !("protocol" in info) || !Number.isInteger(info.protocol)) {
    return withAdvice(`The deck build has invalid protocol metadata. ${BUILD_RECOVERY}`);
  }
  if (info.protocol !== PROTOCOL) return withAdvice(`The published deck build has different protocol metadata from this push. ${BUILD_RECOVERY}`);
  if (!("profileKey" in info) || !isProfileKey(info.profileKey)) {
    return withAdvice(`The deck build has invalid profile metadata. ${BUILD_RECOVERY}`);
  }
  const changed = profileDifference(built.profileKey, info.profileKey);
  if (changed !== undefined) return withAdvice(`The published deck build has different profile metadata from this push (${changed}). ${BUILD_RECOVERY}`);
  if (unsupportedAdvice !== undefined) return withAdvice(unsupportedAdvice);
  if (isProfileKey(answer.profileKey) && profileDifference(answer.profileKey, built.profileKey) !== undefined) {
    return withAdvice(profileRecovery(pluginFile));
  }
  return reason;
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
      for (;;) {
        const answer = await readJson<PushResponse>(join(built.folder, "response.json"));
        if (answer?.id === built.id && answer.protocol === PROTOCOL && answer.requestId === requestId) {
          if (answer.state === "running") return { code: 0, message: `Running deck ${built.id}.` };
          // An installable can replace an incompatible shell or profile
          // without changing the running shell's selected build.
          const packed = await packInstallable(options, built);
          return { code: 1, message: await refusalMessage(answer, built, packed.pluginFile) };
        }
        // An already-advertised unsupported peer needs a fresh matching-build
        // refusal before its protocol can justify reinstalling.
        // Current-protocol outcomes always require the exact private response.
        if (status !== undefined && status.protocol !== PROTOCOL) {
          const unsupported = await readStatus(built.folder);
          if (unsupported?.id === built.id && unsupported.protocol !== PROTOCOL && unsupported.state === "refused" && unsupported.at >= at) {
            const packed = await packInstallable(options, built);
            return { code: 1, message: await refusalMessage(unsupported, built, packed.pluginFile) };
          }
        }
        const remaining = deadline - performance.now();
        if (remaining <= 0) break;
        await delay(Math.min(25, Math.max(1, remaining)));
      }
      return { code: 2, message: "No shell answered: the plugin may not be installed, may belong to another project, or may not be running." };
    } finally { claim.release(); }
  } finally { await built.release(); }
}
