/** The required undo body acknowledges only successful, non-aborted undo. */
import { describe, expect, it, vi } from "vitest";
import { endFocusAfterUndo, focus } from "../src/sources/focus.js";

describe.each(Array.from({ length: 20 }, (_, index) => index + 1))(
  "required focus undo repetition %i",
  () => {
    it.each(["success", "undo failure", "write refusal"] as const)(
      "marks required undo only after external success (%s)",
      async (outcome) => {
        const undone = Promise.withResolvers<undefined>();
        const write = vi
          .fn<Parameters<typeof endFocusAfterUndo>[1]["write"]>()
          .mockResolvedValue(undefined);
        if (outcome === "write refusal")
          write.mockRejectedValue(new Error("write refused"));
        const finishing = endFocusAfterUndo(() => undone.promise, {
          write,
          signal: new AbortController().signal,
        });
        const observed = finishing.catch((error: unknown) => error);
        expect(write).not.toHaveBeenCalled();
        if (outcome === "undo failure") undone.reject(new Error("undo failed"));
        else undone.resolve(undefined);
        const result = await observed;
        if (outcome === "undo failure") {
          expect(write).not.toHaveBeenCalled();
          expect(result).toEqual(new Error("undo failed"));
        } else {
          expect(write).toHaveBeenCalledOnce();
          const call = write.mock.calls[0];
          if (call === undefined) throw new Error("Missing acknowledgement");
          expect(call[0]).toBe(focus);
          const endsAt = new Date("2026-11-02T11:05");
          expect(
            call[1]({ endsAt, pausedLeftMs: undefined, ended: undefined }),
          ).toEqual({ endsAt, pausedLeftMs: undefined, ended: true });
          expect(result).toEqual(
            outcome === "write refusal"
              ? new Error("write refused")
              : undefined,
          );
        }
      },
    );

    it("does not undo or acknowledge after the run is superseded", async () => {
      const controller = new AbortController();
      controller.abort();
      const turnOff = vi.fn(async (_signal: AbortSignal) => undefined);
      const write = vi.fn<Parameters<typeof endFocusAfterUndo>[1]["write"]>();
      await endFocusAfterUndo(turnOff, { write, signal: controller.signal });
      expect(turnOff).not.toHaveBeenCalled();
      expect(write).not.toHaveBeenCalled();
    });

    it("passes cancellation to the undo and does not acknowledge an aborted run", async () => {
      const controller = new AbortController();
      const pending = Promise.withResolvers<void>();
      const turnOff = vi.fn((_signal: AbortSignal) => pending.promise);
      const write = vi.fn<Parameters<typeof endFocusAfterUndo>[1]["write"]>();
      const result = endFocusAfterUndo(turnOff, {
        write,
        signal: controller.signal,
      });
      expect(turnOff).toHaveBeenCalledWith(controller.signal);
      controller.abort();
      pending.resolve();
      await result;
      expect(write).not.toHaveBeenCalled();
    });
  },
);
