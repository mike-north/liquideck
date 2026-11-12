/** Due failures use ordinary whole-source rollback; newer writes remain intact and the failed moment is reported. */
import { describe, expect, it } from "vitest";
import { action, defineActions, defineKeptSource, key, mountDeck, type DueWork, type View } from "../../src/index.js";
import { flush, oneKey, recordingWorld } from "./helpers.js";

describe("failure and a later press leaving the due moment unchanged", () => {
  for (const boundary of ["kept data", "restart"] as const) {
    it(`keeps the ordinary source write and reports the failed due end (${boundary})`, async () => {
      const at = new Date("2026-11-02T18:00:00.000Z");
      const work = defineKeptSource({ name: "work", shape: { ended: "boolean", extra: "integer" }, initial: { ended: false, extra: 0 }, due: ({ ended }): DueWork | undefined => ended ? undefined : { at, perform: () => end() } });
      const { end, annotate } = defineActions({
        end: action(() => undefined, { expect: () => work.patch((data) => ({ ...data, ended: true })) }),
        annotate: action(() => undefined, { expect: () => work.patch((data) => ({ ...data, extra: 7 })) }),
      });
      const recording = recordingWorld();
      const deck = oneKey(key({ read: (view: View) => view.data(work), show: () => null }));
      const lines: string[] = [];
      const first = mountDeck(deck, { at, world: recording.world, log: (line) => lines.push(line) });
      await flush();
      first.perform(annotate());
      await flush();
      recording.runs[1]?.work();
      recording.runs[0]?.fail("end refused");
      await flush();
      expect(lines).toEqual(["end failed: end refused", "work: what was due at 2026-11-02T18:00:00.000Z was not performed: end failed: end refused"]);
      if (boundary === "kept data") expect(first.read(work).value).toEqual({ ended: true, extra: 7 });
      first.stop();
      const restarted = mountDeck(deck, { at, world: recording.world, log: (line) => lines.push(line) });
      await flush();
      expect(recording.runs.map(({ request }) => request.action)).toEqual(["end", "annotate"]);
      if (boundary === "restart") expect(restarted.read(work).value).toEqual({ ended: true, extra: 7 });
      expect(lines).toEqual(["end failed: end refused", "work: what was due at 2026-11-02T18:00:00.000Z was not performed: end failed: end refused"]);
      restarted.stop();
    });
  }
});
