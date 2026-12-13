/** Publish a candidate and report the installed shell's acknowledgement or refusal. */
import { randomUUID } from "node:crypto";
import { claimProducer } from "./producer-claim.js";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { buildDeck, type DeckBuildOptions } from "./build-deck.js";
import { BuildIntegrityError, verifyPublishedBuild } from "./build-storage.js";
import { PROTOCOL, STRUCTURED_REFUSAL_PROTOCOL, profileDifference, readJson, readStatus, refusalDiagnostic, writeCurrent, writeJson, type LiveStatus, type PushResponse } from "./live-folder.js";
import { appendDiagnostic, finishRefusal, unsupportedRefusal, type PushRefusal } from "./push-refusal.js";

/** Push shares the build inputs with pack and bounds the wait for a shell reply. @internal */
export interface PushOptions extends DeckBuildOptions {
  /** Maximum acknowledgement wait in milliseconds. */
  readonly timeoutMs: number;
}

/** The producer's acknowledgement, refusal, timeout or busy outcome. @internal */
export type PushResult = PushRefusal | {
  readonly code: 0 | 2 | 3;
  readonly message: string;
};

/** Build and request a swap while owning selection, acknowledgement and archive publication.
 * A reply belongs to its exact request. Fresh mount status from an advertised
 * peer can preserve a refusal and its diagnostic. An install decision requires
 * an exact structured reply.
 * @internal
 */
export async function pushDeck(options: PushOptions): Promise<PushResult> {
  const built = await buildDeck(options);
  let refusal: PushRefusal | undefined;

  /** A cleanup problem must stay visible without replacing the acknowledged refusal. */
  async function release(resource: string, owned: () => void | Promise<void>): Promise<void> {
    try { await owned(); }
    catch (error) {
      if (refusal === undefined) throw error;
      refusal = { ...refusal, message: appendDiagnostic(refusal.message || "The shell refused this build.", "Could not release " + resource + ": " + refusalDiagnostic(error)) };
    }
  }

  try {
    const deadline = performance.now() + options.timeoutMs;
    const claim = claimProducer(built.folder);
    if ("busy" in claim) return { code: 3, message: claim.busy };
    try {
      // Even a request without selection can mount. Keep an unusable build private to this push.
      if (!built.matchesStaging) {
        refusal = {
          code: 1,
          message: new BuildIntegrityError(join(built.folder, built.id)).message,
          hasBuildRepairAdvice: true,
        };
      } else {
        const status = await readStatus(built.folder);
        const advertisedProtocol = status?.protocol;
        const incompatiblePeer = advertisedProtocol !== undefined && advertisedProtocol !== PROTOCOL;
        const difference = status === undefined || incompatiblePeer ? undefined : profileDifference(status.profileKey, built.profileKey);
        const select = !incompatiblePeer && difference === undefined;
        const at = new Date().toISOString();
        const requestId = randomUUID();
        const { id, folder } = built;
        await writeJson(join(folder, "request.json"), { id, requestId, select, at });
        if (select) await writeCurrent(folder, id);
        // Preserve a refusal even if later mount activity overwrites its status.
        let refusedStatus: LiveStatus | undefined;
        for (;;) {
          const answer = await readJson<PushResponse>(join(folder, "response.json"));
          if (answer?.id === id && answer.requestId === requestId) {
            const { protocol, state } = answer;
            if (state === "running" && protocol === PROTOCOL) {
              // An installed shell using this protocol may predate verification
              // at acknowledgement. Check storage while the producer still owns it.
              try { await verifyPublishedBuild(folder, id); }
              catch (error) {
                if (!(error instanceof BuildIntegrityError)) throw error;
                refusal = { code: 1, message: error.message, hasBuildRepairAdvice: true };
                break;
              }
              return { code: 0, message: "Running deck " + id + "." };
            }
            if (state === "refused" && Number.isInteger(protocol)) {
              refusal = await finishRefusal(answer, built, options);
              break;
            }
          }
          if (advertisedProtocol !== undefined) {
            // An unreadable fallback record must leave the exact reply window open.
            const mountStatus = await readStatus(folder).catch(() => undefined);
            if (mountStatus?.id === id && mountStatus.state === "refused" && mountStatus.at >= at && Number.isInteger(mountStatus.protocol)) {
              const { protocol } = mountStatus;
              if (incompatiblePeer && protocol < STRUCTURED_REFUSAL_PROTOCOL) {
                refusal = unsupportedRefusal(mountStatus);
                break;
              }
              if (protocol === advertisedProtocol && protocol >= STRUCTURED_REFUSAL_PROTOCOL) refusedStatus = mountStatus;
            }
          }
          const remaining = deadline - performance.now();
          if (remaining <= 0) {
            // Give a structured peer the full reply window to supply its exact decision.
            if (refusedStatus !== undefined) {
              refusal = {
                code: 1,
                message: typeof refusedStatus.reason === "string" ? refusedStatus.reason : "",
                note: "The shell reported the refusal without a matching push response.",
              };
              break;
            }
            return { code: 2, message: "No shell answered: the plugin may not be installed, may belong to another project, or may not be running." };
          }
          await delay(Math.min(25, Math.max(1, remaining)));
        }
      }
    } finally { await release("the push claim", claim.release); }
  } finally { await release("build ownership", built.release); }
  return refusal;
}
