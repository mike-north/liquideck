/**
 * A refused press leaves nothing behind: whatever a press, a mount's
 * `perform` or what a run resolves to is refused for, no effect of the set
 * is performed, no expected change is left laid over a source, and no open run
 * of an exclusive group is superseded. The set is the same whichever way it is
 * delivered, so each case is delivered through a key, through `perform`, and
 * as what a run resolves to.
 *
 * Bug (#260): `startRun` changed state (superseded an exclusive group's open
 * runs, laid overlays) before calls that can throw (`expect`, then a source
 * whose name another source already has), so a refusal partway left state
 * behind and the effects ahead of it had already run.
 */
import { describe, expect, it } from "vitest";

import { action, at, defineActions, defineSource, key, mountDeck, showPage, type Do, type Effects, type MountedDeck } from "../../src/index.js";
import { MONDAY, flush, label, onePage, recordingWorld, tap, type RecordingWorld } from "./helpers.js";

const fetch = () => Promise.resolve({ n: 0 });
const twoSources = (name: string) => ({
  seen: defineSource({ name, shape: { n: "integer" }, fetch }),
  clashing: defineSource({ name, shape: { n: "integer" }, fetch }),
});

type Delivery = "a key" | "perform" | "what a run resolves to";
const deliveries: readonly Delivery[] = ["a key", "perform", "what a run resolves to"];

interface Scenario {
  readonly running: MountedDeck;
  readonly world: RecordingWorld;
  readonly logged: string[];
  /** Deliver the refused set `[mark, ...refused]`; returns what a caller sees thrown, or undefined when nothing can throw to a caller. */
  deliver(): Promise<unknown>;
}

/** The actions' names that reached the world, in order. */
const performed = (world: RecordingWorld) => world.runs.map((run) => run.request.action);

/** The name of the page `onePage` makes. */
const PAGE = "p";

const { mark } = defineActions({ mark: action(() => undefined) });

function scenario(delivery: Delivery, refused: () => readonly Do[], extra: readonly Effects[] = []): Scenario {
  const world = recordingWorld();
  const logged: string[] = [];
  const { chain } = defineActions({ chain: action(() => undefined) });
  const set = (): Effects => [mark(), ...refused()];
  const placements = [
    at(0, 0, key({ show: () => label("a"), tap: () => set() })),
    at(0, 1, key({ show: () => label("c"), tap: chain() })),
    ...extra.map((effects, column) => at(1, column, key({ show: () => label("x"), tap: () => effects }))),
  ];
  const running = mountDeck(onePage(...placements), {  at: MONDAY, world: world.world, log: (line) => { logged.push(line); } });
  const deliver = async (): Promise<unknown> => {
    try {
      if (delivery === "a key") tap(running, 0, 0);
      else if (delivery === "perform") running.perform(set());
      else {
        tap(running, 0, 1);
        const run = world.runs.at(-1);
        if (run === undefined) throw new Error("The chaining run did not start.");
        run.work(set());
        await flush();
      }
    } catch (error) {
      return error;
    }
    return undefined;
  };
  return { running, world, logged, deliver };
}

describe.each(deliveries)("a refused set delivered through %s", (delivery) => {
  describe("whose expected change names a source another source already is named", () => {
    // Case 1: the first source's overlay was laid, then the second refused.
    const { seen, clashing } = twoSources("dup");
    const first = defineSource({ name: "first", shape: { n: "integer" }, fetch });
    const { stamp } = defineActions({ stamp: action(() => undefined, { expect: () => [first.patch(() => ({ n: 1 })), clashing.patch(() => ({ n: 2 }))] }) });
    const refusal = 'Two sources or feeds are named "dup"';

    it("leaves no expected change on the first source and performs none of the set", async () => {
      const s = scenario(delivery, () => [stamp()], []);
      // The deck already reads a different source named "dup".
      s.running.read(seen);
      const before = s.running.read(first);
      const thrown = await s.deliver();
      if (delivery === "what a run resolves to") {
        expect(s.logged).toContain(`the run of chain: ${refusal}. Give each source and feed its own name.`);
      } else {
        expect(String(thrown)).toContain(refusal);
      }
      expect(s.running.read(first)).toEqual(before);
      expect(s.running.read(first).expected).toBe(false);
      expect(performed(s.world)).not.toContain("mark");
      expect(performed(s.world)).not.toContain("stamp");
    });
  });

  describe("whose expected changes name two sources the deck has not read, with one name", () => {
    // Case 3: both sources are new to the deck, so only the set's own names can clash.
    const one = defineSource({ name: "fresh", shape: { n: "integer" }, fetch });
    const two = defineSource({ name: "fresh", shape: { n: "integer" }, fetch });
    const { first, second } = defineActions({
      first: action(() => undefined, { expect: () => [one.patch(() => ({ n: 1 }))] }),
      second: action(() => undefined, { expect: () => [two.patch(() => ({ n: 2 }))] }),
    });
    const refusal = 'Two sources or feeds are named "fresh"';

    it("performs none of the set and lays no expected change", async () => {
      const s = scenario(delivery, () => [first(), second()]);
      const thrown = await s.deliver();
      if (delivery === "what a run resolves to") {
        expect(s.logged).toContain(`the run of chain: ${refusal}. Give each source and feed its own name.`);
      } else {
        expect(String(thrown)).toContain(refusal);
      }
      expect(performed(s.world)).not.toContain("mark");
      expect(performed(s.world)).not.toContain("first");
      expect(performed(s.world)).not.toContain("second");
      expect(s.running.read(one).expected).toBe(false);
      expect(s.running.handover.openRuns).toBe(0);
    });
  });

  describe("whose action's expect throws in an exclusive group with an open run", () => {
    // Case 2: the group's open runs were superseded before expect threw.
    const { hold, refusing } = defineActions({ exclusive: true }, {
      hold: action(() => undefined),
      refusing: action(() => undefined, {
        expect: () => {
          throw new Error("expect refused");
        },
      }),
    });

    it("leaves the group's open run open and performs none of the set", async () => {
      const s = scenario(delivery, () => [refusing()], [hold()]);
      tap(s.running, 1, 0);
      expect(performed(s.world)).toEqual(["hold"]);
      expect(s.running.handover.openRuns).toBe(1);
      const thrown = await s.deliver();
      if (delivery === "what a run resolves to") {
        expect(s.logged).toContain("the run of chain: expect refused");
      } else {
        expect(String(thrown)).toContain("expect refused");
      }
      const holdRun = s.world.runs.find((run) => run.request.action === "hold");
      expect(holdRun?.request.context.signal.aborted).toBe(false);
      expect(s.running.handover.openRuns).toBe(1);
      expect(performed(s.world)).not.toContain("mark");
      expect(performed(s.world)).not.toContain("refusing");
    });
  });
});

describe("a refused run's follow-on set is logged in one form", () => {
  it("names the run before an unknown page", async () => {
    const s = scenario("what a run resolves to", () => [showPage("nope")]);
    await s.deliver();
    expect(s.logged).toEqual([`the run of chain: What the run resolved to shows the page "nope", but no page has that name. The pages are "${PAGE}".`]);
    expect(performed(s.world)).toEqual(["chain"]);
  });

  it("words a clash between two actions of what one run resolves to without naming the run twice", async () => {
    const { hold } = defineActions({ hold: action(() => undefined) });
    const { hold: other } = defineActions({ hold: action(() => undefined) });
    const s = scenario("what a run resolves to", () => [hold(), other()]);
    await s.deliver();
    expect(s.logged).toEqual([
      'the run of chain: What the run resolved to fires an action named "hold", and what the run resolved to fires a different action with that name. The deck tells actions apart by name, in what a test sees fired, in failRun and in its log, so give one of them another name where it is made with defineActions.',
    ]);
    expect(performed(s.world)).toEqual(["chain"]);
  });

  it("names the run before an action name the deck already fires for a different action", async () => {
    const { hold } = defineActions({ hold: action(() => undefined) });
    const { hold: other } = defineActions({ hold: action(() => undefined) });
    const s = scenario("what a run resolves to", () => [other()], [hold()]);
    tap(s.running, 1, 0);
    await s.deliver();
    expect(s.logged).toEqual([
      'the run of chain: The key at p 1,0 fires an action named "hold", and what the run resolved to fires a different action with that name. The deck tells actions apart by name, in what a test sees fired, in failRun and in its log, so give one of them another name where it is made with defineActions.',
    ]);
    expect(performed(s.world)).toEqual(["hold", "chain"]);
  });
});

describe("a refused press or perform throws what the author's expect threw", () => {
  class AuthorError extends Error {}
  const thrownByExpect = new AuthorError("boom");
  const { throwing, unpatched } = defineActions({
    throwing: action(() => undefined, { expect: () => { throw thrownByExpect; } }),
    unpatched: action(() => undefined, { expect: () => [{ source: "weather" }] }),
  });

  it.each(["a key", "perform"] as const)("rethrows the same error object from %s", (delivery) => {
    const s = scenario(delivery, () => [throwing()]);
    let caught: unknown;
    try {
      if (delivery === "a key") tap(s.running, 0, 0);
      else s.running.perform([throwing()]);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBe(thrownByExpect);
  });

  it.each(["a key", "perform"] as const)("rethrows the TypeError for an expected change no patch made from %s", (delivery) => {
    const s = scenario(delivery, () => [unpatched()]);
    let caught: unknown;
    try {
      if (delivery === "a key") tap(s.running, 0, 0);
      else s.running.perform([unpatched()]);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(TypeError);
    expect((caught as Error).message).toBe('An expected change for "weather" was not made by its source\'s patch.');
  });
});
