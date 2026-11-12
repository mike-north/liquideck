/**
 * Surface callback failures belong to the surface. They cannot change the
 * attribution or settlement of work already handed to the world. A child
 * process uses Node's strict rejection policy so a missing rejection
 * handler is a test failure without contaminating the test runner itself.
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";

const run = promisify(execFile);
/** The built core of this checkout, so the child observes the runtime its consumers execute. */
const entry = new URL("../../dist/index.js", import.meta.url).href;

describe("a throwing changed callback", () => {
  for (const stage of ["gate", "settle"] as const) {
    it(`does not misreport due work or leave an unhandled rejection at ${stage}`, async () => {
      const script = `
        import { action, at, defineActions, defineDeck, defineKeptSource, key, mountDeck, page, STREAM_DECK_PLUS_XL } from ${JSON.stringify(entry)};
        const moment = new Date("2026-11-02T18:00:00.000Z");
        const work = defineKeptSource({ name: "work", shape: { ended: "boolean" }, initial: { ended: false }, due: ({ ended }) => ended ? undefined : { at: moment, perform: () => end() } });
        const { end } = defineActions({ end: action(() => undefined, { expect: () => work.patch(() => ({ ended: true })) }) });
        const pending = Promise.withResolvers();
        let reached = false;
        let armed = ${JSON.stringify(stage)} === "gate";
        let threw = false;
        const lines = [];
        const world = {
          load: async () => undefined, keep: async () => undefined,
          fetch: async () => undefined, connect: async () => undefined,
          perform: () => { reached = true; return pending.promise; },
        };
        const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, key({ read: (view) => view.data(work), show: () => null }))])] });
        const live = mountDeck(deck, { at: moment, world, log: (line) => lines.push(line), changed: () => {
          if (reached && armed && !threw) { threw = true; throw new Error("surface failed"); }
        } });
        await new Promise((resolve) => setTimeout(resolve, 0));
        armed = true;
        pending.resolve(undefined);
        await new Promise((resolve) => setTimeout(resolve, 0));
        console.log(JSON.stringify({ reached, threw, lines, open: live.openRuns, data: live.read(work).value }));
      `;
      const { stdout, stderr } = await run(process.execPath, ["--unhandled-rejections=strict", "--input-type=module", "-e", script], { env: process.env });
      expect(stderr).toBe("");
      expect(JSON.parse(stdout)).toEqual({ reached: true, threw: true, lines: [], open: 0, data: { ended: true } });
    });
  }
});
