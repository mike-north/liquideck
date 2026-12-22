/**
 * Actual SDK transmission belongs to the installed relay, across worker
 * generations. Worker frame timing cannot pace output that the shell buffered
 * while awaiting an SDK acknowledgement. This queue therefore charges capacity
 * when an image is really sent, coalesces unsent pictures, and checks each
 * command's current generation/slot authority immediately before sending.
 * SDK settlement is separately owned: a slow promise consumes no additional
 * capacity and cannot prevent later transmissions or queue shutdown.
 */
import { IMAGES_PER_SECOND } from "@liquideck/core";
import { nativeTimer, type StreamDeckApp, type Timer } from "@liquideck/stream-deck-app";

import { command, isImageCommand, type AppCommand } from "./protocol.js";

/**
 * Minimum time between SDK image sends, derived from core's device budget.
 * The shell bundle retains this scalar while deck runtime identity stays in
 * the worker.
 */
const IMAGE_INTERVAL_MS = 1_000 / IMAGES_PER_SECOND;

/** Every accepted queued picture owns its completion, including waiters transferred by coalescing. */
interface Waiter {
  /** A sent acknowledgement or an obsolete unsent picture releases the owner. */
  readonly resolve: () => void;
  /** A real SDK rejection belongs to every still-current owner of that picture. */
  readonly reject: (error: unknown) => void;
}

/** One target's latest unsent picture retains its queue position to avoid starvation under animation. */
interface Pending {
  /** The latest picture, not every intermediate animation sample. */
  output: AppCommand;
  /** Authority is rechecked after any generation, page or slot change during the wait. */
  current: () => boolean;
  /** A replay must not complete merely because a newer queued picture superseded its sample. */
  readonly waiters: Waiter[];
}

/**
 * One image budget for all worker output through an installed shell.
 *
 * @internal
 */
export class Transmission {
  /** Only this fixed seam receives actual SDK calls; workers never receive its objects. */
  private readonly app: StreamDeckApp;
  /** One elapsed clock and its capacity wake-ups span every worker generation. */
  private readonly timer: Timer;
  /** Each target keeps at most one pending image; already-issued SDK promises are not queued work. */
  private readonly queued = new Map<string, Pending>();
  /** Earliest next image invocation on the monotonic transmission clock. */
  private nextAt: number;
  /** At most one capacity wakeup belongs to this queue. */
  private cancel: (() => void) | undefined;
  /** Closing releases queued owners without pretending to cancel an issued SDK operation. */
  private stopped = false;

  /**
   * Construct the relay's private transmission clock and output seam.
   *
   * @param app - The SDK seam that receives actual calls.
   * @param timer - Elapsed time and capacity wake-ups; left out, native performance time and timeouts.
   *
   * @internal
   */
  constructor(
    app: StreamDeckApp,
    timer: Timer = nativeTimer,
  ) {
    this.app = app;
    this.timer = timer;
    this.nextAt = timer.elapsed();
  }

  /**
   * Submit output under a still-current authority check. Navigation and alerts
   * do not consume image capacity or wait behind pictures they may invalidate.
   * Coalesced image owners await the replacement's actual SDK result.
   *
   * @param output - A supported plain-data worker or shell command.
   * @param current - Whether its generation and target still authorize transmission.
   * @returns The SDK result, or completion without a send when the output becomes obsolete.
   *
   * @internal
   */
  send(output: AppCommand, current: () => boolean): Promise<void> {
    if (this.stopped || !current()) return Promise.resolve();
    if (!isImageCommand(output)) {
      return Promise.resolve().then(() => {
        return this.stopped || !current() ? undefined : command(this.app, output);
      });
    }
    return new Promise((resolve, reject) => {
      const key = `${output.method}:${output.args[0]}`;
      const previous = this.queued.get(key);
      if (previous?.current() === true) {
        previous.output = output;
        previous.current = current;
        previous.waiters.push({ resolve, reject });
      } else {
        for (const waiter of previous?.waiters ?? []) waiter.resolve();
        this.queued.set(key, { output, current, waiters: [{ resolve, reject }] });
      }
      if (this.cancel === undefined) this.pump();
    });
  }

  /** Send only eligible pictures, charging real invocation time rather than worker generation or SDK completion. */
  private pump(): void {
    this.cancel = undefined;
    if (this.stopped) return;
    for (const [key, pending] of this.queued) {
      if (!pending.current()) {
        this.queued.delete(key);
        for (const waiter of pending.waiters) waiter.resolve();
        continue;
      }
      // Native timers truncate fractional delays. Rounding upward preserves
      // capacity even for a sustained stream of single-image updates.
      const wait = Math.ceil(this.nextAt - this.timer.elapsed());
      if (wait > 0) {
        this.cancel = this.timer.schedule(() => { this.pump(); }, wait);
        return;
      }
      this.queued.delete(key);
      this.nextAt = this.timer.elapsed() + IMAGE_INTERVAL_MS;
      try {
        void command(this.app, pending.output).then(
          () => { for (const waiter of pending.waiters) waiter.resolve(); },
          (error: unknown) => { for (const waiter of pending.waiters) waiter.reject(error); },
        );
      } catch (error) {
        for (const waiter of pending.waiters) waiter.reject(error);
      }
    }
  }

  /**
   * Cancel the queue's timer and discard unsent output. Issued SDK results
   * retain their own handlers and can settle after this queue closes.
   *
   * @internal
   */
  stop(): void {
    this.stopped = true;
    this.cancel?.(); this.cancel = undefined;
    for (const pending of this.queued.values()) for (const waiter of pending.waiters) waiter.resolve();
    this.queued.clear();
  }
}
