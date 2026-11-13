/**
 * A follow-on (`ActionDo.whenWorked`) as the runtime performs it: only
 * once the run has worked, after what the run resolves to and admitted apart
 * from it; checked for its pages and action names with the press that holds
 * it, at mount for a value press on a placed control and when pressed
 * otherwise, but claiming its action names only once it is admitted. Each expected
 * value is written from the TSDoc of `ActionDo.whenWorked`, `Run`, and the
 * refusals listed on `MountedDeck` and `MountOptions.log`.
 *
 * @see ../../src/types.ts `ActionDo.whenWorked`
 * @see ../../src/runtime.ts `MountedDeck`, `MountOptions.log`
 */
import { describe, expect, it } from "vitest";

import { action, at, container, defineActions, defineKeptSource, key, mountDeck, showPage, state, type Do, type DueWork, type Effects, type Press } from "../../src/index.js";
import { doTarget, makeDo } from "../../src/actions.js";
import { MONDAY, flush, label, oneKey, onePage, openApp, recordingWorld, tap } from "./helpers.js";

const { launch } = defineActions({ launch: action<string>(() => undefined) });

/** A deck with one key whose tap is `tap`, on a recording world, with what it logs. */
function deckWith(tapEffects: Effects | (() => Effects)) {
  const recording = recordingWorld();
  const logged: string[] = [];
  const running = mountDeck(oneKey(key({ show: () => label("x"), tap: tapEffects })), { at: MONDAY, world: recording.world, log: (line) => logged.push(line) });
  const started = () => recording.runs.map(({ request }) => `${request.action} ${String(request.payload)}`);
  return { recording, logged, running, started };
}

describe("whenWorked", () => {
  it("throws a TypeError naming whenWorked for a value that no action, message or showPage made", () => {
    expect(() => openApp("a").whenWorked({ kind: "do" })).toThrow(TypeError);
    expect(() => openApp("a").whenWorked([launch("b"), { kind: "do" }])).toThrow(/^whenWorked was given a value that no action, UI state message or showPage made/);
  });

  it("takes a falsy value, as a press does, as no follow-on: `cond && effect` with cond false", async () => {
    for (const nothing of [false, null, "", 0] as const) {
      // @ts-expect-error A follow-on is typed as a press's effects are; a falsy value from `cond && effect` is still nothing at run time, as in a press.
      const { running, recording, started, logged } = deckWith(openApp("a").whenWorked(nothing));
      tap(running, 0, 0);
      recording.runs[0]?.work();
      await flush();
      expect(started()).toEqual(["openApp a"]);
      expect(logged).toEqual([]);
    }
  });

  it("leaves a Do comparing equal to any other Do, with or without a follow-on", () => {
    expect(openApp("a")).toEqual(showPage("p"));
    expect(openApp("a").whenWorked(launch("b"))).toEqual(showPage("p"));
  });

  it("exists only on the Do an action call makes, and not on the Do it returns: a follow-on is given once", () => {
    const mode = state({ initial: 0, on: { end: () => 1 } });
    // @ts-expect-error A message starts no run, so there is nothing for a follow-on to wait on.
    expect(mode.end().whenWorked).toBeUndefined();
    // @ts-expect-error A page shown starts no run either.
    expect(showPage("p").whenWorked).toBeUndefined();
    const followed: Do = openApp("a").whenWorked(launch("b"));
    // @ts-expect-error The Do whenWorked returns carries its follow-on already.
    expect(followed.whenWorked).toBeUndefined();
  });

  it("is on every action's Do: the plain Do maker takes a message or a page, never an action", () => {
    const target = doTarget(openApp("a"));
    expect(target.kind).toBe("action");
    if (target.kind !== "action") return;
    // @ts-expect-error An action's Do is made with whenWorked; the plain maker refuses an action target, so none is made without it.
    makeDo(target, "a", true);
  });

  it("takes nothing, or an empty list, as no follow-on: the run works and nothing more starts", async () => {
    for (const nothing of [undefined, []] as const) {
      const { running, recording, started, logged } = deckWith(openApp("a").whenWorked(nothing));
      tap(running, 0, 0);
      recording.runs[0]?.work();
      await flush();
      expect(started()).toEqual(["openApp a"]);
      expect(logged).toEqual([]);
    }
  });
});

describe("a run's follow-on", () => {
  for (const outcome of ["worked", "failed"] as const) {
    it(`belongs to a due run: ${outcome === "worked" ? "follows its results once it works" : "is dropped when it fails"}`, async () => {
      // The future kept end starts the run without a press. Follow-ons
      // have the same success and failure contract at either entry.
      const reminder = defineKeptSource({
        name: "reminder",
        shape: { ended: "boolean" },
        initial: { ended: false },
        due: ({ ended }): DueWork | undefined => ended ? undefined : { at: MONDAY, perform: () => endReminder().whenWorked(launch("follow-on")) },
      });
      const { endReminder } = defineActions({ endReminder: action(() => undefined, { expect: () => reminder.patch(() => ({ ended: true })) }) });
      const recording = recordingWorld();
      const logged: string[] = [];
      const running = mountDeck(oneKey(key({ read: (view) => view.data(reminder), show: () => label("reminder") })), { at: new Date(MONDAY.getTime() - 1_000), world: recording.world, log: (line) => logged.push(line) });
      await flush();
      running.advanceTo(MONDAY);
      await flush();
      expect(recording.runs.map(({ request }) => request.action)).toEqual(["endReminder"]);
      expect(running.openRuns).toBe(1);
      if (outcome === "worked") recording.runs[0]?.work(launch("result"));
      else recording.runs[0]?.fail("could not end");
      await flush();
      expect(recording.runs.map(({ request }) => [request.action, request.payload])).toEqual(outcome === "worked"
        ? [["endReminder", undefined], ["launch", "result"], ["launch", "follow-on"]]
        : [["endReminder", undefined]]);
      expect(logged).toEqual(outcome === "worked" ? [] : ["endReminder failed: could not end", `reminder: what was due at ${MONDAY.toISOString()} was not performed: endReminder failed: could not end`]);
    });
  }

  it("is performed after what the run resolves to, in order", async () => {
    const { running, recording, started } = deckWith(openApp("a").whenWorked([launch("c"), launch("d")]));
    tap(running, 0, 0);
    expect(started()).toEqual(["openApp a"]);
    recording.runs[0]?.work(launch("b"));
    await flush();
    expect(started()).toEqual(["openApp a", "launch b", "launch c", "launch d"]);
  });

  it("is admitted apart from what the run resolves to: a refused follow-on is logged on its own and never drops the run's results", async () => {
    const { strict } = defineActions({ strict: action(() => undefined, { expect: () => { throw new Error("expect refused"); } }) });
    const { running, recording, started, logged } = deckWith(openApp("a").whenWorked([launch("c"), strict()]));
    tap(running, 0, 0);
    recording.runs[0]?.work(launch("b"));
    await flush();
    expect(started()).toEqual(["openApp a", "launch b"]);
    expect(logged).toEqual(["the follow-on of openApp: expect refused"]);
  });

  it("is performed when what the run resolves to is refused: the run has worked, and its results are logged as the run's", async () => {
    const { running, recording, started, logged } = deckWith(openApp("a").whenWorked(launch("c")));
    tap(running, 0, 0);
    recording.runs[0]?.work(showPage("nowhere"));
    await flush();
    expect(started()).toEqual(["openApp a", "launch c"]);
    expect(logged).toEqual(['the run of openApp: What the run resolved to shows the page "nowhere", but no page has that name. The pages are "p".']);
  });

  it("is performed when a message the run resolves to has a handler that throws: the run has worked, and the throw is logged as the run's", async () => {
    const broken = state({ initial: 0, on: { bump: (): number => { throw new Error("the handler broke"); } } });
    const { running, recording, started, logged } = deckWith(openApp("a").whenWorked(launch("c")));
    tap(running, 0, 0);
    recording.runs[0]?.work(broken.bump());
    await flush();
    expect(started()).toEqual(["openApp a", "launch c"]);
    expect(logged).toEqual(["the run of openApp: the handler broke"]);
  });

  describe("never drops what the run resolves to over an action name it shares with it", () => {
    /** Two different actions, each named chime, as two groups that each define one would make. */
    const resultChime = defineActions({ chime: action<string>(() => undefined) }).chime;
    const followOnChime = defineActions({ chime: action<string>(() => undefined) }).chime;

    for (const [spelling, press] of [
      ["a function", () => openApp("a").whenWorked(followOnChime("follow-on"))],
      ["a value", openApp("a").whenWorked(followOnChime("follow-on"))],
    ] as const) {
      it(`in a press written as ${spelling}: the run's results come first and the follow-on is refused on its own`, async () => {
        const { running, recording, started, logged } = deckWith(press);
        tap(running, 0, 0);
        recording.runs[0]?.work(resultChime("result"));
        await flush();
        expect(started()).toEqual(["openApp a", "chime result"]);
        expect(logged).toHaveLength(1);
        expect(logged[0]).toMatch(/^the follow-on of openApp: The run of openApp fires an action named "chime", and an effect of the follow-on fires a different action with that name\./);
      });
    }
  });

  it("is refused at its admission, and logged, when a later press fired a different action under one of its names while its run was open", async () => {
    const chime = defineActions({ chime: action<string>(() => undefined) }).chime;
    const otherChime = defineActions({ chime: action<string>(() => undefined) }).chime;
    const recording = recordingWorld();
    const logged: string[] = [];
    const running = mountDeck(onePage(at(0, 0, key({ show: () => label("x"), tap: () => openApp("a").whenWorked(chime("follow-on")) })), at(0, 1, key({ show: () => label("y"), tap: () => otherChime("press") }))), {
      at: MONDAY,
      world: recording.world,
      log: (line) => logged.push(line),
    });
    tap(running, 0, 0);
    // The follow-on's names are checked with its press but claimed only at its admission, so this press is not refused.
    tap(running, 0, 1);
    recording.runs[0]?.work();
    await flush();
    expect(recording.runs.map(({ request }) => `${request.action} ${String(request.payload)}`)).toEqual(["openApp a", "chime press"]);
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatch(/^the follow-on of openApp: The key at p 0,1 fires an action named "chime", and an effect of the follow-on fires a different action with that name\./);
  });

  it("waits for its run however long the run takes", async () => {
    const { running, recording, started } = deckWith(openApp("a").whenWorked(launch("c")));
    tap(running, 0, 0);
    running.advanceTo(new Date(MONDAY.getTime() + 25 * 60_000));
    await flush();
    expect(started()).toEqual(["openApp a"]);
    recording.runs[0]?.work();
    await flush();
    expect(started()).toEqual(["openApp a", "launch c"]);
  });

  it("logs a follow-on message whose handler throws as the follow-on's, after the effects ahead of it ran", async () => {
    const broken = state({ initial: 0, on: { bump: (): number => { throw new Error("the handler broke"); } } });
    const { running, recording, started, logged } = deckWith(() => openApp("a").whenWorked([launch("b"), broken.bump(), launch("c")]));
    tap(running, 0, 0);
    recording.runs[0]?.work();
    await flush();
    expect(started()).toEqual(["openApp a", "launch b"]);
    expect(logged).toEqual(["the follow-on of openApp: the handler broke"]);
  });

  it("may hold an action with a follow-on of its own, performed once that run has worked", async () => {
    const { running, recording, started } = deckWith(openApp("a").whenWorked(launch("b").whenWorked(launch("c"))));
    tap(running, 0, 0);
    recording.runs[0]?.work();
    await flush();
    expect(started()).toEqual(["openApp a", "launch b"]);
    recording.runs[1]?.work();
    await flush();
    expect(started()).toEqual(["openApp a", "launch b", "launch c"]);
  });

  it("is not performed when its run was superseded, even if that run ignores the abort and still works", async () => {
    const { leave, rejoin } = defineActions({ exclusive: true }, { leave: action(() => undefined), rejoin: action(() => undefined) });
    const { running, recording, started, logged } = deckWith(leave().whenWorked(launch("after leaving")));
    tap(running, 0, 0);
    running.perform(rejoin());
    expect(recording.runs[0]?.request.context.signal.aborted).toBe(true);
    // Leaving finishes anyway, after Rejoin was pressed: the deck has dropped its run, so its follow-on stays unperformed.
    recording.runs[0]?.work();
    await flush();
    expect(started()).toEqual(["leave undefined", "rejoin undefined"]);
    expect(logged).toEqual([]);
  });

  it("is not performed when the deck stops before the run has worked", async () => {
    const { running, recording, started, logged } = deckWith(openApp("a").whenWorked(launch("b")));
    tap(running, 0, 0);
    running.stop();
    recording.runs[0]?.work();
    await flush();
    expect(started()).toEqual(["openApp a"]);
    expect(logged).toEqual([]);
  });

  it("is performed by perform's effects as by a press's", async () => {
    const { running, recording, started } = deckWith(undefined);
    running.perform(openApp("a").whenWorked(launch("b")));
    recording.runs[0]?.work();
    await flush();
    expect(started()).toEqual(["openApp a", "launch b"]);
  });
});

describe("a follow-on, checked when its press is admitted", () => {
  /** A deck whose keys at row 0 have these taps, in order, on a recording world. */
  function deckOf(...taps: readonly Press<unknown>[]) {
    const recording = recordingWorld();
    const running = mountDeck(onePage(...taps.map((each, column) => at(0, column, key({ show: () => label("x"), tap: each })))), { at: MONDAY, world: recording.world });
    const started = () => recording.runs.map(({ request }) => request.action);
    return { recording, running, started };
  }

  it("refuses a press written as a function whose follow-on shows a page no page has, before any run starts", () => {
    const { running, started } = deckOf(() => [launch("b"), openApp("a").whenWorked(showPage("nowhere"))]);
    expect(() => { tap(running, 0, 0); }).toThrow('A follow-on in the key at p 0,0 shows the page "nowhere", but no page has that name.');
    expect(started()).toEqual([]);
  });

  it("refuses a press written as a value, in a container's content that mount cannot read, whose follow-on shows a page no page has", () => {
    const recording = recordingWorld();
    const row = container({ area: { rows: 1, columns: 1 }, shows: () => "open", content: () => [key({ show: () => label("x"), tap: openApp("a").whenWorked(showPage("nowhere")) })] });
    const running = mountDeck(onePage(at(0, 0, row)), { at: MONDAY, world: recording.world });
    expect(() => { tap(running, 0, 0); }).toThrow('A follow-on in the key at p 0,0 shows the page "nowhere"');
    expect(recording.runs).toEqual([]);
  });

  it("refuses a press whose follow-on, two deep, fires a different action under a name the deck already fires", () => {
    const other = defineActions({ launch: action<string>(() => undefined) }).launch;
    const { running, started } = deckOf(launch("x"), () => openApp("a").whenWorked(openApp("b").whenWorked(other("c"))));
    expect(() => { tap(running, 0, 1); }).toThrow('The key at p 0,0 fires an action named "launch", and a follow-on in the key at p 0,1 fires a different action with that name.');
    expect(started()).toEqual([]);
  });

  it("leaves nothing behind when it refuses the press: no exclusive run is superseded and no action name of the press or its follow-on is claimed", () => {
    const { leave, rejoin } = defineActions({ exclusive: true }, { leave: action(() => undefined), rejoin: action(() => undefined) });
    const { chime } = defineActions({ chime: action(() => undefined) });
    const otherChime = defineActions({ chime: action(() => undefined) }).chime;
    const otherRejoin = defineActions({ rejoin: action(() => undefined) }).rejoin;
    const { recording, running, started } = deckOf(
      () => leave(),
      () => rejoin().whenWorked([chime(), showPage("nowhere")]),
      () => otherChime(),
      () => otherRejoin(),
    );
    tap(running, 0, 0);
    expect(() => { tap(running, 0, 1); }).toThrow('shows the page "nowhere"');
    expect(recording.runs[0]?.request.context.signal.aborted).toBe(false);
    // The refused press claimed no name, its own or its follow-on's, so a different action named chime, and one named rejoin, are still free to fire.
    tap(running, 0, 2);
    tap(running, 0, 3);
    expect(started()).toEqual(["leave", "chime", "rejoin"]);
  });
});

describe("a follow-on in a press that is a value, read at mount", () => {
  it("refuses a key placed twice whose press's follow-on sends a message", () => {
    const mode = state({ initial: 0, on: { end: () => 1 } });
    const leave = key({ show: () => label("x"), tap: openApp("a").whenWorked(mode.end()) });
    expect(() => mountDeck(onePage(at(0, 0, leave), at(0, 1, leave)), { at: MONDAY, world: recordingWorld().world })).toThrow(
      "The key at p 0,0 is also at p 0,1, and its presses change UI state",
    );
  });

  it("refuses a key placed twice whose message is two follow-ons deep", () => {
    const mode = state({ initial: 0, on: { end: () => 1 } });
    const leave = key({ show: () => label("x"), tap: openApp("a").whenWorked(launch("b").whenWorked(mode.end())) });
    expect(() => mountDeck(onePage(at(0, 0, leave), at(0, 1, leave)), { at: MONDAY, world: recordingWorld().world })).toThrow(
      "The key at p 0,0 is also at p 0,1, and its presses change UI state",
    );
  });

  it("refuses a follow-on that shows a page no page has, naming the follow-on", () => {
    expect(() => mountDeck(oneKey(key({ show: () => label("x"), tap: openApp("a").whenWorked(showPage("nowhere")) })), { at: MONDAY, world: recordingWorld().world })).toThrow(
      'A follow-on in the key at p 0,0 shows the page "nowhere"',
    );
  });

  it("refuses a follow-on that fires a different action under a name the press already fires", () => {
    const other = defineActions({ openApp: action<string>(() => undefined) }).openApp;
    expect(() => mountDeck(oneKey(key({ show: () => label("x"), tap: openApp("a").whenWorked(other("b")) })), { at: MONDAY, world: recordingWorld().world })).toThrow(
      'The key at p 0,0 fires an action named "openApp", and a follow-on in the key at p 0,0 fires a different action with that name.',
    );
  });

  it("refuses two follow-ons, on different keys, that fire different actions under one name, whichever key is read first", () => {
    const chimeA = defineActions({ chime: action(() => undefined) }).chime;
    const chimeB = defineActions({ chime: action(() => undefined) }).chime;
    const mount = (first: Do, second: Do) =>
      mountDeck(onePage(at(0, 0, key({ show: () => label("x"), tap: first })), at(0, 1, key({ show: () => label("y"), tap: second }))), { at: MONDAY, world: recordingWorld().world });
    expect(() => mount(openApp("a").whenWorked(chimeA()), openApp("b").whenWorked(chimeB()))).toThrow('fires an action named "chime"');
    expect(() => mount(openApp("a").whenWorked(chimeA()), chimeB())).toThrow('fires an action named "chime"');
    expect(() => mount(chimeB(), openApp("a").whenWorked(chimeA()))).toThrow('fires an action named "chime"');
  });

  it("accepts a key placed twice whose follow-on only fires actions and shows pages", () => {
    const go = key({ show: () => label("x"), tap: openApp("a").whenWorked([launch("b"), showPage("p")]) });
    expect(() => mountDeck(onePage(at(0, 0, go), at(0, 1, go)), { at: MONDAY, world: recordingWorld().world })).not.toThrow();
  });
});
