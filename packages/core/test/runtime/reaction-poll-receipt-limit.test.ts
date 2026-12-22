/** A poll's receipt time can outlive the data sampled during a push. */
import { expect, it } from "vitest";
import { STREAM_DECK_PLUS_XL, action, defineActions, defineDeck, defineSource, mountDeck, page, reaction, type View, type World } from "../../src/index.js";
import { MONDAY, recordingWorld } from "./helpers.js";

/** Settle the runtime's promise continuations without advancing either clock. */
async function settle(): Promise<void> {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
}

it.each([false, true])("limit: a poll received after the old entry can repeat it (clock: %s)", async clock => {
  for (const late of [false, true]) {
    let now = MONDAY.getTime();
    let sampled = false;
    const source = defineSource({ name: "switch", shape: { on: "boolean" }, cadenceMs: 30_000, fetch: () => Promise.resolve({ on: false }) });
    const { mark } = defineActions({ mark: action<string>(() => undefined) });
    // The clock variant makes the reading depend on host time as well as the switch.
    const read = (view: View) => (!clock || view.now.getTime() >= 0) && view.data(source).value?.on ? "on" : undefined;
    const definition = (who: string) => defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "switch", read, enter: item => mark(`${who}:${item}`) })] });
    const aw = recordingWorld();
    const old = mountDeck(definition("old"), {  at: MONDAY, world: aw.world, now: () => now });
    aw.answer(source, { on: false }); await settle();
    now += 25_000;
    const bw = recordingWorld();
    const pending: { value: boolean; resolve: (value: { on: boolean }) => void }[] = [];
    const world: World = { ...bw.world, fetch: () => new Promise(resolve => { pending.push({ value: sampled, resolve }); }) };
    const logs: string[] = [];
    const candidate = mountDeck(definition("new"), {  at: new Date(now), committed: false, world, now: () => now, log: line => { logs.push(line); } });
    expect(pending.map(poll => poll.value)).toEqual([false]);
    if (!late) { pending[0]?.resolve({ on: pending[0].value }); await settle(); }
    now = MONDAY.getTime() + 30_000; sampled = true;
    old.advanceTo(new Date(now)); aw.answer(source, { on: true }); await settle();
    expect(aw.runs.map(run => run.request.payload)).toEqual(["old:on"]);
    candidate.handover.commit(old.handover.retire()); await settle();
    if (late) { now = MONDAY.getTime() + 32_000; pending[0]?.resolve({ on: pending[0].value }); await settle(); }
    now = MONDAY.getTime() + 55_000;
    candidate.advanceTo(new Date(now));
    expect(pending.map(poll => poll.value)).toEqual([false, true]);
    pending[1]?.resolve({ on: pending[1].value }); await settle();
    expect([...aw.runs, ...bw.runs].map(run => run.request.payload)).toEqual(late ? ["old:on", "new:on"] : ["old:on"]);
    expect(logs).toEqual(["the reaction switch: waiting on push: switch has not caught up"]);
    old.stop(); candidate.stop();
  }
});
