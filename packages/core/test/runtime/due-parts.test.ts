/**
 * Reports distinguish work that never started from an omitted continuation
 * of work already performed. Earlier successful changes retain ordinary
 * action ownership; a failed or refused part drops remaining work visibly.
 */
import { describe, expect, it } from "vitest";
import { action, at as placeAt, defineActions, defineDeck, defineKeptSource, key, mountDeck, page, showPage, STREAM_DECK_PLUS_XL, type DueWork, type KeptSource, type World } from "../../src/index.js";
import { flush, oneKey, recordingWorld } from "./helpers.js";

const BEFORE = new Date("2026-11-02T18:29Z");
const MOMENT = new Date("2026-11-02T18:30Z");
const AFTER = new Date("2026-11-02T18:31Z");
const whole = `work: what was due at ${MOMENT.toISOString()} was not performed: `;
const part = `work: what was due at ${MOMENT.toISOString()}: `;
const reading = (...sources: readonly KeptSource<unknown>[]) => key({ read: (v) => sources.map((source) => v.data(source)), show: () => null });

/** A data-only end identifies whether an earlier part's expected change stays. */
function record() {
  return defineKeptSource({ name: "note", shape: { n: "integer" }, initial: { n: 0 } });
}

describe("busy and partial work reports", () => {
  it("skips a partly busy initial set whole, including its free action and page change", async () => {
    const work = defineKeptSource({ name: "work", shape: { n: "integer" }, initial: { n: 0 }, due: (): DueWork => ({ at: MOMENT, perform: () => [free(), busy(), showPage("other")] }) });
    const { free } = defineActions({ free: action(() => undefined) });
    const { press, busy } = defineActions({ exclusive: true }, { press: action(() => undefined), busy: action(() => undefined) });
    const recording = recordingWorld();
    const lines: string[] = [];
    const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [placeAt(0, 0, reading(work))]), page("other", [])] });
    const live = mountDeck(deck, { at: BEFORE, world: recording.world, log: (line) => lines.push(line) });
    await flush();
    live.perform(press());
    live.advanceTo(MOMENT);
    await flush();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["press"]);
    expect(live.page).toBe("home");
    expect(lines).toEqual([whole + "its exclusive group was busy"]);
    recording.runs[0]?.work();
    live.advanceTo(AFTER);
    await flush();
    expect(recording.runs).toHaveLength(1);
    live.stop();
  });

  it("allows an open run in a non-exclusive group", async () => {
    const work = defineKeptSource({ name: "work", shape: { n: "integer" }, initial: { n: 0 }, due: (): DueWork => ({ at: MOMENT, perform: () => end() }) });
    const { press, end } = defineActions({ press: action(() => undefined), end: action(() => undefined) });
    const recording = recordingWorld();
    const lines: string[] = [];
    const live = mountDeck(oneKey(reading(work)), { at: BEFORE, world: recording.world, log: (line) => lines.push(line) });
    await flush();
    live.perform(press());
    live.advanceTo(MOMENT);
    await flush();
    expect(recording.runs.map(({ request }) => [request.action, request.context.signal.aborted])).toEqual([["press", false], ["end", false]]);
    expect(lines).toEqual([]);
    live.stop();
  });

  for (const outcome of ["busy", "refused"] as const) {
    for (const path of ["follow-on", "result"] as const) {
      it(`names a ${outcome} ${path} and preserves the earlier part's change`, async () => {
        const note = record();
        const work = defineKeptSource({ name: "work", shape: { n: "integer" }, initial: { n: 0 }, due: (): DueWork => ({ at: MOMENT, perform: () => path === "follow-on" ? end().whenWorked(follow()) : end() }) });
        const { end } = defineActions({ end: action(() => undefined, { expect: () => note.patch(() => ({ n: 1 })) }) });
        const { press, follow } = defineActions({ exclusive: true }, { press: action(() => undefined), follow: action(() => undefined, { expect: () => { if (outcome === "refused") throw new Error("cannot describe follow"); return []; } }) });
        const recording = recordingWorld();
        const lines: string[] = [];
        const live = mountDeck(oneKey(reading(work, note)), { at: BEFORE, world: recording.world, log: (line) => lines.push(line) });
        await flush();
        if (outcome === "busy") live.perform(press());
        live.advanceTo(MOMENT);
        await flush();
        const endRun = recording.runs.find(({ request }) => request.action === "end");
        endRun?.work(path === "result" ? follow() : undefined);
        await flush();
        expect(recording.runs.map(({ request }) => request.action)).toEqual(outcome === "busy" ? ["press", "end"] : ["end"]);
        expect(live.read(note).value).toEqual({ n: 1 });
        expect(recording.stored.get("note")).toEqual({ n: 1 });
        expect(lines).toEqual([part + `follow was not performed: ${outcome === "busy" ? "its exclusive group was busy" : "cannot describe follow"}; the earlier part's change stays`]);
        live.advanceTo(AFTER);
        await flush();
        expect(recording.runs).toHaveLength(outcome === "busy" ? 2 : 1);
        live.stop();
      });
    }
  }
});

describe("due refusal and remaining work", () => {
  it("reports perform throwing and never retries the moment", async () => {
    const work = defineKeptSource({ name: "work", shape: { n: "integer" }, initial: { n: 0 }, due: (): DueWork => ({ at: MOMENT, perform: () => { throw new Error("cannot describe work"); } }) });
    const recording = recordingWorld();
    const lines: string[] = [];
    const live = mountDeck(oneKey(reading(work)), { at: BEFORE, world: recording.world, log: (line) => lines.push(line) });
    await flush();
    live.advanceTo(MOMENT);
    live.advanceTo(AFTER);
    await flush();
    expect(lines).toEqual([whole + "cannot describe work"]);
    expect(recording.runs).toEqual([]);
    live.stop();
  });

  it("reports unreadable action data without a duplicate action line", async () => {
    const note = record();
    const work = defineKeptSource({ name: "work", shape: { n: "integer" }, initial: { n: 0 }, due: (): DueWork => ({ at: MOMENT, perform: () => end() }) });
    const { end } = defineActions({ end: action(() => undefined, { expect: () => note.patch(() => ({ n: 1 })) }) });
    const recording = recordingWorld();
    const world: World = { ...recording.world, load: (source) => source === note ? Promise.reject(new Error("disk gone")) : recording.world.load(source) };
    const lines: string[] = [];
    const live = mountDeck(oneKey(reading(work)), { at: BEFORE, world, log: (line) => lines.push(line) });
    await flush();
    live.advanceTo(MOMENT);
    await flush();
    expect(lines).toEqual(["note: could not be read: disk gone", whole + "note could not be read: disk gone"]);
    expect(recording.runs).toEqual([]);
    live.stop();
  });

  it("reports a refused change and the dropped sibling separately", async () => {
    const note = record();
    const work = defineKeptSource({ name: "work", shape: { n: "integer" }, initial: { n: 0 }, due: (): DueWork => ({ at: MOMENT, perform: () => [bad(), sibling()] }) });
    const { bad, sibling } = defineActions({
      bad: action(() => undefined, { expect: () => {
        // @ts-expect-error A bundled untyped deck can return data outside the source's shape.
        return note.patch(() => ({ n: "bad" }));
      } }),
      sibling: action(() => undefined),
    });
    const recording = recordingWorld();
    const lines: string[] = [];
    const live = mountDeck(oneKey(reading(work, note)), { at: BEFORE, world: recording.world, log: (line) => lines.push(line) });
    await flush();
    live.advanceTo(MOMENT);
    await flush();
    expect(recording.runs).toEqual([]);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain(whole + "note: a write outside its shape was refused");
    expect(lines[1]).toBe(part + "sibling was not performed: remaining work was dropped after an earlier part was not performed");
    live.stop();
  });

  it("reports a failed sibling's dropped continuation", async () => {
    const work = defineKeptSource({ name: "work", shape: { n: "integer" }, initial: { n: 0 }, due: (): DueWork => ({ at: MOMENT, perform: () => [one(), two().whenWorked(follow())] }) });
    let described = 0;
    const { one, two, follow } = defineActions({ one: action(() => undefined), two: action(() => undefined), follow: action(() => undefined, { expect: () => { described += 1; throw new Error("a dropped continuation must not be described"); } }) });
    const recording = recordingWorld();
    const lines: string[] = [];
    const live = mountDeck(oneKey(reading(work)), { at: BEFORE, world: recording.world, log: (line) => lines.push(line) });
    await flush();
    live.advanceTo(MOMENT);
    await flush();
    recording.runs[0]?.fail("cannot finish");
    await flush();
    recording.runs[1]?.work();
    await flush();
    expect(recording.runs.map(({ request }) => request.action)).toEqual(["one", "two"]);
    expect(described).toBe(0);
    expect(lines).toEqual(["one failed: cannot finish", whole + "one failed: cannot finish", part + "follow was not performed: remaining work was dropped after an earlier part was not performed"]);
    live.stop();
  });
});

describe("untyped due descriptions", () => {
  for (const [description, why] of [[null, "it gave null, not due work or undefined"], [{ at: "soon", perform: () => undefined }, "its moment is not a Date"], [{ at: MOMENT, perform: 1 }, "its perform is not a function"]] as const) {
    it(`rejects ${why}`, async () => {
      // Deliberately bypass static shape checking at the untyped bundle boundary.
      const work = defineKeptSource({ name: "work", shape: { n: "integer" }, initial: { n: 0 }, due: () => description as unknown as DueWork });
      const recording = recordingWorld();
      const lines: string[] = [];
      const live = mountDeck(oneKey(reading(work)), { at: BEFORE, world: recording.world, log: (line) => lines.push(line) });
      await flush();
      live.advanceTo(MOMENT);
      expect(lines).toEqual([`work: what is due could not be worked out: ${why}`]);
      expect(recording.runs).toEqual([]);
      live.stop();
    });
  }

  it("preserves the returned description as perform's receiver", async () => {
    const { end } = defineActions({ end: action<number>(() => undefined) });
    const description = { at: MOMENT, value: 7, perform() { return end(this.value); } };
    const work = defineKeptSource({ name: "work", shape: { n: "integer" }, initial: { n: 0 }, due: () => description });
    const recording = recordingWorld();
    const live = mountDeck(oneKey(reading(work)), { at: BEFORE, world: recording.world });
    await flush();
    live.advanceTo(MOMENT);
    await flush();
    expect(recording.runs.map(({ request }) => [request.action, request.payload])).toEqual([["end", 7]]);
    live.stop();
  });
});
