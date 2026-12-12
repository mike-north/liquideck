/** Translate an acknowledged shell refusal into recovery advice for the deck author. */
import { join, resolve } from "node:path";
import { packInstallable } from "../pack/pack-deck.js";
import type { DeckBuild, DeckBuildOptions } from "./build-deck.js";
import { BuildIntegrityError } from "./build-storage.js";
import { BUILD_RECOVERY, PROFILE_RECOVERY, PROTOCOL, parseProfileKey, profileDifference, readJson, refusalDiagnostic, type InstallAdvice, type ProfileKey, type PushResponse } from "./live-folder.js";

/** A refusal can include an installation command or a repair specific to this build. */
export interface PushRefusal {
  readonly code: 1;
  readonly message: string;
  /** Verified install steps, including the command for the archive written by this push. */
  readonly installSteps?: string;
  /** The message gives a specific publication repair. */
  readonly hasBuildRepairAdvice?: true;
}

/** The CLI uses this fallback when a shell supplies no diagnostic. */
const NO_DIAGNOSTIC = "The shell refused this build.";

/** A diagnostic and the decision that can authorize a fresh install. */
interface Refusal {
  readonly message: string;
  readonly install: InstallAdvice;
}

/** The protocol-12 shell before structured install advice emitted this complete diagnostic for invalid slots. */
const LEGACY_SLOT_REFUSAL = "The installed slot has no valid physical page index or matching profile layout; the deck needs a reinstall. "
  + "In Stream Deck Preferences → Plugins, uninstall LiquiDeck (removes its profiles), then install fresh.";

/** The pieces of an exact reply that describe why the shell refused, also usable with a legacy protocol status. */
type RefusalEvidence = Partial<Pick<PushResponse, "reason" | "installAdvice" | "profileKey" | "protocol" | "buildUnusable">>;

/** Prefer the shell's decision, with narrowly defined compatibility evidence for older shells. */
function classifyRefusal(answer: RefusalEvidence, expected: ProfileKey, protocolMismatch: boolean): Refusal {
  const { reason, installAdvice } = answer;
  const message = typeof reason === "string" ? reason : "";
  if (installAdvice !== undefined) {
    return { message, install: installAdvice === "required" || installAdvice === "if-missing" ? installAdvice : "none" };
  }
  if (protocolMismatch) {
    return { message: message || "This build uses another protocol; the deck needs a reinstall.", install: "required" };
  }
  const installed = parseProfileKey(answer.profileKey);
  if (installed === undefined) return { message, install: "none" };
  if (profileDifference(installed, expected) !== undefined) return { message, install: "required" };
  // The old shell's structured key still matches when the actual slot is
  // incompatible. Recognize only its fixed protocol-12 diagnostic. The CLI
  // uses its own instructions and locally written archive for recovery.
  const invalidLegacySlot = answer.protocol === 12 && message === LEGACY_SLOT_REFUSAL;
  return { message, install: invalidLegacySlot ? "required" : "none" };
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

/** An install command requires both usable build metadata and a successful archive write. */
export async function finishRefusal(
  answer: RefusalEvidence,
  built: DeckBuild,
  options: DeckBuildOptions,
  protocolMismatch: boolean,
): Promise<PushRefusal> {
  if (answer.buildUnusable === true) {
    const repair = new BuildIntegrityError(join(built.folder, built.id)).message;
    const message = typeof answer.reason === "string" && answer.reason !== "" ? answer.reason : repair;
    return { code: 1, message, hasBuildRepairAdvice: true };
  }
  const refusal = classifyRefusal(answer, built.profileKey, protocolMismatch);
  const damage = await publishedBuildDamage(built);
  const message = damage === undefined ? refusal.message : appendDiagnostic(refusal.message, damage);
  let pluginFile: string;
  try { ({ pluginFile } = await packInstallable(options, built)); }
  catch (error) {
    return { code: 1, message: appendDiagnostic(message || NO_DIAGNOSTIC, "Could not write the installable archive: " + refusalDiagnostic(error)) };
  }
  if (damage !== undefined || refusal.install === "none") return { code: 1, message };
  const instruction = refusal.install === "if-missing"
    ? "If the LiquiDeck profile is missing or retained from an older install:\n" + PROFILE_RECOVERY
    : PROFILE_RECOVERY;
  return { code: 1, message, installSteps: instruction + "\n  open " + quotedArchive(pluginFile) };
}
