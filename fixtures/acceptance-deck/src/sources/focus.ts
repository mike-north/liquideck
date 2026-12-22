/**
 * The focus timer, as data. Starting writes the end time to the timer's
 * record and turns Do Not Disturb on until then, so DND ends by itself
 * whatever happens to the deck; the source reads the record back. Nothing
 * about the timer is UI state but its length before it starts, which
 * losing on an unplug costs nothing.
 *
 * The actions are one exclusive group: a pause or reset aborts the start's
 * wait for the end, so the flash and the chime come only from a timer that
 * ran out.
 */
import { action, defineActions, defineSource, type DataOf } from "@liquideck/core";
import { focusClient } from "./clients.js";
import { flashDeskGreen } from "./govee.js";
import { playSound } from "./mac.js";

const record = { "endsAt?": "date", "pausedLeftMs?": "integer" } as const;

export type FocusRecord = DataOf<typeof record>;

export const focus = defineSource({ name: "focus", cadenceMs: 5_000, shape: record, fetch: () => focusClient.read() });

/** What the timer is doing at a moment. Done lasts 30 s after the end. */
export type FocusStatus = "stopped" | "running" | "paused" | "done";

export function focusStatus({ endsAt, pausedLeftMs }: FocusRecord, now: Date): FocusStatus {
  if (pausedLeftMs !== undefined) return "paused";
  if (endsAt === undefined) return "stopped";
  const since = now.getTime() - endsAt.getTime();
  return since < 0 ? "running" : since < 30_000 ? "done" : "stopped";
}

/** Time left: counting down while running, held while paused, the length set otherwise. */
export function leftMs(record: FocusRecord, minutes: number, now: Date): number {
  const status = focusStatus(record, now);
  if (status === "running" && record.endsAt !== undefined) return record.endsAt.getTime() - now.getTime();
  return status === "paused" && record.pausedLeftMs !== undefined ? record.pausedLeftMs : minutes * 60_000;
}

const expectRecord = (next: FocusRecord) => focus.patch(() => next);

export const { startFocus, pauseFocus, resetFocus } = defineActions(
  { exclusive: true },
  {
    /** Start, or resume, until `endsAt`; at the end, flash the desk bar and play Glass. */
    startFocus: action(
      async ({ endsAt }: { readonly endsAt: Date }, { now, after }) => {
        await focusClient.write({ endsAt, pausedLeftMs: undefined });
        await focusClient.dndUntil(endsAt);
        await after(endsAt.getTime() - now.getTime());
        return [flashDeskGreen(), playSound("Glass")];
      },
      { expect: ({ endsAt }) => expectRecord({ endsAt, pausedLeftMs: undefined }) },
    ),
    pauseFocus: action(
      async ({ leftMs: left }: { readonly leftMs: number }) => {
        await focusClient.write({ endsAt: undefined, pausedLeftMs: left });
        await focusClient.dndOff();
      },
      { expect: ({ leftMs: left }) => expectRecord({ endsAt: undefined, pausedLeftMs: left }) },
    ),
    resetFocus: action(
      async () => {
        await focusClient.write({ endsAt: undefined, pausedLeftMs: undefined });
        await focusClient.dndOff();
      },
      { expect: () => expectRecord({ endsAt: undefined, pausedLeftMs: undefined }) },
    ),
  },
);
