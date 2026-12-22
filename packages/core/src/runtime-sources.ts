/**
 * Source discovery and live data for one mount. Owns the source namespace,
 * polling and connections, failure deduplication and the expected changes
 * over world data. The runtime owns kept storage, run lifetime and report
 * provenance, and decides when to advance the clock and settle the deck.
 */
import { diagnostic as composeDiagnostic, joinDiagnostics, renderDiagnostic, type Diagnostic } from "./diagnostic.js";
import { diagnosticOf } from "./diagnostic-error.js";
import { assertListedDue } from "./due-registration.js";
import type { DeckSpec } from "./layout.js";
import { schemaDiagnostics, schemaFor, snapshotDiagnostics, thrownDiagnostic } from "./schema.js";
import { MissingSecretError } from "./secret-store.js";
import { sourceInternals, type FeedInternals, type KeptInternals } from "./source.js";
import type { Feed, KeptSource, MissingSecret, Reading, Source } from "./types.js";
import type { World } from "./world.js";

/** Feed retries start at this delay. An event, a normal close or a replug resets the backoff to it. */
const INITIAL_FEED_RETRY_MS = 1_000;

/**
 * Capture a delivery against the source's shape at the time it arrives.
 * Shape validation needs a complete snapshot. If capture failed, report
 * the unreadable fields without diagnosing the partial copy.
 */
function checkedReport(source: Source<unknown>, data: unknown): { readonly value: unknown; readonly violations: readonly Diagnostic[] } {
  const schema = schemaFor(source.shape);
  const snapshot = snapshotDiagnostics(schema, data);
  if (snapshot.violations.length > 0) {
    return snapshot;
  }
  return { value: snapshot.value, violations: schemaDiagnostics(schema, snapshot.value) };
}

/** The source record shared with kept storage and reaction observations. */
export interface SourceState<Kept, Report> {
  /** Source identity, which claims one name for the lifetime of the mount. */
  readonly source: Source<unknown>;
  /** Last accepted world data or the value held by the kept store. */
  value: unknown;
  /** A successful first report establishes starting points, unlike an expected change. */
  reported: boolean;
  /** Host-clock time of the latest successful report, independent of drawing or stale flags. */
  reportedAt: number | undefined;
  /** Immutable report evidence retained by observations; fingerprints are computed only at a push seam. */
  report: Report | undefined;
  /** Whether the last non-kept reading is stale. Kept health comes from its hold. */
  readonly stale: boolean;
  /**
   * The reason the source's last failure was logged, while it is failing;
   * `undefined` once it has recovered. A failure is logged only when it
   * differs from this, so an outage reads as one line, not one per attempt.
   */
  failure: string | undefined;
  /**
   * The secret the world said it could not fetch or connect without, at
   * the last failure; `undefined` after any other failure and once data
   * arrives. A reading reports it only while the source is stale.
   */
  readonly missingSecret: MissingSecret | undefined;
  /** Changes to data, health and expectations all invalidate tracked reads. */
  version: number;
  /** Only the newest open poll can settle an outstanding first observation. */
  readonly openFetch: object | undefined;
  /** The kept store's hold, present only for a kept source. */
  readonly kept: Kept | undefined;
}

/** Polling and connection state used only by the hub. */
interface HubState<Kept, Report> extends SourceState<Kept, Report> {
  stale: boolean;
  missingSecret: MissingSecret | undefined;
  /** For a feed: the next event's number. */
  seq: number;
  /** For a feed: whether a connection was ever made. */
  everConnected: boolean;
  /** For a polled source: when the next fetch is due; `undefined` while one is in flight. */
  nextPollAt: number | undefined;
  /**
   * For a polled source: the fetch whose answer counts, the newest one out.
   * A replug fetches again while an older fetch may be out; that older fetch
   * is superseded and its answer is dropped, so one answer never schedules
   * the next fetch while another is open. `undefined` while none is out.
   */
  openFetch: object | undefined;
  /** For a feed: the connection the world holds open. */
  connection: AbortController | undefined;
  /** The deck-clock wake for the next connection attempt. */
  nextConnectAt: number | undefined;
  /** Delay before the next connection, reset when the feed delivers. */
  backoffMs: number;
}

/** One run's expected change. Both indexes retain this same entry until it is removed. */
export interface Overlay<Run> {
  /** Its admitting run, retained alongside the patch when applying it to a reading. */
  readonly run: Run;
  /** Which reading the change is laid over. */
  readonly source: Source<unknown>;
  /** The authored projection, applied anew to a read of the underlying data. */
  readonly change: (data: unknown) => unknown;
}

/** The part of a held run needed to reconcile its expected changes with a report. */
interface OverlayRun<Run> {
  /** The run's still-visible changes, in admission order. */
  readonly overlays: Overlay<Run>[];
  /** Set only for a successful run, in the same order as fetch starts. */
  readonly finishedAt: number | undefined;
}

/** Live mount operations used at source lifecycle and settlement boundaries. */
interface SourceHost<Kept, Report, Run> {
  /** The exact deck clock and its beat, read at the point of use. */
  clock(): number;
  /** Stamp feed events on the deck beat. */
  now(): Date;
  /** Stop prevents new source work and invalidates late settlements. */
  stopped(): boolean;
  /** A protected slot must have been registered by the running deck. */
  hasUndo(source: Source<unknown>): boolean;
  /** The kept store creates and loads its hold after source identity is claimed. */
  makeKept(internals: KeptInternals): Kept;
  /** Begin the kept load after the new record is visible to reentrant readers. */
  loadKept(state: SourceState<Kept, Report>): void;
  /** The polling context reads kept data through the same store as actions. */
  readKept(source: KeptSource<unknown>): Promise<unknown>;
  /** Record a successful report for reaction retry and hand-over. */
  reported(state: SourceState<Kept, Report>): void;
  /** Invalidate the deck-wide view revision after a source changes. */
  touched(): void;
  /** Share chronology with action completion, independently of clock time. */
  nextInOrder(): number;
  /** The live run set, snapshotted when a report begins reconciliation. */
  heldRuns(): Iterable<Run>;
  /** Reconsider retention after the hub removes overlays. */
  release(run: Run): void;
  /** Refresh the output boundary before calling into the world. */
  refreshLogSecrets(): void;
  /** Route a source diagnostic through the runtime's protected output. */
  log(line: string | Diagnostic): void;
  /** Settle a source observation; report callback failures for world deliveries. */
  requestSettle(delivery: "sync" | "reported"): void;
  /** Contain a failed source callback so delivery can continue. */
  runWithErrorReporting(work: () => void): void;
}

/** The secret a world's rejection says was missing, or `undefined` for any other failure. */
function missingSecretOf(error: unknown): MissingSecret | undefined {
  return error instanceof MissingSecretError ? error.missingSecret : undefined;
}

/** The live readings and their source lifecycle for a single mounted deck. */
export class SourceHub<Kept, Report, Run extends OverlayRun<Run>> {
  /** Read due-source registration from the original spec when checking a name. */
  private readonly spec: Pick<DeckSpec, "dueSources">;
  /** The original world is the receiver of each fetch and connection. */
  private readonly world: Pick<World, "fetch" | "connect">;
  /** Access to the surrounding mount at the original callback boundaries. */
  private readonly host: SourceHost<Kept, Report, Run>;
  /** Live discovery order, which also orders simultaneous fetches and connections. */
  private readonly sourceStates = new Map<Source<unknown>, HubState<Kept, Report>>();
  /** The identity that claimed each source or feed name. */
  private readonly sourceNames = new Map<string, Source<unknown>>();
  /** Expected changes in admission order, indexed by the reading they affect. */
  private readonly overlays = new Map<Source<unknown>, Overlay<Run>[]>();

  /**
   * Create empty source indexes without reading the authored spec or world.
   *
   * @param spec - The mount spec that declares due sources.
   * @param world - The world port used for polled sources and feeds.
   * @param host - The clock, lifecycle and settlement of the owning mount.
   */
  constructor(spec: Pick<DeckSpec, "dueSources">, world: Pick<World, "fetch" | "connect">, host: SourceHost<Kept, Report, Run>) {
    this.spec = spec;
    this.world = world;
    this.host = host;
  }

  /** Find a claimed definition without starting it or consulting the deck. */
  named(name: string): Source<unknown> | undefined {
    return this.sourceNames.get(name);
  }

  /** Inspect existing source state without claiming a name or starting work. */
  known(source: Source<unknown>): SourceState<Kept, Report> | undefined {
    return this.sourceStates.get(source);
  }

  /** Iterate the live records in discovery order, including sources added by callbacks. */
  values(): IterableIterator<SourceState<Kept, Report>> {
    return this.sourceStates.values();
  }

  /**
   * Refuse a source whose name another source or feed of the deck already has
   * (in the deck, or among the `pending` names under validation). Registration
   * and expected changes can check a group before claiming names or reading.
   */
  refuseClashingName(source: Source<unknown>, pending?: ReadonlyMap<string, Source<unknown>>): void {
    assertListedDue(this.spec.dueSources ?? [], source);
    const named = this.sourceNames.get(source.name) ?? pending?.get(source.name);
    if (named !== undefined && named !== source) {
      throw new Error(`Two sources or feeds are named ${JSON.stringify(source.name)}. Give each source and feed its own name.`);
    }
  }

  /**
   * What the deck knows of a source, starting its polling or connection the
   * first time it is asked. A protected source is usable only if the mount
   * took responsibility for recovering it. A source first read while drawing
   * or pressing is fetched or connected once that read is over, so a control
   * that starts reading it does not wait for the clock to move.
   */
  stateOf(source: Source<unknown>): SourceState<Kept, Report> {
    let state = this.sourceStates.get(source);
    if (state === undefined) {
      const internals = sourceInternals(source);
      if (internals.kind === "kept" && internals.protected && !this.host.hasUndo(source)) {
        throw new Error(`${source.name} is a protected undo slot. List the slot in the deck's undos.`);
      }
      this.refuseClashingName(source);
      this.sourceNames.set(source.name, source);
      const created: HubState<Kept, Report> = {
        source,
        value: undefined,
        reported: false,
        reportedAt: undefined,
        report: undefined,
        stale: false,
        failure: undefined,
        missingSecret: undefined,
        version: 0,
        seq: 1,
        everConnected: false,
        nextPollAt: internals.kind === "polled" ? this.host.clock() : undefined,
        openFetch: undefined,
        connection: undefined,
        nextConnectAt: internals.kind === "feed" ? this.host.clock() : undefined,
        backoffMs: INITIAL_FEED_RETRY_MS,
        kept: internals.kind === "kept" ? this.host.makeKept(internals) : undefined,
      };
      state = created;
      this.sourceStates.set(source, created);
      if (created.kept !== undefined) {
        this.host.loadKept(created);
        return created;
      }
      queueMicrotask(() => {
        if (this.host.stopped()) return;
        const due = (at: number | undefined) => at !== undefined && at <= this.host.clock();
        if (!due(created.nextPollAt) && !due(created.nextConnectAt)) return;
        if (due(created.nextPollAt)) this.poll(created);
        if (due(created.nextConnectAt)) this.connect(created);
        this.host.requestSettle("sync");
      });
    }
    return state;
  }

  /** Project all expected changes over the last accepted world value, in admission order. */
  reading(state: SourceState<Kept, Report>): Reading<unknown> {
    // A projection can re-enter the deck and change the list being read.
    const overlays = this.overlays.get(state.source) ?? [];
    let value = state.value;
    if (value !== undefined) for (const overlay of overlays) value = overlay.change(value);
    return { value, stale: state.stale, expected: overlays.length > 0, missingSecret: state.stale ? state.missingSecret : undefined };
  }

  /** Invalidate tracked reads without recording a report or advancing a kept revision. */
  bumpSource(state: SourceState<Kept, Report>): void {
    state.version += 1;
    this.host.touched();
  }

  /** Whether the run still supplies an expected change after its execution. */
  hasOverlays(run: Run): boolean {
    return run.overlays.length !== 0;
  }

  /** The non-kept expectations the world sees when the run dispatches. */
  expectedSources(run: Run): readonly Source<unknown>[] {
    return run.overlays.map(overlay => overlay.source);
  }

  /** Index the same overlay on the run and its source before invalidating the reading. */
  layOverlay(run: Run, source: Source<unknown>, change: (data: unknown) => unknown): void {
    const overlay: Overlay<Run> = { run, source, change };
    run.overlays.push(overlay);
    const laid = this.overlays.get(source) ?? [];
    laid.push(overlay);
    this.overlays.set(source, laid);
    this.bumpSource(this.stateOf(source));
  }

  /**
   * A report of data: drop the expected changes of runs that finished before
   * this report's fetch started, then take the data.
   *
   * @param fetchedFrom - Where the fetch's start falls in the deck's order of events.
   */
  private takeReport(state: HubState<Kept, Report>, value: unknown, fetchedFrom: number): void {
    for (const run of [...this.host.heldRuns()]) {
      if (run.finishedAt !== undefined && run.finishedAt <= fetchedFrom) this.dropOverlays(run, state.source);
    }
    state.value = value;
    this.host.reported(state);
    state.stale = false;
    state.missingSecret = undefined;
    this.bumpSource(state);
  }

  /** Remove one source's confirmed overlays, or all of a failed run's overlays. */
  dropOverlays(run: Run, source?: Source<unknown>): void {
    for (let index = run.overlays.length - 1; index >= 0; index -= 1) {
      const overlay = run.overlays[index];
      if (overlay !== undefined && (source === undefined || overlay.source === source)) {
        run.overlays.splice(index, 1);
        const laid = this.overlays.get(overlay.source);
        if (laid !== undefined) {
          laid.splice(laid.indexOf(overlay), 1);
          if (laid.length === 0) this.overlays.delete(overlay.source);
        }
        this.bumpSource(this.stateOf(overlay.source));
      }
    }
    this.host.release(run);
  }

  /** Give the deck clock each scheduled fetch and reconnection in discovery order. */
  considerWakes(consider: (at: number | undefined) => void): void {
    if (!this.host.stopped()) {
      for (const state of this.sourceStates.values()) {
        consider(state.nextPollAt);
        consider(state.nextConnectAt);
      }
    }
  }

  /** Dispatch source work due at the current clock, using the live discovery order. */
  fireDue(): void {
    if (!this.host.stopped()) {
      for (const state of this.sourceStates.values()) {
        if (state.nextPollAt !== undefined && state.nextPollAt <= this.host.clock()) this.poll(state);
        if (state.nextConnectAt !== undefined && state.nextConnectAt <= this.host.clock()) this.connect(state);
      }
    }
  }

  /** The next fetch of an already-read polled source, if it is scheduled. */
  nextFetch(source: Source<unknown>): number | undefined {
    return this.host.stopped() ? undefined : this.sourceStates.get(source)?.nextPollAt;
  }

  /** Accept a valid feed event or keep the previous events stale on failure. */
  private receive(state: HubState<Kept, Report>, event: unknown): void {
    const internals = sourceInternals(state.source) as FeedInternals;
    try {
      const { value, violations } = checkedReport(state.source, event);
      if (violations.length > 0) {
        this.failSource(state, composeDiagnostic("an event outside its shape was dropped: ", joinDiagnostics(violations, "; ")));
        return;
      }
      const stamped = { ...(value as object), at: this.host.now(), seq: state.seq };
      state.seq += 1;
      const kept = [...((state.value as readonly unknown[] | undefined) ?? []), stamped].slice(-internals.keep);
      this.takeReport(state, kept, this.host.nextInOrder());
      this.logRecovery(state);
    } catch (error: unknown) {
      this.failSource(state, thrownDiagnostic(error));
    }
  }

  /** A feed's first connection makes an empty event history available to readers. */
  private markConnected(state: HubState<Kept, Report>): void {
    if (!state.everConnected) {
      state.everConnected = true;
      state.value = [];
      this.host.reported(state);
    }
    state.stale = false;
    this.bumpSource(state);
  }

  /**
   * Fetch a polled source once through the world. The next fetch is due one
   * cadence after this one answers, so a slow fetch is never doubled. A
   * fetch superseded by a newer one of the same source (a replug) answers to
   * nobody: only the newest fetch's answer counts and schedules. Validate
   * the deck's snapshot at this boundary, because a host can replace or
   * mutate a result that the live world has already checked.
   * Data that cannot be captured or is outside the source's shape is a failed
   * fetch: the source keeps its last data, marked stale. A failure is
   * logged once, again only when its reason changes, and a recovery is logged
   * once. A fetch the world refused for a missing secret puts that secret on
   * the source's reading.
   */
  private poll(state: HubState<Kept, Report>): void {
    const internals = sourceInternals(state.source);
    if (internals.kind !== "polled") return;
    this.host.refreshLogSecrets();
    state.nextPollAt = undefined;
    const thisFetch = {};
    state.openFetch = thisFetch;
    const startedAt = this.host.nextInOrder();
    const cadence = internals.definition.cadenceMs;
    // A replug or stop can invalidate either outcome. Only the current fetch
    // schedules its successor, before a result getter can re-enter the deck.
    const finishCurrentFetch = (): boolean => {
      if (this.host.stopped() || state.openFetch !== thisFetch) return false;
      state.openFetch = undefined;
      state.nextPollAt = this.host.clock() + cadence;
      return true;
    };
    this.world.fetch(state.source, { read: <Data>(source: KeptSource<Data>) => this.host.readKept(source) as Promise<Data> }).then(
      (data) => {
        if (!finishCurrentFetch()) return;
        try {
          const { value, violations } = checkedReport(state.source, data);
          if (violations.length > 0) this.failSource(state, composeDiagnostic("fetched data outside its shape: ", joinDiagnostics(violations, "; ")));
          else {
            // A synchronous recovery log failure makes this poll fail before
            // the report can replace the previous reading.
            this.logRecovery(state);
            this.takeReport(state, value, startedAt);
          }
        } catch (error: unknown) {
          // Failure reporting can also throw. Keep that error from escaping
          // the poll or skipping the host's notification.
          this.host.runWithErrorReporting(() => { this.failSource(state, thrownDiagnostic(error)); });
        }
        this.host.requestSettle("reported");
      },
      (error: unknown) => {
        if (!finishCurrentFetch()) return;
        // Identify the failure before changing the reading. A rejection whose
        // properties or conversion throw leaves data and health as they were.
        this.host.runWithErrorReporting(() => {
          this.failSource(state, diagnosticOf(error) ?? (error instanceof Error ? error.message : String(error)), missingSecretOf(error));
        });
        this.host.requestSettle("reported");
      },
    );
  }

  /** Preserve the last reading and publish a failure only when its reason changes. */
  private failSource(state: HubState<Kept, Report>, why: string | Diagnostic, missingSecret?: MissingSecret): void {
    state.stale = true;
    state.missingSecret = missingSecret;
    this.bumpSource(state);
    this.logFailure(state, why);
  }

  /** Log a source's failure unless the log already says the source is failing for this same reason. */
  logFailure(state: SourceState<Kept, Report>, why: string | Diagnostic): void {
    const identity = typeof why === "string" ? why : renderDiagnostic(why, text => text, false);
    if (state.failure === identity) return;
    state.failure = identity;
    this.host.log(typeof why === "string" ? `${state.source.name}: ${why}` : composeDiagnostic(`${state.source.name}: `, why));
  }

  /**
   * Log, once, that a failing source is working again: a polled source's
   * fetch gave data in its shape, a feed delivered an event. Nothing is
   * logged for a source that was not failing.
   */
  logRecovery(state: SourceState<Kept, Report>): void {
    if (state.failure === undefined) return;
    state.failure = undefined;
    this.host.log(`${state.source.name}: recovered`);
  }

  /**
   * Connect a feed through the world, and connect again when the connection
   * ends or fails. A connection the world refused for a missing secret puts
   * that secret on the feed's reading.
   */
  private connect(state: HubState<Kept, Report>): void {
    this.host.refreshLogSecrets();
    state.nextConnectAt = undefined;
    const controller = new AbortController();
    state.connection = controller;
    this.markConnected(state);
    const again = (failed: boolean, why?: string, missingSecret?: MissingSecret) => {
      if (this.host.stopped() || state.connection !== controller) return;
      state.connection = undefined;
      state.stale = true;
      state.missingSecret = missingSecret;
      this.bumpSource(state);
      if (why !== undefined) this.logFailure(state, why);
      state.nextConnectAt = this.host.clock() + state.backoffMs;
      state.backoffMs = failed ? Math.min(60_000, state.backoffMs * 2) : INITIAL_FEED_RETRY_MS;
      this.host.requestSettle("reported");
    };
    this.world
      .connect(state.source as Feed<unknown>, {
        emit: (event) => {
          if (state.connection === controller && !controller.signal.aborted) {
            state.backoffMs = INITIAL_FEED_RETRY_MS;
            this.receive(state, event);
            this.host.requestSettle("reported");
          }
        },
        signal: controller.signal,
      })
      .then(
        () => { again(false); },
        (error: unknown) => { again(true, error instanceof Error ? error.message : String(error), missingSecretOf(error)); },
      );
  }

  /** Reopen live sources and let the kept store retry in the same discovery order. */
  replug(retryKept: (state: SourceState<Kept, Report>, hold: Kept) => void): void {
    for (const state of this.sourceStates.values()) {
      const internals = sourceInternals(state.source);
      if (state.kept !== undefined) {
        retryKept(state, state.kept);
      } else if (internals.kind === "polled") {
        // Fetched again even with a fetch in flight, which the new fetch supersedes: one that hangs on the old connection would otherwise end polling for good.
        state.nextPollAt = this.host.clock();
      } else {
        const connection = state.connection;
        state.connection = undefined;
        connection?.abort(new Error("The device was replugged."));
        state.backoffMs = INITIAL_FEED_RETRY_MS;
        state.nextConnectAt = this.host.clock();
      }
    }
  }

  /** Abort feeds at shutdown, before the kept store settles its queued saves. */
  abortConnections(): void {
    for (const state of this.sourceStates.values()) state.connection?.abort(new Error("The deck stopped."));
  }
}
