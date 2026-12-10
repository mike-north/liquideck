/**
 * The live world's side of kept sources: where it keeps them and in what
 * form. Expectations come from `docs/research/kept-sources.md` §3 (the file
 * holds the data and only the data, dates as ISO strings, an undefined
 * optional field omitted), §6 (data that no longer fits is set aside at the
 * first write) and §9 (`LiveWorldOptions.kept`, `KeptStore`).
 */
import { noSecrets } from "../../src/index.js";
import { describe, expect, it } from "vitest";

import { action, defineActions, defineKeptSource, defineSource, liveWorld, mountDeck, type KeptStore } from "../../src/index.js";
import { MONDAY, flush, onePage } from "./helpers.js";

it("passes the store's current retry authority through without reading data", () => {
  let allowed = true;
  let reads = 0;
  const world = liveWorld({ secrets: noSecrets, kept: {
    canRetryRead: () => allowed,
    read: () => { reads += 1; return Promise.resolve(undefined); },
    write: () => Promise.resolve(),
  } });
  expect(world.canRetryLoad?.()).toBe(true);
  allowed = false;
  expect(world.canRetryLoad?.()).toBe(false);
  expect(reads).toBe(0);
  expect(liveWorld({ secrets: noSecrets }).canRetryLoad?.()).toBe(true);
});

const focus = defineKeptSource({
  name: "focus",
  shape: { "endsAt?": "date", "pausedLeftMs?": "integer" },
  initial: { endsAt: undefined, pausedLeftMs: undefined },
});

const { start } = defineActions({ start: action<Date>(() => undefined, { expect: (endsAt) => focus.patch(() => ({ endsAt, pausedLeftMs: undefined })) }) });

/** A store that holds text in memory, records each write, and can be told to fail. */
function storage(initial: Readonly<Record<string, string>> = {}) {
  const texts = new Map(Object.entries(initial));
  const writes: [string, string][] = [];
  const failing: { read: string | undefined } = { read: undefined };
  const kept: KeptStore = {
    read: (name) => (failing.read === undefined ? Promise.resolve(texts.get(name)) : Promise.reject(new Error(failing.read))),
    write: (name, text) => {
      writes.push([name, text]);
      texts.set(name, text);
      return Promise.resolve();
    },
  };
  return { kept, texts, writes, failing };
}

/** Mount an empty deck on a world, start a kept source and let the run of `effects` reach it. */
async function mounted(world: ReturnType<typeof liveWorld>, lines: string[] = []) {
  const running = mountDeck(onePage(), {  at: MONDAY, world, log: (line) => lines.push(line) });
  running.read(focus);
  await flush();
  return running;
}

describe("a live world with a KeptStore", () => {
  it("keeps the data and only the data, as JSON, with dates as ISO strings and an undefined field omitted", async () => {
    const kept = storage();
    const running = await mounted(liveWorld({ secrets: noSecrets, kept: kept.kept }));
    running.perform(start(new Date("2026-11-02T11:05:00.000Z")));
    await flush();
    expect(kept.writes).toEqual([["focus", '{"endsAt":"2026-11-02T11:05:00.000Z"}']]);
  });

  it("reads what was kept from the text under the kept source's name", async () => {
    const kept = storage({ focus: '{"pausedLeftMs":42000}' });
    const running = await mounted(liveWorld({ secrets: noSecrets, kept: kept.kept }));
    expect(running.read(focus).value).toEqual({ pausedLeftMs: 42_000 });
  });

  it("sets aside text that does not fit the shape at the first write, not at load", async () => {
    const kept = storage({ focus: '{"endsAt":"soon"}' });
    const lines: string[] = [];
    const running = await mounted(liveWorld({ secrets: noSecrets, kept: kept.kept }), lines);
    expect(running.read(focus).value).toEqual({ endsAt: undefined, pausedLeftMs: undefined });
    expect(kept.writes).toEqual([]);
    expect(lines).toEqual(['focus: what was kept does not fit its shape ($.endsAt: expected a date, got "soon"); starting from its initial value']);
    running.perform(start(new Date("2026-11-02T11:05:00.000Z")));
    await flush();
    expect(kept.writes).toEqual([
      ["focus.set-aside", '{"endsAt":"soon"}'],
      ["focus", '{"endsAt":"2026-11-02T11:05:00.000Z"}'],
    ]);
    running.perform(start(new Date("2026-11-02T11:30:00.000Z")));
    await flush();
    expect(kept.writes.filter(([name]) => name === "focus.set-aside")).toHaveLength(1);
  });

  it("starts from initial for an impossible kept day and sets the original text aside before saving", async () => {
    const original = '{ "endsAt": "2026-02-30T12:00:00Z" }\n';
    const kept = storage({ focus: original });
    const lines: string[] = [];
    const running = await mounted(liveWorld({ secrets: noSecrets, kept: kept.kept }), lines);
    expect(kept.writes).toEqual([]);
    const loaded = running.read(focus).value;

    running.perform(start(new Date("2026-11-02T11:05:00.000Z")));
    await flush();

    expect({ loaded, lines, writes: kept.writes }).toEqual({
      loaded: { endsAt: undefined, pausedLeftMs: undefined },
      lines: ['focus: what was kept does not fit its shape ($.endsAt: expected a date, got "2026-02-30T12:00:00Z"); starting from its initial value'],
      writes: [
        ["focus.set-aside", original],
        ["focus", '{"endsAt":"2026-11-02T11:05:00.000Z"}'],
      ],
    });
  });

  it("never sets aside text that fits the shape, leaving an earlier set-aside as it was", async () => {
    const kept = storage({ focus: '{"pausedLeftMs":42000}', "focus.set-aside": '{"running":true}' });
    const running = await mounted(liveWorld({ secrets: noSecrets, kept: kept.kept }));
    running.perform(start(new Date("2026-11-02T11:05:00.000Z")));
    await flush();
    expect(kept.writes).toEqual([["focus", '{"endsAt":"2026-11-02T11:05:00.000Z"}']]);
    expect(kept.texts.get("focus.set-aside")).toBe('{"running":true}');
  });

  it("starts from initial when the text is not JSON, says so, and sets the text aside", async () => {
    const kept = storage({ focus: "{endsAt:" });
    const lines: string[] = [];
    const running = await mounted(liveWorld({ secrets: noSecrets, kept: kept.kept }), lines);
    expect(running.read(focus).value).toEqual({ endsAt: undefined, pausedLeftMs: undefined });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^focus: what was kept does not fit its shape \(.*\); starting from its initial value$/);
    running.perform(start(new Date("2026-11-02T11:05:00.000Z")));
    await flush();
    expect(kept.writes[0]).toEqual(["focus.set-aside", "{endsAt:"]);
  });

  it("reports storage that cannot be read as a failed read", async () => {
    const kept = storage();
    kept.failing.read = "permission denied";
    const lines: string[] = [];
    const running = await mounted(liveWorld({ secrets: noSecrets, kept: kept.kept }), lines);
    expect(running.read(focus)).toMatchObject({ value: undefined, stale: true });
    expect(lines).toEqual(["focus: could not be read: permission denied"]);
  });

  it("gives a polled source's fetch the deck's read of a kept source", async () => {
    const kept = storage({ focus: '{"pausedLeftMs":1000}' });
    const left = defineSource({ name: "left", shape: { ms: "integer" }, fetch: async ({ read }) => ({ ms: (await read(focus)).pausedLeftMs ?? 0 }) });
    const running = mountDeck(onePage(), {  at: MONDAY, world: liveWorld({ secrets: noSecrets, kept: kept.kept }) });
    running.read(left);
    await flush();
    await flush();
    expect(running.read(left).value).toEqual({ ms: 1000 });
  });
});

describe("a live world with no KeptStore", () => {
  it("keeps kept data in memory for the world's life, which a preview wants", async () => {
    const world = liveWorld({ secrets: noSecrets });
    const first = await mounted(world);
    first.perform(start(new Date("2026-11-02T11:05:00.000Z")));
    await flush();
    first.stop();
    const second = await mounted(world);
    expect(second.read(focus).value).toEqual({ endsAt: new Date("2026-11-02T11:05:00.000Z") });
  });

  it("starts each new world from initial", async () => {
    const running = await mounted(liveWorld({ secrets: noSecrets }));
    expect(running.read(focus).value).toEqual({ endsAt: undefined, pausedLeftMs: undefined });
  });
});
