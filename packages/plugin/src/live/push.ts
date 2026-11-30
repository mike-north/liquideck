/**
 * Publish a candidate and wait for its shell acknowledgement. Only compatible
 * builds can be selected by push. Refusal recovery depends on the shell's
 * evidence, the published build's integrity and the archive write outcome.
 */
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, renameSync, rmdirSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { packInstallable } from "../pack/pack-deck.js";
import { buildDeck, type DeckBuild, type DeckBuildOptions } from "./build-deck.js";
import { BUILD_RECOVERY, PROTOCOL, isProfileKey, profileDifference, readJson, readStatus, refusalDiagnostic, writeCurrent, writeJson, type InstallAdvice, type PushResponse } from "./live-folder.js";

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
  /** The message already contains usable recovery instructions for a written archive. */
  readonly hasInstallAdvice?: true;
  /** The message already identifies the exact build directory to delete before retrying. */
  readonly hasBuildRepairAdvice?: true;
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

/** Updating in place can retain a cached profile. This is also the exact instruction embedded by the older shell. */
const FRESH_INSTALL = "In Stream Deck Preferences → Plugins, uninstall LiquiDeck (removes its profiles), then install fresh.";

/** The slot refusal wording shipped before replies had an install decision. Match the full old instruction. */
const LEGACY_SLOT_REFUSALS = [
  ["The installed slot has no valid physical page index or matching profile layout; the deck needs a reinstall.", FRESH_INSTALL, "required"],
  ["No installed slots have appeared; the installed profile cannot be confirmed. Select the LiquiDeck profile.", `If it is missing or retained from an older install: ${FRESH_INSTALL}`, "if-missing"],
] as const;

/** The old shell appended its independent redraw diagnostic with a single space. */
const LEGACY_REDRAW_PREFIX = "The previous deck's redraw could not be confirmed: ";

/** The cause of refusal and the strength of the evidence for installing a fresh profile. */
interface Refusal {
  /** The shell diagnostic and any independently observed publication damage. */
  readonly message: string;
  /** The recovery supported by the shell reply and the state of the published build. */
  readonly install: InstallAdvice;
}

/**
 * Transfer the shipped legacy instruction to the archive writer while keeping
 * both causes. Installed shells with explicit decisions bypass text matching.
 */
function legacyShellRefusal(reason: string): Refusal {
  for (const [diagnostic, instruction, install] of LEGACY_SLOT_REFUSALS) {
    const complete = `${diagnostic} ${instruction}`;
    if (reason === complete) return { message: diagnostic, install };
    if (reason.startsWith(`${complete} ${LEGACY_REDRAW_PREFIX}`)) {
      return { message: `${diagnostic}\n${reason.slice(complete.length + 1)}`, install };
    }
  }
  return { message: reason, install: "none" };
}

/** Keep a shell diagnostic first and avoid repeating an identical metadata observation. */
function withDiagnostic(reason: string, detail: string): string {
  return reason === "" || reason === detail ? detail : `${reason}\n${detail}`;
}

/** Publication damage takes precedence over replacing the installed shell or profile. */
async function refusalDetails(answer: Omit<PushResponse, "requestId">, built: DeckBuild): Promise<Refusal> {
  const reason = typeof answer.reason === "string" ? answer.reason : "";
  const legacy = answer.installAdvice === undefined;
  const refusal = legacy ? legacyShellRefusal(reason) : { message: reason, install: answer.installAdvice };
  const unsupported = legacy && answer.protocol !== PROTOCOL;
  const protocolRefusal: Refusal = {
    message: refusal.message || "This build uses another protocol; the deck needs a reinstall.", install: "required",
  };
  const repair = (detail: string): Refusal => ({ message: withDiagnostic(refusal.message, detail), install: "none" });
  let info: unknown;
  try {
    info = await readJson(join(built.folder, built.id, "build.json"));
  } catch (error) {
    // An I/O failure gives no content evidence. A parse failure proves damage.
    if (!(error instanceof SyntaxError)) return unsupported ? protocolRefusal : refusal;
    return repair(`The deck build has invalid JSON in build.json. ${BUILD_RECOVERY}\n${error.message}`);
  }
  if (info === undefined) return repair(`The deck build is missing build.json. ${BUILD_RECOVERY}`);
  if (typeof info !== "object" || info === null || !("protocol" in info) || !Number.isInteger(info.protocol)) {
    return repair(`The deck build has invalid protocol metadata. ${BUILD_RECOVERY}`);
  }
  if (info.protocol !== PROTOCOL) return repair(`The published deck build has different protocol metadata from this push. ${BUILD_RECOVERY}`);
  if (!("profileKey" in info) || !isProfileKey(info.profileKey)) {
    return repair(`The deck build has invalid profile metadata. ${BUILD_RECOVERY}`);
  }
  const changed = profileDifference(built.profileKey, info.profileKey);
  if (changed !== undefined) return repair(`The published deck build has different profile metadata from this push (${changed}). ${BUILD_RECOVERY}`);
  if (unsupported) return protocolRefusal;
  if (legacy && isProfileKey(answer.profileKey) && profileDifference(answer.profileKey, built.profileKey) !== undefined) {
    return { ...refusal, install: "required" };
  }
  return refusal;
}

/**
 * Both wire formats reach the same recovery path. The archive points at the
 * live directory, so uninstall advice requires matching output as well as a
 * successful archive write.
 */
async function finishRefusal(answer: Omit<PushResponse, "requestId">, built: DeckBuild, options: PushOptions): Promise<PushResult> {
  const refusal = await refusalDetails(answer, built);
  if (!built.matchesStaging) {
    const candidate = join(built.folder, built.id);
    // A missing-file diagnostic can already identify the generated path. The
    // CLI's standard recovery wording tells the author to remove its build directory.
    if (refusal.install === "none" && /\b(?:Cannot find module|ENOENT)\b/.test(refusal.message) && refusal.message.includes(`${candidate}${sep}`)) {
      return { code: 1, message: refusal.message };
    }
    const repair = `The published build does not match the staged build. Delete "${candidate}" and push again.`;
    return { code: 1, message: withDiagnostic(refusal.message, repair), hasBuildRepairAdvice: true };
  }
  let pluginFile: string;
  try {
    ({ pluginFile } = await packInstallable(options, built));
  } catch (error) {
    const reason = refusal.message || "The shell refused this build.";
    return { code: 1, message: `${reason}\nCould not write the replacement plugin archive. ${refusalDiagnostic(error)}` };
  }
  if (refusal.install !== "required" && refusal.install !== "if-missing") return { code: 1, message: refusal.message };

  // Single quotes preserve all path characters except an apostrophe, which
  // is entered as an escaped literal between two quoted segments.
  const argument = `'${resolve(pluginFile).replaceAll("'", "'\\''")}'`;
  const instructions = refusal.install === "if-missing"
    ? `If the LiquiDeck profile is missing or retained from an older install:\n${FRESH_INSTALL}`
    : FRESH_INSTALL;
  return { code: 1, message: withDiagnostic(refusal.message, `${instructions}\n  open ${argument}`), hasInstallAdvice: true };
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
          return await finishRefusal(answer, built, options);
        }
        // An already-advertised unsupported peer needs a fresh matching-build
        // refusal before its protocol can justify reinstalling.
        // Current-protocol outcomes always require the exact private response.
        if (status !== undefined && status.protocol !== PROTOCOL) {
          const unsupported = await readStatus(built.folder);
          if (unsupported?.id === built.id && unsupported.protocol !== PROTOCOL && unsupported.state === "refused" && unsupported.at >= at) {
            return await finishRefusal(unsupported, built, options);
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
