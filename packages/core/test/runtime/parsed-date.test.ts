/**
 * Parsing before counting must reject a bad date even when no date is
 * returned to the shape. A failed refresh keeps the last count stale;
 * a corrected answer replaces it and clears stale.
 */
import { noSecrets } from "../../src/index.js";
import { describe, expect, it } from "vitest";

import { defineSource, key, liveWorld, mountDeck, parseDate, within, days, type View } from "../../src/index.js";
import { MONDAY, flush, label, later, oneKey } from "./helpers.js";

describe("a fetch that parses dates before counting", () => {
  it.each(["not a date", "task 12", 0, new Date(Number.NaN)])("keeps the previous count stale on a malformed date and recovers: %s", async (malformed) => {
    const cadenceMs = 1_000;
    let dates: readonly unknown[] = [MONDAY.toISOString(), null];
    const dueToday = defineSource({
      name: "dueToday",
      cadenceMs,
      shape: { count: "integer" },
      fetch: () => Promise.resolve({ count: dates.filter((raw) => within(parseDate(raw), days(MONDAY))).length }),
    });
    const control = key({
      read: (view: View) => view.data(dueToday),
      show: ({ value, stale }) => label(`${String(value?.count ?? "…")}${stale ? " (stale)" : ""}`),
    });
    const running = mountDeck(oneKey(control), {  at: MONDAY, world: liveWorld({ secrets: noSecrets }), log: () => undefined });
    try {
      await flush();
      expect(running.key(0, 0).texts).toEqual(["1"]);

      dates = [malformed];
      running.advanceTo(later(cadenceMs));
      await flush();
      expect(running.key(0, 0).texts).toEqual(["1 (stale)"]);

      dates = [MONDAY, MONDAY];
      running.advanceTo(later(cadenceMs * 2));
      await flush();
      expect(running.key(0, 0).texts).toEqual(["2"]);
    } finally {
      running.stop();
    }
  });
});
