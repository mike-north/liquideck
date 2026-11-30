/**
 * Stable SDK-side composition. It owns visible slot identity and the installed
 * profile, while each build owns its core and surface inside a fresh worker.
 * Only the attached worker receives inputs; a prospective worker's replay
 * output is buffered until its actual slot cache has been validated. Running
 * acknowledgement commits the visible generation. Predecessors remain
 * recoverable before it. Automatic entries begin after the predecessor
 * retires or its termination is joined, independently of kept-data ownership. The predecessor's requested executions retain
 * a bounded opportunity to settle before stop and termination, with every cleanup wait
 * owned by the serialized lifecycle and shutdown. Actual SDK image transmission shares
 * one budget across staged and direct output, independently of worker frames.
 * Pictures retain their receipt-time appearance through staging and queueing;
 * finite replay admission follows that budget independently of SDK settlement.
 * The shell retries released images it already acknowledged at staging, while
 * the worker owns rejections it receives from direct transmission.
 * Obsolete pictures complete without transmission; withheld navigation and
 * alerts receive a logged failure, including requests from settling old runs.
 */
import { randomUUID } from "node:crypto";
import { renameSync, watch } from "node:fs";
import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { Worker } from "node:worker_threads";
import type { KeptReceipt, ReactionHistoryUnavailableCause, ReactionHistory } from "@liquideck/core";
import type { AppListeners, SlotAppearance, StreamDeckApp } from "@liquideck/stream-deck-app";
import { BUILD_RECOVERY, PROTOCOL, buildId, isProfileKey, profileDifference, readCurrent, readJson, refusalDiagnostic, writeCurrent, writeJson, type BuildInfo, type InstallAdvice, type LiveStatus, type PushRequest, type PushResponse, type ShellConfig } from "./live-folder.js";
import { BuildPruner } from "./build-storage.js";
import { isWorkerAnswer, type AppCommand, type AppEvent, type FromWorker, type ToWorker, type WorkerAnswer, type WorkerStart } from "./protocol.js";
import { deckEnvironment } from "./deck-path.js";
import { Transmission } from "./transmission.js";

/** Installed configuration plus the host's logger and, for tests, an isolated worker environment.
 *
 * @internal
 */
export interface ShellOptions extends ShellConfig {
  /** One reading clock for every build; tests replace it with controlled epoch milliseconds. */
  readonly now?: () => number;
  /** Where deck logs and refusals go. */
  readonly log: (line: string) => void;
  /** Worker environment; absent on hardware so the app's environment is inherited. A deck's `PATH` is replaced either way. */
  readonly env?: NodeJS.ProcessEnv;
  /** Replaces the user tool directories on a deck's `PATH`; tests inject a temporary directory. */
  readonly toolDirectories?: readonly string[];
}

/** Output retains its staging-time target identity even when the same slot id is later reused. */
interface StampedCommand {
  /** The worker's plain-data command; its slot id alone cannot authorize a picture. */
  readonly command: AppCommand;
  /** Only pictures require this exact appearance; navigation and alerts keep their own target semantics. */
  readonly appearance: SlotAppearance | undefined;
}

/** A prospective generation owns no visible output until its replay has passed the cache checks. */
interface Preparation {
  /** Absent while metadata is checked or an unchanged generation is acknowledged. */
  worker: DeckWorker | undefined;
  /** Coalesced output per target. Replay replaces pictures, but an unsent navigation intent must survive retries. */
  readonly commands: Map<string, StampedCommand>;
  /** On first mount, input waits for commitment because there is no predecessor to handle it. */
  readonly inputs: AppEvent[];
  /** Any invalid arrival before commitment requires refusal, even if that slot later disappears. */
  invalid: boolean;
}

/** Retry slowly while a project is missing or its directory watcher is unavailable. */
const WATCH_RETRY_MS = 5_000;

/** Match the surface's rejection cooldown for pictures whose settlement only the fixed shell sees. */
const IMAGE_RETRY_MS = 250;

/**
 * Milliseconds a committed replacement permits its retired predecessor's
 * existing action executions to settle naturally. This one-second grace never
 * restarts for later reports or serial continuations; unresponsive user code
 * must not keep replacement or shutdown waiting indefinitely.
 */
const RUN_SETTLE_MS = 1_000;

/** Milliseconds between fresh samples while executions remain open; sampling never extends the grace deadline. */
const RUN_REPORT_MS = 10;

/**
 * Cleanup bound from the release request, after the one-second retirement
 * drain ends. It grants no further body writes or queued saves. If neither
 * release nor native termination is confirmed, reads proceed with unknown
 * profile provenance while the old native join remains owned. An already
 * failed predecessor instead uses its ten-second native join bound.
 */
const RELEASE_MS = 2_000;

/** Incompatible slot evidence requires a fresh profile, even when the configured key matches. */
const INVALID_INSTALLED_PROFILE = "The installed slot has no valid physical page index or matching profile layout; the deck needs a reinstall.";

/** Missing slot evidence can be resolved by selecting an already installed profile. */
const NO_INSTALLED_SLOTS = "No installed slots have appeared; the installed profile cannot be confirmed. Select the LiquiDeck profile.";

/** Only shell compatibility checks carry an install decision across an activation failure. */
class InstallAdviceError extends Error {
  readonly installAdvice: Exclude<InstallAdvice, "none">;

  constructor(reason: string, installAdvice: Exclude<InstallAdvice, "none">) {
    super(reason);
    this.installAdvice = installAdvice;
  }
}

/**
 * A refusal caused by the installed slots themselves: none have appeared, or
 * one lacks a valid index for this shell's profile. Only this kind of refusal
 * can be resolved by later slot evidence without another push.
 */
class ProfileEvidenceError extends InstallAdviceError {}

/** The lifecycle's outcome before it is bound to the exact request that may receive it. */
type RequestOutcome = Omit<PushResponse, "requestId">;


/** A worker with bounded lifecycle barriers; all exits release outstanding waiters. @internal */
export class DeckWorker {
  readonly worker: Worker;
  readonly mounted: Promise<void>;
  private readonly barriers = new Map<WorkerAnswer, { resolve: () => void; reject: (error: Error) => void }>();
  private failure: Error | undefined;
  private stopping = false;
  /** Actual SDK acknowledgements remain cancellable after their worker-port staging replies. */
  private readonly lifecycle = new AbortController();
  /** Late SDK failures remain owned and reported even after their generation has lost authority. */
  private readonly log: (line: string) => void;
  /** A bounded caller may time out, but ownership of the native termination promise is never discarded. */
  private termination: Promise<number> | undefined;
  /** Concurrent history/storage cleanup shares one stop request and its 250 ms bound. */
  private gracefulStop: Promise<void> | undefined;
  /** Correlation advances per sample so an earlier idle reply cannot retire work queued since then. */
  private nextRunReport = 0;
  /** At most one fresh scalar sample is outstanding; no cached count authorizes retirement. */
  private runReport: { readonly id: number; readonly take: (count: number, pending: boolean, saving: boolean) => void } | undefined;
  /** Notify the shell only for an unexpected first failure, never for its own stop. */
  private readonly failed: (error: Error, source: DeckWorker) => void;
  /** A retire reply owns its deadline independently of kept-file release. */
  private retired: { readonly take: (history: ReactionHistory) => void; readonly fail: () => void } | undefined;

  /** One host deadline starts at the first retire request, before history waiting. */
  private retirementAt: number | undefined;
  /** Timer expiry is authoritative across host wall-clock adjustments. */
  private retirementExpired = false;
  /** One predecessor owns one deadline diagnostic, independent of later queries. */
  private retirementWarning = false;
  /** Duplicate retirement requests share the original history decision and deadline. */
  private history: Promise<ReactionHistory | ReactionHistoryUnavailableCause> | undefined;
  /** A release reply proves issued saves settled; native termination separately fences an unreachable writer. */
  private revoked = false;
  private releaseReply: { readonly take: (receipt: KeptReceipt | "unknown") => void; readonly fail: (error: Error) => void } | undefined;
  /** Late confirmation remains observable after a caller's bounded cleanup wait. */
  private confirmRevocation: () => void = () => undefined;
  readonly revocation = new Promise<void>(resolve => { this.confirmRevocation = resolve; });

  constructor(path: string, options: ShellOptions, workerEnvironment: () => NodeJS.ProcessEnv, take: (message: FromWorker, source: DeckWorker) => void, failed: (error: Error, source: DeckWorker) => void) {
    this.failed = failed;
    this.log = options.log;
    const start: WorkerStart = { profileName: options.profileKey.name, clock: new SharedArrayBuffer(16) };
    const clock = new BigInt64Array(start.clock);
    this.worker = new Worker(path, { env: workerEnvironment(), workerData: start });
    this.mounted = this.wait("mounted", 10_000);
    this.worker.on("message", (message: FromWorker) => {
      if (message.type === "time") {
        Atomics.store(clock, 1, BigInt(Math.trunc(options.now?.() ?? Date.now())));
        Atomics.add(clock, 0, 1n);
        Atomics.notify(clock, 0);
      }
      else if (message.type === "retired") this.retired?.take(message.history);
      else if (message.type === "released") {
        this.confirmFilesRevoked();
        this.releaseReply?.take(message.receipt);
      }
      else if (message.type === "failed") this.fail(new Error(message.reason));
      else if (isWorkerAnswer(message.type)) this.barriers.get(message.type)?.resolve();
      else if (message.type === "openRuns") {
        const report = this.runReport;
        if (report === undefined) return;
        if (report.id === message.id) report.take(message.count, message.pending, message.saving);
      }
      else take(message, this);
    });
    this.worker.on("error", (error: Error) => { this.fail(error); });
    this.worker.on("exit", (code) => { this.fail(new Error(`The deck worker exited ${String(code)}.`)); });
  }

  /** A bounded wait makes a broken user module unable to strand the shell. */
  private wait(type: WorkerAnswer, ms: number): Promise<void> {
    if (this.failure !== undefined) return Promise.reject(this.failure);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.barriers.delete(type); reject(new Error(`The deck worker did not answer ${type}.`)); }, ms);
      this.barriers.set(type, {
        resolve: () => { clearTimeout(timer); this.barriers.delete(type); resolve(); },
        reject: (error) => { clearTimeout(timer); this.barriers.delete(type); reject(error); },
      });
    });
  }

  /** Lifecycle failure releases all waiters; worker failure never escapes into the SDK process. */
  private fail(error: Error): void {
    if (this.failure !== undefined) return;
    this.failure = error;
    this.retired?.fail();
    this.releaseReply?.fail(error);
    this.lifecycle.abort(error);
    for (const barrier of this.barriers.values()) barrier.reject(error);
    if (!this.stopping) this.failed(error, this);
  }

  /** A stopped or failed generation can never be restored or acknowledged as running. */
  get healthy(): boolean { return this.failure === undefined && !this.stopping; }

  /** Send only seam data, never an SDK object or a core marker. */
  send(message: ToWorker): void { this.worker.postMessage(message); }

  /** Enable entries after the predecessor's frontier arrives, independently of kept-file ownership.
   * @param history - Retired predecessor token, omitted on a first mount.
   * @returns Nothing.
   */
  commit(history?: ReactionHistory): void {
    if (!this.healthy) return;
    try { this.send({ type: "commit", history }); }
    catch (error) { this.fail(error instanceof Error ? error : new Error(String(error))); }
  }

  /** Start fresh after an unavailable predecessor.
   * @param cause - Failed predecessor or unanswered retire request.
   * @returns Nothing.
   */
  commitWithoutHistory(cause: ReactionHistoryUnavailableCause): void {
    if (!this.healthy) return;
    try { this.send({ type: "commitWithoutHistory", cause }); }
    catch (error) { this.fail(error instanceof Error ? error : new Error(String(error))); }
  }

  /**
   * Obtain the predecessor frontier within its existing grace. Shutdown cancels
   * this wait so retirement never depends on a reply from a worker being disposed.
   * @param shutdown - Cancels history transfer during shell shutdown.
   * @returns Retired history or the cause of its absence.
   */
  async retire(shutdown: AbortSignal): Promise<ReactionHistory | ReactionHistoryUnavailableCause> {
    if (this.history !== undefined) return this.history;
    this.retirementAt ??= Date.now();
    if (!this.healthy) return "failed";
    this.history = new Promise(resolve => {
      const end = (handover: ReactionHistory | ReactionHistoryUnavailableCause): void => {
        if (this.retired === undefined) return;
        clearTimeout(deadline);
        shutdown.removeEventListener("abort", cancelled);
        this.retired = undefined;
        resolve(handover);
      };
      const deadline = setTimeout(() => {
        this.retirementExpired = true;
        this.log("The replaced deck did not answer retirement within its grace; successor reactions are starting fresh.");
        end("timeout");
      }, RUN_SETTLE_MS);
      const cancelled = (): void => { end("failed"); };
      this.retired = { take: history => { end(history); }, fail: cancelled };
      shutdown.addEventListener("abort", cancelled, { once: true });
      if (shutdown.aborted) { cancelled(); return; }
      try { this.send({ type: "retire" }); }
      catch (error) { this.fail(error instanceof Error ? error : new Error(String(error))); }
    });
    return this.history;
  }

  /** Hand this already-committed generation the deck's kept-data files: its kept sources load now. */
  hold(receipt: KeptReceipt | "unknown", inherited: boolean, confirmed: boolean): void {
    if (!this.healthy) return;
    try { this.send({ type: "hold", receipt, inherited, confirmed }); }
    catch (error) { this.fail(error instanceof Error ? error : new Error(String(error))); }
  }

  /**
   * Revoke file access after draining or reaching the retirement deadline.
   * The worker stops core before waiting for issued storage operations. A
   * successful answer carries their final revision evidence; timeout supplies
   * no receipt and does not itself prove revocation.
   * @returns Confirmed source evidence, or explicit unknown when no receipt arrived.
   */
  async release(): Promise<KeptReceipt | "unknown"> {
    try {
      return await new Promise<KeptReceipt | "unknown">((resolve, reject) => {
        let finished = false;
        let refusal = this.failure;
        const finish = (receipt: KeptReceipt | "unknown", error?: Error): void => {
          if (finished) return;
          finished = true;
          clearTimeout(timer);
          this.releaseReply = undefined;
          if (error === undefined) resolve(receipt);
          else reject(error);
        };
        const timer = setTimeout(() => { finish("unknown", refusal ?? new Error("The deck worker did not answer released.")); }, RELEASE_MS);
        // A failure is not revocation. Keep the release bound unless a real
        // reply or successful native join proves this writer can no longer save.
        this.releaseReply = { take: receipt => { finish(receipt); }, fail: error => { refusal = error; } };
        void this.revocation.then(() => { finish("unknown", refusal); });
        try { this.send({ type: "release" }); }
        catch (error) { refusal = error instanceof Error ? error : new Error(String(error)); }
      });
    } catch (error) {
      this.log(`The replaced deck did not confirm it let go of its kept data: ${error instanceof Error ? error.message : String(error)}`);
      return "unknown";
    }
  }

  /** Confirmed release or successful native termination fences this writer; a timed-out join does neither. */
  get filesRevoked(): boolean { return this.revoked; }

  /** File provenance is invalidated after an uncertain writer finally stops, without rewriting held values. */
  invalidateKeptReceipt(): void {
    if (!this.healthy) return;
    try { this.send({ type: "invalidateKeptReceipt" }); }
    catch (error) { this.fail(error instanceof Error ? error : new Error(String(error))); }
  }

  /** Notify late-confirmation owners once, independently of bounded lifecycle waiters. */
  private confirmFilesRevoked(): void {
    this.revoked = true;
    this.confirmRevocation();
  }

  /** Replaying is separate from mounting: a bad mount never touches the device. */
  async replay(appearances: readonly SlotAppearance[]): Promise<void> {
    const done = this.wait("replayed", 10_000);
    this.send({ type: "replay", appearances });
    await done;
  }

  /**
   * Drain accepted work and covering saves within the original retire deadline.
   * Ordered samples include core queues, so a zero execution count cannot
   * dispose a coalesced save. History waiting and later samples never reset
   * the budget; failure and shutdown cancel it immediately.
   * @param shutdown - Ends the drain at once.
   * @returns Whether an ordered report proved all accepted work settled.
   */
  async settle(shutdown: AbortSignal): Promise<boolean> {
    if (this.failure !== undefined || this.stopping || shutdown.aborted) return false;
    this.retirementAt ??= Date.now();
    const retirementAt = this.retirementAt;
    if (this.retirementExpired || retirementAt + RUN_SETTLE_MS <= Date.now()) {
      this.drainDeadline(true);
      return false;
    }
    return new Promise<boolean>(resolve => {
      let finished = false;
      // An unanswered report cannot certify that the core has no save queued.
      let saving = true;
      let poll: ReturnType<typeof setTimeout> | undefined;
      const end = (drained = false): void => {
        if (finished) return;
        finished = true;
        clearTimeout(deadline);
        clearTimeout(poll);
        this.runReport = undefined;
        this.lifecycle.signal.removeEventListener("abort", cancelled);
        shutdown.removeEventListener("abort", cancelled);
        resolve(drained);
      };
      const cancelled = (): void => {
        if (this.retirementExpired) this.drainDeadline(saving);
        end();
      };
      const deadline = setTimeout(() => {
        this.drainDeadline(saving);
        end();
      }, Math.max(0, retirementAt + RUN_SETTLE_MS - Date.now()));
      const sample = (): void => {
        const id = ++this.nextRunReport;
        this.runReport = { id, take: (count, pending, saves) => {
          this.runReport = undefined;
          if (!Number.isSafeInteger(count) || count < 0 || typeof pending !== "boolean" || typeof saves !== "boolean") {
            this.log("The deck worker returned an invalid open-run report; waiting for the retirement deadline.");
            return;
          }
          // Pending accepted work can queue a save between this sample and
          // stop. Only complete quiescence proves there is no covering save.
          saving = saves || pending || count > 0;
          if (count === 0 && !pending && !saving) end(true);
          else poll = setTimeout(sample, RUN_REPORT_MS);
        } };
        try { this.send({ type: "openRuns", id }); }
        catch (error) { this.fail(error instanceof Error ? error : new Error(String(error))); }
      };
      this.lifecycle.signal.addEventListener("abort", cancelled, { once: true });
      shutdown.addEventListener("abort", cancelled, { once: true });
      if (this.lifecycle.signal.aborted || shutdown.aborted) end();
      else sample();
    });
  }

  /** Expiry ends admission once; absent reports cannot certify that no save remains. */
  private drainDeadline(saving: boolean): void {
    this.retirementExpired = true;
    if (this.retirementWarning) return;
    this.retirementWarning = true;
    if (saving) this.log("kept data: save drain reached the retirement deadline; some accepted changes may not have been saved");
    this.log("The replaced deck did not settle within its one-second grace; stopping it.");
  }

  /**
   * Await an actual SDK acknowledgement within this generation's lifecycle.
   * Cancellation releases activation, never the already-issued SDK operation:
   * its settlement stays owned, and only a still-waiting caller can advance.
   */
  async output(send: () => Promise<void>, shutdown: AbortSignal): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      let finished = false;
      const end = (error?: Error): void => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        this.lifecycle.signal.removeEventListener("abort", failed);
        shutdown.removeEventListener("abort", cancelled);
        if (error === undefined) resolve();
        else reject(error);
      };
      const failed = (): void => { end(this.failure ?? new Error("The deck worker stopped before its image acknowledgement.")); };
      const cancelled = (): void => { end(new Error("The shell stopped before the deck's image acknowledgement.")); };
      const timer = setTimeout(() => { end(new Error("The app did not acknowledge the deck's replay output within 10 seconds.")); }, 10_000);
      this.lifecycle.signal.addEventListener("abort", failed, { once: true });
      shutdown.addEventListener("abort", cancelled, { once: true });
      if (this.lifecycle.signal.aborted) failed();
      if (shutdown.aborted) cancelled();
      void Promise.resolve().then(() => {
        return finished ? undefined : send();
      }).then(
        () => { end(); },
        (error: unknown) => {
          if (finished) this.log(`A retired replay output failed: ${String(error)}`);
          // Even a rejection without a value fails replay.
          else end(error instanceof Error ? error : new Error(refusalDiagnostic(error)));
        },
      );
    });
  }

  /** Stop core once; concurrent history/storage cleanup shares this acknowledgement bound. */
  private async requestStop(): Promise<void> {
    this.stopping = true;
    this.lifecycle.abort(new Error("The deck worker stopped."));
    try {
      const stopped = this.wait("stopped", 250);
      this.send({ type: "stop" });
      await stopped;
    } catch { /* A crashed or unresponsive deck still must be terminated. */ }
  }

  /**
   * Join the shared stop/native result within each caller's bound, without a
   * second stop delay. A timeout retains the native result for later joins;
   * neither timeout nor an observed exit substitutes for successful joining.
   */
  async stop(): Promise<void> {
    this.gracefulStop ??= this.requestStop();
    await this.gracefulStop;
    if (this.termination === undefined) {
      this.termination = this.worker.terminate();
      void this.termination.then(() => { this.confirmFilesRevoked(); }, () => undefined);
    }
    const termination = this.termination;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => { reject(new Error("The retired deck worker did not terminate within 10 seconds.")); }, 10_000);
      void termination.then(
        () => { clearTimeout(timer); resolve(); },
        (error: unknown) => { clearTimeout(timer); reject(error instanceof Error ? error : new Error(String(error))); },
      );
    });
  }
}

/**
 * Listen once to the app and keep the currently accepted build running.
 * The returned stop closes the watcher and terminates every owned worker.
 *
 * @param app - The real or emulated SDK seam; the shell listens for its life.
 * @param options - The installed folder and profile, logger and optional worker environment.
 * @returns A handle whose stop closes the watcher and terminates owned workers.
 *
 * @internal
 */
export async function startShell(app: StreamDeckApp, options: ShellOptions): Promise<{ stop(): Promise<void> }> {
  const appearances = new Map<string, SlotAppearance>();
  /** Only acknowledged builds can become obsolete; an unknown complete directory may still belong to a producer. */
  const acceptedBuilds = new Set<string>();
  /** Storage retention follows accepted history, even when a crash or missing project clears the live worker. */
  let latestAcceptedBuild: string | undefined;
  /** The preceding distinct accepted build remains retained independently of its worker's health. */
  let previousAcceptedBuild: string | undefined;
  /** Filesystem removal owns claimed old storage separately from accepted-generation eligibility. */
  const pruner = new BuildPruner(options.folder);
  /** Whether the deck's `PATH` losing its home directories has been logged; one line per shell, not per worker. */
  let homeRefusalLogged = false;
  /** The environment a deck worker starts with: its `PATH` is the deck's, and a `HOME` that names no home folder is logged once. */
  const workerEnvironment = (): NodeJS.ProcessEnv => deckEnvironment(options.env, options.toolDirectories, (reason) => {
    if (homeRefusalLogged) return;
    homeRefusalLogged = true;
    options.log(reason);
  });
  /** Actual image capacity belongs to this shell, including buffered release and worker replacement. */
  const transmission = new Transmission(app);
  /** Only released pictures need shell recovery. Each owns its slot until a newer image, appearance or deck takes over. */
  const releasedImages = new Map<string, AbortController>();
  /** A changed cache must cross a fresh replay barrier, even when every new index is valid. */
  let appearanceVersion = 0;
  /** A committed generated layout remains known while hidden; an incompatible appearance revokes that evidence. */
  let profileConfirmed = false;
  /** Candidate output stays private until the cache replayed by that worker has been validated. */
  let preparing: Preparation | undefined;
  /** Retirement stays owned by the serialized lifecycle and by shutdown, including a failed termination attempt. */
  const retiring = new Set<DeckWorker>();
  /** One cleanup attempt is shared by history and file hand-over; only a later retry starts another caller bound. */
  const joins = new Map<DeckWorker, { readonly result: Promise<void>; failed: boolean }>();
  /** Old writers whose late saves can still overwrite this profile, including across later pushes. */
  const uncertainWriters = new Set<DeckWorker>();
  /** An invalid post-commit slot is a fault of the accepted generation, never a rollback to its retired predecessor. */
  let profileFault: { readonly worker: DeckWorker; readonly id: string; readonly reason: string } | undefined;
  /** The accepted worker remains alive on profile refusal; restored evidence must earn a fresh replay acknowledgement. */
  let refusedProfile: DeckWorker | undefined;
  let active: DeckWorker | undefined;
  /**
   * The accepted deck and build a hand-over in progress has retired, until
   * the hand-over commits or rolls back. Its failure is neither the active
   * deck's nor a later request's: it is still reported and retired, whether
   * the candidate then replaces it or is refused. Commitment ends it before
   * the push is answered, so a failure of the predecessor while that answer
   * is written can never replace the failure of the deck that succeeded it.
   */
  let retired: { readonly worker: DeckWorker; readonly id: string } | undefined;
  /** The generation whose running acknowledgement committed; it can never roll back to a predecessor. */
  let accepted: DeckWorker | undefined;
  /** Failure reporting shares the scan queue, so it cannot overwrite a newer push's acknowledgement. */
  let failedGeneration: { readonly source: DeckWorker; readonly id: string; readonly reason: string } | undefined;
  let activeId: string | undefined;
  /**
   * What may mount the selected build again while no deck is mounted.
   * `"slots"`: it lacks only compatible installed-slot evidence, so slot
   * changes retry it. `"push"`: a crash, load or redraw failure left it down,
   * and only the next push or pointer change retries it; slot evidence alone
   * never lifts this. Undefined while mounted, or while the live folder is
   * missing and its restoration will reselect the build.
   */
  let waitingFor: "slots" | "push" | undefined;
  let missingImage: string | undefined;
  let stopped = false;
  /** Shutdown cancels a released SDK wait before joining the serialized lifecycle. */
  const shutdown = new AbortController();
  /** Authorizes an attempted predecessor redraw during shutdown; failed restoration cannot block pointer rollback or refusal. */
  let restoring: DeckWorker | undefined;
  const isStopped = (): boolean => stopped;
  let observedCurrent: string | undefined;
  let observedRequest = "";
  /** A compatible request already refused by this shell while waiting for slots. */
  let noSlotsRequest: string | undefined;
  /** Only the request observed before an operation may receive its outcome. */
  let answeringRequestId: string | undefined;
  /**
   * The latest outcome of handling a selection or request. A selection scan
   * may bind its outcome to the request observed before activation. A worker's later crash is never such an
   * outcome, so the answer is reused for a request only within the scan that
   * produced it: a request first seen by a later scan is handled afresh, and
   * is never told that a deck which has since crashed is running.
   */
  let answer: RequestOutcome | undefined;
  let work = Promise.resolve();
  let watcher: ReturnType<typeof watch> | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  /**
   * Acknowledgement owns input immediately. Delivery waits for hand-over;
   * failure empties the queue and refuses further input until a push retries the hand-over.
   */
  let committing: { readonly worker: DeckWorker; readonly inputs: AppEvent[]; refusal: string | undefined; retry: (() => Promise<void>) | undefined } | undefined;
  /** An unanswered predecessor retains automatic authority until its native join is confirmed, even across another push. */
  let unconfirmedTermination: DeckWorker | undefined;

  /** Revoke retries on a binding and cancel its cooldown if one is pending. */
  function forgetReleasedImage(slot: string): void {
    releasedImages.get(slot)?.abort();
    releasedImages.delete(slot);
  }

  /** Revoke the previous generation's output even if rollback later restores that worker. */
  function setActive(worker: DeckWorker | undefined): void {
    if (worker !== active) {
      for (const slot of releasedImages.keys()) forgetReleasedImage(slot);
      active = worker;
    }
  }

  /** A request belongs to the build that accepted it; refusal never replays it into a later build. */
  const refuseInput = (event: AppEvent, reason: string): void => {
    options.log(`The queued ${event.method} was not delivered because the reaction hand-over failed: ${reason}`);
  };

  /** An SDK event belongs only to the attached surface; appearances also form the next build's replay. */
  const forward = (event: AppEvent): void => {
    if (stopped) return;
    const pendingCommit = committing;
    if (pendingCommit !== undefined && (pendingCommit.worker === active || pendingCommit.worker === accepted) && event.method !== "slotAppeared" && event.method !== "slotDisappeared") {
      if (pendingCommit.refusal === undefined) pendingCommit.inputs.push(event);
      else refuseInput(event, pendingCommit.refusal);
      return;
    }
    const pending = preparing;
    if (pending?.worker !== undefined && pending.worker === active && active !== accepted) {
      const appearance = event.method === "slotAppeared" || event.method === "slotDisappeared";
      if (appearance) {
        // Both surfaces need the current slot cache. Only the candidate's
        // images are staged, while the predecessor still handles real input.
        active.send(event);
        accepted?.send(event);
      } else if (accepted?.healthy === true) accepted.send(event);
      else pending.inputs.push(event);
      return;
    }
    active?.send(event);
  };
  const listeners: AppListeners = {
    slotAppeared(appearance) {
      forgetReleasedImage(appearance.slot);
      appearances.set(appearance.slot, appearance);
      if (!validIndex(appearance)) profileConfirmed = false;
      appearanceVersion += 1;
      const event: AppEvent = { type: "event", method: "slotAppeared", args: [appearance] };
      if (preparing !== undefined) {
        if (!validIndex(appearance)) preparing.invalid = true;
        if (preparing.worker !== active) preparing.worker?.send(event);
      } else if ((!validIndex(appearance) || refusedProfile === active) && active !== undefined && active === accepted && activeId !== undefined) {
        profileFault = { worker: active, id: activeId, reason: INVALID_INSTALLED_PROFILE };
        enqueue();
      }
      // Startup can precede the first installed appearance. Reconsider the
      // selected build when evidence arrives, rather than leaving its earlier
      // refusal forever or acknowledging an empty cache as a mounted profile.
      // Only a selection refused for slot evidence is reconsidered this way.
      if (active === undefined && waitingFor === "slots") {
        observedCurrent = undefined;
        enqueue();
      }
      if (missingImage !== undefined && appearance.kind === "key") {
        void showMissing(appearance, missingImage).catch((error: unknown) => { options.log(String(error)); });
      } else forward({ type: "event", method: "slotAppeared", args: [appearance] });
    },
    slotDisappeared(slot) {
      forgetReleasedImage(slot);
      appearances.delete(slot);
      appearanceVersion += 1;
      // The last incompatible context may disappear after compatible slots
      // already arrived. Both event orders must wake an unmounted selection.
      if (active === undefined && waitingFor === "slots") {
        observedCurrent = undefined;
        enqueue();
      }
      if (active !== undefined && active === accepted && activeId !== undefined && refusedProfile === active) {
        profileFault = { worker: active, id: activeId, reason: INVALID_INSTALLED_PROFILE };
        enqueue();
      }
      const event: AppEvent = { type: "event", method: "slotDisappeared", args: [slot] };
      if (preparing?.worker !== active) preparing?.worker?.send(event);
      forward(event);
    },
    keyDown: (slot) => { forward({ type: "event", method: "keyDown", args: [slot] }); },
    keyUp: (slot) => { forward({ type: "event", method: "keyUp", args: [slot] }); },
    dialTurned: (slot, ticks) => { forward({ type: "event", method: "dialTurned", args: [slot, ticks] }); },
    dialDown: (slot) => { forward({ type: "event", method: "dialDown", args: [slot] }); },
    dialUp: (slot) => { forward({ type: "event", method: "dialUp", args: [slot] }); },
    touched: (slot) => { forward({ type: "event", method: "touched", args: [slot] }); },
    deviceConnected: () => { forward({ type: "event", method: "deviceConnected", args: [] }); },
  };
  app.listen(listeners);

  /** A worker never receives SDK objects; every command gets only a success or a textual failure. */
  function take(message: FromWorker, source: DeckWorker): void {
    if (message.type === "log") { options.log(`[${message.level}] ${message.line}`); return; }
    if (message.type !== "command") return;
    if (source === active && (message.method === "setKeyImage" || message.method === "setSliceImage")) forgetReleasedImage(message.args[0]);
    const output = stamp(message);
    if (source === preparing?.worker && !stopped) {
      preparing.commands.set(`${message.method}:${message.args[0]}`, output);
      source.send({ type: "reply", id: message.id });
      return;
    }
    const sent = transmit(output, source);
    void sent.then(
      () => { source.send({ type: "reply", id: message.id }); },
      (error: unknown) => { source.send({ type: "reply", id: message.id, error: String(error) }); },
    );
  }

  /** Bind pictures on receipt, before staging or queue latency can replace their addressed appearance. */
  function stamp(command: AppCommand): StampedCommand {
    const image = command.method === "setKeyImage" || command.method === "setSliceImage";
    return { command, appearance: image ? appearances.get(command.args[0]) : undefined };
  }

  /**
   * Queued pictures retain the exact appearance they addressed. Page flips,
   * invalid reappearances, worker failure and handoff can revoke that authority
   * while capacity is occupied, so admission alone never authorizes a later send.
   */
  function transmit(staged: StampedCommand, worker: DeckWorker, current: () => boolean = () => true): Promise<void> {
    const { command: output, appearance } = staged;
    const image = output.method === "setKeyImage" || output.method === "setSliceImage";
    return Promise.resolve().then(() => transmission.send(output, () => {
      const stage = preparing;
      // Replay transfers picture authority, not ownership of the user's
      // presses. Until acknowledgement the accepted deck can still navigate
      // or alert; those requests must not be discarded with its old pictures.
      const acceptedInput = !image && worker === accepted && stage?.worker !== undefined && stage.worker === active;
      const allowed = current() && (worker === active || acceptedInput) && worker.healthy && (!stopped || worker === restoring)
        && (!image || (appearance !== undefined && appearances.get(output.args[0]) === appearance && validIndex(appearance)));
      if (!allowed && !image) {
        const why = `${output.method} was not sent because its deck retired or stopped.`;
        options.log(why);
        throw new Error(why);
      }
      return allowed;
    }));
  }

  /** Missing-project pictures share image capacity without borrowing authority from an absent worker. */
  function showMissing(appearance: SlotAppearance, image: string): Promise<void> {
    return transmission.send({ type: "command", id: 0, method: "setKeyImage", args: [appearance.slot, image] },
      () => !stopped && missingImage === image && appearances.get(appearance.slot) === appearance);
  }

  /**
   * Preserve the first fresh outcome for the currently published exact request.
   * Recovery may immediately change mounted status, but cannot revise that
   * producer's refusal or success. The next request replaces this one fixed
   * record; unrelated build storage and its ownership remain independent.
   */
  async function answerRequest(outcome: RequestOutcome): Promise<void> {
    const request = await readJson<PushRequest>(join(options.folder, "request.json"));
    if (request?.id !== outcome.id || answeringRequestId === undefined || request.requestId !== answeringRequestId) return;
    const response = await readJson<PushResponse>(join(options.folder, "response.json"));
    if (response?.id === request.id && response.requestId === request.requestId) return;
    await writeJson(join(options.folder, "response.json"), { ...outcome, requestId: request.requestId } satisfies PushResponse);
  }

  /**
   * Status publication is the lifecycle authority; the request response only
   * reports it. A response that cannot be read or written is logged, so it can
   * neither undo a published outcome nor skip the bookkeeping that follows it.
   */
  async function publishResponse(outcome: RequestOutcome): Promise<void> {
    try { await answerRequest(outcome); }
    catch (error) { options.log(`The deck is ${outcome.state}, but its push response could not be published: ${String(error)}`); }
  }

  /** The status always advertises this shell's protocol/profile, so a refused candidate cannot redefine compatibility. */
  async function refusalStatus(id: string, reason: string): Promise<LiveStatus> {
    const at = new Date().toISOString();
    const status: LiveStatus = { id, state: "refused", reason, protocol: PROTOCOL, profileKey: options.profileKey, at };
    await writeJson(join(options.folder, "status.json"), status);
    return status;
  }

  /**
   * Prepare the running record asynchronously, then couple the last cache and
   * worker checks with its atomic publication. No SDK event can interleave
   * between this check, the rename and the in-memory generation commitment.
   * A valid cache change asks for another replay instead of acknowledging a
   * snapshot whose new slots have not finished drawing.
   *
   * Status publication is the mount authority; the request response is not.
   * Once committed, a failure to publish the response is logged and the
   * acknowledgement still succeeds, so it can neither undo the mount nor
   * drive post-commit cleanup. Only an acknowledgement that `answersRequest`
   * becomes `answer` and answers the published request.
   */
  async function acknowledge(id: string, worker: DeckWorker, version: number, answersRequest: boolean, commit: () => void): Promise<boolean> {
    const destination = join(options.folder, "status.json");
    const temporary = `${destination}.${randomUUID()}.tmp`;
    let published = false;
    const at = new Date().toISOString();
    const status: LiveStatus = { id, state: "running", protocol: PROTOCOL, profileKey: options.profileKey, at };
    try {
      await writeFile(temporary, `${JSON.stringify(status, null, 2)}\n`);
      validateAppearances();
      if (isStopped() || active !== worker || !worker.healthy) throw new Error("The deck worker stopped before acknowledgement.");
      if (appearanceVersion !== version) return false;
      renameSync(temporary, destination);
      published = true;
      if (answersRequest) answer = status;
      if (latestAcceptedBuild !== id) {
        previousAcceptedBuild = latestAcceptedBuild;
        latestAcceptedBuild = id;
      }
      acceptedBuilds.add(id);
      profileConfirmed = true;
      waitingFor = undefined;
      commit();
      // Request-response I/O follows atomic mount commitment; it introduces
      // no event gap between status publication and generation authority.
      if (answersRequest) await publishResponse(status);
      return true;
    } finally {
      // A successful rename consumed the temporary path. Cleanup must not add
      // another asynchronous gap between publication and commit bookkeeping.
      if (!published) await rm(temporary, { force: true });
    }
  }

  /**
   * Release the finite staged remainder into the same transmission budget as
   * direct output. Later frames may replace queued samples, but can neither
   * bypass capacity nor extend the already-committed activation barrier.
   * Staging already accepted these commands, so the shell owns later failures.
   */
  function releasePreparedOutput(stage: Preparation, worker: DeckWorker): void {
    const outputs = [...stage.commands.values()];
    stage.commands.clear();
    for (const output of outputs) {
      if (output.command.method === "setKeyImage" || output.command.method === "setSliceImage") {
        void sendReleasedImage(output, worker, output.command.args[0]);
        continue;
      }
      void transmit(output, worker).catch((error: unknown) => { options.log(`Failed to send queued ${output.command.method}: ${String(error)}`); });
    }
  }

  /**
   * Recover an image already acknowledged to the worker. Recheck its ownership
   * inside the paced queue as well as during the cooldown so late settlements
   * and newer buffered images cannot bring back a superseded picture. Report
   * each reason once for the slot while this released image owns its retries.
   */
  async function sendReleasedImage(output: StampedCommand, worker: DeckWorker, slot: string): Promise<void> {
    forgetReleasedImage(slot);
    const retry = new AbortController();
    const { signal } = retry;
    const reportedFailures = new Set<string>();
    releasedImages.set(slot, retry);
    try {
      while (!signal.aborted) {
        try {
          await transmit(output, worker, () => !signal.aborted);
          return;
        } catch (error) {
          const reason = String(error);
          if (!reportedFailures.has(reason)) {
            reportedFailures.add(reason);
            options.log(`Failed to send queued ${output.command.method}: ${reason}`);
          }
        }
        const due = performance.now() + IMAGE_RETRY_MS;
        try {
          // Native timers may arrive slightly early. The elapsed deadline limits
          // repeated rejection even when the deck's wall clock steps.
          for (let remaining = IMAGE_RETRY_MS; remaining > 0; remaining = due - performance.now()) {
            await delay(Math.ceil(remaining), undefined, { signal });
          }
        } catch { return; } // A revoked binding cancels its cooldown.
      }
    } finally {
      if (releasedImages.get(slot) === retry) releasedImages.delete(slot);
    }
  }

  /** Share this cleanup attempt; a failed result remains owned until a later explicit retry. */
  async function joinWorker(worker: DeckWorker, retryFailed = false): Promise<void> {
    retiring.add(worker);
    const previous = joins.get(worker);
    if (previous !== undefined && (!retryFailed || !previous.failed)) return previous.result;
    const result = worker.stop();
    const join = { result, failed: false };
    joins.set(worker, join);
    void result.then(() => {
      if (joins.get(worker) === join) joins.delete(worker);
      retiring.delete(worker);
    }, () => { join.failed = true; });
    await result;
  }

  /** Refused candidates receive no settlement grace; cleanup failures remain owned and reported. */
  async function retire(worker: DeckWorker): Promise<void> {
    try { await joinWorker(worker); }
    catch (error) { options.log(`Failed to retire a retired deck worker: ${String(error)}`); }
  }

  /**
   * File access stays with accepted predecessor work through the fixed drain.
   * Cleanup cannot add a second drain interval. A bounded caller may hand over
   * without revocation, while the same native result remains owned across pushes.
   */
  async function releaseKept(worker: DeckWorker, history: Promise<ReactionHistory | ReactionHistoryUnavailableCause | undefined>): Promise<{ readonly receipt: KeptReceipt | "unknown"; readonly cleanup: Promise<void> }> {
    retiring.add(worker);
    // Sample accepted work while history is in flight, but never dispose a
    // zero-run worker before its frontier arrives. Both waits spend one budget.
    const settlement = worker.healthy ? worker.settle(shutdown.signal) : Promise.resolve(false);
    await history;
    const failed = !worker.healthy;
    let receipt: KeptReceipt | "unknown" = "unknown";
    let cleanup: Promise<void>;
    if (failed) { cleanup = retire(worker); await cleanup; }
    else {
      const drained = await settlement;
      const released = worker.release();
      // Release is ordered before stop; both prevent further core writes.
      // Issued saves can finish during cleanup but no queued save may start.
      const stopping = drained ? undefined : retire(worker);
      receipt = await released;
      cleanup = stopping ?? retire(worker);
    }
    if (!worker.filesRevoked) {
      options.log("kept data: previous worker did not confirm release; handing over with unconfirmed saves");
      uncertainWriters.add(worker);
      void worker.revocation.then(() => {
        uncertainWriters.delete(worker);
        // Confirmation forbids later old writes, but cannot certify a successor
        // save made before it. Resume evidence only from later successful saves.
        if (uncertainWriters.size !== 0) return;
        // During replay active can be the candidate while accepted is still
        // its predecessor. Both must discard pre-confirmation evidence; an
        // already-captured receipt must not revalidate the candidate on hold.
        for (const generation of new Set([active, accepted, preparing?.worker, committing?.worker])) generation?.invalidateKeptReceipt();
      });
    }
    return { receipt: worker.filesRevoked && uncertainWriters.size === 0 ? receipt : "unknown", cleanup };
  }

  /**
   * A later profile fault cannot overwrite an acknowledgement for a different
   * accepted generation. A fault and its automatic recovery are outcomes of
   * the accepted generation, not of any push: like a worker failure, they
   * publish status only, so a pending push is answered by its own handling.
   */
  async function reportProfileFault(): Promise<void> {
    const fault = profileFault;
    profileFault = undefined;
    if (fault === undefined || fault.worker !== active || fault.worker !== accepted || fault.id !== activeId) return;
    // A page flip may replace all contexts before this serialized scan runs.
    // Recheck the current cache so an old fault cannot overwrite recovery.
    if (appearances.size > 0 && [...appearances.values()].every(validIndex)) {
      // Even a transient incompatible appearance revokes confirmation. A
      // compatible return must earn replay/acknowledgement when no refusal
      // was published, as well as when recovering an already-reported fault.
      if (refusedProfile === fault.worker || !profileConfirmed) await activate(fault.id, { answersRequest: false, selected: true });
    } else {
      refusedProfile = fault.worker;
      await announceRefusal(fault.id, fault.reason);
    }
  }

  /** Reports refusal through the SDK, log and status even if failed restoration has retired the predecessor worker. */
  async function announceRefusal(id: string, reason: string): Promise<LiveStatus> {
    options.log(reason);
    for (const appearance of appearances.values()) if (appearance.kind === "key") await app.alertSlot(appearance.slot);
    return refusalStatus(id, reason);
  }

  /** The exact reply carries the compatibility decision independently of the diagnostic shown in mount status. */
  async function refuse(id: string, reason: string, installAdvice: InstallAdvice): Promise<void> {
    const status = await announceRefusal(id, reason);
    answer = { ...status, installAdvice };
    await publishResponse(answer);
  }

  /**
   * Take ownership of a failed worker and report its failure on the scan
   * queue. Only two workers' failures are outcomes:
   *
   * - The accepted deck's failure retires its surface and leaves the
   *   selection down until the next push.
   * - The failure of a predecessor retired by a hand-over in progress leaves
   *   the hand-over to decide: if the candidate is refused, rollback finds the
   *   predecessor unhealthy and the failure is reported as its status; if the
   *   candidate is accepted, the failure is only logged.
   *
   * Either way the failed worker is retired. Any other worker's failure,
   * such as a candidate's before commitment or a predecessor's after it,
   * belongs to the activation that owns that worker.
   */
  function workerFailed(error: Error, source: DeckWorker): void {
    if (stopped) return;
    if (source === retired?.worker) {
      retiring.add(source);
      failedGeneration = { source, id: retired.id, reason: error.message };
      enqueue();
      return;
    }
    if (source !== active || source !== accepted || activeId === undefined) return;
    retiring.add(source);
    failedGeneration = { source, id: activeId, reason: error.message };
    waitingFor = "push";
    setActive(undefined);
    accepted = undefined;
    activeId = undefined;
    enqueue();
  }

  /**
   * A worker's error and exit are one failure; even a still-open failed worker
   * must be reclaimed. The failure is an outcome of its generation, not of any
   * push: it publishes status only and never becomes `answer`, so a push
   * published after the crash is answered by its own handling in this queue.
   * A generation mounted since the crash supersedes it, so that report is only
   * logged.
   */
  async function reportFailure(): Promise<void> {
    const failed = failedGeneration;
    if (failed === undefined) return;
    failedGeneration = undefined;
    try {
      if (active === undefined) await announceRefusal(failed.id, failed.reason);
      else options.log(`A replaced deck failed: ${failed.reason}`);
    } finally { await retire(failed.source); }
  }

  /** A missing project is visible without core, including when the last deck's code is unavailable. */
  async function missing(): Promise<void> {
    observedCurrent = undefined;
    waitingFor = undefined;
    watcher?.close();
    watcher = undefined;
    retryWatcher();
    if (missingImage !== undefined) return;
    const old = active;
    // Register cleanup ownership before clearing the last surface reference;
    // a bounded join may fail without settling the native termination result.
    const retirement = old === undefined ? undefined : retire(old);
    setActive(undefined);
    accepted = undefined;
    activeId = undefined;
    await retirement;
    const lines = ["LiquiDeck can't find", "its deck at", ...(options.folder.match(/.{1,24}/g) ?? [])];
    const text = lines.map((line, index) => `<tspan x="4" y="${String(18 + index * 12)}">${line.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")}</tspan>`).join("");
    const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 144 144"><rect width="144" height="144" fill="black"/><text fill="white" font-size="9">${text}</text></svg>`).toString("base64");
    missingImage = `data:image/svg+xml;base64,${svg}`;
    for (const appearance of appearances.values()) if (appearance.kind === "key") await showMissing(appearance, missingImage);
    options.log(`LiquiDeck can't find its deck at ${options.folder}`);
  }

  /** The installed index contract is checked independently of the worker's surface log. */
  function validIndex(appearance: SlotAppearance): boolean {
    const index = appearance.pageIndex;
    return index !== undefined && Number.isInteger(index) && index >= 0 && index < options.profileKey.pageCount;
  }

  /** A transient invalid arrival cannot be erased by a later disappear during an asynchronous handoff. */
  function validateAppearances(): void {
    if (appearances.size === 0 && !profileConfirmed) {
      throw new ProfileEvidenceError(NO_INSTALLED_SLOTS, "if-missing");
    }
    if (preparing?.invalid === true || [...appearances.values()].some(appearance => !validIndex(appearance))) {
      throw new ProfileEvidenceError(INVALID_INSTALLED_PROFILE, "required");
    }
  }

  /** Metadata incompatibility is independent of whether installed slots have appeared; a refusal never makes that build current. */
  async function validateBuild(id: string): Promise<void> {
    const info = await readJson<unknown>(join(options.folder, id, "build.json")).catch((error: unknown) => {
      if (!(error instanceof SyntaxError)) throw error;
      throw new Error(`The deck build has invalid JSON in build.json. ${BUILD_RECOVERY}\n${error.message}`, { cause: error });
    });
    if (info === undefined) throw new Error(`The deck build is missing build.json. ${BUILD_RECOVERY}`);
    if (typeof info !== "object" || info === null || !("protocol" in info) || !Number.isInteger(info.protocol)) {
      throw new Error(`The deck build has invalid protocol metadata. ${BUILD_RECOVERY}`);
    }
    if (info.protocol !== PROTOCOL) throw new InstallAdviceError("This build uses another protocol.", "required");
    if (!("profileKey" in info) || !isProfileKey(info.profileKey)) {
      throw new Error(`The deck build has invalid profile metadata. ${BUILD_RECOVERY}`);
    }
    const difference = profileDifference(options.profileKey, info.profileKey);
    if (difference !== undefined) throw new InstallAdviceError(`${difference}.`, "required");
  }

  /**
   * Until acknowledgement commits, the previous worker remains recoverable with
   * its own state. After commit, only a predecessor retired by this activation
   * is retired; re-acknowledging the active worker never stops it.
   * Re-acknowledging a held build for a request retries its pending hand-over.
   *
   * Handling a selection or request `answersRequest`: its refusal or running
   * acknowledgement becomes `answer` and answers the published request. A
   * profile fault's recovery does not, and publishes status only.
   *
   * `selected` says whether `id` is the selected build. A refused request for
   * any other build is reported, but leaves what the selection waits for as it
   * was: that wait describes the selection's own failure, not this one.
   */
  async function activate(id: string, { answersRequest = true, selected }: { readonly answersRequest?: boolean; readonly selected: boolean }): Promise<void> {
    let candidate: DeckWorker | undefined;
    const previous = active;
    const previousId = activeId;
    const stage: Preparation = { worker: undefined, commands: new Map(), inputs: [], invalid: false };
    /** The predecessor keeps progressing while output is staged; refusal must reconstruct its latest picture. */
    let predecessorRetired = false;
    /** Slot events during the attempt clear this; a deck left waiting for a push must not be reselected by them. */
    const observedBefore = observedCurrent;
    preparing = stage;
    let committed = false;
    const isCommitted = (): boolean => committed;
    /** This attempt replays the accepted worker in place rather than staging a candidate. */
    let reacknowledging = false;
    /** The predecessor draining accepted saves, then releasing its kept-data files. */
    let released: ReturnType<typeof releaseKept> | undefined;
    /** Entry authority is joined with retirement and kept-file ownership before lifecycle work ends. */
    let entryReady: Promise<void> | undefined;
    try {
      await validateBuild(id);
      validateAppearances();
      if (id === activeId && active?.healthy === true) {
        reacknowledging = true;
        const current = active;
        let version = appearanceVersion;
        if (refusedProfile === current || !profileConfirmed) await current.replay([...appearances.values()]);
        while (!await acknowledge(id, current, version, answersRequest, () => { preparing = undefined; refusedProfile = undefined; committed = true; })) {
          validateAppearances();
          version = appearanceVersion;
          await current.replay([...appearances.values()]);
        }
        const pending = committing;
        if (answersRequest && pending?.worker === current && pending.refusal !== undefined && pending.retry !== undefined) {
          pending.refusal = undefined;
          await pending.retry();
        }
        return;
      }
      candidate = new DeckWorker(join(options.folder, id, "worker.js"), options, workerEnvironment, take, workerFailed);
      stage.worker = candidate;
      await candidate.mounted;
      if (isStopped()) {
        const retirement = retire(candidate);
        preparing = undefined;
        await retirement;
        return;
      }
      validateAppearances();
      // Replay stages candidate output. Until acknowledgement the accepted
      // predecessor still owns inputs and reactions, with a current slot cache.
      setActive(candidate);
      predecessorRetired = true;
      if (previous !== undefined && previousId !== undefined) retired = { worker: previous, id: previousId };
      while (!isCommitted()) {
        validateAppearances();
        const version = appearanceVersion;
        // Pictures are reconstructed by this fresh replay. Navigation is an
        // already-issued intent: DevicePage.asked suppresses reconstruction,
        // so retain it until the actual SDK send consumes it.
        for (const [target, { command: output }] of stage.commands) {
          if (output.method === "setKeyImage" || output.method === "setSliceImage") stage.commands.delete(target);
        }
        await candidate.replay([...appearances.values()]);
        validateAppearances();
        if (version !== appearanceVersion) continue;
        // Capture one finite replay batch and admit all of it to the shared
        // paced queue before joining SDK results. Settlement latency must not
        // serialize admission; later frames stay buffered outside this barrier.
        const outputs = [...stage.commands.values()];
        stage.commands.clear();
        const replaying = candidate;
        await Promise.all(outputs.map(async output => {
          validateAppearances();
          if (output.command.method !== "showDevicePage" && !appearances.has(output.command.args[0])) return;
          await replaying.output(() => transmit(output, replaying), shutdown.signal);
          validateAppearances();
        }));
        if (version !== appearanceVersion) continue;
        await writeCurrent(options.folder, id);
        validateAppearances();
        if (version !== appearanceVersion) continue;
        const mounting = candidate;
        await acknowledge(id, mounting, version, answersRequest, () => {
          accepted = mounting;
          refusedProfile = undefined;
          activeId = id;
          observedCurrent = id;
          missingImage = undefined;
          preparing = undefined;
          committed = true;
          retired = undefined;
          // Entry authority moves immediately after retirement answers. File
          // access stays with accepted old work until its covering saves settle
          // or the same retirement deadline ends; release then carries evidence.
          const history = previous === undefined ? Promise.resolve<ReactionHistory | ReactionHistoryUnavailableCause | undefined>(undefined)
            : previous.healthy ? previous.retire(shutdown.signal) : Promise.resolve<ReactionHistory | ReactionHistoryUnavailableCause>("failed");
          if (previous !== undefined) released = releaseKept(previous, history);
          const pending: NonNullable<typeof committing> = { worker: mounting, inputs: stage.inputs, refusal: undefined, retry: undefined };
          committing = pending;
          entryReady = history.then(async handover => {
            if (handover === "timeout" && previous !== undefined) unconfirmedTermination ??= previous;
            /** Preserve the original history decision across bounded retries of the same join. */
            const finishHandover = async (): Promise<void> => {
              try {
                // A missing reply proves no end to automatic work. A later push
                // must join the same native result too, rather than forgetting
                // an older predecessor whose disposal is still unconfirmed.
                const unconfirmed = unconfirmedTermination;
                if (unconfirmed !== undefined) {
                  retiring.add(unconfirmed);
                  await joinWorker(unconfirmed, true);
                  retiring.delete(unconfirmed);
                  unconfirmedTermination = undefined;
                }
              } catch (error) {
                pending.refusal = error instanceof Error ? error.message : String(error);
                pending.retry = finishHandover;
                for (const event of pending.inputs.splice(0)) refuseInput(event, pending.refusal);
                options.log(`The deck's reactions remain held because predecessor termination could not be confirmed: ${pending.refusal}`);
                return;
              }
              // Shutdown owns disposal, not a late transfer of entry or input authority.
              if (shutdown.signal.aborted) {
                for (const event of pending.inputs.splice(0)) refuseInput(event, "the shell stopped");
                if (committing === pending) committing = undefined;
                return;
              }
              if (typeof handover === "string") mounting.commitWithoutHistory(handover);
              else mounting.commit(handover);
              for (const event of pending.inputs) mounting.send(event);
              if (committing === pending) committing = undefined;
            };
            await finishHandover();
          });
          releasePreparedOutput(stage, mounting);
        });
      }
    } catch (error) {
      retired = undefined;
      // Publication is the irreversible boundary. Cleanup or later faults
      // must never restore a predecessor after that generation was accepted.
      if (isCommitted()) { options.log(`Accepted deck cleanup failed: ${String(error)}`); }
      else {
        let reason = refusalDiagnostic(error);
        for (const event of stage.inputs) options.log(`The queued ${event.method} was not delivered because the prepared deck was refused: ${reason}`);
        preparing = undefined;
        setActive(previous?.healthy === true ? previous : undefined);
        accepted = active;
        activeId = active === undefined ? undefined : previousId;
        // Only refused slot evidence may be retried by later slot changes.
        // Worker, build and redraw failures wait for the next push. So does a
        // predecessor that crashed while this candidate was prepared: rollback
        // reselects that crashed build, which slot evidence alone never lifts.
        const evidence = error instanceof ProfileEvidenceError || stage.invalid;
        const predecessorFailed = previous !== undefined && !previous.healthy;
        if (selected) waitingFor = active !== undefined ? undefined : evidence && !predecessorFailed ? "slots" : "push";
        // Cleanup remains bounded and owned even if native termination fails;
        // its diagnostic cannot bypass the rejected request's bookkeeping.
        if (candidate !== undefined) await retire(candidate);
        if (active !== undefined) {
          const predecessor = active;
          try {
            if (predecessorRetired) {
              restoring = predecessor;
              try { await predecessor.replay([...appearances.values()]); }
              finally { restoring = undefined; }
            }
          } catch (restorationError) {
            // Repaint is fallible compensation, not the authority to withhold
            // pointer rollback or the candidate's fresh refusal. Preserve both
            // failures without claiming the predecessor's pixels returned.
            const diagnostic = `The previous deck's redraw could not be confirmed: ${restorationError instanceof Error ? restorationError.message : String(restorationError)}`;
            options.log(diagnostic);
            reason = [reason, diagnostic].filter(Boolean).join("\n");
            waitingFor = "push";
            if (active === predecessor) {
              setActive(undefined);
              accepted = undefined;
              activeId = undefined;
            }
            // A failed or timed-out replay loses output authority and is
            // reclaimed. Its late replay/SDK result must not satisfy a later
            // barrier or overwrite the rejected candidate's acknowledgement.
            if (failedGeneration?.source === predecessor) failedGeneration = undefined;
            await retire(predecessor);
          }
        }
        // Slot changes during the attempt cleared the note of this selection.
        // With no deck to fall back to, the selection now waits for a push, so
        // the note must stand again or the next scan would load it afresh.
        if (active === undefined && waitingFor === "push") observedCurrent = observedBefore;
        if (previousId !== undefined && await readCurrent(options.folder) === id) {
          await writeCurrent(options.folder, previousId);
          observedCurrent = previousId;
        }
        // This request's refusal already reports a cached profile fault;
        // an older fault must not overwrite its fresh request acknowledgement.
        if (profileFault?.worker === previous) profileFault = undefined;
        if (answersRequest) await refuse(id, reason, error instanceof InstallAdviceError ? error.installAdvice : "none");
        else await announceRefusal(id, reason);
        // Rollback restores worker authority, not profile evidence revoked
        // during preparation. Keep recovery attached to the accepted worker;
        // an already-compatible cache earns its own serialized replay/ack,
        // while an invalid cache must wait for compatible slot evidence.
        // Only refused slot evidence re-arms recovery; a re-armed attempt can
        // fail that way again only after a fresh SDK appearance. Any other
        // failure would retry without end, so it waits for the next push, and
        // when the accepted worker itself failed to reacknowledge in place,
        // slot changes no longer retry it either.
        if (active !== undefined && activeId !== undefined && !profileConfirmed) {
          refusedProfile = reacknowledging && !evidence ? undefined : active;
          if (evidence && appearances.size > 0 && [...appearances.values()].every(validIndex)) {
            profileFault = { worker: active, id: activeId, reason: INVALID_INSTALLED_PROFILE };
            enqueue();
          }
        }
        // An invalid arrival remains a refusal for this attempt, even if it
        // disappeared during replay. A now-compatible cache earns a separate
        // serialized mount rather than stranding startup on that old outcome.
        // A selection left down until the next push is not retried here.
        if (stage.invalid && active === undefined && waitingFor === "slots" && appearances.size > 0 && [...appearances.values()].every(validIndex)) {
          observedCurrent = undefined;
          enqueue();
        }
        return;
      }
    }
    // Retirement is outside rollback: status publication committed the new
    // generation. New input/output already belongs to its successor. Ownership
    // starts before the grace wait so shutdown can cancel it and join cleanup.
    // Post-commit cleanup never retires the active worker: only a predecessor
    // this activation retired is retired, never one re-acknowledged in place.
    // File readiness is independent of reaction commitment and ordinary input.
    // The successor reads only after the predecessor's bounded drain/release;
    // an unconfirmed old writer makes the entire profile's evidence unknown.
    const committedCandidate = isCommitted() ? candidate : undefined;
    const handOver = committedCandidate === undefined ? undefined : (async () => {
      const release = await released;
      const receipt = release?.receipt ?? "unknown";
      if (active === committedCandidate) committedCandidate.hold(uncertainWriters.size === 0 ? receipt : "unknown", previous !== undefined, uncertainWriters.size === 0);
    })();
    if (isCommitted() && predecessorRetired && previous !== undefined) {
      // History and storage progress independently; releaseKept owns the one
      // retirement deadline and the native cleanup result for this predecessor.
      await entryReady;
    }
    await handOver;
    await entryReady;
    // Reads proceed at the release bound, while serialized lifecycle work
    // still joins the original cleanup attempt before processing another push.
    await (await released)?.cleanup;
    if (isCommitted() && active === candidate) {
      const obsolete = [...acceptedBuilds].filter(known => known !== latestAcceptedBuild && known !== previousAcceptedBuild);
      for (const removed of await pruner.prune(obsolete)) acceptedBuilds.delete(removed);
    }
  }

  /**
   * Serialize pointer changes and push notifications. Requests are consumed
   * once per shell lifetime, including at startup after a reinstall: the new
   * shell can accept the request the old shell refused without push ever
   * changing the old shell's current pointer.
   */
  async function scan(): Promise<void> {
    if (stopped) return;
    answeringRequestId = undefined;
    await reportFailure();
    await reportProfileFault();
    const current = await readCurrent(options.folder);
    if (current === undefined) { await missing(); return; }
    // A producer using an older build cannot understand this shell's response.
    // Publish the protocol refusal in mount status, which older producers read.
    const incoming = await readJson<PushRequest>(join(options.folder, "request.json"));
    if (incoming !== undefined && typeof incoming.id === "string" && typeof incoming.at === "string" && typeof incoming.requestId !== "string") {
      const legacyKey = `protocol:${incoming.id}:${incoming.at}`;
      if (legacyKey !== observedRequest) {
        const id = buildId(incoming.id);
        const info = await readJson<BuildInfo>(join(options.folder, id, "build.json"));
        if (info !== undefined && info.protocol !== PROTOCOL) {
          observedRequest = legacyKey;
          // The older producer supplies its own installable and command.
          await announceRefusal(id, "This build uses another protocol; the deck needs a reinstall.");
          // Continue selection even if our status publication produces no watch event.
          enqueue();
          return;
        }
      }
    }
    // Answer each push even before installed evidence arrives. A compatible
    // request remains pending for activation; an incompatible request is fully
    // handled here and must not overwrite a later successful current mount.
    if (appearances.size === 0 && !profileConfirmed && active === undefined) {
      // The selected build waits here for installed slots, unless a failure
      // already left it down until the next push. A changed selection is
      // that push's (or pointer change's) retry, so it waits only for slots.
      const changed = current !== observedCurrent;
      if (waitingFor !== "push" || changed) waitingFor = "slots";
      observedCurrent = current;
      const request = incoming;
      if (request === undefined || typeof request.requestId !== "string" || request.requestId.length === 0 || typeof request.select !== "boolean") {
        // Keep a legacy producer's refusal readable while the selected build
        // waits for its first slots; slot arrival will reconsider selection.
        const legacyRefused = request !== undefined && observedRequest === `protocol:${request.id}:${request.at}`;
        if (changed && !legacyRefused) await refuse(current, NO_INSTALLED_SLOTS, "if-missing");
      } else if (request.requestId !== observedRequest) {
        const requested = buildId(request.id);
        if (request.select && requested !== current) return;
        // Status writes wake the watcher too. Only a fresh request, not the
        // shell's own answer, authorizes another refusal publication.
        if (noSlotsRequest !== request.requestId) {
          answeringRequestId = request.requestId;
          let reason: string = NO_INSTALLED_SLOTS;
          let installAdvice: InstallAdvice = "if-missing";
          try {
            await validateBuild(requested);
            // A compatible push for the selection is pending only installed
            // slots now. A push for another build says nothing about what the
            // selection waits for.
            if (requested === current) waitingFor = "slots";
          } catch (error) {
            reason = error instanceof Error ? error.message : String(error);
            installAdvice = error instanceof InstallAdviceError ? error.installAdvice : "none";
            observedRequest = request.requestId;
          }
          await refuse(requested, reason, installAdvice);
          try {
            const response = await readJson<PushResponse>(join(options.folder, "response.json"));
            if (response?.id === requested && response.requestId === request.requestId) noSlotsRequest = request.requestId;
          } catch (error) { options.log(`The push response could not be read: ${String(error)}`); }
        }
      }
      return;
    }
    let selected: string | undefined;
    let selectionRequestId: string | undefined;
    if (current !== observedCurrent) {
      selected = current;
      observedCurrent = current;
      const pending = incoming;
      if (pending?.id === current && typeof pending.requestId === "string" && pending.requestId.length > 0 && typeof pending.select === "boolean" && pending.requestId !== observedRequest) {
        selectionRequestId = pending.requestId;
      }
      answeringRequestId = selectionRequestId;
      await activate(current, { selected: true });
      await reportFailure();
    }
    if (isStopped()) return;
    const request = selected === undefined ? incoming : await readJson<PushRequest>(join(options.folder, "request.json"));
    if (request !== undefined && typeof request.requestId === "string" && request.requestId.length > 0 && typeof request.select === "boolean" && request.requestId !== observedRequest) {
      const requested = buildId(request.id);
      if (request.select && requested !== current) return;
      observedRequest = request.requestId;
      answeringRequestId = request.requestId;
      // A selecting request is published before its pointer. If that same
      // scan already answered it, retrying a failed candidate here would
      // paint it again after the CLI received its refusal and old-deck restore.
      // An unchanged/newer request still needs its own fresh acknowledgement.
      if (selected !== requested || selectionRequestId !== request.requestId || answer?.id !== requested) {
        await activate(requested, { selected: requested === current });
        await reportFailure();
      } else await publishResponse(answer);
    }
  }

  function enqueue(): void { work = work.then(scan).catch((error: unknown) => { options.log(String(error)); }); }
  /** A watcher belongs to one directory identity; a restored path needs a new watcher. */
  function watchFolder(): void {
    if (stopped) return;
    watcher?.close();
    watcher = undefined;
    try {
      watcher = watch(options.folder, enqueue);
      watcher.on("error", (error) => {
        options.log(String(error));
        watcher?.close();
        watcher = undefined;
        retryWatcher();
        enqueue();
      });
    } catch { retryWatcher(); }
  }

  /** Keep one retry alive while missing; a successful scan leaves it unscheduled. */
  function retryWatcher(): void {
    if (stopped || retry !== undefined) return;
    retry = setTimeout(() => {
      retry = undefined;
      watchFolder();
      enqueue();
    }, WATCH_RETRY_MS);
  }

  watchFolder();
  enqueue();
  await work;
  return {
    async stop() {
      stopped = true;
      for (const slot of releasedImages.keys()) forgetReleasedImage(slot);
      shutdown.abort();
      if (retry !== undefined) clearTimeout(retry);
      retry = undefined;
      watcher?.close();
      await work;
      const old = active;
      // Transfer the last surface owner before retirement; only a successful
      // native join may remove a worker from this shutdown-owned set.
      if (old !== undefined) retiring.add(old);
      setActive(undefined);
      transmission.stop();
      const failures: unknown[] = [];
      for (const worker of retiring) {
        try { await joinWorker(worker, true); }
        catch (error) { options.log(`Failed to stop an owned deck worker: ${String(error)}`); failures.push(error); }
      }
      if (failures.length > 0) throw new AggregateError(failures, "Shell shutdown could not reclaim every owned worker.");
    },
  };
}
