/** Push publishes only code-compatible builds and waits for a fresh shell acknowledgement. */
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, renameSync, rmdirSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { buildDeck, type DeckBuildOptions } from "./build-deck.js";
import { hasCode } from "./error-code.js";
import { PROTOCOL, PROFILE_RECOVERY, STRUCTURED_REFUSAL_PROTOCOL, parsePushOutcome, profileDifference, readJson, readStatus, writeCurrent, writeJson } from "./live-folder.js";

/** Push has only the timeout in addition to the shared pack inputs.
 *
 * @internal
 */
export interface PushOptions extends DeckBuildOptions {
  /** Maximum acknowledgement wait in milliseconds; the CLI defaults to ten seconds. */
  readonly timeoutMs: number;
}

/** Command exit semantics and the human-readable outcome, including one recovery instruction on refusal.
 *
 * @internal
 */
export interface PushResult {
  /** 0 runs, 1 was refused, 2 got no answer, 3 found another producer. */
  readonly code: 0 | 1 | 2 | 3;
  /** The outcome to print. */
  readonly message: string;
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

/** Quote shell text so it cannot be mistaken for the CLI's recovery instruction. */
function refused(reason: string | undefined, install: boolean): PushResult {
  const text = reason === undefined || reason === "" ? "The shell refused this build." : reason;
  const diagnostic = text.replaceAll("\r\n", "\n").split("\n")
    .map(line => `  | ${line.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, char => `\\u{${char.codePointAt(0)?.toString(16) ?? ""}}`)}`).join("\n");
  const advice = install ? PROFILE_RECOVERY : "Check the LiquiDeck plugin log, fix the cause, then push again.";
  return { code: 1, message: `${diagnostic}\n${advice}` };
}

/** Malformed JSON provides no outcome. Filesystem errors still fail the push. */
function ignoreMalformedJson(error: unknown): undefined {
  if (error instanceof SyntaxError) return undefined;
  throw error;
}

/**
 * Build and request a swap. A request file lets the shell acknowledge an
 * identical build or alert on an incompatible one without changing current.
 * Only a private response can acknowledge running or authorize install advice.
 * A request-tagged refusal status preserves the diagnostic if the reply fails.
 * Producer ownership spans publication, selection and acknowledgement.
 *
 * @param options - The deck build inputs and maximum acknowledgement wait.
 * @returns The command exit code and diagnostic for the deck author.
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
      const status = await readStatus(built.folder).catch(ignoreMalformedJson);
      const difference = status === undefined ? undefined : status.protocol !== PROTOCOL ? "This build uses another protocol" : profileDifference(status.profileKey, built.profileKey);
      const at = new Date().toISOString();
      const requestId = randomUUID();
      await writeJson(join(built.folder, "request.json"), { id: built.id, requestId, select: difference === undefined, at });
      if (difference === undefined) await writeCurrent(built.folder, built.id);
      const readOutcome = async (name: "response.json" | "status.json") =>
        parsePushOutcome(await readJson<unknown>(join(built.folder, name)).catch(ignoreMalformedJson));
      let refusal: ReturnType<typeof parsePushOutcome>;
      for (;;) {
        const mount = await readOutcome("status.json");
        if (mount?.id === built.id && mount.requestId === requestId && mount.state === "refused"
          && mount.protocol >= STRUCTURED_REFUSAL_PROTOCOL) {
          refusal ??= mount;
        }
        const answer = await readOutcome("response.json");
        if (answer?.id === built.id && answer.requestId === requestId) {
          if (answer.state === "refused") return refused(answer.reason, answer.protocol >= STRUCTURED_REFUSAL_PROTOCOL && answer.installAdvice === "required");
          if (answer.protocol === PROTOCOL && refusal === undefined) return { code: 0, message: `Running deck ${built.id}.` };
        }
        const remaining = deadline - performance.now();
        if (remaining <= 0) break;
        await delay(Math.min(25, Math.max(1, remaining)));
      }
      if (refusal !== undefined) return refused(refusal.reason, false);
      return { code: 2, message: "No shell answered: the plugin may not be installed, may belong to another project, or may not be running." };
    } finally { claim.release(); }
  } finally { await built.release(); }
}
