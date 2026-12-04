/** A protected effect starts only after durable preparation, and its slot reports each visible transition to the surface. */
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

import { action, at, defineActions, defineDeck, defineKeptSource, defineUndo, key, liveWorld, mountDeck, noSecrets, page, STREAM_DECK_PLUS_XL, type KeptStore, type MountedDeck, type SecretStore, type Source, type World } from "../../src/index.js";
import { flush, label, later, MONDAY, oneKey, tap } from "./helpers.js";

/** Each durable write can fail, become visible without a reply, or acknowledge publication. */
function fixture(secret?: { readonly name: string; readonly store: SecretStore }) {
  const stored = new Map<string, string>();
  const writes: { readonly name: string; publish(): void; acknowledge(): void; fail(...reason: [] | [unknown]): void }[] = [];
  const store: KeptStore = {
    read: name => Promise.resolve(stored.get(name)),
    write: () => Promise.reject(new Error("ordinary writes cannot save undo")),
    writeDurably(name, text, previous) {
      if (stored.get(name) !== previous) return Promise.reject(new Error("slot changed"));
      const reply = Promise.withResolvers<undefined>();
      const publish = () => { stored.set(name, text); };
      writes.push({ name, publish, acknowledge: () => { publish(); reply.resolve(undefined); },
        fail: (...reason) => { reply.reject(reason.length === 0 ? new Error("could not confirm save") : reason[0]); } });
      return reply.promise;
    },
  };
  const light = { on: true, id: undefined as string | undefined, signals: [] as AbortSignal[], start: vi.fn<(record: { readonly id: string }) => void>(), undo: vi.fn<(record: { readonly id: string }) => Promise<void>>() };
  light.undo.mockResolvedValue(undefined);
  const slot = defineUndo({
    name: "light",
    shape: { target: "string" },
    secrets: secret === undefined ? [] : [secret.name],
    start: record => { light.start(record); light.on = true; light.id = record.id; },
    undo: async (record, { signal }) => { light.signals.push(signal); await light.undo(record); if (light.id === record.id) light.on = false; },
  });
  const lines: string[] = [];
  const button = key({
    read: view => view.data(slot.source),
    show: ({ value, expected, stale }) => label(
      expected ? value === undefined || value.pending !== undefined ? "saving" : stale ? "undone, could not save" : "undone, saving"
        : stale ? "could not save" : value?.pending === undefined ? "ready" : "undo owed",
    ),
    tap: () => slot.start({ target: "desk" }, later(1_000)),
  });
  const reverse = key({
    read: view => view.data(slot.source).value?.pending,
    show: () => label("reverse"),
    tap: pending => pending === undefined ? undefined : slot.undo(pending.id),
  });
  const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [at(0, 0, button), at(0, 1, reverse)])], undos: [slot] });
  const secrets = secret?.store ?? noSecrets;
  const world = liveWorld({ secrets, kept: store });
  const mount = (kept?: KeptStore, at = MONDAY, changed?: () => void): MountedDeck => mountDeck(deck, {
    at, world: kept === undefined ? world : liveWorld({ secrets, kept }), log: line => lines.push(line),
    ...(changed === undefined ? {} : { changed }),
  });
  return { mount, slot, store, light, writes, stored, lines };
}

/** Put an owed effect in storage as a previous mount would have left it. */
function owe({ stored, light }: ReturnType<typeof fixture>, id = "previous", at = later(1_000)) {
  const record = { id, at, data: { target: "desk" } };
  stored.set("light.undo", JSON.stringify({ pending: record }));
  light.on = true;
  light.id = id;
  return record;
}

/** Advance the fake clock by the mount's next scheduled wake. */
async function wake(running: MountedDeck): Promise<void> {
  const next = running.nextDue();
  if (next === undefined) throw new Error("the undo must have a clock wake");
  expect(next.getTime()).toBeGreaterThan(running.clock.getTime());
  running.advanceTo(next);
  await flush();
}

/** Decode the image the surface received for the key that reports the slot's reading. */
function undoImage(frame: ReturnType<MountedDeck["frame"]>): string | undefined {
  const image = frame.changed.find(({ control }) => control.kind === "key" && control.row === 0 && control.column === 0)?.image;
  return image === undefined ? undefined : Buffer.from(image.slice(image.indexOf(",") + 1), "base64").toString("utf8");
}

/** After its first draw the headless surface draws again only when the deck notifies it. */
function watchUndoSurface({ mount }: ReturnType<typeof fixture>, kept?: KeptStore) {
  const images: (string | undefined)[] = [];
  const changed = vi.fn(() => { images.push(undoImage(running.frame())); });
  const running = mount(kept, MONDAY, changed);
  const first = undoImage(running.frame());
  return { running, first, changed, images };
}

/** Refusal values exercise the adapter boundary independently of whether storage published. */
function saveRefusals(): readonly { readonly kind: string; readonly failure: unknown; readonly reason: string }[] {
  const unprintable = { toString() { throw new Error("conversion error"); } };
  const hostile = new Proxy({}, { getPrototypeOf() { throw new Error("prototype inspection error"); } });
  return [
    { kind: "undefined message", failure: Object.defineProperty(new Error(), "message", { value: undefined }), reason: "undefined" },
    { kind: "null message", failure: Object.defineProperty(new Error(), "message", { value: null }), reason: "null" },
    { kind: "symbol message", failure: Object.defineProperty(new Error(), "message", { value: Symbol("save refused") }), reason: "Symbol(save refused)" },
    { kind: "unprintable message", failure: Object.defineProperty(new Error(), "message", { value: unprintable }), reason: "<unprintable value>" },
    { kind: "throwing message getter", failure: Object.defineProperty(new Error(), "message", { get() { throw new Error("message getter error"); } }), reason: "<unprintable value>" },
    { kind: "bare undefined", failure: undefined, reason: "undefined" },
    { kind: "bare unprintable object", failure: unprintable, reason: "<unprintable value>" },
    { kind: "bare hostile object", failure: hostile, reason: "[object Object]" },
  ];
}

describe("undo refusal boundary", () => {
  /** A declared value exercises the live world's redaction without any real secret store. */
  const secret = { name: "LIGHTTEST", store: { read: () => Promise.resolve("test-token"), howToStore: () => "use the test store" } };

  it.each(saveRefusals())("reports $kind from preparation and rereads the slot on retry", async ({ failure, reason }) => {
    const f = fixture();
    const { running, images } = watchUndoSurface(f);
    try {
      await flush();
      tap(running, 0, 0);
      await flush();
      expect(f.writes).toHaveLength(1);
      f.writes[0]?.fail(failure);
      await flush();

      expect(images).toContainEqual(expect.stringContaining(">could not save</text>"));
      expect(running.read(f.slot.source)).toMatchObject({ value: {}, stale: true, expected: false });
      expect(f.light.start).not.toHaveBeenCalled();
      expect(f.lines).toEqual([`light: could not be kept: ${reason}`, "light.start failed: could not save the undo slot"]);

      await wake(running);
      expect(images).toContainEqual(expect.stringContaining(">ready</text>"));
      expect(f.writes).toHaveLength(1);
      expect(f.light.start).not.toHaveBeenCalled();
    } finally { running.stop(); }
  });

  it.each(saveRefusals())("reports $kind from automatic completion and retries only the save", async ({ failure, reason }) => {
    const f = fixture();
    const record = owe(f);
    const { running, images } = watchUndoSurface(f);
    try {
      await flush();
      running.advanceTo(record.at);
      await flush();
      expect(f.writes).toHaveLength(1);
      expect(f.light.on).toBe(false);
      f.writes[0]?.fail(failure);
      await flush();

      expect(images).toContainEqual(expect.stringContaining(">undone, could not save</text>"));
      expect(running.read(f.slot.source)).toMatchObject({ value: {}, stale: true, expected: true });
      expect(f.lines).toEqual([`light: could not be kept: ${reason}`, "light.undo failed: could not save the undo slot"]);

      await wake(running);
      expect(f.writes).toHaveLength(2);
      expect(f.light.undo).toHaveBeenCalledExactlyOnceWith(record);
      f.writes[1]?.acknowledge();
      await flush();
      expect(images).toContainEqual(expect.stringContaining(">ready</text>"));
      expect(running.nextDue()).toBeUndefined();
    } finally { running.stop(); }
  });

  it("reports a start callback's reason when its cause getter throws during secret redaction", async () => {
    const f = fixture(secret);
    f.light.start.mockImplementationOnce(() => {
      throw Object.defineProperty(new Error("test-token rejected the start"), "cause", { get() { throw new Error("cause getter error"); } });
    });
    const running = f.mount();
    try {
      await flush();
      tap(running, 0, 0);
      await flush();
      f.writes[0]?.acknowledge();
      await flush();

      expect(running.key(0, 0).texts).toEqual(["undo owed"]);
      expect(f.lines).toEqual(["light.start failed: [secret LIGHTTEST] rejected the start"]);
      await wake(running);
      expect(f.light.undo).toHaveBeenCalledTimes(1);
      f.writes[1]?.acknowledge();
      await flush();
      expect(running.key(0, 0).texts).toEqual(["ready"]);
    } finally { running.stop(); }
  });

  it("keeps a failed undo owed and retries when the callback rejects with an unprintable message", async () => {
    const f = fixture(secret);
    const record = owe(f);
    f.light.undo.mockRejectedValueOnce(Object.defineProperty(new Error(), "message", {
      value: { toString() { throw new Error("conversion error"); } },
    }));
    const running = f.mount();
    try {
      await flush();
      tap(running, 0, 1);
      await flush();

      expect(running.key(0, 0).texts).toEqual(["undo owed"]);
      expect(f.lines).toEqual(["light.undo failed: <unprintable value>"]);
      expect(f.writes).toHaveLength(0);
      await wake(running);
      expect(f.light.undo.mock.calls).toEqual([[record], [record]]);
      f.writes[0]?.acknowledge();
      await flush();
      expect(running.key(0, 0).texts).toEqual(["ready"]);
    } finally { running.stop(); }
  });
});

describe("undo surface", () => {
  it("draws preparation saving before the durable start reply, then draws the owed record", async () => {
    const f = fixture();
    const { running, first, changed, images } = watchUndoSurface(f);
    try {
      await flush();
      expect(first).toContain(">ready</text>");
      changed.mockClear();
      images.length = 0;

      tap(running, 0, 0);
      await flush();
      expect(f.writes).toHaveLength(1);
      expect(f.light.start).not.toHaveBeenCalled();
      expect(changed).toHaveBeenCalled();
      expect(images).toContainEqual(expect.stringContaining(">saving</text>"));

      f.writes[0]?.acknowledge();
      await flush();
      expect(images).toContainEqual(expect.stringContaining(">undo owed</text>"));
    } finally { running.stop(); }
  });

  it.each(["pressed", "automatic"] as const)("draws confirmed %s undo while its completion save is pending", async how => {
    const f = fixture();
    const record = owe(f);
    const reply = Promise.withResolvers<undefined>();
    f.light.undo.mockReturnValueOnce(reply.promise);
    const { running, changed, images } = watchUndoSurface(f);
    try {
      await flush();
      expect(images).toContainEqual(expect.stringContaining(">undo owed</text>"));
      if (how === "pressed") tap(running, 0, 1);
      else running.advanceTo(record.at);
      await flush();
      expect(f.light.undo).toHaveBeenCalledExactlyOnceWith(record);
      expect(f.writes).toHaveLength(0);
      changed.mockClear();
      images.length = 0;

      reply.resolve(undefined);
      await flush();
      expect(f.writes).toHaveLength(1);
      expect(f.light.on).toBe(false);
      expect(changed).toHaveBeenCalled();
      expect(images).toContainEqual(expect.stringContaining(">undone, saving</text>"));

      f.writes[0]?.fail();
      await flush();
      expect(images).toContainEqual(expect.stringContaining(">undone, could not save</text>"));
      await wake(running);
      expect(f.writes).toHaveLength(2);
      expect(f.light.undo).toHaveBeenCalledTimes(1);
      f.writes[1]?.acknowledge();
      await flush();
      expect(images).toContainEqual(expect.stringContaining(">ready</text>"));
    } finally { running.stop(); }
  });

  it("draws an unreadable slot when its initial read fails", async () => {
    const f = fixture();
    const reply = Promise.withResolvers<string | undefined>();
    const { running, first, changed, images } = watchUndoSurface(f, { ...f.store, read: () => reply.promise });
    try {
      expect(first).toContain(">ready</text>");
      expect(changed).not.toHaveBeenCalled();
      reply.resolve('{"pending":{"id":"broken"}}');
      await flush();
      expect(images).toContainEqual(expect.stringContaining(">could not save</text>"));
    } finally { running.stop(); }
  });

  it("does not notify after stop with a protected save pending", async () => {
    const f = fixture();
    const { running, changed } = watchUndoSurface(f);
    try {
      await flush();
      tap(running, 0, 0);
      await flush();
      expect(f.writes).toHaveLength(1);
      changed.mockClear();
      running.stop();
      f.writes[0]?.acknowledge();
      await flush();
      expect(f.light.start).not.toHaveBeenCalled();
      expect(changed).not.toHaveBeenCalled();
    } finally { running.stop(); }
  });
});

describe("protected undo", () => {
  it("passes the registered Undo.source by identity to a custom world's load", () => {
    const { slot, store } = fixture();
    const load = vi.fn<World["load"]>().mockResolvedValue(undefined);
    const world: World = { ...liveWorld({ secrets: noSecrets, kept: store }), load };
    const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], undos: [slot] });
    const running = mountDeck(deck, { at: MONDAY, world });
    try {
      expect(load.mock.calls[0]?.[0]).toBe(slot.source);
    } finally { running.stop(); }
  });

  it("does not let a world with only ordinary keep acknowledge protected preparation", async () => {
    const { store, writes } = fixture();
    const live = liveWorld({ secrets: noSecrets, kept: store });
    const keep = vi.fn(() => Promise.resolve());
    // This existing adapter acknowledges ordinary writes without durable storage.
    const world: World = {
      secrets: live.secrets,
      perform: request => live.perform(request),
      fetch: (source, reads) => live.fetch(source, reads),
      connect: (source, connection) => live.connect(source, connection),
      load: source => live.load(source),
      keep,
    };
    const start = vi.fn();
    const slot = defineUndo({ name: "light", shape: {}, start, undo: () => undefined });
    const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], undos: [slot] });
    const running = mountDeck(deck, { at: MONDAY, world, log: () => undefined });
    try {
      running.perform(slot.start({}, later(1_000)));
      await flush();
      expect(start).not.toHaveBeenCalled();
      expect(keep).not.toHaveBeenCalled();
      expect(writes).toHaveLength(0);
      expect(running.read(slot.source).stale).toBe(true);
    } finally { running.stop(); }
  });

  it("gives the start, reads and the undo on a fresh mount the same storage-shaped data", async () => {
    const { store, writes, stored } = fixture();
    const active = new Map<string, string>();
    const targets: string[] = [];
    const slot = defineUndo({
      name: "light", shape: { "zone?": "string", when: "date" },
      start: ({ id, data }) => {
        const target = Object.hasOwn(data, "zone") ? "desk" : "porch";
        targets.push(target);
        active.set(target, id);
      },
      undo: ({ id, data }) => {
        const target = Object.hasOwn(data, "zone") ? "desk" : "porch";
        targets.push(target);
        if (active.get(target) === id) active.delete(target);
      },
    });
    const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], undos: [slot] });
    const mount = () => mountDeck(deck, { at: MONDAY, world: liveWorld({ secrets: noSecrets, kept: store }) });
    const first = mount();
    let second: MountedDeck | undefined;
    try {
      first.perform(slot.start({ zone: undefined, when: later(50) }, later(1_000)));
      await flush();
      writes[0]?.acknowledge();
      await flush();
      const record = first.read(slot.source).value?.pending;
      if (record === undefined) throw new Error("the saved record must be readable");
      expect(stored.get("light.undo")).toBe(JSON.stringify({ pending: record }));
      expect(Object.hasOwn(record.data, "zone")).toBe(false);
      expect(record.data.when).toEqual(later(50));
      first.stop();
      second = mount();
      await flush();
      expect(second.read(slot.source).value?.pending).toStrictEqual(record);
      second.perform(slot.undo(record.id));
      await flush();
      writes[1]?.acknowledge();
      await flush();
      expect(targets).toEqual(["porch", "porch"]);
      expect(active.size).toBe(0);
      expect(stored.get("light.undo")).toBe("{}");
    } finally { first.stop(); second?.stop(); }
  });

  it("lets the service fence a late start after automatic undo while the start callback is still waiting", async () => {
    const { store, writes, stored } = fixture();
    const ready = Promise.withResolvers<undefined>();
    const active = new Set<string>();
    const ended = new Set<string>();
    const slot = defineUndo({
      name: "light", shape: {},
      start: async ({ id }) => { await ready.promise; if (!ended.has(id)) active.add(id); },
      undo: ({ id }) => { ended.add(id); active.delete(id); },
    });
    const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], undos: [slot] });
    const running = mountDeck(deck, { at: MONDAY, world: liveWorld({ secrets: noSecrets, kept: store }) });
    try {
      running.perform(slot.start({}, later(1_000)));
      await flush();
      writes[0]?.acknowledge();
      await flush();
      const record = running.read(slot.source).value?.pending;
      if (record === undefined) throw new Error("the saved record must be readable");
      running.advanceTo(later(1_000));
      await flush();
      expect(ended.has(record.id)).toBe(true);
      expect(writes).toHaveLength(2);
      writes[1]?.acknowledge();
      await flush();
      expect(stored.get("light.undo")).toBe("{}");
      ready.resolve(undefined);
      await flush();
      expect(active.size).toBe(0);
    } finally { ready.resolve(undefined); running.stop(); }
  });

  it("shows that the service has undone the effect while completion saves or awaits a retry", async () => {
    const { mount, writes, slot } = fixture();
    const running = mount();
    try {
      tap(running, 0, 0);
      await flush();
      writes[0]?.acknowledge();
      await flush();
      const record = running.read(slot.source).value?.pending;
      if (record === undefined) throw new Error("the saved record must be readable");
      running.perform(slot.undo(record.id));
      await flush();
      expect(running.read(slot.source)).toMatchObject({ value: {}, expected: true, stale: false });
      expect(running.read(slot.source).value?.pending).toBeUndefined();
      expect(running.key(0, 0).texts).toEqual(["undone, saving"]);
      writes[1]?.fail();
      await flush();
      expect(running.read(slot.source)).toMatchObject({ value: {}, expected: true, stale: true });
      expect(running.key(0, 0).texts).toEqual(["undone, could not save"]);
    } finally { running.stop(); }
  });

  it("refuses to start when saving fails and lets the key report the failure", async () => {
    const { mount, writes, light } = fixture();
    const running = mount();
    await flush();
    tap(running, 0, 0);
    await flush();
    writes[0]?.fail();
    await flush();
    expect(light.start).not.toHaveBeenCalled();
    expect(running.key(0, 0).texts).toEqual(["could not save"]);
  });

  it.each([false, true])("starts nothing when the save hangs (visible on disk: %s)", async (published) => {
    const { mount, writes, light } = fixture();
    const running = mount();
    await flush();
    tap(running, 0, 0);
    await flush();
    if (published) writes[0]?.publish();
    running.advanceTo(later(60_000));
    tap(running, 0, 0);
    await flush();
    expect(writes).toHaveLength(1);
    expect(light.start).not.toHaveBeenCalled();
    expect(light.undo).not.toHaveBeenCalled();
    expect(light.on).toBe(true);
    expect(running.key(0, 0).texts).toEqual(["saving"]);
    running.stop();
  });

  it("treats a saved record with a lost reply as owed after rereading", async () => {
    const { mount, writes, light } = fixture();
    const running = mount();
    await flush();
    tap(running, 0, 0);
    await flush();
    writes[0]?.publish();
    writes[0]?.fail();
    await flush();
    expect(running.key(0, 0).texts).toEqual(["could not save"]);
    tap(running, 0, 0);
    await flush();
    expect(writes).toHaveLength(1);
    expect(light.start).not.toHaveBeenCalled();
    expect(light.undo).not.toHaveBeenCalled();
    expect(light.on).toBe(true);
    expect(running.key(0, 0).texts).toEqual(["undo owed"]);
  });

  it("lets one racing press start with the exact saved record and drops presses while owed", async () => {
    const { mount, writes, stored, light, slot } = fixture();
    const running = mount();
    tap(running, 0, 0);
    running.perform(slot.start({ target: "other" }, later(2_000)));
    await flush();
    expect(writes).toHaveLength(1);
    expect(light.start).not.toHaveBeenCalled();
    writes[0]?.acknowledge();
    await flush();
    const id = running.read(slot.source).value?.pending?.id;
    expect(id).toEqual(expect.any(String));
    expect(light.start).toHaveBeenCalledExactlyOnceWith({ id, at: later(1_000), data: { target: "desk" } });
    const write = writes[0];
    expect(write && stored.get(write.name)).toBe(JSON.stringify({ pending: light.start.mock.calls[0]?.[0] }));
    tap(running, 0, 0);
    await flush();
    expect(writes).toHaveLength(1);
    expect(running.key(0, 0).texts).toEqual(["undo owed"]);
  });

  it("refuses an insert from an old empty reading when the store now holds an undo", async () => {
    const { mount, writes, light, lines } = fixture();
    const first = mount();
    const stale = mount();
    await flush();
    tap(first, 0, 0);
    await flush();
    writes[0]?.acknowledge();
    await flush();
    tap(stale, 0, 0);
    await flush();
    expect(writes).toHaveLength(1);
    expect(light.start).toHaveBeenCalledTimes(1);
    expect(lines.some(line => line.includes("slot changed"))).toBe(true);
  });

  it("keeps new starts closed when saved data is unreadable", async () => {
    const { mount, writes, light, stored } = fixture();
    stored.set("light.undo", '{"pending":{"id":"old"}}');
    const running = mount();
    await flush();
    tap(running, 0, 0);
    await flush();
    expect(writes).toHaveLength(0);
    expect(light.start).not.toHaveBeenCalled();
    expect(running.key(0, 0).texts).toEqual(["could not save"]);
  });

  it("ignores a timed-out reply even after a newer ID has been saved", async () => {
    const { mount, writes, light, slot } = fixture();
    const running = mount();
    tap(running, 0, 0);
    await flush();
    writes[0]?.acknowledge();
    await flush();
    const first = running.read(slot.source).value?.pending;
    if (first === undefined) throw new Error("the first undo must be owed");

    light.undo.mockRejectedValueOnce(new Error("light unreachable"));
    running.perform(slot.undo(first.id));
    await flush();
    expect(writes).toHaveLength(1);
    expect(running.read(slot.source).value?.pending?.id).toBe(first.id);

    const delayed = Promise.withResolvers<undefined>();
    light.undo.mockReturnValueOnce(delayed.promise);
    running.perform(slot.undo(first.id));
    await flush();
    expect(writes).toHaveLength(1);
    running.perform(slot.undo(first.id));
    await flush();
    expect(light.undo).toHaveBeenCalledTimes(2);
    expect(writes).toHaveLength(1);
    await wake(running);
    expect(light.signals.at(-1)?.aborted).toBe(true);
    expect(writes).toHaveLength(1);
    await wake(running);
    expect(writes).toHaveLength(2);
    tap(running, 0, 0);
    await flush();
    expect(running.key(0, 0).texts).toEqual(["undone, saving"]);
    writes[1]?.acknowledge();
    await flush();
    expect(running.read(slot.source).value?.pending).toBeUndefined();
    expect(light.start).toHaveBeenCalledTimes(1);

    running.perform(slot.start({ target: "desk" }, later(60_000)));
    await flush();
    writes[2]?.acknowledge();
    await flush();
    const second = running.read(slot.source).value?.pending;
    expect(second?.id).toEqual(expect.any(String));
    expect(second?.id).not.toBe(first.id);
    delayed.resolve(undefined);
    await flush();
    expect(writes).toHaveLength(3);
    expect(running.read(slot.source).value?.pending).toEqual(second);
    expect(light.on).toBe(true);
  });

  it("refuses ordinary write and expect even if a caller bypasses their types", async () => {
    const { mount, slot, writes, lines } = fixture();
    const running = mount();
    await flush();
    const edit = vi.fn(() => ({}));
    const body = vi.fn();
    const source: Source<unknown> = slot.source;
    // Even with structural access to Source.patch, the protected slot refuses the request.
    const expectChange = () => source.patch(edit);
    const actions = defineActions({
      write: action(async (_, { write }) => {
        // @ts-expect-error A protected slot is a readable source without the kept-write brand.
        await write(slot.source, edit);
      }),
      expect: action(body, { expect: expectChange }),
    });
    running.perform(actions.write());
    expect(() => { running.perform(actions.expect()); }).toThrow(/protected/);
    await flush();
    expect(lines.some(line => line.includes("protected undo slot; it cannot be changed by write"))).toBe(true);
    expect(edit).not.toHaveBeenCalled();
    expect(body).not.toHaveBeenCalled();
    expect(writes).toHaveLength(0);
  });

  it("never substitutes ordinary or in-memory storage for durable confirmation", async () => {
    const { mount, store, light } = fixture();
    const write = vi.fn((name: string, value: string) => store.write(name, value));
    const running = mount({ read: name => store.read(name), write });
    tap(running, 0, 0);
    await flush();
    expect(write).not.toHaveBeenCalled();
    expect(light.start).not.toHaveBeenCalled();
    expect(running.key(0, 0).texts).toEqual(["could not save"]);
  });

  it("does not start after stop even if the pending insert is later acknowledged", async () => {
    const { mount, writes, light } = fixture();
    const running = mount();
    tap(running, 0, 0);
    await flush();
    expect(writes).toHaveLength(1);
    running.stop();
    writes[0]?.acknowledge();
    await flush();
    expect(light.start).not.toHaveBeenCalled();
  });
});

describe("automatic undo", () => {
  it.each(["closed page", "dynamic key"] as const)("loads an overdue slot used only by a %s", async where => {
    const f = fixture();
    const record = owe(f, "off-page", MONDAY);
    const start = f.slot.start({ target: "desk" }, later(1_000));
    const button = key({ show: () => label("light"), tap: where === "closed page" ? start : () => start });
    const pages = where === "closed page" ? [page("home", []), page("light", [at(0, 0, button)])] : [page("home", [at(0, 0, button)])];
    const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages, undos: [f.slot] });
    const running = mountDeck(deck, { at: MONDAY, world: liveWorld({ secrets: noSecrets, kept: f.store }) });
    try {
      await flush();
      expect(running.page).toBe("home");
      expect(f.light.undo).toHaveBeenCalledExactlyOnceWith(record);
      expect(f.light.start).not.toHaveBeenCalled();
      expect(f.writes).toHaveLength(1);
      f.writes[0]?.acknowledge();
      await flush();
      expect(f.stored.get("light.undo")).toBe("{}");
    } finally { running.stop(); }
  });

  it.each([false, true])("refuses an unlisted start before dispatch or save (same registered name: %s)", async sameName => {
    const f = fixture();
    const other = defineUndo({ name: f.slot.source.name, shape: {}, start: vi.fn(), undo: vi.fn() });
    const button = key({ show: () => label("light"), tap: () => f.slot.start({ target: "desk" }, later(1_000)) });
    const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [at(0, 0, button)])], undos: sameName ? [other] : [] });
    const running = mountDeck(deck, { at: MONDAY, world: liveWorld({ secrets: noSecrets, kept: f.store }), log: line => f.lines.push(line) });
    try {
      tap(running, 0, 0);
      await flush();
      for (const write of f.writes) write.acknowledge();
      await flush();
      expect(f.writes).toHaveLength(0);
      expect(f.stored.size).toBe(0);
      expect(f.light.start).not.toHaveBeenCalled();
      expect(f.light.undo).not.toHaveBeenCalled();
      expect(f.lines.join("\n")).toMatch(/light.*list.*slot.*deck's undos/i);
    } finally { running.stop(); }
  });

  it("does not discover an unlisted slot from a fixed press or a read", async () => {
    const f = fixture();
    owe(f, "unlisted", MONDAY);
    const button = key({ show: () => label("light"), tap: f.slot.start({ target: "desk" }, later(1_000)) });
    const running = mountDeck(oneKey(button), { at: MONDAY, world: liveWorld({ secrets: noSecrets, kept: f.store }) });
    try {
      await flush();
      expect(() => running.read(f.slot.source)).toThrow(/light.*list.*slot.*deck's undos/i);
      expect(f.light.undo).not.toHaveBeenCalled();
      expect(f.writes).toHaveLength(0);
    } finally { running.stop(); }
  });

  it.each([false, true])("rejects repeated undo registrations before loading (distinct slots: %s)", distinct => {
    const f = fixture();
    const other = defineUndo({ name: f.slot.source.name, shape: {}, start: vi.fn(), undo: vi.fn() });
    owe(f, "ambiguous", MONDAY);
    const read = vi.fn((name: string) => f.store.read(name));
    const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], undos: [f.slot, distinct ? other : f.slot] });
    expect(() => mountDeck(deck, { at: MONDAY, world: liveWorld({ secrets: noSecrets, kept: { ...f.store, read } }) }))
      .toThrow("The deck's undos lists light more than once or repeats its name.");
    expect(read).not.toHaveBeenCalled();
    expect(f.writes).toHaveLength(0);
  });

  it("rejects a name shared by a due source and an undo slot before touching storage", () => {
    const due = defineKeptSource({ name: "light", shape: {}, initial: {}, due: () => undefined });
    const slot = defineUndo({ name: "light", shape: {}, start: vi.fn(), undo: vi.fn() });
    const kept = {
      read: vi.fn(() => Promise.resolve(undefined)),
      write: vi.fn(() => Promise.resolve()),
      writeDurably: vi.fn(() => Promise.resolve()),
    } satisfies KeptStore;
    const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], dueSources: [due], undos: [slot] });
    expect(() => mountDeck(deck, { at: MONDAY, world: liveWorld({ secrets: noSecrets, kept }) }))
      .toThrow('Two sources or feeds are named "light". Give each source and feed its own name.');
    expect(kept.read).not.toHaveBeenCalled();
    expect(kept.write).not.toHaveBeenCalled();
    expect(kept.writeDurably).not.toHaveBeenCalled();
  });

  it("rejects a kept source in the undo list before loading any slot", () => {
    const f = fixture();
    const read = vi.fn((name: string) => f.store.read(name));
    const reminder = defineKeptSource({ name: "reminder", shape: {}, initial: {} });
    // @ts-expect-error JavaScript authors can pass a source where an undo slot is required.
    const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], undos: [f.slot, reminder] });
    expect(() => mountDeck(deck, { at: MONDAY, world: liveWorld({ secrets: noSecrets, kept: { ...f.store, read } }) }))
      .toThrow(new TypeError("An entry in the deck's undos must be an undo slot made by defineUndo."));
    expect(read).not.toHaveBeenCalled();
  });

  it.each([false, true])("reverses a saved effect at the deadline or on an overdue remount (remount: %s)", async (restart) => {
    const f = fixture();
    const outgoing = f.mount();
    tap(outgoing, 0, 0);
    await flush();
    f.writes[0]?.acknowledge();
    await flush();
    const record = outgoing.read(f.slot.source).value?.pending;
    expect(record).toBeDefined();
    if (restart) outgoing.stop();
    const running = restart ? f.mount(undefined, later(2_000)) : outgoing;
    try {
      if (!restart) {
        expect(running.nextDue()).toEqual(later(1_000));
        running.advanceTo(later(999));
        await flush();
        expect(f.light.undo).not.toHaveBeenCalled();
        running.advanceTo(later(1_000));
      }
      await flush();
      expect(f.light.undo).toHaveBeenCalledExactlyOnceWith(record);
      expect(f.light.on).toBe(false);
      expect(f.light.start).toHaveBeenCalledTimes(1);
      expect(f.writes).toHaveLength(2);
      f.writes[1]?.acknowledge();
      await flush();
      expect(f.stored.get("light.undo")).toBe("{}");
      expect(running.key(0, 0).texts).toEqual(["ready"]);
      expect(running.nextDue()).toBeUndefined();
    } finally { running.stop(); }
  });

  it("retries a failed call, times out one unanswered call, and shares admission with an explicit undo", async () => {
    const f = fixture();
    const record = owe(f, "owed", MONDAY);
    const hung = Promise.withResolvers<undefined>();
    f.light.undo.mockRejectedValueOnce(new Error("light unreachable")).mockReturnValueOnce(hung.promise);
    const running = f.mount();
    try {
      await flush();
      expect(f.light.undo).toHaveBeenCalledTimes(1);
      expect(f.writes).toHaveLength(0);
      const retry = running.nextDue();
      if (retry === undefined) throw new Error("a failed undo must retry");
      running.advanceTo(new Date(retry.getTime() - 1));
      await flush();
      expect(f.light.undo).toHaveBeenCalledTimes(1);
      running.advanceTo(retry);
      await flush();
      expect(f.light.undo).toHaveBeenCalledTimes(2);
      running.perform(f.slot.undo(record.id));
      await flush();
      expect(f.light.undo).toHaveBeenCalledTimes(2);
      await wake(running);
      expect(f.light.signals[1]?.aborted).toBe(true);
      expect(f.light.undo).toHaveBeenCalledTimes(2);
      expect(f.writes).toHaveLength(0);
      await wake(running);
      expect(f.light.undo.mock.calls).toEqual([[record], [record], [record]]);
      expect(f.writes).toHaveLength(1);
      f.writes[0]?.acknowledge();
      await flush();
      expect(f.stored.get("light.undo")).toBe("{}");
    } finally { hung.resolve(undefined); running.stop(); }
  });

  it("omits an unanswered undo's timeout beyond the last valid clock moment", async () => {
    const latest = new Date(8_640_000_000_000_000);
    const f = fixture();
    const record = owe(f, "owed", latest);
    const hung = Promise.withResolvers<undefined>();
    f.light.undo.mockReturnValue(hung.promise);
    const running = f.mount(undefined, latest);
    try {
      await flush();
      expect(f.light.undo).toHaveBeenCalledExactlyOnceWith(record);
      expect(running.nextDue()).toBeUndefined();
      running.advanceTo(latest);
      await flush();
      expect(f.light.signals[0]?.aborted).toBe(false);
      expect(f.light.undo).toHaveBeenCalledTimes(1);
      expect(running.nextDue()).toBeUndefined();
    } finally { running.stop(); hung.resolve(undefined); }
  });

  it("reports a timeout at the last valid clock moment and omits the retry beyond it", async () => {
    const latest = new Date(8_640_000_000_000_000);
    // The full service wait can elapse here, but the delay before retrying cannot.
    const deadline = new Date(latest.getTime() - 10_000);
    const f = fixture();
    const record = owe(f, "owed", deadline);
    const hung = Promise.withResolvers<undefined>();
    f.light.undo.mockReturnValue(hung.promise);
    const running = f.mount(undefined, deadline);
    try {
      await flush();
      expect(f.light.undo).toHaveBeenCalledExactlyOnceWith(record);
      expect(running.nextDue()).toEqual(latest);
      await wake(running);
      expect(running.clock).toEqual(latest);
      expect(f.light.signals[0]?.aborted).toBe(true);
      expect(f.lines).toEqual(["light.undo failed: the undo service did not answer in time"]);
      expect(running.nextDue()).toBeUndefined();
      running.advanceTo(latest);
      await flush();
      expect(f.light.undo).toHaveBeenCalledTimes(1);
      expect(running.nextDue()).toBeUndefined();
    } finally { running.stop(); hung.resolve(undefined); }
  });

  it("runs while an exclusive key group and ordinary scheduled work are open", async () => {
    const f = fixture();
    owe(f);
    const held = Promise.withResolvers<undefined>();
    const keyBody = vi.fn(() => held.promise);
    const dueBody = vi.fn(() => held.promise);
    const blocked = vi.fn();
    const group = defineActions({ exclusive: true }, { open: action(keyBody), blocked: action(blocked) });
    const background = defineActions({ due: action(dueBody) });
    const scheduled = defineKeptSource({ name: "scheduled", shape: {}, initial: {}, due: () => ({ at: later(500), perform: () => group.blocked() }) });
    const timer = defineKeptSource({ name: "timer", shape: {}, initial: {}, due: () => ({ at: later(500), perform: () => background.due() }) });
    const button = key({ read: view => view.data(f.slot.source), show: () => label("light"), tap: () => group.open() });
    const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, button)])], dueSources: [timer, scheduled], undos: [f.slot] });
    const running = mountDeck(deck, { at: MONDAY, world: liveWorld({ secrets: noSecrets, kept: f.store }), log: () => undefined });
    try {
      tap(running, 0, 0);
      await flush();
      running.advanceTo(later(500));
      await flush();
      expect(keyBody).toHaveBeenCalledTimes(1);
      expect(dueBody).toHaveBeenCalledTimes(1);
      expect(blocked).not.toHaveBeenCalled();
      expect(running.handover.openRuns).toBe(2);
      running.advanceTo(later(1_000));
      await flush();
      expect(f.light.undo).toHaveBeenCalledTimes(1);
      expect(f.writes).toHaveLength(1);
      f.writes[0]?.acknowledge();
      await flush();
      expect(running.handover.openRuns).toBe(2);
    } finally { running.stop(); held.resolve(undefined); }
  });

  it.each([false, true])("retries only durability after confirmed reversal (first clear reached disk: %s)", async (published) => {
    const f = fixture();
    owe(f, "owed", MONDAY);
    const running = f.mount();
    try {
      await flush();
      expect(f.light.undo).toHaveBeenCalledTimes(1);
      expect(f.writes).toHaveLength(1);
      if (published) f.writes[0]?.publish();
      f.writes[0]?.fail();
      await flush();
      expect(running.key(0, 0).texts).toEqual(["undone, could not save"]);
      tap(running, 0, 0);
      await flush();
      expect(f.light.start).not.toHaveBeenCalled();
      expect(f.writes).toHaveLength(1);
      await wake(running);
      expect(f.light.undo).toHaveBeenCalledTimes(1);
      expect(f.writes).toHaveLength(2);
      f.writes[1]?.acknowledge();
      await flush();
      expect(f.stored.get("light.undo")).toBe("{}");
      expect(running.key(0, 0).texts).toEqual(["ready"]);
    } finally { running.stop(); }
  });

  it("preserves a newer saved ID discovered during an older completion retry", async () => {
    const f = fixture();
    owe(f, "old", MONDAY);
    const running = f.mount();
    try {
      await flush();
      expect(f.writes).toHaveLength(1);
      f.writes[0]?.fail();
      await flush();
      const newer = owe(f, "new", later(60_000));
      await wake(running);
      expect(f.writes).toHaveLength(1);
      expect(f.stored.get("light.undo")).toBe(JSON.stringify({ pending: newer }));
      expect(running.read(f.slot.source).value?.pending).toEqual(newer);
      expect(f.light.undo).toHaveBeenCalledTimes(1);
    } finally { running.stop(); }
  });

  it("does not start after a lost save reply and recovers the same overdue ID on remount", async () => {
    const f = fixture();
    const outgoing = f.mount();
    tap(outgoing, 0, 0);
    await flush();
    f.writes[0]?.publish();
    f.writes[0]?.fail();
    await flush();
    expect(f.light.start).not.toHaveBeenCalled();
    outgoing.stop();
    const running = f.mount(undefined, later(2_000));
    try {
      await flush();
      expect(f.light.undo).toHaveBeenCalledTimes(1);
      expect(f.light.start).not.toHaveBeenCalled();
      expect(f.light.on).toBe(true);
      expect(f.writes).toHaveLength(2);
      f.writes[1]?.acknowledge();
      await flush();
      expect(f.stored.get("light.undo")).toBe("{}");
    } finally { running.stop(); }
  });

  it("rereads an uncertain preparation without a press and undoes it without starting the effect", async () => {
    const f = fixture();
    const running = f.mount();
    try {
      tap(running, 0, 0);
      await flush();
      f.writes[0]?.publish();
      f.writes[0]?.fail();
      await flush();
      expect(f.light.start).not.toHaveBeenCalled();
      await wake(running);
      if (f.light.undo.mock.calls.length === 0) await wake(running);
      expect(f.light.undo).toHaveBeenCalledTimes(1);
      expect(f.light.start).not.toHaveBeenCalled();
      expect(f.light.on).toBe(true);
      expect(f.writes).toHaveLength(2);
      f.writes[1]?.acknowledge();
      await flush();
      expect(f.stored.get("light.undo")).toBe("{}");
    } finally { running.stop(); }
  });

  it.each(["stop", "retire"] as const)("withdraws an in-flight undo and a parked save retry on %s", async (end) => {
    const f = fixture();
    const g = fixture();
    owe(f, "active", MONDAY);
    owe(g, "parked", MONDAY);
    const hung = Promise.withResolvers<undefined>();
    f.light.undo.mockReturnValueOnce(hung.promise);
    const active = f.mount();
    const parked = g.mount();
    try {
      await flush();
      expect(f.light.signals).toHaveLength(1);
      expect(g.writes).toHaveLength(1);
      g.writes[0]?.fail();
      await flush();
      expect(active.nextDue()).toBeDefined();
      expect(parked.nextDue()).toBeDefined();
      if (end === "retire") {
        active.handover.retire();
        parked.handover.retire();
      } else {
        active.stop();
        parked.stop();
      }
      expect(f.light.signals[0]?.aborted).toBe(true);
      expect(active.nextDue()).toBeUndefined();
      expect(parked.nextDue()).toBeUndefined();
      hung.resolve(undefined);
      active.advanceTo(later(60_000));
      parked.advanceTo(later(60_000));
      await flush();
      expect(f.writes).toHaveLength(0);
      expect(g.writes).toHaveLength(1);
    } finally { active.stop(); parked.stop(); }
  });
});

describe("protected undo author contract", () => {
  const api = readFileSync(new URL("../../src/undo.ts", import.meta.url), "utf8").replaceAll(/\s+/g, " ");
  const release = readFileSync(new URL("../../../../.changeset/protected-undo-slot.md", import.meta.url), "utf8").replaceAll(/\s+/g, " ");

  it("requires the service to reject a late start for an ID after undo succeeds", () => {
    for (const text of [api, release]) expect(text).toMatch(/reject a late start for the same ID after undo succeeds/i);
  });

  it("restricts saved records to their profile and stable service account", () => {
    for (const text of [api, release]) {
      expect(text).toMatch(/do not copy.*undo files between profiles/i);
      expect(text).toMatch(/do not copy[^.]+ or change which account a saved name means/i);
    }
  });

  it("explains automatic undo, the option to undo early and how a missing save reply appears", () => {
    for (const text of [api, release]) {
      expect(text).toMatch(/save.*saving indefinitely/i);
      expect(text).toMatch(/attempts? (?:an )?overdue undos?(?: on its clock| automatically)/i);
      expect(text).toMatch(/explicit undo.*early/i);
    }
    expect(release).toMatch(/cross-process.*push.*transfer.*restart.*upgrade/i);
  });
});
