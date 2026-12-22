/**
 * The focus timer, as data. When a running timer ends is something only the
 * deck knows: no app holds it. So it is a kept source, which the deck keeps
 * across a replug, a plugin restart, a push and a reinstall. A press writes
 * the end time through the action's expected change, the key and the dial
 * that show it read the same data, so they cannot disagree, and a restart
 * finds the timer where it was.
 *
 * Starting records the end and finishes. The source owes the ending,
 * independently of that run. Its due plan chooses optional feedback only
 * near the end; a timer loaded late is consumed without an old chime.
 * Start, pause, reset and end share exclusivity so an admitted change
 * supersedes another. The consumed marker is written at end admission:
 * optional feedback can be lost across detach, not replayed as required undo.
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { action, defineActions, defineKeptSource, type DataOf, type DueWork } from "@liquideck/core";

const run = promisify(execFile);

const record = { "endsAt?": "date", "pausedLeftMs?": "integer", "ended?": "boolean" } as const;

/** The timer's record: when a running timer ends, or how long a paused one has left. Neither is a stopped timer. */
export type FocusRecord = DataOf<typeof record>;

/** The timer's record, kept by the deck. A stopped timer is where it starts. */
export const focus = defineKeptSource({
  name: "focus", shape: record, initial: { endsAt: undefined, pausedLeftMs: undefined, ended: undefined },
  due: ({ endsAt, ended }): DueWork | undefined => endsAt === undefined || ended === true ? undefined : {
    at: endsAt,
    // The end is still meaningful late; the optional sound is not.
    perform: now => endFocus().whenWorked(now.getTime() - endsAt.getTime() <= 1000 ? chime() : undefined),
  },
});

/**
 * Alternative ending for a focus mode that owes required, idempotent undo.
 * Use this as the end action's body without a consuming expected change.
 * A saved marker suppresses another ending after restart; failed undo or an
 * unsaved marker leaves the loaded record free to repeat the undo.
 */
export async function endFocusAfterUndo(
  turnOff: (signal: AbortSignal) => Promise<void>,
  {
    write,
    signal,
  }: {
    readonly signal: AbortSignal;
    readonly write: (
      source: typeof focus,
      change: (data: FocusRecord) => FocusRecord,
    ) => Promise<void>;
  },
): Promise<void> {
  if (signal.aborted) return;
  await turnOff(signal);
  if (signal.aborted) return;
  await write(focus, (timer) => ({ ...timer, ended: true }));
}

/** What the timer is doing at a moment. Done lasts 30 s after the end. */
export type FocusStatus = "stopped" | "running" | "paused" | "done";

export function focusStatus({ endsAt, pausedLeftMs }: FocusRecord, now: Date): FocusStatus {
  if (pausedLeftMs !== undefined) return "paused";
  if (endsAt === undefined) return "stopped";
  const since = now.getTime() - endsAt.getTime();
  return since < 0 ? "running" : since < 30_000 ? "done" : "stopped";
}

/** Time left: counting down while running, held while paused, otherwise the length the user set. */
export function leftMs(timer: FocusRecord, minutes: number, now: Date): number {
  const status = focusStatus(timer, now);
  if (status === "running" && timer.endsAt !== undefined) return timer.endsAt.getTime() - now.getTime();
  return status === "paused" && timer.pausedLeftMs !== undefined ? timer.pausedLeftMs : minutes * 60_000;
}

const expectRecord = (next: FocusRecord) => focus.patch(() => next);

/** The chime, in a group of its own, so the timer's group can chain it. */
export const { chime } = defineActions({
  chime: action(async () => {
    await run("afplay", ["/System/Library/Sounds/Glass.aiff"]);
  }),
});

export const { startFocus, pauseFocus, resetFocus, endFocus } = defineActions(
  { exclusive: true },
  {
    /** Record a start and finish; the kept obligation, rather than this run, owns its end. */
    startFocus: action((_timer: { readonly endsAt: Date }) => undefined, {
      expect: ({ endsAt }) => expectRecord({ endsAt, pausedLeftMs: undefined, ended: undefined }),
    }),
    /** Consume optional feedback at dispatch while retaining the end for the elapsed display. */
    endFocus: action(() => undefined, {
      expect: () => focus.patch(timer => ({ ...timer, ended: true })),
    }),
    pauseFocus: action((_left: number) => undefined, {
      expect: (left) => expectRecord({ endsAt: undefined, pausedLeftMs: left, ended: undefined }),
    }),
    resetFocus: action(() => undefined, {
      expect: () => expectRecord({ endsAt: undefined, pausedLeftMs: undefined, ended: undefined }),
    }),
  },
);
