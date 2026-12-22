/**
 * What a mounted deck does for a caller that has no key: `read` gives a
 * source's reading as a key's `view.data` sees it, and `perform` runs
 * effects as a press does.
 */
import { describe, expect, it } from "vitest";

import { MissingSecretError, STREAM_DECK_PLUS_XL, action, at, defineActions, defineDeck, defineFeed, dial, defineSource, key, mountDeck, openUrl, page, showPage, state, type Reading, type View, type World } from "../../src/index.js";
import { MONDAY, flush, label, oneKey, openApp, recordingWorld, tap } from "./helpers.js";

const counter = defineSource({ name: "counter", shape: { n: "integer" }, fetch: () => Promise.resolve({ n: 0 }) });

describe("MountedDeck.read", () => {
  it("gives the reading a key's view.data sees, with an expected change laid over it", async () => {
    const { complete } = defineActions({ complete: action(() => undefined, { expect: () => counter.patch((data) => ({ n: data.n + 1 })) }) });
    const recording = recordingWorld();
    let seen: Reading<{ n: number }> | undefined;
    const running = mountDeck(
      oneKey(key({ read: (view: View) => { seen = view.data(counter); return seen; }, show: () => label("x"), tap: complete() })),
      {  at: MONDAY, world: recording.world },
    );
    running.frame();
    recording.answer(counter, { n: 7 });
    await flush();
    tap(running, 0, 0);
    running.frame();
    expect(seen).toMatchObject({ value: { n: 8 }, expected: true });
    expect(running.read(counter)).toEqual(seen);
  });

  it("gives the reading a key sees for a stale source", async () => {
    let seen: Reading<{ n: number }> | undefined;
    const failing: World = { ...recordingWorld().world, fetch: () => Promise.reject(new Error("down")) };
    const running = mountDeck(oneKey(key({ read: (view: View) => { seen = view.data(counter); return seen; }, show: () => label("x") })), {  at: MONDAY, world: failing, log: () => undefined });
    running.frame();
    await flush();
    running.frame();
    expect(seen).toMatchObject({ stale: true });
    expect(running.read(counter)).toEqual(seen);
  });

  it("gives the reading a key sees for a missing secret", async () => {
    const keyed = defineSource({ name: "keyed", secrets: ["apiKey"], shape: { n: "integer" }, fetch: () => Promise.resolve({ n: 0 }) });
    let seen: Reading<{ n: number }> | undefined;
    const missing: World = { ...recordingWorld().world, fetch: () => Promise.reject(new MissingSecretError("keyed", { name: "apiKey", howToStore: "Store it." })) };
    const running = mountDeck(oneKey(key({ read: (view: View) => { seen = view.data(keyed); return seen; }, show: () => label("x") })), {  at: MONDAY, world: missing, log: () => undefined });
    running.frame();
    await flush();
    running.frame();
    expect(seen?.missingSecret?.name).toBe("apiKey");
    expect(running.read(keyed)).toEqual(seen);
  });

  it("reads a source no key reads, undefined and not stale before its first report", () => {
    const running = mountDeck(oneKey(key({ show: () => label("x") })), {  at: MONDAY, world: recordingWorld().world });
    expect(running.read(counter)).toEqual({ value: undefined, stale: false, expected: false, missingSecret: undefined });
  });

  it("starts a source no key reads, once, and reads the data it reports", async () => {
    const recording = recordingWorld();
    const running = mountDeck(oneKey(key({ show: () => label("x") })), {  at: MONDAY, world: recording.world });
    running.read(counter);
    running.read(counter);
    await flush();
    expect(recording.fetched).toEqual([counter]);
    recording.answer(counter, { n: 3 });
    await flush();
    expect(running.read(counter).value).toEqual({ n: 3 });
  });

  it("starts a source once when a key asks first", async () => {
    const recording = recordingWorld();
    const running = mountDeck(oneKey(key({ read: (view: View) => view.data(counter), show: () => label("x") })), {  at: MONDAY, world: recording.world });
    running.read(counter);
    await flush();
    expect(recording.fetched).toEqual([counter]);
  });

  it("starts a source once when the mount asks first, then a key starts reading it", async () => {
    const recording = recordingWorld();
    const reading = state({ initial: false, on: { start: () => true } });
    const running = mountDeck(
      oneKey(key({ read: (view: View) => (view.state(reading) ? view.data(counter) : undefined), show: () => label("x") })),
      {  at: MONDAY, world: recording.world },
    );
    running.read(counter);
    await flush();
    expect(recording.fetched).toEqual([counter]);
    running.perform(reading.start());
    running.frame();
    await flush();
    expect(recording.fetched).toEqual([counter]);
  });
});

describe("MountedDeck.perform", () => {
  it("runs an action as a press of the same effect does", () => {
    const pressed = recordingWorld();
    tap(mountDeck(oneKey(key({ show: () => label("x"), tap: openApp("a") })), {  at: MONDAY, world: pressed.world }), 0, 0);

    const performed = recordingWorld();
    mountDeck(oneKey(key({ show: () => label("x") })), {  at: MONDAY, world: performed.world }).perform(openApp("a"));

    expect(performed.runs.map((run) => [run.request.action, run.request.payload, run.request.hasPayload])).toEqual(
      pressed.runs.map((run) => [run.request.action, run.request.payload, run.request.hasPayload]),
    );
  });

  it("runs a list of effects in order and takes nothing as nothing", () => {
    const recording = recordingWorld();
    const running = mountDeck(oneKey(key({ show: () => label("x") })), {  at: MONDAY, world: recording.world });
    running.perform(undefined);
    running.perform([openApp("a"), openUrl("https://example.com/inbox")]);
    expect(recording.runs.map((run) => run.request.action)).toEqual(["openApp", "openUrl"]);
  });

  it("shows a page a press would show", () => {
    const running = mountDeck(
      defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("first", [at(0, 0, key({ show: () => label("a") }))]), page("second", [at(0, 0, key({ show: () => label("b") }))])] }),
      {  at: MONDAY, world: recordingWorld().world },
    );
    expect(running.page).toBe("first");
    running.perform(showPage("second"));
    expect(running.page).toBe("second");
  });

  it("performs a message, changing UI state as a press does", () => {
    const count = state({ initial: 0, on: { up: (n: number) => n + 1 } });
    const running = mountDeck(oneKey(key({ read: (view: View) => view.state(count), show: (n: number) => label(String(n)) })), {  at: MONDAY, world: recordingWorld().world });
    expect(running.key(0, 0).texts).toEqual(["0"]);
    running.perform(count.up());
    expect(running.key(0, 0).texts).toEqual(["1"]);
  });

  it("refuses a different action with a name the deck already fires, whole, as a press does", () => {
    const own = defineActions({ openUrl: action<string>(() => undefined) }).openUrl;
    const recording = recordingWorld();
    const running = mountDeck(
      oneKey(key({ show: () => label("a"), tap: openUrl("omnifocus:///forecast") })),
      {  at: MONDAY, world: recording.world },
    );
    expect(() => { running.perform([openApp("x"), own("y")]); }).toThrow("different action with that name");
    expect(recording.runs).toEqual([]);
  });

  it("refuses a page no page has, as a press does", () => {
    const running = mountDeck(oneKey(key({ show: () => label("x") })), {  at: MONDAY, world: recordingWorld().world });
    expect(() => { running.perform(showPage("nowhere")); }).toThrow('shows the page "nowhere", but no page has that name');
  });
});

describe("a refused set of effects is refused whole", () => {
  const count = state({ initial: 0, on: { up: (n: number) => n + 1 } });

  // Bug (#257): the unknown-page check ran when an effect's turn came, so the effects before it had already started.
  it("perform: an action then an unknown page starts no run", async () => {
    const recording = recordingWorld();
    const running = mountDeck(oneKey(key({ show: () => label("x") })), {  at: MONDAY, world: recording.world });
    expect(() => { running.perform([openApp("a"), showPage("nowhere")]); }).toThrow('shows the page "nowhere"');
    await flush();
    expect(recording.runs).toEqual([]);
    expect(running.handover.openRuns).toBe(0);
    expect(running.page).toBe("p");
  });

  it("perform: a message then an unknown page leaves UI state unchanged", () => {
    const running = mountDeck(oneKey(key({ read: (view: View) => view.state(count), show: (n: number) => label(String(n)) })), {  at: MONDAY, world: recordingWorld().world });
    expect(() => { running.perform([count.up(), showPage("nowhere")]); }).toThrow('shows the page "nowhere"');
    expect(running.key(0, 0).texts).toEqual(["0"]);
  });

  it("a function press: an action then an unknown page starts no run", async () => {
    const recording = recordingWorld();
    const running = mountDeck(oneKey(key({ show: () => label("x"), tap: () => [openApp("a"), showPage("nowhere")] })), {  at: MONDAY, world: recording.world });
    expect(() => { tap(running, 0, 0); }).toThrow('shows the page "nowhere"');
    await flush();
    expect(recording.runs).toEqual([]);
  });

  it("a function press: a message then an unknown page leaves UI state unchanged", () => {
    const running = mountDeck(
      oneKey(key({ read: (view: View) => view.state(count), show: (n: number) => label(String(n)), tap: () => [count.up(), showPage("nowhere")] })),
      {  at: MONDAY, world: recordingWorld().world },
    );
    expect(() => { tap(running, 0, 0); }).toThrow('shows the page "nowhere"');
    expect(running.key(0, 0).texts).toEqual(["0"]);
  });

  it("names who showed the page: the mount's perform, not a press", () => {
    const running = mountDeck(oneKey(key({ show: () => label("x") })), {  at: MONDAY, world: recordingWorld().world });
    expect(() => { running.perform(showPage("nowhere")); }).toThrow("The mount's perform shows the page");
  });
});

describe("effects the deck admits (#257)", () => {
  const impostor = () => defineActions({ openApp: action<string>(() => undefined) }).openApp;

  // Bug: what a run resolves to skipped the page check, so the effects ahead of an unknown page started, nothing was logged, and the refusal escaped the run's then as an unhandled rejection.
  it("drops what a run resolves to whole when one shows a page no page has, and logs why", async () => {
    const recording = recordingWorld();
    const logged: string[] = [];
    const running = mountDeck(oneKey(key({ show: () => label("x"), tap: openApp("a") })), {  at: MONDAY, world: recording.world, log: (line) => logged.push(line) });
    tap(running, 0, 0);
    recording.runs[0]?.work([openApp("b"), showPage("nowhere")]);
    await flush();
    expect(running.page).toBe("p");
    expect(recording.runs).toHaveLength(1);
    expect(logged).toEqual([expect.stringContaining('shows the page "nowhere"')]);
  });

  // Bug: the check loop recorded an action's name before a later page check threw, so a refused set still claimed names.
  it("claims no name for a refused set: a later different action under that name is allowed", () => {
    const recording = recordingWorld();
    const running = mountDeck(oneKey(key({ show: () => label("x") })), {  at: MONDAY, world: recording.world });
    expect(() => { running.perform([openApp("a"), showPage("nowhere")]); }).toThrow("no page has that name");
    expect(() => { running.perform(impostor()("b")); }).not.toThrow();
  });

  it("claims no name for a refused press: a later different action under that name is allowed", () => {
    const recording = recordingWorld();
    const running = mountDeck(oneKey(key({ show: () => label("x"), tap: () => [openApp("a"), showPage("nowhere")] })), {  at: MONDAY, world: recording.world });
    expect(() => { tap(running, 0, 0); }).toThrow("no page has that name");
    expect(() => { running.perform(impostor()("b")); }).not.toThrow();
  });

  it("refuses a press firing a different action under a name perform claimed first", () => {
    const own = impostor();
    const running = mountDeck(oneKey(key({ show: () => label("x"), tap: (): ReturnType<typeof own> => own("p") })), {  at: MONDAY, world: recordingWorld().world });
    running.perform(openApp("a"));
    expect(() => { tap(running, 0, 0); }).toThrow("The mount's perform fires an action named \"openApp\"");
  });

  it("starts no run after stop, from perform or from a press, and counts none open", () => {
    const recording = recordingWorld();
    const running = mountDeck(oneKey(key({ show: () => label("x"), tap: openApp("a") })), {  at: MONDAY, world: recording.world });
    running.stop();
    expect(() => { running.perform(openApp("b")); }).toThrow("The deck has stopped");
    expect(() => { tap(running, 0, 0); }).toThrow("The deck has stopped");
    expect(recording.runs).toEqual([]);
    expect(running.handover.openRuns).toBe(0);
  });

  it("refuses a source whose name another source of the deck has, through read", () => {
    const twin = defineSource({ name: "counter", shape: { n: "integer" }, fetch: () => Promise.resolve({ n: 1 }) });
    const running = mountDeck(oneKey(key({ show: () => label("x") })), {  at: MONDAY, world: recordingWorld().world });
    running.read(counter);
    expect(() => running.read(twin)).toThrow('Two sources or feeds are named "counter"');
  });
});

describe("effects and reads at the edges (#257)", () => {
  const sameName = () => defineActions({ openApp: action<string>(() => undefined) }).openApp;
  const { launch } = defineActions({ launch: action<string>(() => undefined) });
  const otherLaunch = () => defineActions({ launch: action<string>(() => undefined) }).launch;

  it("drops what a run resolves to when it fires a different action under a name the deck already fires", async () => {
    const recording = recordingWorld();
    const logged: string[] = [];
    const running = mountDeck(oneKey(key({ show: () => label("x"), tap: openApp("a") })), {  at: MONDAY, world: recording.world, log: (line) => logged.push(line) });
    tap(running, 0, 0);
    recording.runs[0]?.work(sameName()("b"));
    await flush();
    expect(recording.runs).toHaveLength(1);
    expect(logged).toEqual([expect.stringContaining("different action with that name")]);
  });

  it("records a name that what a run resolves to claims: a later different action under it is refused", async () => {
    const recording = recordingWorld();
    const running = mountDeck(oneKey(key({ show: () => label("x"), tap: openApp("a") })), {  at: MONDAY, world: recording.world });
    tap(running, 0, 0);
    recording.runs[0]?.work(launch("b"));
    await flush();
    expect(recording.runs.map((run) => run.request.action)).toEqual(["openApp", "launch"]);
    expect(() => { running.perform(otherLaunch()("c")); }).toThrow("The run of openApp fires an action named \"launch\"");
  });

  it("refuses two different actions under one name in one set, performing nothing", () => {
    const recording = recordingWorld();
    const running = mountDeck(oneKey(key({ show: () => label("x") })), {  at: MONDAY, world: recording.world });
    expect(() => { running.perform([openApp("a"), sameName()("b")]); }).toThrow("different action with that name");
    expect(recording.runs).toEqual([]);
  });

  it("starts nothing from a run that settles after stop", async () => {
    const recording = recordingWorld();
    const logged: string[] = [];
    const running = mountDeck(oneKey(key({ show: () => label("x"), tap: openApp("a") })), {  at: MONDAY, world: recording.world, log: (line) => logged.push(line) });
    tap(running, 0, 0);
    running.stop();
    recording.runs[0]?.work(launch("b"));
    await flush();
    expect(recording.runs).toHaveLength(1);
    expect(logged).toEqual([]);
  });

  it("starts a feed no key reads, once", async () => {
    const quiet = defineFeed({ name: "quiet", shape: { n: "integer" }, keep: 3, connect: () => new Promise(() => undefined) });
    const recording = recordingWorld();
    const running = mountDeck(oneKey(key({ show: () => label("x") })), {  at: MONDAY, world: recording.world });
    running.read(quiet);
    running.read(quiet);
    await flush();
    expect(recording.connected.map(({ feed }) => feed)).toEqual([quiet]);
  });

  it("throws on read after stop, not an empty reading that looks like a source waiting", () => {
    const running = mountDeck(oneKey(key({ show: () => label("x") })), {  at: MONDAY, world: recordingWorld().world });
    running.stop();
    expect(() => running.read(counter)).toThrow("The deck has stopped, so it reads nothing");
  });

  it("refuses an empty set after stop, as every set", () => {
    const running = mountDeck(oneKey(key({ show: () => label("x") })), {  at: MONDAY, world: recordingWorld().world });
    running.stop();
    expect(() => { running.perform(undefined); }).toThrow("The deck has stopped, so the mount's perform does nothing");
  });
});

describe("a press after stop (#257)", () => {
  it("is silent for a key with no tap", () => {
    const running = mountDeck(oneKey(key({ show: () => label("x") })), {  at: MONDAY, world: recordingWorld().world });
    running.stop();
    expect(() => { tap(running, 0, 0); }).not.toThrow();
  });

  it("throws for a key whose function tap returns undefined", () => {
    const running = mountDeck(oneKey(key({ show: () => label("x"), tap: (): undefined => undefined })), {  at: MONDAY, world: recordingWorld().world });
    running.stop();
    expect(() => { tap(running, 0, 0); }).toThrow("The deck has stopped");
  });

  it("leaves pageShown, advanceTo and frame working: the page, the clock and the frame change", () => {
    const running = mountDeck(
      defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("first", [at(0, 0, key({ show: () => label("a") }))]), page("second", [at(0, 0, key({ show: () => label("b") }))])] }),
      {  at: MONDAY, world: recordingWorld().world },
    );
    running.stop();
    running.pageShown("second");
    expect(running.page).toBe("second");
    expect(running.frame().page).toBe("second");
    running.advanceTo(new Date(MONDAY.getTime() + 60_000));
    expect(running.clock.getTime()).toBe(MONDAY.getTime() + 60_000);
  });

  /** A deck with a key, and a dial 1 with a turn and a tap that fire actions. */
  const withDial = () =>
    mountDeck(
      defineDeck({
        device: STREAM_DECK_PLUS_XL,
        pages: [page("p", [at(0, 0, key({ show: () => label("k"), down: openApp("d") }))])],
        dials: { 1: dial({ show: () => label("d"), turn: () => openApp("t"), tap: openApp("s") }) },
      }),
      {  at: MONDAY, world: recordingWorld().world },
    );

  it("throws on keyDown for a key with a down", () => {
    const running = withDial();
    running.stop();
    expect(() => { running.keyDown(0, 0); }).toThrow("The deck has stopped");
  });

  it("throws on dialTurn for a dial with a turn", () => {
    const running = withDial();
    running.stop();
    expect(() => { running.dialTurn(1, 1); }).toThrow("The deck has stopped");
  });

  it("throws on touch for a dial with a tap", () => {
    const running = withDial();
    running.stop();
    expect(() => { running.touch(1); }).toThrow("The deck has stopped");
  });
});

describe("a run's follow-on message whose handler throws (#257)", () => {
  // Bug: a follow-on message whose handler threw escaped the run's then as an unhandled rejection. Also guards two mutants: catching per effect (the effect after the throw still runs), and returning from the catch without calling changed().
  it("logs it prefixed with the run, keeps the effects ahead of it, drops those after it, tells the surface, and leaves no unhandled rejection", async () => {
    const boom = state({ initial: 0, on: { go: (): number => { throw new Error("handler exploded"); } } });
    const recording = recordingWorld();
    const logged: string[] = [];
    const unhandled: unknown[] = [];
    let changed = 0;
    const listener = (reason: unknown) => { unhandled.push(reason); };
    process.on("unhandledRejection", listener);
    let running;
    try {
      running = mountDeck(
        defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, key({ show: () => label("x"), tap: openApp("a") }))]), page("q", [])] }),
        {  at: MONDAY, world: recording.world, log: (line) => logged.push(line), changed: () => { changed += 1; } },
      );
      tap(running, 0, 0);
      const before = changed;
      recording.runs[0]?.work([openApp("b"), boom.go(), showPage("q")]);
      await flush();
      await flush();
      expect(changed).toBeGreaterThan(before);
    } finally {
      process.off("unhandledRejection", listener);
    }
    expect(unhandled).toEqual([]);
    expect(recording.runs).toHaveLength(2); // a, and b which ran ahead of the throw
    expect(running.page).toBe("p"); // showPage("q") after the throw was dropped
    expect(logged).toEqual(["the run of openApp: handler exploded"]);
  });
});
