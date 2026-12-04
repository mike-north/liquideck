/**
 * One build's entire runtime. Commitment starts the candidate's reactions;
 * retirement ends its predecessor's automatic reaction authority.
 * Already-requested runs, their results and whenWorked follow-ons retain the opportunity
 * to settle before stop aborts unfinished work and termination reclaims it.
 * The deck's kept sources live in files under the home folder this worker's
 * environment names, keyed by the profile name the shell starts it with; the
 * shell's `hold` and `release` decide which build may use them. A missing,
 * empty or relative `HOME` leaves them unavailable rather than guessing a folder.
 * This entry is bundled with the deck and the one shared core, never the SDK.
 */
import { parentPort, workerData } from "node:worker_threads";
import { inspect } from "node:util";
import { liveWorld } from "@liquideck/core";
import { userSecrets } from "@liquideck/secrets";
import { hostDeck, type AppListeners, type HostedDeck, type StreamDeckApp } from "@liquideck/stream-deck-app";
import { routeConsole } from "../deck-console.js";
import { loadDeckModule } from "../deck-module.js";
import { keptFiles, keptFolder, type KeptFiles } from "./kept-files.js";
import { deliver, isWorkerStart, type AppCommand, type FromWorker, type HandoverCall, type ToWorker } from "./protocol.js";
import { replayTimer } from "./replay-timer.js";
import { userHome } from "./user-home.js";

if (parentPort === null) throw new Error("The deck runtime must run in a worker.");
const port = parentPort;
const send = (message: FromWorker): void => { port.postMessage(message); };
/** This build's kept-data files, made at mount. */
let kept: KeptFiles | undefined;
let listeners: AppListeners | undefined;
let hosted: HostedDeck | undefined;
/** Late writer confirmation may precede module loading; retain its evidence boundary through mount. */
const receiptEvidence = { invalidated: false };
let nextId = 0;
/** Replays that schedule drawing wait for the actual draw, even when its image budget defers that frame. */
const frameWaiters = new Set<() => void>();
/** Replay needs a draw only when delivering its appearances schedules one; an existing future poll is unrelated. */
let scheduleVersion = 0;
/** Replies are promises so the surface logs a rejected SDK command exactly as it does in process. */
const pending = new Map<number, { resolve: () => void; reject: (error: Error) => void; promise: Promise<void> }>();

/** Send one supported seam command and await the shell's result. */
function request(message: Omit<AppCommand, "id">): Promise<void> {
  const id = ++nextId;
  const promise = new Promise<void>((resolve, reject) => { pending.set(id, { resolve, reject, promise: Promise.resolve() }); });
  const entry = pending.get(id);
  if (entry !== undefined) entry.promise = promise;
  port.postMessage({ ...message, id });
  return promise;
}

const app: StreamDeckApp = {
  listen(next) { listeners = next; },
  setKeyImage: (slot, image) => request({ type: "command", method: "setKeyImage", args: [slot, image] }),
  setSliceImage: (slot, image) => request({ type: "command", method: "setSliceImage", args: [slot, image] }),
  showDevicePage: (device, page) => request({ type: "command", method: "showDevicePage", args: [device, page] }),
  alertSlot: (slot) => request({ type: "command", method: "alertSlot", args: [slot] }),
};

routeConsole(console, (level, data) => { send({ type: "log", level, line: data.map((value) => typeof value === "string" ? value : inspect(value)).join(" ") }); });

/** Apply hand-over on the input port, with file evidence and reply timing owned by this worker.
 * Read wire arguments by position so the host's values survive changes to array iteration in the deck.
 */
function handOver(message: HandoverCall): void {
  switch (message.method) {
    case "openRuns": {
      // Port ordering puts this sample after every input already forwarded to
      // this generation. Each action continuation starts its serial successor
      // before another message can observe the count.
      if (hosted === undefined) send({ type: "failed", reason: "The deck has not mounted to report its open runs." });
      else {
        const report = hosted.handover.retirement;
        send({ type: "openRuns", id: message.id, count: hosted.handover.openRuns, pending: report.pending, saving: report.saving });
      }
      return;
    }
    case "commit":
      hosted?.handover.commit(message.args.length === 0 ? undefined : message.args[0]);
      return;
    case "commitWithoutHistory":
      hosted?.handover.commitWithoutHistory(message.args[0]);
      return;
    case "retire":
      if (hosted === undefined) send({ type: "failed", reason: "The deck has not mounted to report its history." });
      else send({ type: "retired", history: hosted.handover.retire() });
      return;
    case "invalidateKeptReceipt":
      receiptEvidence.invalidated = true;
      hosted?.handover.invalidateKeptReceipt();
      kept?.confirmProtectedAccess();
      return;
    default:
      return message satisfies never;
  }
}

port.on("message", (message: ToWorker) => {
  if (message.type === "reply") {
    const reply = pending.get(message.id);
    pending.delete(message.id);
    if (message.error === undefined) reply?.resolve();
    else reply?.reject(new Error(message.error));
  } else if (message.type === "event" && listeners !== undefined) deliver(listeners, message);
  else if (message.type === "handover") handOver(message);
  else if (message.type === "hold") {
    if (message.inherited) hosted?.handover.receiveKeptReceipt(message.receipt);
    kept?.hold(message.confirmed);
  }
  else if (message.type === "release") {
    // The ordered host drain has ended. Stop fences further body writes and
    // core-queued saves before the store waits for issued operations to settle.
    hosted?.stop();
    void (kept?.release() ?? Promise.resolve()).then(() => { send({ type: "released", receipt: hosted?.handover.retirement.receipt ?? "unknown" }); });
  }
  else if (message.type === "stop") {
    hosted?.stop();
    // A reply can arrive after stop; keep its surface failure handler alive
    // until outstanding commands settle or the shell ends its bounded wait.
    void Promise.allSettled([...pending.values()].map(entry => entry.promise)).then(() => { send({ type: "stopped" }); });
  }
  else if (message.type === "replay" && listeners !== undefined) {
    const beforeReplay = scheduleVersion;
    for (const appearance of message.appearances) listeners.slotAppeared(appearance);
    // When appearances schedule drawing, one actual draw closes the finite
    // replay batch. Cancelling a timer cannot satisfy it: later appearances
    // may reschedule the same pending frame.
    // Future animation remains ordinary output, rather than extending replay.
    const replayed = (): void => {
      void Promise.all([...pending.values()].map((entry) => entry.promise)).then(
        () => { send({ type: "replayed" }); },
        (error: unknown) => { send({ type: "failed", reason: String(error) }); },
      );
    };
    // No-draw replay still owns current SDK commands, but not future polling
    // or animation maintenance that happened to be scheduled beforehand.
    if (scheduleVersion !== beforeReplay) frameWaiters.add(replayed);
    else replayed();
  }
});

try {
  // The profile name the shell checked against this build keys its kept-data
  // folder, under the home folder this worker's environment names. With no
  // absolute HOME there is no folder: the deck still mounts, and its kept
  // sources read as unavailable, logging why.
  if (!isWorkerStart(workerData)) throw new Error("The deck worker needs its profile name and host clock.");
  const { profileName } = workerData;
  const clock = new BigInt64Array(workerData.clock);
  /**
   * Synchronous reads date async reports at observation, rather than at the
   * last draw. Only the shell writes the timestamp; no worker wall clock is
   * compared with another build's. The sequence prevents a lost wakeup when
   * the shell answers before this worker begins waiting.
   */
  const now = (): number => {
    const before = Atomics.load(clock, 0);
    send({ type: "time" });
    if (Atomics.wait(clock, 0, before, 10_000) === "timed-out") throw new Error("The host did not answer a clock reading.");
    return Number(Atomics.load(clock, 1));
  };
  let folder: string | Error;
  let home: string | undefined;
  try { home = userHome(process.env); folder = keptFolder(home, profileName); }
  catch (error) { folder = error instanceof Error ? error : new Error(String(error)); }
  const files = keptFiles(folder, home === undefined ? undefined : { home, profileName });
  kept = files;
  const deck = await loadDeckModule(new URL("./deck.js", import.meta.url));
  const secrets = userSecrets;
  hosted = hostDeck(app, deck, {
    committed: false,
    now,
    timer: replayTimer(frameWaiters, () => { scheduleVersion += 1; }),
    world: liveWorld({ secrets, kept: files.storage }), log: (line, cause) => { send({ type: "log", level: cause === undefined ? "warn" : "error", line: cause === undefined ? line : `${line}: ${inspect(cause)}` }); } });
  if (receiptEvidence.invalidated) hosted.handover.invalidateKeptReceipt();
  send({ type: "mounted" });
} catch (error) { send({ type: "failed", reason: error instanceof Error ? error.message : String(error) }); }
