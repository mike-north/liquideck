/**
 * UI state's owners and lifetimes, from decision 2 of the simplification
 * pass.
 *
 * - The owner is where `state(...)` is called: the deck (module scope or a
 *   factory) or a container's content. A value lives in the running deck,
 *   so two decks running the same module each have their own.
 * - The three lifetimes: until changed; until it expires (snapped up to the
 *   beat unless `exact`); until the owning container closes, or shows a
 *   different item. A source's reports never reset UI state: `clearedBy`,
 *   which reset it on every report whether or not the data changed, is
 *   gone (architecture review, finding 7).
 *
 * @see docs/research/paradigm-simplification.md, section 2, decision 2
 */
import { describe, expect, it } from "vitest";

import { at, container, defineSource, exact, key, mountDeck, state, type Do, type Message, type StateRef } from "../../src/index.js";
import { MONDAY, flush, label, later, onePage, oneKey, recordingWorld, tap } from "./helpers.js";

const mount = (deck: Parameters<typeof mountDeck>[0]) => mountDeck(deck, {  at: MONDAY, world: recordingWorld().world });

/** A key that shows a state's value and sends `message` on a tap. */
const showing = <S>(ref: StateRef<S>, tap: Do) =>
  key({ read: (view) => view.state(ref), show: (value) => label(String(value)), tap });

/** A state holding a string, set by a message. */
const word = (spec: { readonly expires?: (value: string) => Date | undefined } = {}) =>
  state({ initial: "initial", on: { set: (_value: string, { payload }: Message<string>) => payload }, ...spec });

const setTo = (ref: ReturnType<typeof word>, value: string) => ref.set(value);

describe("until changed", () => {
  it("keeps a value set by a message however long the deck runs", () => {
    const held = word();
    const running = mount(oneKey(showing(held, setTo(held, "set"))));
    tap(running, 0, 0);
    running.advanceTo(later(24 * 60 * 60_000));
    expect(running.key(0, 0).texts).toEqual(["set"]);
  });
});

describe("expires", () => {
  it("goes back to initial on the beat at or after the moment expires gives", () => {
    const at = { value: undefined as Date | undefined };
    const timed = state({
      initial: "initial",
      on: {
        set: (_value: string, { now }: Message) => {
          at.value = now;
          return "set";
        },
      },
      expires: () => (at.value === undefined ? undefined : new Date(at.value.getTime() + 1_010)),
    });
    const running = mount(oneKey(showing(timed, timed.set())));
    running.advanceTo(later(50));
    tap(running, 0, 0);
    // The message's now is the beat the clock is in: 10:40:00.000, not a beat that has not come.
    expect(at.value).toEqual(new Date("2026-11-02T10:40:00.000"));
    // 00.000 + 1.010 = 01.010, which snaps up to 01.125.
    running.advanceTo(later(1_124));
    expect(running.key(0, 0).texts).toEqual(["set"]);
    running.advanceTo(later(1_125));
    expect(running.key(0, 0).texts).toEqual(["initial"]);
  });

  it("goes back exactly at an exact moment", () => {
    const timed = word({ expires: () => exact(later(1_135)) });
    const running = mount(oneKey(showing(timed, setTo(timed, "set"))));
    tap(running, 0, 0);
    running.advanceTo(later(1_134));
    expect(running.key(0, 0).texts).toEqual(["set"]);
    running.advanceTo(later(1_135));
    expect(running.key(0, 0).texts).toEqual(["initial"]);
  });

  it("takes the value set again, with its own expiry", () => {
    let ends = MONDAY.getTime() + 1_000;
    const timed = word({ expires: () => new Date(ends) });
    const running = mount(oneKey(showing(timed, setTo(timed, "set"))));
    tap(running, 0, 0);
    ends += 5_000;
    tap(running, 0, 0);
    running.advanceTo(later(1_000));
    expect(running.key(0, 0).texts).toEqual(["set"]);
    running.advanceTo(later(6_000));
    expect(running.key(0, 0).texts).toEqual(["initial"]);
  });

  it("is what nextDue tells the surface, so it need not tick to see it", () => {
    const timed = word({ expires: () => later(1_000) });
    const running = mount(oneKey(showing(timed, setTo(timed, "set"))));
    expect(running.nextDue()).toBeUndefined();
    tap(running, 0, 0);
    expect(running.nextDue()).toEqual(later(1_000));
  });
});

describe("a source's reports", () => {
  const polled = defineSource({ name: "polled", shape: { count: "integer" }, fetch: () => Promise.resolve({ count: 0 }) });

  it("leave UI state as it is: there is no clearedBy lifetime to reset it on a report", async () => {
    const note = state({
      initial: "initial",
      on: { set: (_value: string, { payload }: Message<string>) => payload },
      // @ts-expect-error -- `clearedBy` is not a lifetime: it reset the state on every report, changed or not.
      clearedBy: polled,
    });
    const recording = recordingWorld();
    const running = mountDeck(
      oneKey(key({ read: (view) => ({ value: view.state(note), count: view.data(polled).value?.count }), show: ({ value }) => label(value), tap: note.set("noted") })),
      {  at: MONDAY, world: recording.world },
    );
    recording.answer(polled, { count: 1 });
    await flush();
    tap(running, 0, 0);
    for (const [ms, count] of [[30_000, 1], [60_000, 2]] as const) {
      running.advanceTo(later(ms));
      recording.answer(polled, { count });
      await flush();
    }
    expect(running.key(0, 0).texts).toEqual(["noted"]);
  });
});

describe("owners", () => {
  it("gives each running deck its own value of a module's state", () => {
    const shared = word();
    const deck = oneKey(showing(shared, setTo(shared, "pressed")));
    const [first, second] = [mount(deck), mount(deck)];
    tap(first, 0, 0);
    expect([first.key(0, 0).texts, second.key(0, 0).texts]).toEqual([["pressed"], ["initial"]]);
  });

  it("gives each factory call its own value, and couples two factories given one state", () => {
    const own = () => {
      const mine = word();
      return showing(mine, setTo(mine, "mine"));
    };
    const shared = word();
    const sharing = () => showing(shared, setTo(shared, "ours"));
    const running = mount(onePage(at(0, 0, own()), at(0, 1, own()), at(1, 0, sharing()), at(1, 1, sharing())));
    tap(running, 0, 0);
    tap(running, 1, 0);
    expect([0, 1].map((column) => running.key(0, column).texts[0])).toEqual(["mine", "initial"]);
    expect([0, 1].map((column) => running.key(1, column).texts[0])).toEqual(["ours", "ours"]);
  });
});

describe("the owner closes", () => {
  /** A deck where the key at 3,0 picks the item a container over row 0 shows, and the container's one key holds content-owned state. */
  const containerDeck = () => {
    const item = state({ initial: undefined as string | undefined, on: { show: (_item: string | undefined, { payload }: Message<string | undefined>) => payload } });
    const row = container({
      area: { rows: 1, columns: 2 },
      shows: (view) => view.state(item),
      content: (shown) => {
        const chosen = word();
        return [showing(chosen, setTo(chosen, `chosen in ${shown}`))];
      },
    });
    const picks = (value: string | undefined, column: number) => at(3, column, key({ show: () => null, tap: item.show(value) }));
    return onePage(at(0, 0, row), picks("a", 0), picks("b", 1), picks(undefined, 2));
  };

  it("keeps the container's state across redraws while it shows one item", () => {
    const running = mount(containerDeck());
    tap(running, 3, 0);
    tap(running, 0, 0);
    running.advanceTo(later(60_000));
    expect(running.key(0, 0).texts).toEqual(["chosen in a"]);
    expect(running.key(0, 1).shows).toBeNull();
  });

  it("drops the container's state when it closes, so it shows afresh", () => {
    const running = mount(containerDeck());
    tap(running, 3, 0);
    tap(running, 0, 0);
    tap(running, 3, 2);
    expect(running.key(0, 0).shows).toBeNull();
    tap(running, 3, 0);
    expect(running.key(0, 0).texts).toEqual(["initial"]);
  });

  it("is keyed by its item: a different item closes it and shows it afresh", () => {
    const running = mount(containerDeck());
    tap(running, 3, 0);
    tap(running, 0, 0);
    tap(running, 3, 1);
    expect(running.key(0, 0).texts).toEqual(["initial"]);
    tap(running, 3, 0);
    expect(running.key(0, 0).texts).toEqual(["initial"]);
  });

  it("closes on the beat its shows stops returning an item, whether or not anything is drawn then", () => {
    const opened = state({ initial: new Date(0), on: { open: (_at: Date, { now }: Message) => now } });
    const flicker = container({
      area: { rows: 1, columns: 1 },
      // Shown for 1 s after opening, hidden for the next second, then shown again.
      shows: (view) => {
        const since = view.now.getTime() - view.state(opened).getTime();
        return since < 1_000 || since >= 2_000 ? "x" : undefined;
      },
      content: () => {
        const chosen = word();
        return [showing(chosen, setTo(chosen, "chosen"))];
      },
    });
    const running = mount(onePage(at(0, 0, flicker), at(3, 0, key({ show: () => null, tap: opened.open() }))));
    tap(running, 3, 0);
    tap(running, 0, 0);
    expect(running.key(0, 0).texts).toEqual(["chosen"]);
    running.advanceTo(later(2_500));
    expect(running.key(0, 0).texts).toEqual(["initial"]);
  });
});
