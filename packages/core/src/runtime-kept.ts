/**
 * Kept storage for one mount. Owns load subscriptions, held and saved
 * revisions, serial covering saves, and the field rules for taking a press
 * back. A source record carries the held value alongside this store's hold.
 * The store publishes changes at load and save settlement. Its host coordinates
 * waiting runs, due work, protected undo commands and reaction hand-over.
 */
import { diagnostic as composeDiagnostic, joinDiagnostics, type Diagnostic } from "./diagnostic.js";
import { keptDiagnostics, keptJson, normalizeKept, readKeptDiagnostics } from "./kept-data.js";
import { isPlainRecord } from "./plain-record.js";
import type { KeptRevision } from "./reaction-history.js";
import { isRefusalError, refusal, refusalError, refusalMessage, refusalText, refusalValue, type Refusal } from "./refusal.js";
import { reportDigest } from "./report-digest.js";
import type { SourceState as HubSourceState } from "./runtime-sources.js";
import { sameValue } from "./same-value.js";
import { sourceInternals, type KeptInternals } from "./source.js";
import type { Source } from "./types.js";
import type { World } from "./world.js";

/** Store-only waiting and expectation records, kept with their source. */
const keptWork = Symbol("kept work");

/** The store does not inspect non-kept reports or any extra runtime state. */
type KeptSourceState = HubSourceState<KeptHold, unknown>;

/** A protected slot reports its read reason in the storage log. Waiters report that it is unavailable. @internal */
export function unreadable(state: KeptSourceState): Refusal {
  const hold = state.kept;
  const reason = hold?.internals.protected === true ? undefined : hold?.readFailure;
  return refusal(`${state.source.name} could not be read: ${refusalText(reason ?? "it has not loaded")}`);
}

/** What the deck holds of a kept source, beside its value in the source record. @internal */
export interface KeptHold {
  readonly internals: KeptInternals;
  /** Applied revision, confirmed file revision, and the initial load token. */
  current: KeptRevision | undefined;
  saved: KeptRevision | undefined;
  /** Saved and loaded JSON identities bind receipts to the actual file, not memory or time. */
  savedDigest: string | undefined;
  loadedDigest: string | undefined;
  loadedRevision: KeptRevision | undefined;
  /** New writes use this build's branch of the transferred lineage. */
  lineage: readonly string[];
  /** Applied kept-value writes order this lineage, independently of status changes or permission to take fields back. */
  writes: number;
  /** Pre-commit write tokens are rebound once predecessor evidence arrives. */
  readonly applied: KeptRevision[];
  /** A shape reset is successor data, never the predecessor's saved revision. */
  reset: boolean;
  /** The successful load's synchronous delivery and accepted replay have not finished yet. */
  recovering: boolean;
  /** Whether its data is loaded, is being read from the world, or could not be read. */
  status: "loading" | "loaded" | "unreadable";
  /** The last read refusal. Protected slots retain text so even an absent message marks them stale. */
  readFailure: unknown;
  /** Why the last save failed; `undefined` once a save worked. A kept source is stale while this is set. */
  saveFailure: string | undefined;
  /** Load subscriptions and outstanding expectations are owned by the store. */
  readonly [keptWork]: IKeptWork;
  /** Whether a save is in flight; saves of one kept source go one at a time. */
  saving: boolean;
  /** The next save, asked for while one was in flight, and what waits for it to settle. */
  queued: KeptSave | undefined;
}

/** Per-source bookkeeping whose consumers need only the derived reading and load operations. */
interface IKeptWork {
  /** Load waiters resume in registration order. */
  readonly waiting: (() => void)[];
  /** A source remains expected while an open press can take its fields back. */
  readonly takeBacks: Set<TakeBack>;
  /** Accepted but blocked presses make the reading expected too. */
  pressesWaiting: number;
}

/** A covering save's observed result; fulfillment alone is not persistence evidence. @internal */
export interface SaveOutcome {
  readonly kept: boolean;
  readonly why?: string;
}

/** One issued or coalesced physical save, with attribution to every change it covers. */
interface KeptSave {
  readonly settled: Promise<SaveOutcome>;
  readonly observers: ((outcome: SaveOutcome) => void)[];
  /** Final stop may report its known queued refusal; later physical outcomes only resolve waiters. */
  settle(outcome: SaveOutcome, report: boolean): void;
}

/** A press's change to a kept source that may still be taken back: one per kept source the press changed, however many changes it made to it. @internal */
export interface TakeBack<State = KeptSourceState> {
  readonly state: State;
  /** The value from just before the press. */
  readonly before: unknown;
  /** The press's result, so each changed field can be compared against what is held now. */
  readonly written: unknown;
}

/** An absent optional field has no value; an inherited property is never kept data. */
function ownField(record: Readonly<Record<string, unknown>>, field: string): unknown {
  return Object.hasOwn(record, field) ? record[field] : undefined;
}

/** The matching fields that can be taken back, and the counts used to report the outcome. */
interface FieldRestoration {
  /** A replacement is produced only for a restoration with at least one matching field. */
  readonly value: Record<string, unknown> | undefined;
  /** The number of top-level fields whose values the press changed. */
  readonly changed: number;
  /** The number still matching the press's written values. */
  readonly restored: number;
}

/**
 * Restore a press's still-matching changed fields without touching other
 * current fields. Nested values are indivisible. Live take-back requires
 * records, while readiness and reporting can skip a non-record triple.
 * A report compares only the fields the press changed and reads the held
 * value as each field is counted. A restoration uses its captured input.
 * @internal
 */
export function restoreFields(before: unknown, written: unknown, current: { readonly value: unknown }, mode: "restore" | "preview" | "report"): FieldRestoration {
  if (!isPlainRecord(before) || !isPlainRecord(written) || !isPlainRecord(current.value)) {
    if (mode !== "restore") return { value: undefined, changed: 0, restored: 0 };
    throw new TypeError("Kept-source data must be a plain object.");
  }
  const value = mode === "report" ? undefined : { ...current.value };
  // Null-prototype records must not acquire inherited fields during a
  // take-back. The spread supplies fresh, writable own data properties.
  if (value !== undefined && Object.getPrototypeOf(current.value) === null) Object.setPrototypeOf(value, null);
  let changed = 0;
  let restored = 0;
  for (const field of new Set([...Object.keys(before), ...Object.keys(written)])) {
    const oldValue = ownField(before, field);
    const writtenValue = ownField(written, field);
    if (sameValue(oldValue, writtenValue)) continue;
    changed += 1;
    // A report compares the values held now, including any changes during
    // the reads that established whether the press changed this field.
    if (!sameValue(ownField(current.value, field), mode === "report" ? ownField(written, field) : writtenValue)) continue;
    restored += 1;
    if (value === undefined) continue;
    // Preserve optional-field absence and make every name an own data
    // property, including __proto__, rather than invoking a prototype setter.
    if (Object.hasOwn(before, field)) Object.defineProperty(value, field, { value: oldValue, enumerable: true, configurable: true, writable: true });
    else Reflect.deleteProperty(value, field);
  }
  return { value: restored === 0 ? undefined : value, changed, restored };
}

/** The source data and shape needed to plan kept changes independently of the running deck. */
interface KeptPlanState {
  readonly value: unknown;
  /** Other sources take overlays instead of kept changes. */
  readonly kept: { readonly internals: Pick<KeptInternals, "schema"> } | undefined;
}

/** An admitted patch or body write whose source is resolved when the planner reaches it. */
interface KeptChange<Input> {
  readonly source: Input;
  readonly change: (data: unknown) => unknown;
}

/** A run contributes its still-open expectations in the order they were written. @internal */
export interface KeptPlanRun<State> {
  readonly takeBacks: readonly TakeBack<State>[];
}

/** One write taking back at least one field, kept in cancellation order. */
interface PlannedRestoration<State> {
  readonly state: State;
  readonly value: Readonly<Record<string, unknown>>;
}

/** Capture restorations in order. Each cancellation sees what earlier cancellations restored. @internal */
export function takeBackWrites<State extends KeptPlanState>(runs: readonly KeptPlanRun<State>[]): readonly PlannedRestoration<State>[] {
  const after = new Map<State, Readonly<Record<string, unknown>>>();
  const restorations: PlannedRestoration<State>[] = [];
  for (const run of runs) {
    for (const { state, before, written } of run.takeBacks) {
      const current = { value: after.get(state) ?? state.value };
      const { value } = restoreFields(before, written, current, "restore");
      if (value === undefined) continue;
      restorations.push({ state, value });
      after.set(state, value);
    }
  }
  return restorations;
}

/** The last restoration of each source is the base for a live press or body write. */
function valuesAfterTakeBacks<State extends KeptPlanState>(runs: readonly KeptPlanRun<State>[]): ReadonlyMap<State, unknown> {
  return new Map(takeBackWrites(runs).map(({ state, value }) => [state, value]));
}

/** Apply one updater and retain shape diagnostics for the caller that reports the refusal. @internal */
export function keptChange(state: KeptPlanState, value: unknown, change: (data: unknown) => unknown): { readonly value: unknown } | Refusal {
  let next: unknown;
  try {
    next = change(value);
  } catch (error) {
    return refusal(refusalMessage(error));
  }
  const violations = state.kept === undefined ? [] : keptDiagnostics(state.kept.internals.schema, next);
  if (violations.length === 0) return { value: normalizeKept(next) };
  return refusal(composeDiagnostic("a write outside its shape was refused: ", joinDiagnostics(violations, "; ")));
}

/** An ordered expectation and the runtime's way to resolve each source as it reaches it. */
interface KeptSequence<Input, State> {
  readonly ordered: Iterable<KeptChange<Input>>;
  readonly stateOf: (source: Input) => State;
}

/** A press plans its explicit writes after the runs it would cancel. */
interface KeptPressPlan<Input, State> extends KeptSequence<Input, State> {
  readonly kind: "press";
  readonly runs: readonly KeptPlanRun<State>[];
}

/** Readiness advances one staged value per source across a due effect set. */
interface KeptReadinessPlan<Input, State> extends KeptSequence<Input, State> {
  readonly kind: "readiness";
  /** Only an exclusive effect has predecessors to simulate. */
  readonly superseded: KeptPlanRun<State> | undefined;
  readonly staged: Map<State, unknown>;
}

/** A body write has one known destination and one updater. */
interface KeptWritePlan<Input, State> extends KeptChange<Input> {
  readonly kind: "write";
  readonly runs: readonly KeptPlanRun<State>[];
  readonly state: State;
}

/** Readiness carries this action's first input and latest written value to a later exclusive sibling. */
interface PreviewedChange {
  readonly before: unknown;
  written: unknown;
}

/** Plan the ordered values a press will write. @internal */
export function planKeptChanges<Input, State extends KeptPlanState, Rejected>(plan: KeptPressPlan<Input, State>, refuse: (source: Input, why: Refusal) => Rejected): ReadonlyMap<State, unknown> | Rejected;
/** Update readiness's staged values and return this action's take-back pairs. @internal */
export function planKeptChanges<Input, State extends KeptPlanState, Rejected>(plan: KeptReadinessPlan<Input, State>, refuse: (source: Input, why: Refusal) => Rejected): ReadonlyMap<State, PreviewedChange> | Rejected;
/** Plan the validated value of a single body write. @internal */
export function planKeptChanges<Input, State extends KeptPlanState, Rejected>(plan: KeptWritePlan<Input, State>, refuse: (source: Input, why: Refusal) => Rejected): { readonly value: unknown } | Rejected;
/**
 * Simulate cancellation and validate against the resulting data. The original
 * expectation iterator owns its close, so refusal handling happens inside it.
 * Only readiness needs before/written pairs. Presses and body writes carry
 * their validated results into dispatch without a second lookup by source.
 * @internal
 */
export function planKeptChanges<Input, State extends KeptPlanState, Rejected>(
  plan: KeptPressPlan<Input, State> | KeptReadinessPlan<Input, State> | KeptWritePlan<Input, State>,
  refuse: (source: Input, why: Refusal) => Rejected,
): ReadonlyMap<State, unknown> | { readonly value: unknown } | Rejected {
  if (plan.kind === "write") {
    const { runs, state, source, change } = plan;
    const after = valuesAfterTakeBacks(runs);
    const next = keptChange(state, after.has(state) ? after.get(state) : state.value, change);
    return "refused" in next ? refuse(source, next) : next;
  }

  const after = plan.kind === "press" ? valuesAfterTakeBacks(plan.runs) : undefined;
  const values = plan.kind === "readiness" ? plan.staged : new Map<State, unknown>();
  if (plan.kind === "readiness" && plan.superseded !== undefined) {
    const prior = plan.superseded.takeBacks;
    for (const { state, before, written } of prior) {
      const current = { value: values.has(state) ? values.get(state) : state.value };
      const { value } = restoreFields(before, written, current, "preview");
      if (value !== undefined) values.set(state, value);
    }
  }
  const changes = plan.kind === "readiness" ? new Map<State, PreviewedChange>() : undefined;
  const { ordered, stateOf } = plan;
  for (const { source, change } of ordered) {
    const state = stateOf(source);
    if (state.kept === undefined) continue;
    const value = values.has(state) ? values.get(state) : after?.has(state) ? after.get(state) : state.value;
    const next = keptChange(state, value, change);
    if ("refused" in next) return refuse(source, next);
    if (changes !== undefined) {
      const existing = changes.get(state);
      if (existing === undefined) changes.set(state, { before: value, written: next.value });
      else existing.written = next.value;
    }
    values.set(state, next.value);
  }
  return changes ?? values;
}

/** The mount lends source identity and coordinates the effects of storage delivery. */
interface IKeptHost<State> {
  /** New revisions belong to this mount until predecessor evidence binds them. */
  readonly owner: string;
  stopped(): boolean;
  committed(): boolean;
  stateOf(source: Source<unknown>): State;
  /** Mark a successful load as a new report before replacing the held value. */
  reported(state: State): void;
  bumpSource(state: State): void;
  log(line: string | Diagnostic): void;
  logFailure(state: State, why: string | Diagnostic): void;
  logRecovery(state: State): void;
  runWithErrorReporting(work: () => void): void;
  /** Keep cancellation errors and protected readings consistent with run and undo handling. */
  abortError(signal: AbortSignal): Error;
  protectedValue(state: State): unknown;
  /** An unreadable protected slot still owes a retry on the deck clock. */
  protectedLoadFailed(state: State): void;
  /** Clear the read retry deadline and report whether a confirmed undo still owes a save. */
  finishUndoLoad(state: State): boolean;
  /** Compare loaded storage with the hand-over evidence for this mount. */
  bindKept(state: State): void;
  keptRevision(token: KeptRevision | undefined): KeptRevision | undefined;
  /** Resume run and due processing only after storage waiters have been delivered. */
  settleLoad(state: State, succeeded: boolean): void;
  settleSave(): void;
}

/** The mount's kept data and its asynchronous storage operations. @internal */
export class KeptStore<State extends KeptSourceState> {
  /** The original world is the receiver of every storage and retry-authority call. */
  private readonly world: Pick<World, "load" | "keep" | "canRetryLoad">;
  /** Access to the mount at storage callback boundaries. */
  private readonly host: IKeptHost<State>;

  /** Create the store without starting I/O or reading the world. */
  constructor(world: Pick<World, "load" | "keep" | "canRetryLoad">, host: IKeptHost<State>) {
    this.world = world;
    this.host = host;
  }

  /** A new kept source begins with a shared load and belongs to this build's lineage. */
  makeHold(internals: KeptInternals): KeptHold {
    return {
      internals,
      status: "loading",
      readFailure: undefined,
      saveFailure: undefined,
      writes: 0,
      current: undefined,
      saved: undefined,
      savedDigest: undefined,
      loadedDigest: undefined,
      loadedRevision: undefined,
      lineage: [this.host.owner],
      applied: [],
      reset: false,
      recovering: false,
      [keptWork]: { waiting: [], takeBacks: new Set(), pressesWaiting: 0 },
      saving: false,
      queued: undefined,
    };
  }

  /** Retain failed protected storage as unresolved work even when the reason has no message. */
  private failKeptLoad(state: State, hold: KeptHold, error: unknown): void {
    hold.status = "unreadable";
    if (hold.internals.protected) {
      this.host.protectedLoadFailed(state);
      hold.readFailure = refusalMessage(error);
    } else {
      state.value = undefined;
      hold.readFailure = refusalValue(error);
    }
    this.host.logFailure(state, `could not be read: ${refusalText(hold.readFailure)}`);
  }

  /** An ownership check that throws leaves a protected read closed until another check succeeds. */
  canRetryLoad(state: State | undefined): boolean {
    try {
      return this.world.canRetryLoad?.() !== false;
    } catch (error) {
      const hold = state?.kept;
      if (state === undefined || hold?.internals.protected !== true) throw error;
      this.failKeptLoad(state, hold, error);
      return false;
    }
  }

  /**
   * Read what is kept for a kept source from the world. Data that no longer
   * fits an ordinary shape is logged once and replaced by `initial`. A
   * failed protected read retains any earlier confirmed value for display,
   * marked stale and unavailable to commands. Either way, waiting work resumes.
   */
  load(state: State, waiting?: () => void): void {
    const hold = state.kept;
    if (hold === undefined) return;
    // Retry authority applies equally to reaction reads, replug and explicit
    // kept-data operations. A closed store cannot be bypassed by another path.
    if (hold.status === "unreadable" && !this.canRetryLoad(state)) {
      waiting?.();
      return;
    }
    if (waiting !== undefined) hold[keptWork].waiting.push(waiting);
    hold.status = "loading";
    const loaded = (read: ReturnType<typeof readKeptDiagnostics> | undefined) => {
      this.host.reported(state);
      hold.status = "loaded";
      hold.recovering = true;
      const revision: KeptRevision = { lineage: hold.lineage, revision: 0 };
      hold.current = revision;
      hold.loadedRevision = revision;
      hold.saved = revision;
      // A refused value has no identity. Absence is a distinct storage state,
      // while present data is fingerprinted only after validation and conversion
      // to the same JSON form the save path records.
      hold.loadedDigest = undefined;
      if (read === undefined) {
        state.value = hold.internals.initial;
        hold.loadedDigest = reportDigest(undefined);
      } else if ("data" in read) {
        state.value = read.data;
        hold.loadedDigest = reportDigest(keptJson(read.data));
      } else {
        state.value = hold.internals.initial;
        hold.reset = true;
        hold.saved = undefined;
        this.host.log(composeDiagnostic(`${state.source.name}: what was kept does not fit its shape (`, joinDiagnostics(read.violations, "; "), "); starting from its initial value"));
      }
      hold.savedDigest = hold.loadedDigest;
      this.host.bindKept(state);
      const confirmedUndo = this.host.finishUndoLoad(state);
      if (hold.readFailure !== undefined || (hold.internals.protected && hold.saveFailure !== undefined)) {
        hold.readFailure = undefined;
        if (hold.internals.protected && !confirmedUndo) hold.saveFailure = undefined;
        if (hold.saveFailure === undefined) this.host.logRecovery(state);
      }
    };
    const settled = (succeeded: boolean) => {
      this.host.bumpSource(state);
      for (const waiting of hold[keptWork].waiting.splice(0)) this.host.runWithErrorReporting(waiting);
      this.host.settleLoad(state, succeeded);
    };
    let asked: Promise<unknown>;
    try {
      asked = this.world.load(hold.internals.source);
    } catch (error) {
      asked = Promise.reject(isRefusalError(error) ? error : new Error(refusalMessage(error)));
    }
    asked.then(
      (json) => {
        const read = json === undefined ? undefined : readKeptDiagnostics(hold.internals.schema, json);
        // An unreadable undo could still be owed. Never replace it with an empty slot.
        if (hold.internals.protected && read !== undefined && "violations" in read) {
          try { this.host.runWithErrorReporting(() => { this.failKeptLoad(state, hold, new Error("the saved undo does not fit its shape")); }); } finally { settled(false); }
        } else {
          try { this.host.runWithErrorReporting(() => { loaded(read); }); } finally { settled(true); }
        }
      },
      (error: unknown) => { try { this.host.runWithErrorReporting(() => { this.failKeptLoad(state, hold, error); }); } finally { settled(false); } },
    );
  }

  /**
   * Call `then` once a kept source's data has loaded, or once a read of it
   * has failed: at once when it is loaded, after the read in progress, or
   * after reading it again when it could not be read.
   */
  whenLoaded(state: State, then: () => void): void {
    const hold = state.kept;
    if (hold === undefined || hold.status === "loaded") then();
    else if (hold.status === "unreadable") this.load(state, then);
    else hold[keptWork].waiting.push(then);
  }

  /** The deck's state of a kept source, starting it when first asked. */
  keptState(source: Source<unknown>): State {
    if (sourceInternals(source).kind !== "kept") throw new TypeError(`${source.name} is not a kept source; read and write take a kept source.`);
    return this.host.stateOf(source);
  }

  /** Ordinary write authority excludes protected slots, including from untyped and due actions. */
  writableKeptState(source: Source<unknown>): State {
    const internals = sourceInternals(source);
    if (internals.kind === "kept" && internals.protected) throw new TypeError(`${source.name} is a protected undo slot; it cannot be changed by write.`);
    return this.keptState(source);
  }

  /** What a kept source holds, once loaded: a run's and a fetch's `read`. */
  read(source: Source<unknown>, signal?: AbortSignal): Promise<unknown> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted === true) { reject(this.host.abortError(signal)); return; }
      const state = this.keptState(source);
      const forget = () => { signal?.removeEventListener("abort", aborted); };
      const delivered = () => {
        forget();
        if (state.kept?.status === "loaded") resolve(state.kept.internals.protected ? this.host.protectedValue(state) : state.value);
        else reject(refusalError(unreadable(state)));
      };
      const aborted = () => {
        forget();
        this.forgetLoadWaiter(state, delivered);
        if (signal !== undefined) reject(this.host.abortError(signal));
      };
      signal?.addEventListener("abort", aborted, { once: true });
      this.whenLoaded(state, delivered);
    });
  }

  /** Withdraw a load subscription whose caller has lost authority. */
  forgetLoadWaiter(state: State, then: () => void): void {
    const waiting = state.kept?.[keptWork].waiting;
    const index = waiting?.indexOf(then) ?? -1;
    if (waiting !== undefined && index >= 0) waiting.splice(index, 1);
  }

  /** A failed read or save leaves the value's storage status stale. */
  isStale(hold: KeptHold): boolean {
    return hold.readFailure !== undefined || hold.saveFailure !== undefined;
  }

  /** A press is expected while it is waiting or its write can be taken back. */
  isExpected(hold: KeptHold): boolean {
    const work = hold[keptWork];
    return work.takeBacks.size > 0 || work.pressesWaiting > 0;
  }

  /** Mirror admission or release of a waiting press in the source reading. */
  trackWaitingPress(state: State, delta: 1 | -1): void {
    if (state.kept !== undefined) state.kept[keptWork].pressesWaiting += delta;
    this.host.bumpSource(state);
  }

  /** Register a press's take-back after the press applies its write. */
  trackTakeBack(hold: KeptHold, takeBack: TakeBack<State>): void {
    hold[keptWork].takeBacks.add(takeBack);
  }

  /** Removing a take-back changes the reading even without a write. */
  endTakeBack(takeBack: TakeBack<State>): void {
    takeBack.state.kept?.[keptWork].takeBacks.delete(takeBack);
    this.host.bumpSource(takeBack.state);
  }

  /** Mark whether successful load delivery still owes its first due check. */
  setRecovering(hold: KeptHold, recovering: boolean): void {
    hold.recovering = recovering;
  }

  /** Replug can retry a read or resave ordinary data after a save failure. */
  retry(state: State, hold: KeptHold): void {
    if (hold.status === "unreadable") this.load(state);
    else if (!hold.internals.protected && hold.saveFailure !== undefined && hold.status === "loaded") void this.save(state);
  }

  /** Recovery from an uncertain protected save must confirm the file anew. */
  invalidateSave(hold: KeptHold): void {
    hold.status = "unreadable";
    hold.saved = undefined;
    hold.savedDigest = undefined;
  }

  /** Record storage failure before notifying the deck's shared source log. */
  failSave(state: State, hold: KeptHold, why: string): void {
    hold.saveFailure = why;
    this.host.logFailure(state, `could not be kept: ${hold.saveFailure}`);
  }

  /** Clear storage failure after protected persistence is confirmed. */
  clearSaveFailure(state: State, hold: KeptHold): void {
    if (hold.saveFailure === undefined) return;
    hold.saveFailure = undefined;
    this.host.logRecovery(state);
  }

  /** The undo command's exact durable save confirms a new held revision. */
  confirmUndoSave(state: State, hold: KeptHold, digest: string): void {
    const revision = this.advanceRevision(hold);
    hold.saved = this.host.keptRevision(revision);
    hold.savedDigest = digest;
    this.clearSaveFailure(state, hold);
  }

  /** Only an applied value advances the held revision. */
  private advanceRevision(hold: KeptHold): KeptRevision {
    hold.writes += 1;
    const revision: KeptRevision = { lineage: hold.lineage, revision: hold.writes };
    hold.current = revision;
    return revision;
  }

  /** Retirement includes both issued and queued saves, even with no open runs. */
  hasPendingSaves(states: Iterable<State>): boolean {
    return [...states].some(state => state.kept?.saving === true || state.kept?.queued !== undefined);
  }

  /** Final stop settles queued saves without issuing another physical write. */
  cancelQueuedSaves(states: Iterable<State>): void {
    for (const state of states) {
      const hold = state.kept;
      // Cleanup may finish an issued write, but cannot dispatch a queued save.
      if (hold?.queued !== undefined) {
        const failure = "the deck stopped before its queued save";
        hold.saveFailure = failure;
        hold.queued.settle({ kept: false, why: failure }, true);
        hold.queued = undefined;
        this.host.runWithErrorReporting(() => { this.host.logFailure(state, `could not be kept: ${failure}`); });
      }
    }
  }

  /** Hold a kept source's new value and save it; a write. Resolves once the save that covers it has settled. */
  keepValue(state: State, value: unknown, observe?: (outcome: SaveOutcome) => void): Promise<SaveOutcome> {
    state.value = value;
    if (state.kept !== undefined) {
      const hold = state.kept;
      // Bind the accepted value to its revision before invalidating reads or
      // beginning its save. Field restoration uses values, never this counter.
      const revision = this.advanceRevision(hold);
      if (!this.host.committed()) hold.applied.push(revision);
    }
    this.host.bumpSource(state);
    return this.save(state, observe);
  }

  /**
   * Save what a kept source holds. Saves go one at a time: one asked for
   * while another is in flight waits, and saves the latest value when it
   * goes, so the writes in between are never saved on their own. A failed
   * save leaves the value held and the kept source stale; it never rejects.
   */
  private save(state: State, observe?: (outcome: SaveOutcome) => void): Promise<SaveOutcome> {
    const hold = state.kept;
    if (hold === undefined) return Promise.resolve({ kept: true });
    if (hold.queued === undefined) {
      const { promise: settled, resolve } = Promise.withResolvers<SaveOutcome>();
      const observers: KeptSave["observers"] = [];
      hold.queued = { settled, observers, settle: (outcome, report) => {
        try { if (report) for (const observer of observers) this.host.runWithErrorReporting(() => { observer(outcome); }); }
        finally { resolve(outcome); }
      } };
    }
    if (observe !== undefined) hold.queued.observers.push(observe);
    const { settled } = hold.queued;
    if (!hold.saving) this.saveNext(state);
    return settled;
  }

  private saveNext(state: State): void {
    const hold = state.kept;
    const round = hold?.queued;
    if (hold === undefined || round === undefined) return;
    hold.queued = undefined;
    hold.saving = true;
    // Capture the operation with its serialized value, before any later write.
    const revision = hold.current;
    // Admission validated this value; serialization gives the digest its own
    // JSON graph, shared with the load path's validated storage identity.
    const data = keptJson(state.value);
    const digest = reportDigest(data);
    let saving: Promise<void>;
    try {
      saving = this.world.keep(hold.internals.source, data);
    } catch (error) {
      saving = Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
    const finish = (outcome: SaveOutcome) => {
      hold.saving = false;
      this.host.bumpSource(state);
      round.settle(outcome, !this.host.stopped());
      if (!this.host.stopped() && hold.queued !== undefined) this.host.runWithErrorReporting(() => { this.saveNext(state); });
      if (!this.host.stopped()) this.host.settleSave();
    };
    saving.then(
      () => {
        try {
          this.host.runWithErrorReporting(() => {
            hold.saved = this.host.keptRevision(revision);
            hold.savedDigest = digest;
            // An older issued save cannot recover a newer queued save that
            // stop refused. Its own successful revision is still recorded.
            if (hold.saveFailure === undefined || this.host.stopped()) return;
            hold.saveFailure = undefined;
            if (hold.readFailure === undefined) this.host.logRecovery(state);
          });
        } finally { finish({ kept: true }); }
      },
      (error: unknown) => {
        try {
          this.host.runWithErrorReporting(() => {
            this.failSave(state, hold, error instanceof Error ? error.message : String(error));
          });
        } finally { finish({ kept: false, why: error instanceof Error ? error.message : String(error) }); }
      },
    );
  }
}
