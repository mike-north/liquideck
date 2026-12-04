/** Plain-data messages across the worker boundary. No deck marker or SDK object crosses it. */
import type { AppListeners, SlotAppearance, StreamDeckApp } from "@liquideck/stream-deck-app";
import type { Handover, KeptReceipt, ReactionHistory } from "@liquideck/core";
import type { ConsoleLevel } from "../deck-console.js";

/** Event delivery preserves the seam's method-specific arguments.
 *
 * @internal
 */
export type AppEvent = { [K in keyof AppListeners]: { readonly type: "event"; readonly method: K; readonly args: Parameters<AppListeners[K]> } }[keyof AppListeners];
/** Commands require a reply. A prospective worker's reply confirms staging
 * while activation owns actual SDK failures. Accepted image commands receive
 * SDK results; coalesced unsent samples keep their waiters until the replacement
 * picture's SDK result. Obsolete generation/target output completes without a send.
 *
 * @internal
 */
export type AppCommand = { [K in Exclude<keyof StreamDeckApp, "listen">]: { readonly type: "command"; readonly id: number; readonly method: K; readonly args: Parameters<StreamDeckApp[K]> } }[Exclude<keyof StreamDeckApp, "listen">];

/** Identify output bound to a slot appearance and charged to the shared image budget.
 *
 * @param output - A worker or shell output command.
 * @returns Whether the command paints a key or a touch-strip slice.
 *
 * @internal
 */
export function isImageCommand(output: AppCommand): output is Extract<AppCommand, { readonly method: "setKeyImage" | "setSliceImage" }> {
  return output.method === "setKeyImage" || output.method === "setSliceImage";
}

/** Standalone hand-over calls. Receipt delivery is part of granting file access;
 * the retirement report is sampled with the run count and again after release.
 */
type HandoverMethod = Exclude<keyof Handover, "receiveKeptReceipt" | "retirement">;

/** The ordered hand-over calls retain core's argument tuples. A read of
 * `openRuns` carries a query id instead of arguments, to correlate a fresh
 * sample of both the count and the drain behind previously forwarded input.
 *
 * @internal
 */
export type HandoverCall = {
  [K in HandoverMethod]: { readonly type: "handover"; readonly method: K }
    & (Handover[K] extends (...args: infer Args) => unknown ? { readonly args: Args } : { readonly id: number });
}[HandoverMethod];

/** Shell-to-worker messages, including the activation barrier and graceful stop.
 * `hold` hands the committed build the deck's kept-data files, and `release`
 * takes them from its retired predecessor, which answers `released` once its
 * issued saves have settled. Before release, fresh `openRuns` replies include
 * accepted queues and pending covering saves. The host bounds them by the
 * first `retire` request, then release stops core before revoking file access.
 * `released` carries source-bound saved revisions independently of the frozen
 * reaction frontier; `hold` forwards them before kept reads. `invalidateKeptReceipt`
 * discards earlier ordinary file evidence after all uncertain writers stop
 * and opens the protected slots for their first read. It changes no held
 * ordinary data and dispatches no repair save. `commit` starts the candidate's reactions
 * after the predecessor answers `retire`, independently of that later
 * kept-data hand-over. Retirement retires reactions without aborting explicit
 * work and returns their observations plus the per-source held/saved revision
 * report. The report is a retire-time sample, not a file hand-over receipt;
 * an outstanding save makes the revision behind a later load unproven.
 * A worker requests each reading time
 * from the host through its shared clock mailbox.
 *
 * @internal
 */
export type ToWorker = AppEvent | HandoverCall
  | { readonly type: "reply"; readonly id: number; readonly error?: string }
  | { readonly type: "replay"; readonly appearances: readonly SlotAppearance[] }
  | { readonly type: "hold"; readonly receipt: Parameters<Handover["receiveKeptReceipt"]>[0]; readonly inherited: boolean; readonly confirmed: boolean }
  | { readonly type: "release" | "stop" };
/** What the shell starts a deck worker with, as its `workerData`: the profile
 * name the shell checked against the build, which keys the folder the deck's
 * kept data lives in.
 *
 * @internal
 */
export interface WorkerStart {
  readonly profileName: string;
  /** Per-worker mailbox: the host supplies every observation time, including between timer ticks. */
  readonly clock: SharedArrayBuffer;
}

/** Whether a worker's `workerData` is a {@link WorkerStart}.
 *
 * @param value - The worker's `workerData`.
 * @returns Whether it carries a profile name and the host clock mailbox.
 *
 * @internal
 */
export function isWorkerStart(value: unknown): value is WorkerStart {
  return typeof value === "object" && value !== null && !Array.isArray(value) && "profileName" in value && typeof value.profileName === "string" && "clock" in value && value.clock instanceof SharedArrayBuffer && value.clock.byteLength === 16;
}

/**
 * Lifecycle answers with no payload: mounted, a replay drawn, and stopped. The shell's void barriers share this list;
 * retired readings and released storage receipts have payload-bearing replies.
 *
 * @internal
 */
export const WORKER_ANSWERS = ["mounted", "replayed", "stopped"] as const;

/**
 * One of the worker's lifecycle answers.
 *
 * @internal
 */
export type WorkerAnswer = (typeof WORKER_ANSWERS)[number];

/** Whether a worker message's type is one of its lifecycle answers.
 *
 * @param type - A message's `type`.
 * @returns Whether it is a {@link WorkerAnswer}.
 *
 * @internal
 */
export function isWorkerAnswer(type: string): type is WorkerAnswer {
  return WORKER_ANSWERS.some((answer) => answer === type);
}

/** Worker-to-shell lifecycle and log messages accompany the command/reply seam.
 * An open-run reply contains only the correlation id and the current scalar
 * count of unsettled action executions plus accepted-work and save-pending
 * flags, never action or runtime objects. A released receipt identifies the
 * saved JSON by digest and revision; it transfers no kept value.
 *
 * @internal
 */
export type FromWorker = AppCommand | { readonly type: WorkerAnswer } | { readonly type: "time" } | { readonly type: "retired"; readonly history: ReactionHistory } | { readonly type: "released"; readonly receipt: KeptReceipt | "unknown" } | { readonly type: "openRuns"; readonly id: number; readonly count: number; readonly pending: boolean; readonly saving: boolean } | { readonly type: "failed"; readonly reason: string } | { readonly type: "log"; readonly level: ConsoleLevel; readonly line: string };

/** Deliver by discriminant, preserving type-safe tuples without reflective invocation.
 *
 * @param listeners - The worker's hosted-surface listeners.
 * @param message - The seam event to deliver with its original arguments.
 *
 * @internal
 */
export function deliver(listeners: AppListeners, message: AppEvent): void {
  switch (message.method) {
    case "slotAppeared": listeners.slotAppeared(...message.args); break;
    case "slotDisappeared": listeners.slotDisappeared(...message.args); break;
    case "keyDown": listeners.keyDown(...message.args); break;
    case "keyUp": listeners.keyUp(...message.args); break;
    case "dialTurned": listeners.dialTurned(...message.args); break;
    case "dialDown": listeners.dialDown(...message.args); break;
    case "dialUp": listeners.dialUp(...message.args); break;
    case "touched": listeners.touched(...message.args); break;
    case "deviceConnected": listeners.deviceConnected(); break;
  }
}

/** Invoke only the four supported output commands, never arbitrary methods from deck code.
 *
 * @param app - The shell's real or emulated app.
 * @param message - A supported seam output command.
 * @returns The app's acknowledgement that the command was sent.
 *
 * @internal
 */
export function command(app: StreamDeckApp, message: AppCommand): Promise<void> {
  switch (message.method) {
    case "setKeyImage": return app.setKeyImage(...message.args);
    case "setSliceImage": return app.setSliceImage(...message.args);
    case "showDevicePage": return app.showDevicePage(...message.args);
    case "alertSlot": return app.alertSlot(...message.args);
  }
}
