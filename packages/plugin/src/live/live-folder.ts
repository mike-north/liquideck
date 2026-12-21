/**
 * The on-disk agreement between pack, push and the installed shell.
 * Builds are immutable directories named by content. Mount status, the latest
 * exact-request response, selection and private producer-ownership metadata
 * live outside those hashed code bodies.
 * Published records and pointers are atomic; a reader sees no partial build.
 */
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { types } from "node:util";

import type { DeckDescription } from "@liquideck/core";
import { hasCode } from "./error-code.js";

/** The shell/worker contract, including installed slot settings. Changing it requires a shell reinstall.
 * Installed appearances must carry their generated profile key as well as a
 * physical page index. Earlier fixed shells cannot learn this validation, fresh
 * accepted-work/save drain reports, release receipts or kept-file hand-over between
 * a push's two builds, or commitment of an uncommitted deck, merely by replacing deck code.
 *
 * @internal
 */
export const PROTOCOL = 13;

/** First shell protocol whose exact refusal can authorize install recovery.
 *
 * @internal
 */
export const STRUCTURED_REFUSAL_PROTOCOL = 13;

/** Remove the old shell before pack selects a build that shell would roll back.
 *
 * @internal
 */
export const PROFILE_RECOVERY = "In Stream Deck Preferences → Plugins, uninstall LiquiDeck (removes its profiles). Pack this deck again and install fresh.";

/** The installed profile's fixed layout: physical page count and device, independent of logical page names or dial/strip use.
 *
 * @internal
 */
export interface ProfileKey {
  /** The SDK device type the profile targets. */
  readonly deviceType: number;
  /** The positive integer number of physical pages; each slot carries its zero-based page index. */
  readonly pageCount: number;
  /** The profile name the manifest declares. */
  readonly name: string;
}

/** The one definition of a deck's installed profile key.
 * The generated profile stamps it into every placement and the build records it
 * for the shell, so the two can only agree when they come from here.
 *
 * @param deck - The deck whose physical layout the profile fixes.
 * @param name - The profile name the manifest declares.
 * @returns The key identifying that layout.
 * @throws When the deck cannot be described by a valid key (no pages), so pack and push fail at the command line
 * instead of installing a shell that refuses to start.
 *
 * @internal
 */
export function profileKeyOf(deck: DeckDescription, name: string): ProfileKey {
  const key = { deviceType: deck.device.type, pageCount: deck.pages.length, name };
  if (!isProfileKey(key)) {
    throw new Error(`The deck has ${String(deck.pages.length)} pages; a deck needs at least one page to have an installable profile.`);
  }
  return key;
}

/** The configuration pack fixes into the installed shell as `bin/live.json`.
 *
 * @internal
 */
export interface ShellConfig {
  /** Absolute live folder written by pack. */
  readonly folder: string;
  /** The profile this shell requires. */
  readonly profileKey: ProfileKey;
}

/** Validate the installed shell's configuration once, where it is read at startup.
 *
 * @param raw - The parsed contents of `bin/live.json`.
 * @returns The configuration with a well-formed profile key.
 * @throws When the folder or profile key is malformed, naming the file and the remedy.
 *
 * @internal
 */
export function parseShellConfig(raw: unknown): ShellConfig {
  const { folder, profileKey } = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  if (typeof folder !== "string" || !isProfileKey(profileKey)) {
    throw new TypeError(`bin/live.json is malformed (folder: ${JSON.stringify(folder)}, profileKey: ${JSON.stringify(profileKey)}); pack and install the deck again.`);
  }
  return { folder, profileKey };
}

/** The push formats the shell can recognize before deciding whether to act on a build. */
type ParsedPushRequest =
  | {
    readonly kind: "current";
    /** The requested build, which the shell validates when it handles the attempt. */
    readonly id: unknown;
    /** The producer attempt's opaque identity. */
    readonly requestId: string;
    /** Whether the producer also selects the build. */
    readonly select: boolean;
    /** Publication metadata that does not govern current request handling. */
    readonly at: unknown;
  }
  | {
    readonly kind: "legacy";
    /** The build to check for a protocol mismatch. */
    readonly id: string;
    /** The publication time distinguishes repeat legacy notifications for the same build. */
    readonly at: string;
  };

/** Recognize exact push attempts and older notifications that can only receive a protocol refusal.
 * Current attempts are classified by their request identity and selection flag.
 * The build id stays unvalidated until the shell can act on the request.
 *
 * @param raw - The decoded contents of `request.json`, or undefined before publication.
 * @returns A recognized request, or undefined when neither format matches.
 *
 * @internal
 */
export function parsePushRequest(raw: unknown): ParsedPushRequest | undefined {
  const fields = snapshotFields(raw, ["id", "requestId", "select", "at"]);
  if (fields === undefined) return undefined;
  const { id, requestId, select, at } = fields;
  if (typeof requestId === "string" && requestId.length > 0 && typeof select === "boolean") {
    return { kind: "current", id, requestId, select, at };
  }
  if (typeof requestId !== "string" && typeof id === "string" && typeof at === "string") {
    return { kind: "legacy", id, at };
  }
  return undefined;
}

/** Whether untrusted installed configuration is a well-formed profile key: an integer device type,
 * a positive integer page count and a string name. The shell's own key is checked once with this
 * where it is fixed at startup; appearances are then compared against it without re-validating it.
 *
 * @internal
 */
function isProfileKey(value: unknown): value is ProfileKey {
  if (typeof value !== "object" || value === null) return false;
  const { deviceType, pageCount, name } = value as Record<string, unknown>;
  return typeof deviceType === "number" && Number.isInteger(deviceType)
    && typeof pageCount === "number" && Number.isInteger(pageCount) && pageCount >= 1
    && typeof name === "string";
}

/** Copy validated profile fields before comparing metadata from the live folder.
 *
 * @internal
 */
export function parseProfileKey(raw: unknown): ProfileKey | undefined {
  const key = snapshotFields(raw, ["deviceType", "pageCount", "name"]);
  return isProfileKey(key) ? key : undefined;
}

/** Metadata carried by every immutable deck build.
 *
 * @internal
 */
export interface BuildInfo {
  /** The worker protocol the build speaks. */
  readonly protocol: number;
  /** The profile this build requires. */
  readonly profileKey: ProfileKey;
}

/** The latest shell mount result; its key describes the shell's required layout, even on refusal.
 * Running additionally requires compatible settings returned by actual installed appearances.
 * Automatic recovery may replace a refusal here; a push's own outcome belongs
 * to its exact request response instead of the current mounted state.
 *
 * @internal
 */
export interface LiveStatus extends BuildInfo {
  /** The build accepted or refused. */
  readonly id: string;
  /** Whether the named build runs or was refused; a previous healthy deck continues when available. */
  readonly state: "running" | "refused";
  /** Why the candidate was refused, when applicable. */
  readonly reason?: string;
  /** Present only on status published for an exact refused push. */
  readonly requestId?: string;
  /** When the shell recorded this mount outcome. */
  readonly at: string;
}

/** A push notification also permits refusal without changing current.
 *
 * @internal
 */
export interface PushRequest {
  /** The complete build the shell should examine. */
  readonly id: string;
  /** Opaque identity of this producer's attempt. */
  readonly requestId: string;
  /** Whether this request also selects the build before the shell handles it. */
  readonly select: boolean;
  /** Publication time for shells that predate request IDs. */
  readonly at: string;
}

/**
 * The first outcome for one exact push request, independent of later mount
 * recovery. One fixed response file is replaced by the next request's answer;
 * it is neither build history nor a status journal.
 *
 * @internal
 */
export interface PushResponse extends LiveStatus {
  /** The producer attempt whose first outcome this records. */
  readonly requestId: string;
  /** An installed-shell compatibility check confirmed the need for a fresh install. */
  readonly installAdvice?: "required";
}

/** The scalar fields a producer may use to attribute and report an outcome. */
type PushOutcome = Pick<LiveStatus, "id" | "protocol" | "state" | "reason" | "requestId"> & Pick<PushResponse, "installAdvice">;

/** Snapshot only named own data fields, without consulting either object's prototype.
 *
 * @internal
 */
export function snapshotFields<Key extends string>(raw: unknown, keys: readonly Key[]): Record<Key, unknown> | undefined {
  if (typeof raw !== "object" || raw === null || types.isProxy(raw)) return undefined;
  const fields = Object.create(null) as Record<Key, unknown>;
  for (const key of keys) {
    const field = Object.getOwnPropertyDescriptor(raw, key);
    if (field !== undefined && !Object.hasOwn(field, "value")) return undefined;
    const value: unknown = field?.value;
    fields[key] = value;
  }
  return fields;
}

/** Copy wire data once without invoking caller getters or proxy traps.
 *
 * @param raw - The decoded response or status record.
 * @param refusalRecord - Whether the fixed fallback file supplies the refusal state.
 * @returns An outcome with a recognized state and protocol, if present.
 *
 * @internal
 */
export function parsePushOutcome(raw: unknown, refusalRecord = false): PushOutcome | undefined {
  const fields = snapshotFields(raw, ["id", "requestId", "protocol", "state", "reason", "installAdvice"]);
  if (fields === undefined) return undefined;
  const { id, requestId, protocol, reason, installAdvice } = fields;
  const state = refusalRecord ? "refused" : fields.state;
  if (typeof id !== "string" || typeof protocol !== "number" || !Number.isSafeInteger(protocol)
    || protocol < 12 || (state !== "running" && state !== "refused")) return undefined;
  const outcome: PushOutcome = {
    id, protocol, state,
    ...(typeof requestId === "string" ? { requestId } : {}),
    ...(typeof reason === "string" ? { reason } : {}),
    ...(!refusalRecord && installAdvice === "required" ? { installAdvice } : {}),
  };
  // Absent optional fields must stay absent when the producer reads the result.
  Object.setPrototypeOf(outcome, null);
  return outcome;
}

/** An absent file is normal before the first pack or acknowledgement; other I/O failures remain failures.
 *
 * @param path - The file to read.
 * @returns Its UTF-8 contents, or undefined only when it does not exist.
 *
 * @internal
 */
export async function readOptional(path: string): Promise<string | undefined> {
  try { return await readFile(path, "utf8"); }
  catch (error) {
    if (hasCode(error, "ENOENT")) return undefined;
    throw error;
  }
}

/** Read a complete JSON record, absent until its writer publishes it.
 *
 * @param path - A complete JSON record published by rename.
 * @returns The decoded record, or undefined before publication.
 *
 * @internal
 */
export async function readJson<T>(path: string): Promise<T | undefined> {
  const contents = await readOptional(path);
  return contents === undefined ? undefined : JSON.parse(contents) as T;
}

/** An invalid JSON record supplies no evidence. Filesystem errors retain their original cause.
 *
 * @param error - A failure to read or decode a live-folder record.
 * @returns Undefined for a JSON syntax failure.
 * @throws The original error for any other failure.
 * @internal
 */
export function ignoreMalformedJson(error: unknown): undefined {
  if (error instanceof SyntaxError) return undefined;
  throw error;
}

/** Replace a small record with a same-directory rename, never truncating the reader's copy.
 *
 * @param path - Destination record in an existing directory.
 * @param value - JSON-serializable plain data.
 * @returns Resolves after the atomic replacement.
 *
 * @internal
 */
export async function writeJson(path: string, value: unknown): Promise<void> {
  await atomicWrite(path, `${JSON.stringify(value, null, 2)}\n`);
}

/** Write through an unguessable sibling, cleaning it even when publication fails.
 * The rename is atomic within one folder, so a reader sees the old file or
 * the new one, never a partial one.
 *
 * @param path - The file to replace or create; its folder must exist.
 * @param contents - The file's whole text.
 *
 * @internal
 */
export async function atomicWrite(path: string, contents: string): Promise<void> {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, contents);
    await rename(temporary, path);
  } finally { await rm(temporary, { force: true }); }
}

/** Reject pointer paths that could escape the live folder.
 *
 * @param value - An untrusted pointer or request id.
 * @returns The validated content hash.
 * @throws Error when the value could name anything outside a build directory.
 *
 * @internal
 */
export function buildId(value: string): string {
  if (!/^[a-f0-9]{64}$/.test(value)) throw new Error("A live build id must be a SHA-256 content hash.");
  return value;
}

/** The build current names, or no build before the first pack.
 *
 * @param folder - The absolute live folder.
 * @returns The complete id, or undefined before a build is selected.
 *
 * @internal
 */
export async function readCurrent(folder: string): Promise<string | undefined> {
  const value = await readOptional(join(folder, "current"));
  return value === undefined ? undefined : buildId(value.trim());
}

/** Publish a complete build id atomically; identical pushes leave the pointer untouched.
 *
 * @param folder - The live folder, created if missing.
 * @param id - The complete build to select.
 * @returns True on replacement, false when that id was already selected.
 *
 * @internal
 */
export async function writeCurrent(folder: string, id: string): Promise<boolean> {
  buildId(id);
  await mkdir(folder, { recursive: true });
  if (await readCurrent(folder) === id) return false;
  await atomicWrite(join(folder, "current"), `${id}\n`);
  return true;
}

/** Observe the shell's last published mount status.
 *
 * @param folder - The absolute live folder.
 * @returns The decoded status, or undefined before publication.
 *
 * @internal
 */
export async function readStatus(folder: string): Promise<LiveStatus | undefined> {
  return readJson<LiveStatus>(join(folder, "status.json"));
}

/** Determine selection compatibility from the shell's advertised protocol and profile.
 *
 * @param folder - The absolute live folder.
 * @param candidate - The profile the push requires.
 * @returns The known difference, or undefined when the shell's status provides no mismatch.
 *
 * @internal
 */
export async function readInstalledDifference(folder: string, candidate: ProfileKey): Promise<string | undefined> {
  const raw = await readJson<unknown>(join(folder, "status.json"));
  const protocol = snapshotFields(raw, ["protocol"])?.protocol;
  if (typeof protocol !== "number" || !Number.isSafeInteger(protocol) || protocol < 1) return undefined;
  if (protocol !== PROTOCOL) return "This build uses another protocol";
  const profileKey = parseProfileKey(snapshotFields(raw, ["profileKey"])?.profileKey);
  return profileKey === undefined ? undefined : profileDifference(profileKey, candidate);
}

/** Name a reinstall trigger in terms of the user's change, or return no difference for code-only changes.
 *
 * @param installed - The fixed profile the shell was installed with.
 * @param candidate - The profile required by the new build.
 * @returns The first concrete difference, or undefined when the installed profile is sufficient.
 *
 * @internal
 */
export function profileDifference(installed: ProfileKey, candidate: ProfileKey): string | undefined {
  if (installed.deviceType !== candidate.deviceType) return "this change targets another device";
  if (installed.name !== candidate.name) return "this change changes the profile name";
  if (!isProfileKey(installed) || !isProfileKey(candidate)) return "this profile has no valid physical page count; reinstall the index-based profile";
  if (candidate.pageCount > installed.pageCount) return "this change adds profile pages";
  if (candidate.pageCount < installed.pageCount) return "this change removes profile pages";
  return undefined;
}
