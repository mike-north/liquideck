/**
 * The on-disk agreement between pack, push and the installed shell.
 * Builds are immutable directories named by content. Mount status, the latest
 * exact-request response, selection and private producer-ownership metadata
 * live outside those hashed code bodies.
 * Published records and pointers are atomic; a reader sees no partial build.
 */
import { randomUUID } from "node:crypto";
import { chmod, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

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

/** The first protocol whose exact replies can authorize install recovery. @internal */
export const STRUCTURED_REFUSAL_PROTOCOL = 13;

/** Fresh installation replaces the generated profile that an update can retain. */
export const PROFILE_RECOVERY = "In Stream Deck Preferences → Plugins, uninstall LiquiDeck (removes its profiles), then install fresh.";

/** Incompatible slot evidence requires a fresh profile, even when the configured key matches. */
export const INVALID_INSTALLED_PROFILE = "The installed slot has no valid physical page index or matching profile layout; the deck needs a reinstall.";

/** Missing slot evidence can be resolved by selecting an already installed profile. */
export const NO_INSTALLED_SLOTS = "No installed slots have appeared; the installed profile cannot be confirmed. Select the LiquiDeck profile.";

/** A damaged immutable build must be restored before retrying its selection. @internal */
export const BUILD_RECOVERY = "Restore the complete build.";

/**
 * Preserve the diagnostic carried by a failure. A rejection without a value
 * supplies an empty diagnostic rather than the text of an absent value.
 * @internal
 */
export function refusalDiagnostic(error: unknown = ""): string {
  return error instanceof Error ? error.message : String(error);
}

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
  if (parseProfileKey(key) === undefined) {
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
  const record = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const { folder } = record;
  if (typeof folder !== "string") throw new TypeError("bin/live.json is malformed (folder must be a string); pack and install the deck again.");
  const profileKey = parseProfileKey(record["profileKey"]);
  if (profileKey === undefined) {
    throw new TypeError("bin/live.json is malformed (profileKey must describe a device, profile name and positive page count); pack and install the deck again.");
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
  if (typeof raw !== "object" || raw === null) return undefined;
  const record = raw as Record<string, unknown>;
  const { requestId } = record;
  if (typeof requestId === "string") {
    if (requestId.length === 0) return undefined;
    const { select } = record;
    if (typeof select !== "boolean") return undefined;
    const { id } = record;
    return { kind: "current", id, requestId, select };
  }
  const { id } = record;
  if (typeof id !== "string") return undefined;
  const { at } = record;
  return typeof at === "string" ? { kind: "legacy", id, at } : undefined;
}

/** Take a data snapshot when reading an untrusted layout across a configuration or reply boundary. */
export function parseProfileKey(value: unknown): ProfileKey | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { deviceType } = value as Record<string, unknown>;
  if (typeof deviceType !== "number" || !Number.isInteger(deviceType)) return undefined;
  const { name } = value as Record<string, unknown>;
  if (typeof name !== "string") return undefined;
  const { pageCount } = value as Record<string, unknown>;
  return typeof pageCount === "number" && Number.isInteger(pageCount) && pageCount >= 1
    ? { deviceType, pageCount, name }
    : undefined;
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
  /** The latest observed mount outcome for this build. A refusal describes the attempt that failed. */
  readonly state: "running" | "refused";
  /** Human-readable cause and any recovery steps the shell can recommend. */
  readonly reason?: string;
  /** ISO time of this acknowledgement, used to reject stale status files. */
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
  /** Publication time, used only to diagnose an unsupported shell. */
  readonly at: string;
}

/** The shell's install decision for a refusal. Without slot evidence, selecting the existing profile may suffice. @internal */
export type InstallAdvice = "none" | "required" | "if-missing";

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
  /** A structured refusal's install decision. Consumers honor it only from protocol 13 onward. */
  readonly installAdvice?: InstallAdvice;
  /** The shell could not verify the requested build at the running acknowledgement boundary. */
  readonly buildUnusable?: true;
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
 * The destination is never opened for writing. The same-directory rename
 * lets readers see either complete file, even while its replacement is written.
 *
 * @param path - The file to replace or create; its folder must exist.
 * @param contents - The file's complete text or bytes.
 * @param mode - Exact access permissions when the caller needs to retain them. Otherwise the creation mask applies.
 *
 * @internal
 */
export async function atomicWrite(path: string, contents: string | Uint8Array, mode?: number): Promise<void> {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    // Create the sibling with at most the requested access, then restore any bits the umask filtered out before publication.
    await writeFile(temporary, contents, { mode });
    if (mode !== undefined) {
      await chmod(temporary, mode);
    }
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

/** Read only the shell's published acknowledgement.
 *
 * @param folder - The absolute live folder.
 * @returns The last complete acknowledgement, or undefined before the shell answers.
 *
 * @internal
 */
export async function readStatus(folder: string): Promise<LiveStatus | undefined> {
  return readJson<LiveStatus>(join(folder, "status.json"));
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
  const installedDevice = installed.deviceType;
  const candidateDevice = candidate.deviceType;
  if (installedDevice !== candidateDevice) return "this change targets another device";
  const installedName = installed.name;
  const candidateName = candidate.name;
  if (installedName !== candidateName) return "this change changes the profile name";
  const invalid = "this profile has no valid physical page count; reinstall the index-based profile";
  if (!Number.isInteger(installedDevice) || typeof installedName !== "string") return invalid;
  const installedPages = installed.pageCount;
  if (!Number.isInteger(installedPages) || installedPages < 1) return invalid;
  const candidatePages = candidate.pageCount;
  if (!Number.isInteger(candidatePages) || candidatePages < 1) return invalid;
  if (candidatePages > installedPages) return "this change adds profile pages";
  if (candidatePages < installedPages) return "this change removes profile pages";
  return undefined;
}
