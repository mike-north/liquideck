/**
 * One kept timer shared by its key and dial. Its future end is an on-time
 * opportunity while the deck runs. A stopped deck or busy group can miss
 * the end action; the display still derives elapsed time from endsAt and
 * the clock, independently of whether that action was performed.
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { action, defineActions, defineKeptSource, type DataOf, type DueWork } from "@liquideck/core";

const run = promisify(execFile);

const record = { "endsAt?": "date", "pausedLeftMs?": "integer", "ended?": "boolean" } as const;

/** The timer's record: when a running timer ends, or how long a paused one has left, and whether the end was performed. Neither time is a stopped timer. */
export type FocusRecord = DataOf<typeof record>;

/** The timer's record, kept by the deck, with its end as due work. A stopped timer is where it starts. */
export const focus = defineKeptSource({
  name: "focus",
  shape: record,
  initial: { endsAt: undefined, pausedLeftMs: undefined, ended: undefined },
  due: ({ endsAt, ended }): DueWork | undefined =>
    endsAt === undefined || ended === true
      ? undefined
      : { at: endsAt, perform: () => endFocus() },
});

/** Display phase derived from time, not proof that the end action succeeded. Done lasts 30 s. */
export type FocusStatus = "stopped" | "running" | "paused" | "done";

/** Elapsed time remains truthful even when a stopped deck or busy group missed the end. */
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

/** The chime, in a group of its own, so the timer's end can chain it. */
export const { chime } = defineActions({
  chime: action(async () => {
    await run("afplay", ["/System/Library/Sounds/Glass.aiff"]);
  }),
});

export const { startFocus, pauseFocus, resetFocus, endFocus } = defineActions(
  { exclusive: true },
  {
    /** Start, or resume, until `endsAt`. The end is due work, so this run does not wait for it. */
    startFocus: action((_: { readonly endsAt: Date }) => undefined, {
      expect: ({ endsAt }) => expectRecord({ endsAt, pausedLeftMs: undefined, ended: undefined }),
    }),
    pauseFocus: action((_left: number) => undefined, {
      expect: (left) => expectRecord({ endsAt: undefined, pausedLeftMs: left, ended: undefined }),
    }),
    resetFocus: action(() => undefined, {
      expect: () => expectRecord({ endsAt: undefined, pausedLeftMs: undefined, ended: undefined }),
    }),
    /** The on-time end records completion and returns the chime; a missed opportunity never calls it. */
    endFocus: action(() => chime(), {
      expect: () => focus.patch((timer) => ({ ...timer, ended: true })),
    }),
  },
);
