/** Save rounds drain after failure or recovery logging throws. No action settlement is exercised. */
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";

const run = promisify(execFile);
/** Vitest global setup rebuilds this consumer entry before tests; Node checks strict rejections. */
const entry = new URL("../../dist/index.js", import.meta.url).href;

describe("throwing surface callbacks", () => {
  for (const recovery of [false, true]) {
    it(`settles saves when the ${recovery ? "recovery" : "failure"} log throws`, async () => {
      const script = `
        import { action, at, defineActions, defineDeck, defineKeptSource, key, mountDeck, page, STREAM_DECK_PLUS_XL } from ${JSON.stringify(entry)};
        const note = defineKeptSource({ name: "note", shape: { n: "integer" }, initial: { n: 0 } });
        const { write } = defineActions({ write: action(() => undefined) });
        let request;
        let saves = 0;
        let done = false;
        const lines = [];
        const world = { load: async () => undefined, fetch: async () => undefined, connect: async () => undefined,
          keep: async () => { if (++saves === 1) throw new Error("disk failed"); },
          perform: (given) => { request = given; return new Promise(() => {}); } };
        const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, key({ read: (v) => v.data(note), show: () => null }))])] });
        const live = mountDeck(deck, { at: new Date("2026-11-02T18:00Z"), world, log: (line) => {
          lines.push(line);
          if (${String(recovery)} ? line.endsWith("recovered") : line.includes("disk failed")) throw new Error("observer failed");
        } });
        await new Promise((r) => setTimeout(r, 0));
        live.perform(write());
        request.context.write(note, () => ({ n: 1 })).then(() => { done = true; });
        await new Promise((r) => setTimeout(r, 0));
        const first = done;
        done = false;
        request.context.write(note, () => ({ n: 2 })).then(() => { done = true; });
        await new Promise((r) => setTimeout(r, 0));
        console.log(JSON.stringify({ first, done, saves, lines, data: live.read(note).value }));
      `;
      const { stdout, stderr } = await run(process.execPath, ["--unhandled-rejections=strict", "--input-type=module", "-e", script], { env: process.env });
      expect(stderr).toBe("");
      expect(JSON.parse(stdout)).toEqual({ first: true, done: true, saves: 2, lines: recovery ? ["note: could not be kept: disk failed", "note: recovered", "note: keeping its data: observer failed"] : ["note: could not be kept: disk failed", "note: keeping its data: observer failed", "note: recovered"], data: { n: 2 } });
    });
  }
});
