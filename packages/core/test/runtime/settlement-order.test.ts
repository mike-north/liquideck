/** Settlement order at the public input, world and surface boundaries. */
import { expect, it } from "vitest";
import { STREAM_DECK_PLUS_XL, action, defineActions, defineDeck, defineFeed, defineKeptSource, mountDeck, page, reaction, state, type MountedDeck } from "../../src/index.js";
import { MONDAY, flush, later, onePage, recordingWorld } from "./helpers.js";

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

it("publishes both kept-load boundaries after waiting input starts and before the next microtask", async () => {
  const count = defineKeptSource({ name: "count", shape: { n: "integer" }, initial: { n: 0 } });
  const { increment } = defineActions({ increment: action(() => undefined, { expect: () => count.patch(({ n }) => ({ n: n + 1 })) }) });
  const loaded = Promise.withResolvers<unknown>();
  const save = Promise.withResolvers<undefined>();
  const recording = recordingWorld();
  const trace: string[] = [];
  const mounted: MountedDeck = mountDeck(onePage(), {
    at: MONDAY,
    world: { ...recording.world, load: () => loaded.promise, keep: () => save.promise, perform: request => {
      trace.push(request.action);
      return recording.world.perform(request);
    } },
    changed: () => { trace.push(`changed ${String(mounted.read(count).value?.n)}`); },
  });

  try {
    mounted.perform(increment());
    expect(trace).toEqual([]);
    loaded.resolve({ n: 3 });
    await Promise.resolve();
    expect(trace).toEqual(["increment", "changed 4", "changed 4"]);
    save.resolve(undefined);
    await Promise.resolve();
    expect(trace).toEqual(["increment", "changed 4", "changed 4", "changed 4"]);
  } finally { mounted.stop(); }
});

it("settles a run with its follow-on before publishing the operation's deferred wake", async () => {
  const count = defineKeptSource({ name: "count", shape: { n: "integer" }, initial: { n: 0 } });
  const { increment } = defineActions({ increment: action(() => undefined, { expect: () => count.patch(({ n }) => ({ n: n + 1 })) }) });
  const recording = recordingWorld();
  const trace: string[] = [];
  const progress = state({ initial: false, on: { finish: () => { trace.push("follow-on"); return true; } } });
  const mounted = mountDeck(onePage(), {
    at: MONDAY, world: recording.world,
    changed: () => { trace.push(`changed with ${String(mounted.handover.openRuns)} open runs`); },
  });

  try {
    mounted.read(count);
    await flush();
    mounted.perform(increment().whenWorked(progress.finish()));
    await flush();
    trace.length = 0;
    recording.runs[0]?.work();
    queueMicrotask(() => { trace.push("host microtask"); });
    await flush();
    expect(trace).toEqual(["follow-on", "changed with 0 open runs", "host microtask", "changed with 0 open runs"]);
  } finally { mounted.stop(); }
});

it("admits due work from a feed report during a reaction before resuming the reaction sweep", async () => {
  const trace: string[] = [];
  const deadline = later(1_000);
  const { emit, ring, respond } = defineActions({ emit: action(() => undefined), ring: action(() => undefined), respond: action(() => undefined) });
  const timer = defineKeptSource({ name: "timer", shape: { at: "date" }, initial: { at: deadline }, due: ({ at }) => ({
    at, perform: now => { trace.push(`due at ${now.toISOString()}`); return ring(); },
  }) });
  const feed = defineFeed({ name: "updates", shape: { n: "integer" }, keep: 1, connect: () => new Promise(() => undefined) });
  const recording = recordingWorld();
  const mounted = mountDeck(defineDeck({
    device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], dueSources: [timer],
    reactions: [
      reaction({ read: view => view.now >= deadline ? "ready" : undefined, enter: emit() }),
      reaction({ read: view => view.data(feed).value?.at(-1)?.n, enter: respond() }),
    ],
  }), {
    at: MONDAY, log: line => { trace.push(line); }, changed: () => { trace.push("changed"); },
    world: { ...recording.world, perform: request => {
      trace.push(request.action);
      if (request.action === "emit") {
        recording.connected[0]?.port.emit({ n: 1 });
        trace.push("emit returned");
      }
      return recording.world.perform(request);
    } },
  });

  try {
    await flush();
    trace.length = 0;
    mounted.advanceTo(deadline);
    expect(trace).toEqual(["emit", `due at ${deadline.toISOString()}`, "ring", "changed", "emit returned", "respond"]);
  } finally { mounted.stop(); }
});

it("admits a ready due write at its queued wake, before save confirmation", async () => {
  const deadline = later(1_000);
  const { ring } = defineActions({ ring: action(() => undefined) });
  const timer = defineKeptSource({ name: "timer", shape: { at: "date" }, initial: { at: deadline }, due: ({ at }) => ({ at, perform: () => ring() }) });
  const count = defineKeptSource({ name: "count", shape: { n: "integer" }, initial: { n: 0 } });
  const save = Promise.withResolvers<undefined>();
  const recording = recordingWorld();
  const trace: string[] = [];
  const mounted: MountedDeck = mountDeck(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], dueSources: [timer] }), {
    at: MONDAY, log: () => undefined, world: { ...recording.world, keep: () => save.promise },
    changed: () => { trace.push(`changed ${String(mounted.read(count).value?.n)}`); },
  });

  try {
    mounted.read(count);
    await flush();
    mounted.advanceTo(deadline);
    const context = recording.runs[0]?.request.context;
    if (context === undefined) throw new Error("due action did not start");
    trace.length = 0;
    const written = context.write(count, ({ n }) => { trace.push("apply write"); return { n: n + 1 }; });
    expect(trace).toEqual([]);
    await Promise.resolve();
    expect(trace).toEqual(["apply write", "changed 1", "changed 1"]);
    save.resolve(undefined);
    await written;
    expect(trace).toEqual(["apply write", "changed 1", "changed 1", "changed 1"]);
  } finally { save.resolve(undefined); mounted.stop(); }
});
