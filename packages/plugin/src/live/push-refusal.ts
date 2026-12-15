/** Translate an acknowledged shell refusal into recovery advice for the deck author. */
import { join, resolve } from "node:path";
import { packInstallable } from "../pack/pack-deck.js";
import type { DeckBuild, DeckBuildOptions } from "./build-deck.js";
import { BuildIntegrityError } from "./build-storage.js";
import { BUILD_RECOVERY, PROFILE_RECOVERY, PROTOCOL, STRUCTURED_REFUSAL_PROTOCOL, parseProfileKey, profileDifference, readJson, refusalDiagnostic, type LiveStatus, type PushResponse } from "./live-folder.js";

/** A refusal can include an installation command or a repair specific to this build. */
export interface PushRefusal {
  readonly code: 1;
  readonly message: string;
  /** Plain context for a refusal whose reply cannot authorize install recovery. */
  readonly note?: string;
  /** Verified install steps, including the command for the archive written by this push. */
  readonly installSteps?: string;
  /** The message gives a specific publication repair. */
  readonly hasBuildRepairAdvice?: true;
}

/** The CLI uses this fallback when a shell supplies no diagnostic. */
const NO_DIAGNOSTIC = "The shell refused this build.";

/** Produce a plain refusal for an older exact reply or a mount-status fallback. */
export function unsupportedRefusal({ reason }: Pick<LiveStatus, "reason">): PushRefusal {
  const message = typeof reason === "string" ? reason : "";
  return { code: 1, message, note: "The installed shell replied using an older protocol." };
}

/** Preserve the shell diagnosis ahead of any independently observed failure. */
export function appendDiagnostic(message: string, detail: string): string {
  return message === "" || message === detail ? detail : message + "\n" + detail;
}

/** One publication check supplies either usable metadata or the reason it cannot be trusted. */
async function publishedBuildDamage(built: DeckBuild): Promise<string | undefined> {
  const metadata = join(built.folder, built.id, "build.json");
  let info: unknown;
  try { info = await readJson(metadata); }
  catch (error) {
    if (error instanceof SyntaxError) return "The deck build has invalid JSON in build.json. " + BUILD_RECOVERY + "\n" + error.message;
    return 'Could not determine recovery advice: Cannot read "' + metadata + '": ' + refusalDiagnostic(error);
  }
  if (info === undefined) return "The deck build is missing build.json. " + BUILD_RECOVERY;
  if (typeof info !== "object" || info === null) return "The deck build has invalid protocol metadata. " + BUILD_RECOVERY;
  const record = info as Record<string, unknown>;
  const { protocol } = record;
  if (!Number.isInteger(protocol)) return "The deck build has invalid protocol metadata. " + BUILD_RECOVERY;
  if (protocol !== PROTOCOL) return "The published deck build has different protocol metadata from this push. " + BUILD_RECOVERY;
  const published = parseProfileKey(record["profileKey"]);
  if (published === undefined) return "The deck build has invalid profile metadata. " + BUILD_RECOVERY;
  const changed = profileDifference(built.profileKey, published);
  return changed === undefined ? undefined : "The published deck build has different profile metadata from this push (" + changed + "). " + BUILD_RECOVERY;
}

/** Quote the actual archive path as one POSIX shell argument, including literal apostrophes. */
function quotedArchive(pluginFile: string): string {
  return "'" + resolve(pluginFile).replaceAll("'", "'\\''") + "'";
}

/**
 * Only an exact structured reply can authorize an install. Its diagnostic
 * remains independent of that decision. The command opens the archive this
 * push writes after checking the published build metadata.
 */
export async function finishRefusal(
  answer: PushResponse,
  built: DeckBuild,
  options: DeckBuildOptions,
): Promise<PushRefusal> {
  if (answer.protocol < STRUCTURED_REFUSAL_PROTOCOL) return unsupportedRefusal(answer);
  const { reason, installAdvice } = answer;
  const diagnostic = typeof reason === "string" ? reason : "";
  if (answer.buildUnusable === true) {
    const repair = diagnostic || new BuildIntegrityError(join(built.folder, built.id)).message;
    return { code: 1, message: repair, hasBuildRepairAdvice: true };
  }
  const damage = await publishedBuildDamage(built);
  const message = damage === undefined ? diagnostic : appendDiagnostic(diagnostic, damage);
  let pluginFile: string;
  try { ({ pluginFile } = await packInstallable(options, built)); }
  catch (error) {
    return { code: 1, message: appendDiagnostic(message || NO_DIAGNOSTIC, "Could not write the installable archive: " + refusalDiagnostic(error)) };
  }
  if (damage !== undefined || (installAdvice !== "required" && installAdvice !== "if-missing")) return { code: 1, message };
  const instruction = installAdvice === "if-missing"
    ? "If the LiquiDeck profile is missing or retained from an older install:\n" + PROFILE_RECOVERY
    : PROFILE_RECOVERY;
  return { code: 1, message, installSteps: instruction + "\n  open " + quotedArchive(pluginFile) };
}
