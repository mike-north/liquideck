/**
 * The focus timer, as data the deck keeps. A running timer is something in
 * the world that must later end, and no app holds it, so it is a kept
 * source: a press keeps the end time through its expected change, and a
 * replug, a restart, a push or a reinstall finds the timer where it was. The key and the dial that show it read the
 * same data, so they cannot disagree.
 *
 * The end is work the timer has due, not a wait in the start's run: the end
 * must happen even if the plugin stops first. The deck performs `endFocus`
 * when the end time comes, or as soon as it starts again when the end
 * passed while it was stopped. A pause or a reset changes the data, so
 * nothing is due and nothing has to be aborted. The three presses stay one
 * exclusive group, so they apply in order.
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { action, defineActions, defineKeptSource, type DataOf, type DueWork } from "@liquideck/core";

const run = promisify(execFile);

const record = { "endsAt?": "date", "pausedLeftMs?": "integer", "ended?": "boolean" } as const;

/** The timer's record: when a running timer ends, or how long a paused one has left, and whether the end was performed. Neither time is a stopped timer. */
export type FocusRecord = DataOf<typeof record>;

/** More than this after the end, the end still counts, but plays nothing: a chime long after the end is wrong. */
export const LATE_MS = 60_000;

/** The timer's record, kept by the deck, with its end as due work. A stopped timer is where it starts. */
export const focus = defineKeptSource({
  name: "focus",
  shape: record,
  initial: { endsAt: undefined, pausedLeftMs: undefined, ended: undefined },
  due: ({ endsAt, ended }): DueWork | undefined =>
    endsAt === undefined || ended === true
      ? undefined
      : { at: endsAt, perform: (now) => endFocus({ late: now.getTime() - endsAt.getTime() > LATE_MS }) },
});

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
    /** The end, which the deck performs because `focus` has it due: it sets `ended`, so it is due no more, and chimes unless it is more than LATE_MS past the end. */
    endFocus: action(({ late }: { readonly late: boolean }) => (late ? undefined : chime()), {
      expect: () => focus.patch((timer) => ({ ...timer, ended: true })),
    }),
  },
);
