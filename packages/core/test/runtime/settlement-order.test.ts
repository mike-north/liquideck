/** Settlement order at the public input, world and surface boundaries. */
import { expect, it } from "vitest";
import { STREAM_DECK_PLUS_XL, action, defineActions, defineDeck, defineFeed, mountDeck, page, reaction, type MountedDeck } from "../../src/index.js";
import { MONDAY, flush, recordingWorld } from "./helpers.js";

it("publishes a synchronous feed report inside input while its reaction waits for input to finish", async () => {
  const feed = defineFeed({ name: "updates", shape: { n: "integer" }, keep: 1, connect: () => new Promise(() => undefined) });
  const { emit, mark } = defineActions({ emit: action(() => undefined), mark: action<string>(() => undefined) });
  const recording = recordingWorld();
  const trace: string[] = [];
  const mounted: MountedDeck = mountDeck(defineDeck({
    device: STREAM_DECK_PLUS_XL, pages: [page("home", [])],
    reactions: [reaction({ read: view => view.data(feed).value?.at(-1)?.n, enter: n => mark(`reaction ${String(n)}`) })],
  }), {
    at: MONDAY,
    world: { ...recording.world, perform: request => {
      if (request.action === "emit") {
        trace.push("emit");
        recording.connected[0]?.port.emit({ n: 1 });
        trace.push("emit returned");
      } else {
        trace.push(String(request.payload));
      }
      return recording.world.perform(request);
    } },
    changed: () => { trace.push(`changed ${String(mounted.read(feed).value?.at(-1)?.n)}`); },
  });

  try {
    await flush();
    mounted.perform([emit(), mark("remaining input")]);
    expect(trace).toEqual(["emit", "changed 1", "emit returned", "remaining input", "reaction 1"]);

    trace.length = 0;
    recording.connected[0]?.port.emit({ n: 2 });
    expect(trace).toEqual(["reaction 2", "changed 2"]);
  } finally { mounted.stop(); }
});
