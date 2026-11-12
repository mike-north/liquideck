/**
 * Stable SDK-side composition. It owns visible slot identity and the installed
 * profile, while each build owns its core and surface inside a fresh worker.
 * Only the attached worker receives inputs; a prospective worker's replay
 * output is buffered until its actual slot cache has been validated. Running
 * acknowledgement is the commit point. Detached predecessors remain recoverable
 * before it. Afterward their already-open action executions have a fixed bounded
 * opportunity to settle before stop and termination, with every cleanup wait
 * owned by the serialized lifecycle and shutdown. Actual SDK image transmission shares
 * one budget across staged and direct output, independently of worker frames.
 * Pictures retain their receipt-time appearance through staging and queueing;
 * finite replay admission follows that budget independently of SDK settlement.
 * Old commands are acknowledged and dropped, including commands queued before
 * a graceful stop.
 */
import { randomUUID } from "node:crypto";
import { renameSync, watch } from "node:fs";
import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import type { AppListeners, SlotAppearance, StreamDeckApp } from "@liquideck/stream-deck-app";
import { PROTOCOL, PROFILE_RECOVERY, buildId, profileDifference, readCurrent, readJson, writeCurrent, writeJson, type BuildInfo, type LiveStatus, type PushRequest, type PushResponse, type ShellConfig } from "./live-folder.js";
import { BuildPruner } from "./build-storage.js";
import { isWorkerAnswer, type AppCommand, type AppEvent, type FromWorker, type ToWorker, type WorkerAnswer, type WorkerStart } from "./protocol.js";
import { deckEnvironment } from "./deck-path.js";
import { Transmission } from "./transmission.js";

/** Installed configuration plus the host's logger and, for tests, an isolated worker environment.
 *
 * @internal
 */
export interface ShellOptions extends ShellConfig {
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
  /** Slot changes withheld from the old surface can be delivered if the candidate is refused. */
  readonly rollback: AppEvent[];
  /** Any invalid arrival before commitment requires refusal, even if that slot later disappears. */
  invalid: boolean;
}

/** Retry slowly while a project is missing or its directory watcher is unavailable. */
const WATCH_RETRY_MS = 5_000;

/**
 * Milliseconds a committed replacement permits its detached predecessor's
 * existing action executions to settle naturally. This one-second grace never
 * restarts for later reports or serial continuations; unresponsive user code
 * must not keep replacement or shutdown waiting indefinitely.
 */
const RUN_SETTLE_MS = 1_000;

/** Milliseconds between fresh samples while executions remain open; sampling never extends the grace deadline. */
const RUN_REPORT_MS = 10;

/**
 * Milliseconds a committed replacement waits for its detached predecessor to
 * let go of the kept-data files, finishing the saves it already started. An
 * unresponsive predecessor must not keep its successor's kept sources from
 * loading. A detached predecessor is stopped at its one-second run grace,
 * and its exit usually ends this wait sooner. The bound is reached when its
 * thread has not exited by then, as while it is blocked in a synchronous
 * call that stopping cannot cut short: the files are then handed over before
 * that thread exits, though it runs no more deck code once stopped. A
 * predecessor that had already failed at commitment is not asked and not
 * held to this bound: its files are handed over once its retirement has
 * joined its thread, or given up, which can take up to about ten seconds.
 */
const RELEASE_MS = 2_000;

/** An index is routable only after the SDK adapter confirms its generated layout. */
const PROFILE_REFUSAL = `The installed slot has no valid physical page index or matching profile layout; the deck needs a reinstall. ${PROFILE_RECOVERY}`;

/** A live shell can refuse a request before installation evidence arrives, but cannot acknowledge running. */
const NO_APPEARANCES = `No installed slots have appeared; the installed profile cannot be confirmed. Select the LiquiDeck profile. If it is missing or retained from an older install: ${PROFILE_RECOVERY}`;

/**
 * A refusal caused by the installed slots themselves: none have appeared, or
 * one lacks a valid index for this shell's profile. Only this kind of refusal
 * can be resolved by later slot evidence without another push.
 */
class ProfileEvidenceError extends Error {}


/** A worker with bounded lifecycle barriers; all exits reject outstanding barriers. */
class DeckWorker {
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
  /** Correlation advances per sample so an earlier idle reply cannot retire work queued since then. */
  private nextRunReport = 0;
  /** At most one fresh scalar sample is outstanding; no cached count authorizes retirement. */
  private runReport: { readonly id: number; readonly take: (count: number) => void } | undefined;
  /** Notify the shell only for an unexpected first failure, never for its own stop. */
  private readonly failed: (error: Error, source: DeckWorker) => void;

  constructor(path: string, options: ShellOptions, workerEnvironment: () => NodeJS.ProcessEnv, take: (message: FromWorker, source: DeckWorker) => void, failed: (error: Error, source: DeckWorker) => void) {
    this.failed = failed;
    this.log = options.log;
    const start: WorkerStart = { profileName: options.profileKey.name };
    this.worker = new Worker(path, { env: workerEnvironment(), workerData: start });
    this.mounted = this.wait("mounted", 10_000);
    this.worker.on("message", (message: FromWorker) => {
      if (message.type === "failed") this.fail(new Error(message.reason));
      else if (isWorkerAnswer(message.type)) this.barriers.get(message.type)?.resolve();
      else if (message.type === "openRuns") {
        const report = this.runReport;
        if (report === undefined) return;
        if (report.id === message.id) report.take(message.count);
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
    this.lifecycle.abort(error);
    for (const barrier of this.barriers.values()) barrier.reject(error);
    if (!this.stopping) this.failed(error, this);
  }

  /** A stopped or failed generation can never be restored or acknowledged as running. */
  get healthy(): boolean { return this.failure === undefined && !this.stopping; }

  /** Send only seam data, never an SDK object or a core marker. */
  send(message: ToWorker): void { this.worker.postMessage(message); }

  /** Hand this committed generation the deck's kept-data files: its kept sources load from them now. */
  hold(): void {
    if (!this.healthy) return;
    try { this.send({ type: "hold" }); }
    catch (error) { this.fail(error instanceof Error ? error : new Error(String(error))); }
  }

  /**
   * Take the kept-data files from this detached generation: its later writes
   * are refused, and this resolves once its saves already under way have
   * finished, or after a bounded wait. It never rejects; a predecessor that
   * cannot answer is logged, and its successor holds the files regardless.
   */
  async release(): Promise<void> {
    try {
      const released = this.wait("released", RELEASE_MS);
      this.send({ type: "release" });
      await released;
    } catch (error) { this.log(`The replaced deck did not confirm it let go of its kept data: ${error instanceof Error ? error.message : String(error)}`); }
  }

  /** Replaying is separate from mounting: a bad mount never touches the device. */
  async replay(appearances: readonly SlotAppearance[]): Promise<void> {
    const done = this.wait("replayed", 10_000);
    this.send({ type: "replay", appearances });
    await done;
  }

  /**
   * Give detached executions a fixed grace before stop. Every sample crosses
   * the same ordered port as old input, so queued presses and serial actions
   * cannot hide behind a cached zero. Missing or invalid reports consume the
   * remaining grace; failure and shutdown end the opportunity immediately.
   * The same grace covers letting go of the kept-data files: with `letGo`,
   * the generation is settled only once it has no open runs and `letGo` has
   * settled, so a save it had under way finishes before its stop. The grace
   * stays the bound: a generation whose loop is blocked, or whose save takes
   * longer than the grace, is still stopped when it ends, which cuts that
   * save short and can leave its temporary file for the next holder to
   * remove.
   *
   * @param shutdown - Ends the grace at once.
   * @param letGo - Resolves once the generation has let go of the kept-data
   * files; settled already when it holds none.
   */
  async settle(shutdown: AbortSignal, letGo: Promise<void> = Promise.resolve()): Promise<void> {
    if (this.failure !== undefined || this.stopping || shutdown.aborted) return;
    await new Promise<void>(resolve => {
      let finished = false;
      let idle = false;
      let releasedFiles = false;
      let poll: ReturnType<typeof setTimeout> | undefined;
      const end = (): void => {
        if (finished) return;
        finished = true;
        clearTimeout(deadline);
        clearTimeout(poll);
        this.runReport = undefined;
        this.lifecycle.signal.removeEventListener("abort", end);
        shutdown.removeEventListener("abort", end);
        resolve();
      };
      const deadline = setTimeout(end, RUN_SETTLE_MS);
      const sample = (): void => {
        const id = ++this.nextRunReport;
        this.runReport = { id, take: count => {
          this.runReport = undefined;
          if (!Number.isSafeInteger(count) || count < 0) {
            this.log("The deck worker returned an invalid open-run report; waiting for the retirement deadline.");
            return;
          }
          if (count === 0) {
            idle = true;
            if (releasedFiles) end();
          }
          else poll = setTimeout(sample, RUN_REPORT_MS);
        } };
        try { this.send({ type: "openRuns", id }); }
        catch (error) { this.fail(error instanceof Error ? error : new Error(String(error))); }
      };
      this.lifecycle.signal.addEventListener("abort", end, { once: true });
      shutdown.addEventListener("abort", end, { once: true });
      const letGoSettled = (): void => {
        releasedFiles = true;
        if (idle) end();
      };
      void letGo.then(letGoSettled, letGoSettled);
      if (this.lifecycle.signal.aborted || shutdown.aborted) end();
      else sample();
    });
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
          if (finished) this.log(`A detached replay output failed: ${String(error)}`);
          else end(error instanceof Error ? error : new Error(String(error)));
        },
      );
    });
  }

  /**
   * Stop immediately and join the memoized native result within each caller's
   * bound. A join timeout leaves that result pending; the lifecycle owner must
   * retain this worker for later joins, independently of thread exit.
   */
  async stop(): Promise<void> {
    this.stopping = true;
    this.lifecycle.abort(new Error("The deck worker stopped."));
    try {
      const stopped = this.wait("stopped", 250);
      this.send({ type: "stop" });
      await stopped;
    } catch { /* A crashed or unresponsive deck still must be terminated. */ }
    this.termination ??= this.worker.terminate();
    const termination = this.termination;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => { reject(new Error("The detached deck worker did not terminate within 10 seconds.")); }, 10_000);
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
  /** A changed cache must cross a fresh replay barrier, even when every new index is valid. */
  let appearanceVersion = 0;
  /** A committed generated layout remains known while hidden; an incompatible appearance revokes that evidence. */
  let profileConfirmed = false;
  /** Candidate output stays private until the cache replayed by that worker has been validated. */
  let preparing: Preparation | undefined;
  /** Retirement stays owned by the serialized lifecycle and by shutdown, including a failed termination attempt. */
  const retiring = new Set<DeckWorker>();
  /** An invalid post-commit slot is a fault of the accepted generation, never a rollback to its retired predecessor. */
  let profileFault: { readonly worker: DeckWorker; readonly id: string; readonly reason: string } | undefined;
  /** The accepted worker remains alive on profile refusal; restored evidence must earn a fresh replay acknowledgement. */
  let refusedProfile: DeckWorker | undefined;
  let active: DeckWorker | undefined;
  /**
   * The accepted deck and build a hand-over in progress has detached, until
   * the hand-over commits or rolls back. Its failure is neither the active
   * deck's nor a later request's: it is still reported and retired, whether
   * the candidate then replaces it or is refused. Commitment ends it before
   * the push is answered, so a failure of the predecessor while that answer
   * is written can never replace the failure of the deck that succeeded it.
   */
  let detached: { readonly worker: DeckWorker; readonly id: string } | undefined;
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
  /**
   * The latest outcome of handling a selection or request. A pointer outcome
   * may precede its matching request notification; retain it until that scan
   * can bind the exact request. A worker's later crash is never such an
   * outcome, so the answer is reused for a request only within the scan that
   * produced it: a request first seen by a later scan is handled afresh, and
   * is never told that a deck which has since crashed is running.
   */
  let answer: LiveStatus | undefined;
  let work = Promise.resolve();
  let watcher: ReturnType<typeof watch> | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;

  /** An SDK event belongs only to the attached surface; appearances also form the next build's replay. */
  const forward = (event: AppEvent): void => {
    if (stopped) return;
    const pending = preparing;
    if (pending?.worker !== undefined && pending.worker === active && (event.method === "slotAppeared" || event.method === "slotDisappeared")) pending.rollback.push(event);
    active?.send(event);
  };
  const listeners: AppListeners = {
    slotAppeared(appearance) {
      appearances.set(appearance.slot, appearance);
      if (!validIndex(appearance)) profileConfirmed = false;
      appearanceVersion += 1;
      const event: AppEvent = { type: "event", method: "slotAppeared", args: [appearance] };
      if (preparing !== undefined) {
        if (!validIndex(appearance)) preparing.invalid = true;
        if (preparing.worker !== active) preparing.worker?.send(event);
      } else if ((!validIndex(appearance) || refusedProfile === active) && active !== undefined && active === accepted && activeId !== undefined) {
        profileFault = { worker: active, id: activeId, reason: PROFILE_REFUSAL };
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
      appearances.delete(slot);
      appearanceVersion += 1;
      // The last incompatible context may disappear after compatible slots
      // already arrived. Both event orders must wake an unmounted selection.
      if (active === undefined && waitingFor === "slots") {
        observedCurrent = undefined;
        enqueue();
      }
      if (active !== undefined && active === accepted && activeId !== undefined && refusedProfile === active) {
        profileFault = { worker: active, id: activeId, reason: PROFILE_REFUSAL };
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
  function transmit(staged: StampedCommand, worker: DeckWorker): Promise<void> {
    const { command: output, appearance } = staged;
    const image = output.method === "setKeyImage" || output.method === "setSliceImage";
    return transmission.send(output, () => worker === active && worker.healthy && (!stopped || worker === restoring)
      && (!image || (appearance !== undefined && appearances.get(output.args[0]) === appearance && validIndex(appearance))));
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
  async function answerRequest(status: LiveStatus): Promise<void> {
    const request = await readJson<PushRequest>(join(options.folder, "request.json"));
    if (request?.id !== status.id || status.at < request.at) return;
    const response = await readJson<PushResponse>(join(options.folder, "response.json"));
    if (response?.id === request.id && response.requestAt === request.at && response.at >= request.at) return;
    await writeJson(join(options.folder, "response.json"), { ...status, requestAt: request.at } satisfies PushResponse);
  }

  /**
   * Status publication is the lifecycle authority; the request response only
   * reports it. A response that cannot be read or written is logged, so it can
   * neither undo a published outcome nor skip the bookkeeping that follows it.
   */
  async function publishResponse(status: LiveStatus): Promise<void> {
    try { await answerRequest(status); }
    catch (error) { options.log(`The deck is ${status.state}, but its push response could not be published: ${String(error)}`); }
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
      void transmit(output, worker).catch((error: unknown) => { options.log(`Failed to send queued ${output.command.method}: ${String(error)}`); });
    }
  }

  /** Own retirement before joining; failed joins retain the same worker/result for shutdown, and refused candidates get no settlement grace. */
  async function retire(worker: DeckWorker): Promise<void> {
    retiring.add(worker);
    try { await worker.stop(); retiring.delete(worker); }
    catch (error) { options.log(`Failed to retire a detached deck worker: ${String(error)}`); }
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

  /** Reports refusal through the SDK, log and status even if failed restoration has detached the predecessor worker. */
  async function announceRefusal(id: string, reason: string): Promise<LiveStatus> {
    options.log(reason);
    for (const appearance of appearances.values()) if (appearance.kind === "key") await app.alertSlot(appearance.slot);
    return refusalStatus(id, reason);
  }

  /** A refusal reached while examining the selection or a request is that request's outcome, and answers it. */
  async function refuse(id: string, reason: string): Promise<void> {
    const status = await announceRefusal(id, reason);
    answer = status;
    await publishResponse(status);
  }

  /**
   * Take ownership of a failed worker and report its failure on the scan
   * queue. Only two workers' failures are outcomes:
   *
   * - The accepted deck's failure detaches its surface and leaves the
   *   selection down until the next push.
   * - The failure of a predecessor detached by a hand-over in progress leaves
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
    if (source === detached?.worker) {
      retiring.add(source);
      failedGeneration = { source, id: detached.id, reason: error.message };
      enqueue();
      return;
    }
    if (source !== active || source !== accepted || activeId === undefined) return;
    retiring.add(source);
    failedGeneration = { source, id: activeId, reason: error.message };
    waitingFor = "push";
    active = undefined;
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
    active = undefined;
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
      throw new ProfileEvidenceError(NO_APPEARANCES);
    }
    if (preparing?.invalid === true || [...appearances.values()].some(appearance => !validIndex(appearance))) {
      throw new ProfileEvidenceError(PROFILE_REFUSAL);
    }
  }

  /** Metadata incompatibility is independent of whether installed slots have appeared; a refusal never makes that build current. */
  async function validateBuild(id: string): Promise<void> {
    const info = await readJson<BuildInfo>(join(options.folder, id, "build.json"));
    if (info === undefined) throw new Error("The deck build is missing build.json.");
    if (info.protocol !== PROTOCOL) throw new Error("This build uses another protocol; the deck needs a reinstall.");
    const difference = profileDifference(options.profileKey, info.profileKey);
    if (difference !== undefined) throw new Error(`${difference}; the deck needs a reinstall.`);
  }

  /**
   * Until acknowledgement commits, the previous worker remains recoverable with
   * its own state. After commit, only a predecessor detached by this activation
   * is retired; re-acknowledging the active worker never stops it.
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
    const stage: Preparation = { worker: undefined, commands: new Map(), rollback: [], invalid: false };
    /** A detached predecessor may cache progress whose dropped output must be reconstructed on restoration. */
    let predecessorDetached = false;
    /** Slot events during the attempt clear this; a deck left waiting for a push must not be reselected by them. */
    const observedBefore = observedCurrent;
    preparing = stage;
    let committed = false;
    const isCommitted = (): boolean => committed;
    /** This attempt replays the accepted worker in place rather than staging a candidate. */
    let reacknowledging = false;
    /** The detached predecessor letting go of the kept-data files, from commitment on. */
    let released: Promise<void> | undefined;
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
      // The old surface stops receiving inputs and outputs at replay, but its
      // worker is kept alive until commitment so refusal can restore its state.
      active = candidate;
      predecessorDetached = true;
      if (previous !== undefined && previousId !== undefined) detached = { worker: previous, id: previousId };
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
          detached = undefined;
          // From commitment, the predecessor's kept-data writes are refused.
          // A predecessor that already failed cannot answer; its files are
          // handed over once its retirement has joined its thread, so a
          // save it had issued cannot land after the successor's first read;
          // a join that gives up, after about ten seconds, hands them over
          // regardless.
          if (previous !== undefined) released = previous.healthy ? previous.release() : retire(previous);
          releasePreparedOutput(stage, mounting);
        });
      }
    } catch (error) {
      detached = undefined;
      // Publication is the irreversible boundary. Cleanup or later faults
      // must never restore a predecessor after that generation was accepted.
      if (isCommitted()) { options.log(`Accepted deck cleanup failed: ${String(error)}`); }
      else {
        let reason = error instanceof Error ? error.message : String(error);
        preparing = undefined;
        active = previous?.healthy === true ? previous : undefined;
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
            for (const event of stage.rollback) predecessor.send(event);
            if (predecessorDetached) {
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
            reason = `${reason} ${diagnostic}`;
            waitingFor = "push";
            if (active === predecessor) {
              active = undefined;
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
        if (answersRequest) await refuse(id, reason);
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
            profileFault = { worker: active, id: activeId, reason: PROFILE_REFUSAL };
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
    // this activation detached is retired, never one re-acknowledged in place.
    // Kept data has one holder, the committed generation. It is handed over
    // only once the predecessor's saves under way have finished, so the
    // successor loads the predecessor's last kept value. The predecessor's
    // grace runs meanwhile: letting go of files does not wait on its runs.
    const committedCandidate = isCommitted() ? candidate : undefined;
    const handOver = committedCandidate === undefined ? undefined : (async () => {
      await released;
      if (active === committedCandidate) committedCandidate.hold();
    })();
    if (isCommitted() && predecessorDetached && previous !== undefined) {
      retiring.add(previous);
      // The predecessor's grace also waits for it to let go of the files, so
      // a save it had under way finishes before it is stopped. The grace
      // stays the bound: a predecessor that is blocked, or whose save outlasts
      // the grace, is stopped at it, which can cut that save short and leave
      // its temporary file; the successor removes that file when it is handed
      // the folder, and loads the value kept before the save.
      await previous.settle(shutdown.signal, released);
      await retire(previous);
    }
    await handOver;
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
    await reportFailure();
    await reportProfileFault();
    const current = await readCurrent(options.folder);
    if (current === undefined) { await missing(); return; }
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
      const request = await readJson<PushRequest>(join(options.folder, "request.json"));
      if (request === undefined) {
        if (changed) await refuse(current, NO_APPEARANCES);
      } else if (`${request.id}:${request.at}` !== observedRequest) {
        const requested = buildId(request.id);
        // Status writes wake the watcher too. Only a fresh request, not the
        // shell's own answer, authorizes another refusal publication.
        if (answer?.id !== requested || answer.at < request.at) {
          let reason = NO_APPEARANCES;
          try {
            await validateBuild(requested);
            // A compatible push for the selection is pending only installed
            // slots now. A push for another build says nothing about what the
            // selection waits for.
            if (requested === current) waitingFor = "slots";
          } catch (error) {
            reason = error instanceof Error ? error.message : String(error);
            observedRequest = `${request.id}:${request.at}`;
          }
          await refuse(requested, reason);
        } else await publishResponse(answer);
      }
      return;
    }
    let selected: string | undefined;
    if (current !== observedCurrent) {
      selected = current;
      observedCurrent = current;
      await activate(current, { selected: true });
      await reportFailure();
    }
    if (isStopped()) return;
    const request = await readJson<PushRequest>(join(options.folder, "request.json"));
    if (request !== undefined && `${request.id}:${request.at}` !== observedRequest) {
      observedRequest = `${request.id}:${request.at}`;
      const requested = buildId(request.id);
      // Push selects current and then publishes its request. If that same
      // scan already answered freshly, retrying a failed candidate here would
      // paint it again after the CLI received its refusal and old-deck restore.
      // An unchanged/newer request still needs its own fresh acknowledgement.
      if (selected !== requested || answer?.id !== requested || answer.at < request.at) {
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
      shutdown.abort();
      if (retry !== undefined) clearTimeout(retry);
      retry = undefined;
      watcher?.close();
      await work;
      const old = active;
      // Transfer the last surface owner before detachment; only a successful
      // native join may remove a worker from this shutdown-owned set.
      if (old !== undefined) retiring.add(old);
      active = undefined;
      transmission.stop();
      const failures: unknown[] = [];
      for (const worker of retiring) {
        try { await worker.stop(); retiring.delete(worker); }
        catch (error) { options.log(`Failed to stop an owned deck worker: ${String(error)}`); failures.push(error); }
      }
      if (failures.length > 0) throw new AggregateError(failures, "Shell shutdown could not reclaim every owned worker.");
    },
  };
}
