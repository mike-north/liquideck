/** Translate an acknowledged shell refusal into recovery advice for the deck author. */
import { join, resolve } from "node:path";
import { PLUGIN_ARCHIVE_NAME } from "../manifest.js";
import { packInstallable } from "../pack/pack-deck.js";
import type { DeckBuild, DeckBuildOptions } from "./build-deck.js";
import { BUILD_RECOVERY, INVALID_INSTALLED_PROFILE, NO_INSTALLED_SLOTS, PROFILE_RECOVERY, PROTOCOL, parseProfileKey, profileDifference, readJson, refusalDiagnostic, type InstallAdvice, type ProfileKey, type PushResponse } from "./live-folder.js";

/** A refusal can include an installation command or a repair specific to this build. */
export interface PushRefusal {
  readonly code: 1;
  readonly message: string;
  /** The message includes a command for the archive written by this push. */
  readonly hasInstallAdvice?: true;
  /** The message gives a specific publication repair. */
  readonly hasBuildRepairAdvice?: true;
}

/** A valid legacy slot refusal names an exact shell diagnosis, optionally with a redraw failure. */
const LEGACY_SLOT_REFUSALS = [
  [INVALID_INSTALLED_PROFILE, "", "required"],
  [NO_INSTALLED_SLOTS, " If it is missing or retained from an older install:", "if-missing"],
] as const;

/** Only the fixed shell generated this suffix after its own slot diagnosis. */
const REDRAW_PREFIX = "The previous deck's redraw could not be confirmed: ";

/** The old command ends before the optional redraw diagnostic. Archive-like text can occur inside either. */
function afterLegacyCommand(command: string): string | undefined {
  const ending = "/" + PLUGIN_ARCHIVE_NAME + '"';
  for (let close = command.indexOf(ending); close !== -1; close = command.indexOf(ending, close + ending.length)) {
    const tail = command.slice(close + ending.length);
    if (tail === "" || legacyRedraw(tail) !== undefined) return tail;
  }
  return undefined;
}

/** The redraw failure is a second shell diagnosis in the shipped legacy envelope. */
function legacyRedraw(tail: string): string | undefined {
  const redraw = tail.slice(1);
  return (tail.startsWith(" ") || tail.startsWith("\n")) && redraw.startsWith(REDRAW_PREFIX) ? redraw : undefined;
}

/** The CLI uses this fallback when a shell supplies no diagnostic. */
const NO_DIAGNOSTIC = "The shell refused this build.";

/** A diagnostic and the decision that can authorize a fresh install. */
interface Refusal {
  readonly message: string;
  readonly install: InstallAdvice;
}

/** A decision-less shell can use a shipped slot-refusal format with or without an archive command.
 * Match the whole envelope around its known diagnosis. Diagnostic text and any embedded path have
 * no authority to choose the path given to the author.
 */
function legacySlotRefusal(reason: string): Refusal | undefined {
  for (const [diagnosis, condition, install] of LEGACY_SLOT_REFUSALS) {
    for (const separator of [" ", "\n"]) {
      const prefix = diagnosis + condition + separator + PROFILE_RECOVERY;
      if (!reason.startsWith(prefix)) continue;
      const rest = reason.slice(prefix.length);
      const tail = rest.startsWith('\n  open "') ? afterLegacyCommand(rest) : rest;
      if (tail === undefined) continue;
      if (tail === "") return { message: diagnosis, install };
      const redraw = legacyRedraw(tail);
      if (redraw !== undefined) return { message: appendDiagnostic(diagnosis, redraw), install };
    }
  }
  return undefined;
}

/** Only decision-less replies can use slot wording or old shell profile metadata as evidence. */
function classifyRefusal(answer: Partial<Pick<PushResponse, "reason" | "installAdvice" | "profileKey">>, expected: ProfileKey, protocolMismatch: boolean): Refusal {
  const { reason, installAdvice } = answer;
  const message = typeof reason === "string" ? reason : "";
  if (installAdvice !== undefined) {
    return { message, install: installAdvice === "required" || installAdvice === "if-missing" ? installAdvice : "none" };
  }
  const slot = legacySlotRefusal(message);
  if (protocolMismatch) {
    return { message: (slot?.message ?? message) || "This build uses another protocol; the deck needs a reinstall.", install: "required" };
  }
  if (slot !== undefined) return slot;
  const installed = parseProfileKey(answer.profileKey);
  const changed = installed !== undefined && profileDifference(installed, expected) !== undefined;
  return { message, install: changed ? "required" : "none" };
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
  answer: Partial<Pick<PushResponse, "reason" | "installAdvice" | "profileKey">>,
  built: DeckBuild,
  options: DeckBuildOptions,
  protocolMismatch: boolean,
  repair?: string,
): Promise<PushRefusal> {
  const refusal = classifyRefusal(answer, built.profileKey, protocolMismatch);
  const damage = await publishedBuildDamage(built);
  const message = damage === undefined ? refusal.message : appendDiagnostic(refusal.message, damage);
  if (repair !== undefined) {
    return { code: 1, message: appendDiagnostic(message, repair), hasBuildRepairAdvice: true };
  }
  let pluginFile: string;
  try { ({ pluginFile } = await packInstallable(options, built)); }
  catch (error) {
    return { code: 1, message: appendDiagnostic(message || NO_DIAGNOSTIC, "Could not write the installable archive: " + refusalDiagnostic(error)) };
  }
  if (damage !== undefined || refusal.install === "none") return { code: 1, message };
  const instruction = refusal.install === "if-missing"
    ? "If the LiquiDeck profile is missing or retained from an older install:\n" + PROFILE_RECOVERY
    : PROFILE_RECOVERY;
  return { code: 1, message: appendDiagnostic(message, instruction + "\n  open " + quotedArchive(pluginFile)), hasInstallAdvice: true };
}
