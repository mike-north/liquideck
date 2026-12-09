/** Runtime-owned transfer records; hosts carry the token without interpreting it. */

/** The private key makes history nominal without relying on prototypes across workers. */
declare const historyBrand: unique symbol;

/**
 * Reaction history for a push, returned by {@link MountedDeck.retire}.
 * Forward it unchanged to {@link MountedDeck.commit}. Structured cloning
 * preserves it across workers. It is opaque and is not a persistence format
 * or author-maintained data.
 *
 * @public
 */
export interface ReactionHistory {
  /** Runtime-owned identity; hosts can only receive and forward a token. */
  readonly [historyBrand]: never;
}

/** The private key separates storage receipts from reaction comparison history. */
declare const keptReceiptBrand: unique symbol;

/**
 * A retiring deck's record of what it last saved for each of its kept sources:
 * the revision it held, the revision it saved and a digest of the saved file,
 * never the kept values. A host carries it from one deck to the next deck of
 * the same profile at a push, so the next deck knows which saved revision it
 * loads. The token is opaque: the host never reads, builds or persists it.
 *
 * The host's contract:
 *
 * - Take it from the predecessor's {@link RetirementReport.receipt} only after
 *   {@link MountedDeck.stop}, once the predecessor's store has confirmed that
 *   it released the files and its issued saves have settled. Only that sample
 *   is a release receipt; one taken while the predecessor can still write is
 *   not, and waiting does not make it one.
 * - Deliver it unchanged to the successor's {@link MountedDeck.receiveKeptReceipt}
 *   before the successor's first kept read, and only within the same profile.
 *   Structured cloning preserves it across workers.
 * - When release is unconfirmed, or no receipt arrived, deliver `"unknown"`
 *   instead. A host that later confirms that release calls
 *   {@link MountedDeck.invalidateKeptReceipt} on the successor.
 * - Never write it into a kept data file or keep it across shells: a fresh
 *   shell's first deck starts with no receipt.
 *
 * With it, the successor ties a kept value it loads to the saved revision only
 * when the load is valid, the source's name matches, the loaded JSON matches
 * the receipt's digest (or both record an absent file), and the receipt names
 * a saved revision with no save pending. Refused or reset loads are not tied.
 * The receipt says which kept revision was loaded, not whether an action's
 * work in the world succeeded.
 *
 * @example
 * A host's release step at a push, once the predecessor's drain has settled
 * or the retirement deadline ({@link MountedDeck.retirement}) has passed:
 * ```ts
 * import type { KeptReceipt, MountedDeck } from "@liquideck/core";
 *
 * async function handOverKeptData(
 *   predecessor: MountedDeck,
 *   successor: MountedDeck,
 *   releaseFiles: () => Promise<boolean>,
 * ): Promise<void> {
 *   predecessor.stop();
 *   // Resolves true once the predecessor's store confirms release, with its
 *   // issued saves settled; false when that confirmation did not arrive.
 *   const released = await releaseFiles();
 *   const receipt: KeptReceipt | "unknown" = released ? predecessor.retirement.receipt : "unknown";
 *   successor.receiveKeptReceipt(receipt);
 * }
 * ```
 *
 * @public
 */
export interface KeptReceipt {
  /** Runtime-owned evidence, never authored or persisted in the data file. */
  readonly [keptReceiptBrand]: never;
}

/**
 * One sample of a deck's retirement drain: whether accepted work and covering
 * saves remain, and what the deck has saved so far. A host reads it through
 * {@link MountedDeck.retirement} to decide when to stop a retiring deck and
 * release its kept files, within the retirement deadline stated there.
 * Zero open runs alone does not mean settled: queued presses, held writes and
 * saves count too. See {@link RetirementReport.pending} and
 * {@link RetirementReport.saving} for the settlement conditions.
 *
 * A settled failure is no promise of durability.
 *
 * @public
 */
export interface RetirementReport {
  /**
   * Whether an admitted press, held write, unsettled action execution or covering
   * save remains. Includes {@link RetirementReport.saving}: a pending save always
   * makes this true. After retirement and once the host stops forwarding input,
   * false means accepted work and saves have settled, so the host may stop the
   * deck and release its files. Settlement includes failure; it does not promise
   * that every held value was saved.
   */
  readonly pending: boolean;
  /**
   * Whether an issued or core-queued save may still replace a file. True implies
   * {@link RetirementReport.pending}; false alone does not mean accepted work has
   * settled, since a pending press or action may still produce a save. Both false
   * means the retirement drain is settled under `pending`'s input boundary.
   */
  readonly saving: boolean;
  /**
   * What this deck had saved for each kept source when the sample was taken,
   * as a {@link KeptReceipt}. It is a release receipt, which a host may forward
   * to a successor, only when sampled after {@link MountedDeck.stop} and the
   * store's confirmed release, with issued saves settled. A sample taken
   * earlier records saved evidence while work can still write; it is not a
   * release receipt and waiting does not make it one. {@link KeptReceipt}
   * states the host's contract.
   */
  readonly receipt: KeptReceipt;
}

/**
 * Why expected history was unavailable. `failed` means the predecessor
 * failed before answering {@link MountedDeck.retire}; `timeout` means the host
 * ended its wait. The host owns that deadline and must end the predecessor's
 * authority before committing another deck. Unknown JavaScript causes are
 * logged and handled as `failed` by {@link MountedDeck.commitWithoutHistory}.
 *
 * @public
 */
export type ReactionHistoryUnavailableCause = "failed" | "timeout";

/**
 * One applied operation on a kept source. The final lineage member identifies
 * its owning mounted build; successors retain ancestors and append their own
 * identity. Revision zero is the initial load; every applied write, including
 * an equal-value write or take-back, advances the monotonic counter. Numbers
 * from unrelated lineages never establish order. Identities are transient
 * transfer metadata, never persisted in the user's data files.
 *
 * @internal
 */
export interface KeptRevision {
  /** Owning builds from oldest to newest. */
  readonly lineage: readonly string[];
  /** Applied operation number within the final owning build. */
  readonly revision: number;
}

/**
 * Source persistence evidence at retirement, independently of an earlier
 * reaction reading. A fulfilled save names the revision actually serialized,
 * even if memory advanced while it was pending. Pending saves leave the final
 * file revision unproven. Retirement samples this report immediately; the host
 * drains accepted work and obtains a separate storage receipt at release.
 * Source names are scoped by the host's profile/storage namespace.
 * A build that has not successfully loaded or written a source forwards its
 * inherited report intact, including sources it never read. Without inherited
 * evidence, a known source has an explicit report with undefined revisions.
 *
 * @internal
 */
export interface KeptRevisionReport {
  /** Kept source's storage name within the mounted profile. */
  readonly name: string;
  /** Revision held by this build, or inherited held evidence before its own load; undefined when neither is known. */
  readonly held: KeptRevision | undefined;
  /** Latest revision confirmed loaded or saved, forwarded unchanged before this build loads; undefined if unknown. */
  readonly saved: KeptRevision | undefined;
  /** An outstanding save can still replace the confirmed saved revision; inherited with the rest of an untouched report. */
  readonly saving: boolean;
  /** Identity of the serialized saved data, present only in a storage receipt. */
  readonly digest?: string | undefined;
}

/**
 * A reaction's last eligible observation at retirement. Plain data lets a
 * surface carry entry history between workers without sharing runtime objects.
 * Names and reading identities must both match; timestamps use the common
 * clock supplied through {@link MountOptions.now}.
 *
 * @internal
 */
export interface ReactionReading {
  /** The reaction's diagnostic identity. */
  readonly name: string;
  /** Opaque identity of the authored derivation, independent of its current branch. */
  readonly reading: string;
  /** The last item, including absence of an active state. */
  readonly item: string | number | undefined;
  /** Time of this observation on the shared reading clock. */
  readonly at: number;
  /** Each consulted report's own time and value identity, independent of later deliveries; undefined means no report. */
  readonly sources: readonly { readonly name: string; readonly at: number | undefined; readonly digest: string | undefined }[];
  /** Applied revision actually used by each kept dependency in this reading. */
  readonly kept: readonly { readonly name: string; readonly revision: KeptRevision | undefined }[];
}


/** Internal snapshot within the cloneable envelope, never part of the package API. @internal */
export interface ReactionSnapshot {
  /** Definitions distinguish missing reactions from reactions without a completed point. */
  readonly reactions: readonly { readonly name: string; readonly reading: string }[];
  /** Last comparison points, including entries performed from readable cached values. */
  readonly readings: readonly ReactionReading[];
  /** Latest local reports and unresolved inherited floors, independently of reaction branches. */
  readonly reports: readonly SourceReport[];
  /** Persistence evidence stays independent of the observations that used it. */
  readonly kept: readonly KeptRevisionReport[];
}

/** A successful report floor transfers a digest, never the source value. @internal */
export interface SourceReport {
  /** Source storage/diagnostic identity within this deck. */
  readonly name: string;
  /** Shared-clock time of the successful report. */
  readonly at: number;
  /** SHA-256 of the polled value or latest retained feed event; local feed stamps are excluded. */
  readonly digest: string;
}

/** Wrap runtime-owned records in a cloneable, versioned token. @internal */
export function historyOf(snapshot: ReactionSnapshot): ReactionHistory {
  return { version: 1, opaque: snapshot } as unknown as ReactionHistory;
}

/** An untrusted clone must be a record before any fields are inspected. */
const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
/** Source and reaction records identify their subject by name across builds. */
const named = (part: unknown): part is Record<string, unknown> => record(part) && typeof part["name"] === "string";
/** Transferred digests use the lowercase hexadecimal encoding produced by reportDigest. */
const DIGEST = /^[a-f0-9]{64}$/u;
/** Only finite clock values and operation counters can establish ordering. */
const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
/** Undefined revisions explicitly represent missing persistence evidence. */
function revision(value: unknown): boolean {
  return value === undefined || (record(value) && Array.isArray(value["lineage"]) && value["lineage"].length > 0
    && value["lineage"].every(part => typeof part === "string") && finite(value["revision"]) && Number.isSafeInteger(value["revision"]) && value["revision"] >= 0);
}
/** History and storage receipts carry the same persistence state for each kept source. */
function validKeptReport(part: unknown): part is Record<string, unknown> {
  return named(part) && revision(part["held"]) && revision(part["saved"]) && typeof part["saving"] === "boolean";
}
/** Validate every nested member that commitment subsequently consumes. */
function validSnapshot(value: unknown): value is ReactionSnapshot {
  if (!record(value)) return false;
  const definition = (part: unknown): boolean => named(part) && typeof part["reading"] === "string";
  const point = (part: unknown): boolean => named(part) && definition(part) && finite(part["at"])
    && (part["item"] === undefined || typeof part["item"] === "string" || typeof part["item"] === "number")
    && Array.isArray(part["sources"]) && part["sources"].every(source => named(source) && (source["at"] === undefined || finite(source["at"])) && (source["digest"] === undefined || (typeof source["digest"] === "string" && DIGEST.test(source["digest"]))))
    && Array.isArray(part["kept"]) && part["kept"].every(source => named(source) && revision(source["revision"]));
  return Array.isArray(value["reactions"]) && value["reactions"].every(definition)
    && Array.isArray(value["readings"]) && value["readings"].every(point)
    && Array.isArray(value["reports"]) && value["reports"].every(part => named(part) && finite(part["at"]) && typeof part["digest"] === "string" && DIGEST.test(part["digest"]))
    && Array.isArray(value["kept"]) && value["kept"].every(validKeptReport);
}

/** Safely recognize a runtime token after structured cloning; malformed JS input is unavailable history. @internal */
export function decodeHistory(history: unknown): ReactionSnapshot | undefined {
  try {
    return record(history) && history["version"] === 1 && validSnapshot(history["opaque"]) ? history["opaque"] : undefined;
  } catch { return undefined; }
}

/** Internal tests inspect only tokens already produced by retirement. @internal */
export function snapshotOf(history: ReactionHistory): ReactionSnapshot {
  const snapshot = decodeHistory(history);
  if (snapshot === undefined) throw new TypeError("Unrecognised reaction history.");
  return snapshot;
}


/** Put source-bound storage evidence in its own cloneable envelope. @internal */
export function keptReceiptOf(reports: readonly KeptRevisionReport[]): KeptReceipt {
  return { version: 1, kept: reports } as unknown as KeptReceipt;
}

/** Recognize a storage receipt without accepting reaction history as file evidence. @internal */
export function decodeKeptReceipt(receipt: unknown): readonly KeptRevisionReport[] | undefined {
  try {
    if (!record(receipt) || receipt["version"] !== 1 || !Array.isArray(receipt["kept"])) return undefined;
    const reports: unknown[] = receipt["kept"];
    if (!reports.every(part => validKeptReport(part) && (part["digest"] === undefined || (typeof part["digest"] === "string" && DIGEST.test(part["digest"]))))) return undefined;
    return reports as readonly KeptRevisionReport[];
  } catch { return undefined; }
}
