/**
 * Reaction tracking for one mount: each reaction's last item, what it read, the
 * entry decision when data changes, and the evidence inherited from an
 * outgoing build (reaction history and kept-file receipts). The tracker owns
 * those records and the rules that turn them into entries or a fresh baseline.
 * The runtime owns the clock, kept storage, run lifetime and the public
 * hand-over object, and lends reads, logging and press dispatch through
 * {@link ReactionHost}. Settling is iterative: an entry's effects can change
 * another reaction, and the tracker must never re-enter itself.
 */
import { historyOf, decodeHistory, decodeKeptReceipt, type KeptReceipt, type SourceReport, type ReactionHistory, type ReactionHistoryUnavailableCause, type ReactionReading, type KeptRevision, type KeptRevisionReport } from "./reaction-history.js";
import { newDeps, type Deps, type Tracked } from "./runtime-view.js";
import { inPhase } from "./state.js";
import { reactionDefinition, type Reaction, type ReactionSpec } from "./reaction.js";
import type { Source, View } from "./types.js";
import type { KeptInternals } from "./source.js";
import type { SourceState as HubSourceState } from "./runtime-sources.js";
import type { DeckLayout } from "./runtime-layout.js";

/** Successful report contents remain available to every observation that read them. */
export interface ReportValue {
  /** Validated source data before expected overlays. */
  readonly value: unknown;
  /** Feed stamps describe local delivery and are excluded from cross-connection identity. */
  readonly feed: boolean;
  /** Latest-event or polled-value digest, filled only at a replacement seam. */
  digest: string | undefined;
  /** Retained event digests are needed only when a feed must satisfy a floor. */
  events: readonly string[] | undefined;
}

/**
 * The part of a kept source's hold that hand-over evidence reads and rebinds:
 * revisions, digests and lineage. The runtime's own hold carries more and
 * satisfies this structurally, so the tracker never depends on the runtime.
 */
export interface KeptEvidence {
  readonly internals: KeptInternals;
  current: KeptRevision | undefined;
  saved: KeptRevision | undefined;
  savedDigest: string | undefined;
  loadedDigest: string | undefined;
  loadedRevision: KeptRevision | undefined;
  lineage: readonly string[];
  writes: number;
  readonly applied: KeptRevision[];
  reset: boolean;
  /** The successful load's synchronous delivery and accepted replay have not finished yet. */
  recovering: boolean;
  status: "loading" | "loaded" | "unreadable";
  readFailure: unknown;
  /** Whether a save is in flight. */
  saving: boolean;
  /** The next save asked for while one was in flight; only its presence matters here. */
  queued: object | undefined;
}

/** A source record as the reaction tracker sees it. */
export type SourceState = HubSourceState<KeptEvidence, ReportValue>;

/** A reaction's entry history and tracked reading, private to one mount. */
export interface ReactionEntry {
  readonly name: string;
  /** Stable within a build's read dependency closure; local functions retain object identity. */
  readonly reading: string;
  /** Missing compiler evidence forces a diagnostic baseline on a push. */
  readonly readingFailure: string | undefined;
  readonly spec: ReactionSpec<string | number>;
  /** The last successfully read item, even when its entry was refused. */
  item: string | number | undefined;
  /** What its last read depended on, including a read that threw. */
  tracked: Tracked | undefined;
  /** A throwing read logs once for each consecutive reason and keeps the last item. */
  failure: string | undefined;
  /** Latest observation; intermediate preparation entries are never replayed. */
  observed: CandidateReading | undefined;
  /** Last successful point survives a later branch that is still learning data. */
  completed: CandidateReading | undefined;
  /** A whole-reaction fallback waits for required data to complete. */
  freshReason: string | undefined;
  /** Last successful observation; a throwing read must not replace it. */
  last: ReactionReading | undefined;
  /** Ignore stale candidate observations until this inherited reading time is passed. */
  inherited: ReactionReading | undefined;
  /** Outstanding source floors survive independently of inherited reading-time ordering. */
  frontier: Map<string, SourceReport> | undefined;
  /** One wait diagnostic per source and reaction for this push. */
  waiting: Set<string>;
  /** Sources whose accepted replacement evidence has already been diagnosed. */
  reported: Set<string>;
}

/** Candidate-only provenance; a clock tick must not make cached source data newer. */
interface CandidateReading extends ReactionReading {
  /** Lazy fingerprints belong to this observation's captured reports. */
  readonly sources: readonly (ReactionReading["sources"][number] & { readonly events: readonly string[] | undefined })[];
  /** Local UI and page values can restart even when the carried item survives. */
  readonly local: boolean;
  /** Every consulted read supplied usable data; failures cannot provide a comparison point. */
  readonly complete: boolean;
  /** Reads have supplied data or failed, enough to identify dependencies omitted by this branch. */
  readonly settled: boolean;
}

/** Retry authority belongs to input and successful reports, never clock synchronization. */
export interface ReactionRetry {
  /** A public ordinary input, excluding clock synchronization and lifecycle commitment. */
  readonly input: boolean;
  /** Reports consulted by this reaction may recover its other reads, never their own failed attempt. */
  readonly reports: ReadonlySet<Source<unknown>>;
}


/** Live reads and actions supplied by the running deck. */
export interface ReactionHost {
  readonly stopped: boolean;
  readonly retired: boolean;
  readonly revision: number;
  readonly page: string;
  readonly hostNow: () => number;
  readonly owner: string;
  readonly layout: DeckLayout;
  readonly sources: {
    known(source: Source<unknown>): SourceState | undefined;
    named(name: string): Source<unknown> | undefined;
    values(): Iterable<SourceState>;
  };
  event(work: () => void, entered?: ReadonlySet<ReactionEntry>, input?: boolean): void;
  /** Read a fresh baseline through the deck's settlement boundary. */
  requestBaseline(): void;
  /** End any presses hidden by preceding effects before reactions observe the deck again. */
  settlePresses(): void;
  log(line: string): void;
  fingerprint(report: ReportValue): string;
  eventFingerprints(report: ReportValue): readonly string[];
  /** Whether the world permits another attempt to read this source's kept file. */
  canRetryKeptLoad(source: Source<unknown>): boolean;
  pressOn(item: string | number, press: ReactionSpec<string | number>["enter"], what: string): void;
  beat(): number;
  fresh(read: Tracked): boolean;
  view(deps: Deps | undefined, retry?: ReactionRetry): View;
}

/** The reaction state of a running deck, behind a narrow interface the runtime coordinates. */
export class ReactionTracker {
  /** Explicit work may settle later, but the retire reply retains its frontier. */
  private history: ReactionHistory | undefined;
  /** Loads may finish before or after predecessor evidence arrives at commit. */
  private predecessorKept: ReadonlyMap<string, KeptRevisionReport> | undefined;
  /** File hand-over evidence arrives independently of the frozen reaction frontier. */
  private predecessorStorage: ReadonlyMap<string, KeptRevisionReport> | undefined;
  /** Late writer confirmation invalidates predecessor evidence even if its receipt arrives afterwards. */
  private storageInvalidated = false;
  /** Rebind local tokens without retimestamping completed observations. */
  private readonly revisionBindings = new Map<KeptRevision, KeptRevision | undefined>();
  /** Sources first learned during the current event, for its baseline rule. */
  private readonly firstReports = new Set<Source<unknown>>();
  /** Successful source events grant shared retries until the current reaction event settles. */
  private readonly retryReports = new Set<Source<unknown>>();
  private readonly reactions: ReactionEntry[];
  private committedState: boolean;
  private readonly host: ReactionHost;
  constructor(listed: readonly Reaction[], committed: boolean, host: ReactionHost) {
    this.host = host;
    if (new Set(listed).size !== listed.length) throw new Error("A reaction is listed twice. List each reaction once.");
    this.reactions = listed.map(value => ({ ...reactionDefinition(value), item: undefined, tracked: undefined, failure: undefined, observed: undefined, completed: undefined, freshReason: undefined, last: undefined, inherited: undefined, frontier: undefined, waiting: new Set(), reported: new Set() }));
    this.committedState = committed;
  }

  /** Whether reaction entries may perform after a hand-over decision. */
  get committed(): boolean { return this.committedState; }

  /** The frozen token is stable across repeated retirement requests. */
  get retiredHistory(): ReactionHistory | undefined { return this.history; }

  /** A clock read needs the next beat even when no control reads time. */
  hasClockReader(): boolean { return this.reactions.some(entry => entry.tracked?.deps.now === true); }

  /** Successful reports authorize retries during the current event only. */
  noteReport(source: Source<unknown>): void { this.retryReports.add(source); }

  /** First reports distinguish a learned baseline from a later entry. */
  noteFirstReport(source: Source<unknown>): void { this.firstReports.add(source); }

  /** A recovered carried source requires its dependent reads to run again. */
  invalidateInheritedFor(name: string): void {
    for (const entry of this.reactions) if (entry.inherited?.kept.some(dependency => dependency.name === name) === true) entry.tracked = undefined;
  }

  /** Freeze the last eligible readings and source evidence after retirement begins. */
  captureHistory(): ReactionHistory {
    // The caller guards on retiredHistory. A re-entrant retirement from inside it
    // freezes its own capture, and the outer one replaces it and returns its own.
    const history = historyOf({
      reactions: this.reactions.map(({ name, reading }) => ({ name, reading })),
      readings: this.reactions.flatMap(({ last }) => last === undefined ? [] : [{ ...this.point(last),
        sources: last.sources.map(source => ({ name: source.name, at: source.at, digest: source.digest })) }]),
      reports: this.sourceReports(),
      kept: this.keptReports(),
    });
    this.history = history;
    return history;
  }
  /** Bind a loaded value only to settled saved evidence from the same source. */
  bindKept(state: SourceState): void {
    const hold = state.kept;
    if (hold?.loadedRevision === undefined || (this.predecessorStorage === undefined && this.predecessorKept === undefined) || hold.reset) return;
    const report = (this.predecessorStorage ?? this.predecessorKept)?.get(state.source.name);
    // A release receipt identifies the actual saved JSON, including an older
    // revision after failure. Hosts without receipts retain the conservative
    // retire-time binding, which cannot prove that an older file was loaded.
    const saved = this.storageInvalidated ? undefined : this.predecessorStorage !== undefined
      ? hold.loadedDigest !== undefined && report?.saving === false && report.digest === hold.loadedDigest ? report.saved : undefined
      : report?.saving === false && report.held !== undefined && report.saved !== undefined
        && this.revisionOrder(report.saved, report.held) === 0 ? report.saved : undefined;
    this.revisionBindings.set(hold.loadedRevision, saved);
    hold.lineage = [...(report?.held?.lineage ?? saved?.lineage ?? []), this.host.owner];
    for (const token of hold.applied) this.revisionBindings.set(token, { lineage: hold.lineage, revision: token.revision });
    // Explicit work is admitted during preparation. A save it already
    // confirmed remains that operation, rather than reverting to the load.
    hold.applied.length = 0;
  }

  /** Resolve a local token after evidence has been associated with its load. */
  keptRevision(token: KeptRevision | undefined): KeptRevision | undefined {
    if (token === undefined) return undefined;
    return this.revisionBindings.has(token) ? this.revisionBindings.get(token) : token;
  }

  /** A point carries its reading revisions, never newer retire-time values. */
  point(point: ReactionReading): ReactionReading {
    return { name: point.name, reading: point.reading, item: point.item, at: point.at, sources: point.sources,
      kept: point.kept.map(value => ({ name: value.name, revision: this.keptRevision(value.revision) })) };
  }

  /** Branch dependencies can change without changing the authored derivation. */
  matchingReading(entry: ReactionEntry, prior: ReactionReading): boolean {
    return entry.reading === prior.reading;
  }

  /** Validate and install one history boundary before enabling reaction entries.
   * @param history - Unchanged retired token, if available.
   * @param unavailable - Host-reported absence, validated by the boundary method.
   * @returns Nothing.
   */
  commitHistory(history?: ReactionHistory, unavailable?: ReactionHistoryUnavailableCause): void {
    if (this.host.stopped || this.host.retired || this.committed) return;
    const snapshot = history === undefined ? undefined : decodeHistory(history);
    if (history !== undefined && snapshot === undefined) {
      this.host.log("Reaction history was not recognised; successor reactions are starting fresh.");
      unavailable = "failed";
    }
    this.committedState = true;
    if (history === undefined && unavailable === undefined) {
      this.host.requestBaseline();
      return;
    }
    if (unavailable !== undefined) {
      const why = unavailable === "failed" ? "the predecessor failed" : "the predecessor did not reply within its grace";
      for (const entry of this.reactions) this.freshReaction(entry, why);
      this.host.requestBaseline();
      return;
    }
    if (snapshot === undefined) return;
    const inherited = new Map(snapshot.kept.map(report => [report.name, report]));
    // A carried dependency's missing receipt is an explicit lack of evidence,
    // so further pushes cannot lose its name and invent a fresh provenance root.
    for (const point of snapshot.readings) {
      for (const dependency of point.kept) {
        if (!inherited.has(dependency.name)) {
          inherited.set(dependency.name, { name: dependency.name, held: undefined, saved: undefined, saving: false });
        }
      }
    }
    this.predecessorKept = inherited;
    for (const state of this.host.sources.values()) this.bindKept(state);
    const entered = new Set<ReactionEntry>();
    this.host.event(() => {
      for (const entry of this.reactions) {
        const observed = entry.completed ?? entry.observed;
        const matches = snapshot.readings.filter(prior => prior.name === entry.name && observed !== undefined && this.matchingReading(entry, prior));
        const prior = matches.length === 1 && this.reactions.filter(other => other.name === entry.name).length === 1 ? matches[0] : undefined;
        if (entry.readingFailure !== undefined) {
          this.freshReaction(entry, entry.readingFailure);
        } else if (prior === undefined || prior.sources.some(source => source.at === undefined)) {
          const definitions = snapshot.reactions.filter(value => value.name === entry.name);
          const why = definitions.length === 0 ? "no matching predecessor reaction"
            : definitions.some(value => value.reading === entry.reading) ? "no completed predecessor reading" : "its reading changed";
          this.freshReaction(entry, why);
        } else {
          entry.item = prior.item;
          entry.last = prior;
          entry.inherited = prior;
          entry.frontier = new Map(snapshot.reports.map(report => [report.name, report]));
          if (observed !== undefined && this.acceptObservation(entry, observed)) {
            if (observed.item !== undefined && observed.item !== entry.item) entered.add(entry);
            this.enterReaction(entry, observed.item);
          }
        }
      }
    }, entered, false);
  }

  /** Forward unresolved source floors even after the inherited reading has been compared. */
  sourceReports(): readonly SourceReport[] {
    const reports = new Map<string, SourceReport>();
    for (const entry of this.reactions) {
      for (const report of entry.frontier?.values() ?? []) {
        const previous = reports.get(report.name);
        if (previous === undefined || report.at >= previous.at) reports.set(report.name, report);
      }
    }
    for (const state of this.host.sources.values()) {
      if (state.reportedAt === undefined || state.report === undefined) continue;
      const previous = reports.get(state.source.name);
      if (previous === undefined || state.reportedAt >= previous.at) {
        reports.set(state.source.name, { name: state.source.name, at: state.reportedAt, digest: this.host.fingerprint(state.report) });
      }
    }
    return [...reports.values()];
  }

  /**
   * Preserve received provenance until this build has its own loaded value.
   * Inherited sources need no local object or I/O to remain in the reply.
   */
  keptReports(): readonly KeptRevisionReport[] {
    const reports = new Map(this.predecessorKept);
    for (const state of this.host.sources.values()) {
      const hold = state.kept;
      if (hold === undefined || (hold.loadedRevision === undefined && reports.has(state.source.name))) {
        continue;
      }
      // A successful own load is evidence even when it could not be bound to
      // the predecessor. It reports a real local root for the next hand-over.
      reports.set(state.source.name, { name: state.source.name, held: this.keptRevision(hold.current) ?? hold.current,
        saved: this.keptRevision(hold.saved) ?? hold.saved, saving: hold.saving });
    }
    return [...reports.values()];
  }

  /** Preserve untouched receipts; only a confirmed own save replaces inherited file evidence. */
  storageReports(): readonly KeptRevisionReport[] {
    const reports = new Map(this.predecessorStorage);
    for (const inherited of this.predecessorKept?.values() ?? []) {
      if (!reports.has(inherited.name)) {
        reports.set(inherited.name, { name: inherited.name, held: undefined, saved: undefined, saving: false });
      }
    }
    for (const state of this.host.sources.values()) {
      const hold = state.kept;
      if (hold === undefined) continue;
      // Protected loads occur only after hand-over. Their own evidence
      // replaces an inherited receipt even before the first confirmed write.
      const loadedUndo = hold.internals.protected && hold.loadedRevision !== undefined;
      if (!loadedUndo && hold.writes === 0 && reports.has(state.source.name)) continue;
      const unknown = !loadedUndo && (this.predecessorStorage !== undefined || this.storageInvalidated) && hold.writes === 0;
      reports.set(state.source.name, { name: state.source.name,
        held: this.keptRevision(hold.current),
        saved: unknown ? undefined : this.keptRevision(hold.saved),
        saving: hold.saving || hold.queued !== undefined,
        digest: unknown ? undefined : hold.savedDigest });
    }
    return [...reports.values()];
  }

  /** Delivery replaces predecessor evidence without revoking any successful own save. */
  receiveKeptReceipt(receipt: KeptReceipt | "unknown"): void {
    if (this.host.stopped) return;
    const reports = receipt === "unknown" ? [] : decodeKeptReceipt(receipt) ?? [];
    this.predecessorStorage = new Map(reports.map(report => [report.name, this.storageInvalidated
      ? { name: report.name, held: report.held, saved: undefined, saving: false }
      : report]));
    for (const state of this.host.sources.values()) this.bindKept(state);
  }

  /** Confirmation discards ordinary save evidence from the overlap without changing held data. */
  invalidateKeptReceipt(): void {
    if (this.host.stopped) return;
    this.storageInvalidated = true;
    if (this.predecessorStorage !== undefined) {
      this.predecessorStorage = new Map([...this.predecessorStorage].map(([name, report]) => [name,
        { name, held: report.held, saved: undefined, saving: false }]));
    }
    for (const state of this.host.sources.values()) {
      const hold = state.kept;
      if (hold === undefined || hold.internals.protected) continue;
      hold.saved = undefined;
      hold.savedDigest = undefined;
      this.bindKept(state);
      this.host.log(`${state.source.name}: a previous build may have overwritten this source's saved data; held data was not resaved; check the saved value and redo the change if needed`);
    }
  }

  /** Counters order one branch; actual successor writes order descendants. */
  revisionOrder(current: KeptRevision, prior: KeptRevision): number | undefined {
    const prefix = (a: readonly string[], b: readonly string[]) => a.length <= b.length && a.every((owner, i) => owner === b[i]);
    if (current.lineage.length === prior.lineage.length && prefix(current.lineage, prior.lineage)) return current.revision - prior.revision;
    if (prefix(prior.lineage, current.lineage)) return 1;
    if (prefix(current.lineage, prior.lineage)) return -1;
    return undefined;
  }

  /** Baselines never enter and wait for a completed observation when data is pending. */
  freshReaction(entry: ReactionEntry, why: string): void {
    entry.freshReason = why;
    const observed = entry.observed;
    if (observed === undefined || !this.complete(observed)) return;
    entry.inherited = undefined;
    entry.frontier = undefined;
    // Unknown inherited binding must not erase the successful load that now
    // establishes this build's own baseline and provenance root.
    for (const dependency of observed.kept) {
      if (dependency.revision !== undefined && this.revisionBindings.has(dependency.revision)
        && this.revisionBindings.get(dependency.revision) === undefined) this.revisionBindings.delete(dependency.revision);
    }
    entry.item = observed.item;
    entry.last = this.point(observed);
    entry.freshReason = undefined;
    this.host.log(`the reaction ${entry.name}: starting fresh on push: ${why}`);
  }

  /** A comparison or baseline requires data from every read in this observation. */
  complete(observed: CandidateReading): boolean {
    return observed.complete;
  }

  /** Source failures settle an observation, but an outstanding first read does not. */
  readSettled(source: Source<unknown>): boolean {
    const state = this.host.sources.known(source);
    if (state === undefined) return false;
    if (state.kept !== undefined) return state.kept.status !== "loading";
    return state.reported || (state.failure !== undefined && state.openFetch === undefined);
  }

  /** Cached data remains readable during a refresh, but a failed read cannot end recovery. */
  readSucceeded(source: Source<unknown>): boolean {
    const state = this.host.sources.known(source);
    if (state?.value === undefined) return false;
    if (state.kept !== undefined) return state.kept.status === "loaded" && state.kept.readFailure === undefined;
    return state.failure === undefined;
  }

  /** One input or a consulted source's successful report may recover another failed read. */
  mayRetry(source: Source<unknown>, retry: ReactionRetry): boolean {
    return (retry.input || [...retry.reports].some(reported => reported !== source)) && this.host.canRetryKeptLoad(source);
  }

  /**
   * Kept provenance gates the whole comparison before clock/UI time shortcuts.
   * Non-due rollback boundaries end after the successful load's synchronous delivery.
   * Only actively read dependencies can keep an unfinished/failed load pending.
   * Omitted dependencies and missing revision evidence require a diagnostic baseline.
   * A still-required unreadable dependency retains history, regardless of retry permission.
   * Only usable data after all recovery boundaries can establish that baseline.
   */
  acceptObservation(entry: ReactionEntry, observed: CandidateReading): boolean {
    const prior = entry.inherited;
    if (entry.freshReason !== undefined) {
      this.freshReaction(entry, entry.freshReason);
      return false;
    }
    if (!this.sourcesCaughtUp(entry, observed)) return false;
    if (prior === undefined) return true;
    let reason: string | undefined;
    let pending = false;
    const unknownRevision = "its kept revision could not be established";
    // A known reset explains a data change more precisely than branch omission.
    const shapeReset = "its kept data was reset for a changed shape";
    const droppedRead = "a carried kept source is no longer read";
    const branch = entry.observed ?? observed;
    for (const previous of prior.kept) {
      const source = this.host.sources.named(previous.name);
      const state = source === undefined ? undefined : this.host.sources.known(source);
      const loaded = this.keptRevision(state?.kept?.loadedRevision);
      const loadedOrder = loaded === undefined || previous.revision === undefined ? undefined : this.revisionOrder(loaded, previous.revision);
      // A load with unknown or older provenance includes its synchronous
      // delivery. Replay can restore the branch before that turn finishes.
      if ((loadedOrder === undefined || loadedOrder < 0) && state?.kept?.recovering === true) pending = true;
      const dependency = branch.kept.find(value => value.name === previous.name);
      if (dependency === undefined) {
        if (!branch.settled) pending = true;
        else if (reason !== unknownRevision && reason !== shapeReset) reason = droppedRead;
        continue;
      }
      if (state?.kept === undefined) { reason = unknownRevision; continue; }
      // A source still used by the read can recover through its ordinary load
      // lifecycle. Its removal from the branch instead resolves it above.
      if (state.kept.status !== "loaded") {
        pending = true;
        continue;
      }
      if (state.kept.reset) {
        if (reason !== unknownRevision) {
          reason = shapeReset;
        }
        continue;
      }
      const revision = this.keptRevision(dependency.revision);
      const order = revision === undefined || previous.revision === undefined ? undefined : this.revisionOrder(revision, previous.revision);
      // Immediate queued replay may restore the item, but cannot erase proof
      // that its loaded starting value crossed a rollback boundary.
      if (order === undefined || loadedOrder === undefined) reason = unknownRevision;
      else if ((order < 0 || loadedOrder < 0) && reason === undefined) reason = "its kept data went back to an older saved revision";
    }
    // Settled failures may identify omissions, but cannot retire the carried
    // point. Even withdrawn retry authority supplies no usable baseline data.
    if (pending) return false;
    if (reason !== undefined) {
      if (!this.complete(branch)) return false;
      this.freshReaction(entry, reason);
      return false;
    }
    // A failed refresh still leaves cached world data usable for ordinary
    // comparison; it cannot establish a fresh baseline above.
    if (observed.sources.some(source => {
      const definition = this.host.sources.named(source.name);
      return definition === undefined || this.host.sources.known(definition)?.value === undefined;
    }) || !this.afterPredecessor(observed, prior)) return false;
    // History carries the item, not local UI or page values. This notice
    // identifies a possible reset, without claiming which input changed it.
    if (observed.local && observed.item !== undefined && observed.item !== prior.item) {
      this.host.log(`the reaction ${entry.name}: on push: UI state or page may have restarted`);
    }
    entry.last = this.point(observed);
    entry.inherited = undefined;
    return true;
  }

  /** Allow matching data to compare, but retain the boundary until a recent report arrives. */
  sourcesCaughtUp(entry: ReactionEntry, observed: CandidateReading): boolean {
    let ready = true;
    for (const source of observed.sources) {
      if (observed.kept.some(kept => kept.name === source.name)) continue;
      const previous = entry.frontier?.get(source.name);
      if (previous === undefined) continue;
      const events = source.events;
      // A connection with no events can match another empty report, but it
      // cannot establish receipt time for an event it has never received.
      const reportHasData = events === undefined || events.length > 0 || source.digest === previous.digest;
      const byTime = reportHasData && source.at !== undefined && source.at >= previous.at;
      const byData = !byTime && (source.digest === previous.digest || events?.includes(previous.digest) === true);
      if (byTime || byData) {
        // An older match permits comparison but must not discard the newer boundary.
        if (!entry.reported.has(source.name)) {
          if (byData) {
            entry.reported.add(source.name);
            this.host.log(`the reaction ${entry.name}: on push: ${source.name} used an earlier matching report`);
          } else if (events !== undefined && source.digest !== previous.digest) {
            entry.reported.add(source.name);
            this.host.log(`the reaction ${entry.name}: on push: ${source.name} met the report time but may still lag in events`);
          }
        }
        if (byTime) entry.frontier?.delete(source.name);
      } else {
        ready = false;
        if (!entry.waiting.has(source.name)) {
          entry.waiting.add(source.name);
          this.host.log(`the reaction ${entry.name}: waiting on push: ${source.name} has not caught up`);
        }
      }
    }
    return ready;
  }

  /** Reading time orders observations only while the inherited comparison remains pending. */
  afterPredecessor(observed: CandidateReading, prior: ReactionReading): boolean {
    return observed.at > prior.at;
  }

  /** Record an item before performing it, so refusals cannot create retries. */
  enterReaction(entry: ReactionEntry, item: string | number | undefined): void {
    const previous = entry.item;
    entry.item = item;
    if (item === undefined || item === previous) return;
    const who = `the reaction ${entry.name}`;
    try { this.host.pressOn(item, entry.spec.enter, who); }
    catch (error) { this.host.log(`${who}: ${error instanceof Error ? error.message : String(error)}`); }
  }

  /**
   * Settle deck-wide entries in listing order after an event. Effects may
   * invalidate earlier reads, so another pass observes them. Each reaction
   * may enter only once within the event, even if its own effects re-key it.
   * First reports reset only the reactions that read that particular source.
   */
  readReactions(baseline = false, mounting = false, alreadyEntered?: ReadonlySet<ReactionEntry>, input = false): void {
    if (this.host.stopped || this.host.retired) return;
    const entered = new Set(alreadyEntered);
    const repeated = new Set<ReactionEntry>();
    try {
      let before: number;
      do {
        before = this.host.revision;
        this.host.settlePresses();
        if (this.reactions.length > 0) this.host.layout.resolveContainers();
        for (const entry of this.reactions) {
          // Reports elsewhere on the deck do not authorize work for this reaction.
          // Its latest dependency set defines which reports can recover another read.
          const retry: ReactionRetry = { input, reports: new Set([...this.retryReports].filter(source => entry.tracked?.deps.sources.has(source) === true)) };
          // Repainting the same tracked inputs is not a new read event. This
          // also prevents a load failure's redraw from becoming a retry loop.
          const failedRead = [...(entry.tracked?.deps.sources.keys() ?? [])].some(source => this.host.sources.known(source)?.kept?.status === "unreadable" && this.mayRetry(source, retry));
          if (!baseline && !failedRead && entry.tracked !== undefined && this.host.fresh(entry.tracked)) continue;
          const prior = entry.tracked;
          const deps = newDeps();
          let item: string | number | undefined;
          const who = `the reaction ${entry.name}`;
          try {
            item = inPhase({ kind: "drawing", what: who }, () => entry.spec.read(this.host.view(deps, retry)));
            entry.failure = undefined;
          } catch (error) {
            if (mounting) throw error;
            const why = error instanceof Error ? error.message : String(error);
            if (entry.failure !== why) this.host.log(`${who}: ${why}`);
            entry.failure = why;
            continue;
          } finally {
            entry.tracked = { deps, beat: this.host.beat(), page: this.host.page };
          }
          const learning = [...this.firstReports].some((source) => prior?.deps.sources.has(source) === true || deps.sources.has(source));
          // Identity describes the authored derivation. The consulted branch
          // is observation evidence and may differ between matching builds.
          const reading = entry.reading;
          const sources = [...deps.sources.keys()].map(source => {
            const state = this.host.sources.known(source);
            const at = state?.reportedAt ?? -Infinity;
            const report = state?.report;
            // Capturing the report object keeps an older observation independent
            // of later source deliveries, without hashing during ordinary reads.
            const digest = () => report === undefined ? undefined : this.host.fingerprint(report);
            const events = () => report?.feed === true ? this.host.eventFingerprints(report) : undefined;
            return { name: source.name, at: at === -Infinity ? undefined : at, get digest() { return digest(); }, get events() { return events(); } };
          });
          const kept = [...deps.sources.keys()].flatMap(source => {
            const hold = this.host.sources.known(source)?.kept;
            return hold === undefined ? [] : [{ name: source.name, revision: hold.current }];
          });
          const observed: CandidateReading = { name: entry.name, reading, item, at: this.host.hostNow(), sources, kept, local: deps.page || deps.states.size > 0, complete: [...deps.sources.keys()].every(source => this.readSucceeded(source)), settled: [...deps.sources.keys()].every(source => this.readSettled(source)) };
          entry.observed = observed;
          if (this.complete(observed)) entry.completed = observed;
          const inherited = entry.inherited !== undefined;
          if (!this.acceptObservation(entry, observed)) continue;
          if (this.complete(observed)) entry.last = this.point(observed);
          const previous = entry.item;
          entry.item = item;
          if (baseline || !this.committed || (learning && !inherited) || item === undefined || item === previous) continue;
          if (entered.has(entry)) {
            if (!repeated.has(entry)) this.host.log(`${who}: entered again within one event; not performed`);
            repeated.add(entry);
            continue;
          }
          entered.add(entry);
          // An admitted entry is history even when a failed auxiliary refresh
          // left cached data readable. A successor must never repeat that entry.
          entry.last = this.point(observed);
          try { this.host.pressOn(item, entry.spec.enter, who); }
          catch (error) { this.host.log(`${who}: ${error instanceof Error ? error.message : String(error)}`); }
        }
      } while (!baseline && this.host.revision !== before);
    } finally {
      this.firstReports.clear();
      this.retryReports.clear();
    }
  }

}
