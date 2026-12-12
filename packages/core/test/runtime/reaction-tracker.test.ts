/** Public settlement behavior when reaction callbacks synchronously perform other input. */
import { expect, it } from "vitest";
import { STREAM_DECK_PLUS_XL, action, defineActions, defineDeck, defineFeed, defineKeptSource, mountDeck, page, reaction, state, type MountedDeck, type Reaction, type View } from "../../src/index.js";
import { snapshotOf } from "../../src/reaction-history.js";
import { MONDAY, later, recordingWorld } from "./helpers.js";

/** Promise delivery without a wall-clock sleep. */
async function deliver(): Promise<void> { for (let turn = 0; turn < 30; turn += 1) await Promise.resolve(); }

/** A deck-wide state that an input or a reaction can update. */
const mode = state({ initial: 0, on: { set: (_: number, message: { readonly payload: number }) => message.payload } });
const { mark } = defineActions({ mark: action<number>(() => undefined) });

/** Keep the listed reaction order independent of controls or drawing. */
function deckWith(...reactions: readonly Reaction[]): ReturnType<typeof defineDeck> {
  return defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions });
}

it("settles nested input after a throwing hand-over effect without entering it twice", () => {
  const read = (view: View): number => view.state(mode);
  const old = mountDeck(deckWith(reaction({ name: "mode", read, enter: [] })), { at: MONDAY, world: recordingWorld().world });
  const world = recordingWorld();
  const trace: string[] = [];
  const candidate: MountedDeck = mountDeck(deckWith(reaction({
    name: "mode", read, enter: item => {
      trace.push(`enter ${String(item)}`);
      candidate.perform(mode.set(2));
      trace.push("nested input returned");
      throw new TypeError("entry failed");
    },
  })), { at: later(1_000), world: world.world, committed: false, log: line => { trace.push(line); } });

  try {
    candidate.perform(mode.set(1));
    candidate.handover.commit(old.handover.retire());
    expect(trace).toEqual([
      "the reaction mode: on push: UI state or page may have restarted",
      "enter 1",
      "nested input returned",
      "the reaction mode: entry failed",
      "the reaction mode: entered again within one event; not performed",
    ]);
    const history = candidate.handover.retire();
    expect(snapshotOf(history).readings.map(point => point.item)).toEqual([2]);
    candidate.perform(mode.set(3));
    expect(candidate.handover.retire()).toBe(history);
  } finally { old.stop(); candidate.stop(); }
});

it("settles a change made by a throwing read in listing order before returning to the caller", () => {
  const world = recordingWorld();
  const trace: string[] = [];
  const deck: MountedDeck = mountDeck(deckWith(
    reaction({ name: "first", read: view => {
      const item = view.state(mode);
      trace.push(`first ${String(item)}`);
      if (item === 1) {
        deck.perform(mode.set(2));
        trace.push("nested input returned");
        throw new Error("read failed");
      }
      return item;
    }, enter: [] }),
    reaction({ name: "second", read: view => {
      const item = view.state(mode);
      trace.push(`second ${String(item)}`);
      return item;
    }, enter: item => mark(item) }),
  ), { at: MONDAY, world: world.world, log: line => { trace.push(line); } });

  try {
    trace.length = 0;
    deck.perform(mode.set(1));
    expect(trace).toEqual(["first 1", "nested input returned", "the reaction first: read failed", "second 2", "first 2"]);
    expect(world.runs.map(({ request }) => request.payload)).toEqual([2]);
  } finally { deck.stop(); }
});

it("keeps a re-entrant retirement's token separate from the outer one, which captures later feed data", async () => {
  const { end, press } = defineActions({ exclusive: true }, { end: action(() => undefined), press: action(() => undefined) });
  const clock = defineKeptSource({ name: "clock", shape: { "at?": "date", note: "integer" }, initial: { at: later(1_000), note: 0 },
    due: data => data.at === undefined ? undefined : { at: data.at, perform: () => end() } });
  const cpu = defineFeed({ name: "cpu", shape: { n: "integer" }, keep: 3, connect: () => new Promise(() => undefined) });
  const world = recordingWorld();
  let nested: unknown;
  const mounted: MountedDeck = mountDeck(defineDeck({ device: STREAM_DECK_PLUS_XL, dueSources: [clock], pages: [page("home", [])],
    reactions: [reaction({ name: "cpu", read: view => view.data(cpu).value?.length ?? 0, enter: [] })] }), {
    at: MONDAY, world: world.world, log: line => {
      if (!line.includes("detached before it began") || nested !== undefined) return;
      nested = mounted.handover.retire();
      world.connected[0]?.port.emit({ n: 1 });
    },
  });
  try {
    await deliver();
    mounted.perform(press());
    mounted.advanceTo(later(1_000));
    const outer = mounted.handover.retire();
    expect(nested).toBeDefined();
    expect(outer).not.toBe(nested);
    expect(snapshotOf(outer).reports).not.toEqual(snapshotOf(nested as typeof outer).reports);
  } finally { mounted.stop(); }
});

it("calls the deck's clock with one receiver for reaction observations and source reports", () => {
  const cpu = defineFeed({ name: "cpu", shape: { n: "integer" }, keep: 3, connect: () => new Promise(() => undefined) });
  const world = recordingWorld();
  const receivers = new Set<unknown>();
  const now = function (this: unknown): number { receivers.add(this); return MONDAY.getTime(); };
  const mounted = mountDeck(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])],
    reactions: [reaction({ name: "cpu", read: view => view.data(cpu).value?.length ?? 0, enter: [] })] }), { at: MONDAY, world: world.world, now });
  try {
    world.connected[0]?.port.emit({ n: 1 });
    expect(receivers.size).toBe(1);
  } finally { mounted.stop(); }
});
