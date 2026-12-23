> A record, not the API. The shipped model grew out of this sketch and differs from it; the code in `packages/` is the authority now.

# Model A: stores and views, as sketched

The authoring API of model A and the parts of the whole deck written in it, copied from the study's sketch (`scratch/alternatives/stores/` in the worktree it was written in). When it was written it type-checked against the repository's strict `tsconfig.base.json`, with `liquideck` mapped to `api.d.ts` below. Nothing in the sketch is implemented: `api.d.ts` is declarations only. The shared frames, actions and test types the three models have in common are in the second half.

> Corrected after the study (2026-12-22): `taskRow` showed nine tasks on nine keys, where the ask allows eight and then a `+N` key. Both limits are now 8, and the cascade test has a nine-task case. The line counts in `alternatives.md` are from before that test was added; they leave tests out of the share. The corrected code was not type-checked again as a whole.

## `api.d.ts`

```ts
/**
 * Model A, "stores and views".
 *
 * A deck is pages of keys and six dials. A key is a view: what it shows is
 * a pure function of what it reads (sources' data, stores' state, the
 * clock), and what a press does is a list of things to do (actions to
 * perform, messages to stores). It owns no state. State lives in stores:
 * small named reducers, each owning one concern, which any key or dial may
 * read and message. A store hears time by saying when it next wants to wake.
 * A row of a page may be a function of state, which is how a mode borrows
 * keys: the keys it replaces own nothing, so nothing has to be kept mounted
 * and given back. The deck's style is one function over every look,
 * keyed by the role a key declares, which is how a look by time of day or
 * Night mode reaches every key without each key knowing.
 *
 * Shared: frames (../shared/frames.d.ts), sources and actions
 * (../shared/layer1.d.ts), the test deck (../shared/testing.d.ts).
 */
import type { Do, Source } from "../shared/layer1.js";
import type { Look, StripLook } from "../shared/frames.js";
import type { StartOptions, TestDeck } from "../shared/testing.js";

export * from "../shared/frames.js";
export * from "../shared/layer1.js";
export * from "../shared/helpers.js";

// ---------------------------------------------------------------- reading

/** What a key last heard from a source: the data (undefined before the first) and whether it is stale. */
export interface Reading<Data> {
  readonly value: Data | undefined;
  readonly stale: boolean;
}

/** A store as a view reads it. */
export interface StoreRef<State> {
  readonly storeName: string;
  readonly __state?: State;
}

/** What a view, a press handler and the deck's style can read. Reading is tracked: a view is redrawn when what it read changes, and every second if it read `now`. */
export interface View {
  readonly now: Date;
  readonly page: string;
  data<Data>(source: Source<Data>): Reading<Data>;
  get<State>(store: StoreRef<State>): State;
}

// ---------------------------------------------------------------- stores (layer 2)

/** What a store's handler may do besides return the new state: read the time of the message, and fire actions. */
export interface StoreContext {
  readonly now: Date;
  do(...effects: readonly Do[]): void;
}

/** One message handler: the state and the message's payload in, the new state out. */
export type StoreHandler<State> = (state: State, payload: never, context: StoreContext) => State;

/** The messages a store takes, as functions that make a `Do`. */
export type Messages<State, Handlers> = {
  readonly [Name in keyof Handlers]: Handlers[Name] extends (state: State, payload: infer Payload, ...rest: never[]) => State
    ? [Payload] extends [never]
      ? () => Do
      : unknown extends Payload
        ? () => Do
        : (payload: Payload) => Do
    : never;
};

export type Store<State, Handlers> = Messages<State, Handlers> & StoreRef<State>;

/** A store hearing something besides its messages: a source's new data, or an action that failed. */
export interface Listener<State> {
  readonly __listener?: State;
}

/** The store hears each new delivery of the source's data (not a failure: freshness stays the runtime's). */
export declare function whenData<Data, State>(source: Source<Data>, handler: (state: State, data: Data) => State): Listener<State>;
/** The store hears that an action it caused, or any key fired, failed, with the payload it was fired with. */
export declare function whenFailed<Payload, State>(action: (payload: Payload) => Do, handler: (state: State, payload: Payload) => State): Listener<State>;

/**
 * A store: one concern's state and the messages that change it.
 *
 * `wake` says the next moment the store wants to hear the time (an idle
 * timeout, a timer's end, 08:00); at that moment `woke` runs. A store never
 * reads a clock itself; the moment comes from the deck's clock, which a
 * test moves.
 */
export declare function defineStore<State, const Handlers extends Readonly<Record<string, StoreHandler<State>>>>(spec: {
  readonly name: string;
  readonly initial: State;
  readonly on: Handlers;
  /** After this long with no message, `to` runs: "put my keys back after a bit". */
  readonly idle?: { readonly afterMs: number; to(state: State, context: StoreContext): State };
  wake?(state: State): Date | undefined;
  woke?(state: State, context: StoreContext): State;
  readonly listens?: readonly Listener<State>[];
}): Store<State, Handlers>;

// ---------------------------------------------------------------- keys and dials (layer 3)

/** What a press does: nothing, a thing to do, several in order, or a function of what the view reads. */
export type Effects = Do | readonly Do[] | undefined;
export type Press = Effects | ((view: View) => Effects);

export interface KeySpec {
  /** What the deck's style calls this key, for looks by time of day; it may depend on what the key reads. */
  readonly role?: string | ((view: View) => string);
  show(view: View): Look;
  readonly tap?: Press;
  /** Left out, a hold does what a tap does. */
  readonly hold?: Press;
  /** The key went down; a hold still arrives on release. */
  readonly down?: Press;
  readonly up?: Press;
}

export interface Key {
  readonly kind: "key";
}

export declare function key(spec: KeySpec): Key;

export interface DialSpec {
  readonly role?: string;
  strip(view: View): StripLook;
  turn?(ticks: number, view: View): Effects;
  readonly press?: Press;
  readonly hold?: Press;
}

export interface Dial {
  readonly kind: "dial";
}

export declare function dial(spec: DialSpec): Dial;

// ---------------------------------------------------------------- pages and the deck (layer 4)

/** One row of keys, left to right; `null` is an empty key, and keys past the row's end are empty. */
export type Row = readonly (Key | null)[];

/** A row as placed: fixed, or a function of what a view reads (a mode that borrows the row). */
export type RowSpec = Row | ((view: View) => Row);

export interface Page<Name extends string = string> {
  readonly name: Name;
}

/** A page: its rows, top to bottom. On the device it is a page of the profile, so the swipe flips it. */
export declare function page<const Name extends string>(name: Name, rows: readonly RowSpec[]): Page<Name>;

/** Show a page, by its name. A name no page has is refused when the deck starts, for every `Do` the deck can make without a press. */
export declare function showPage(name: string): Do;

/** How the deck restyles every look: the key's role and what a view reads in, the look drawn out. */
export interface Style {
  key(look: Look, role: string | undefined, view: View): Look;
  strip(look: StripLook, role: string | undefined, view: View): StripLook;
}

export interface Deck {
  readonly kind: "deck";
}

export declare function defineDeck(spec: {
  readonly device: "stream-deck-plus-xl";
  readonly pages: readonly Page[];
  /** Which page the deck starts on. The first, when left out. */
  start?(now: Date): Page;
  /** The six dials, left to right; the same on every page. */
  readonly dials: readonly (Dial | null)[];
  readonly style?: Style;
}): Deck;

// ---------------------------------------------------------------- tests

export declare function startDeck(deck: Deck, options: StartOptions): Promise<TestDeck>;
export { serving } from "../shared/testing.js";
```

## `deck/src/deck.ts`

```ts
/**
 * The deck: Work and Home, and the six dials, the same on both pages.
 * Rows read left to right as the keys sit; `null` is a key outside this
 * study. Work row 2 is the launchers unless a ring's list is open.
 */
import { defineDeck, page } from "liquideck";
import { isWeekend } from "shared/domain.js";
import { LIGHTS } from "shared/sources/govee.js";
import { allClaude, sessionKey } from "./keys/claude.js";
import { focusDial, focusKey } from "./keys/focus.js";
import { launchers } from "./keys/launchers.js";
import { goveeKnob, lightKey } from "./keys/lights.js";
import { quickEntryKey, ring, taskRow } from "./keys/omnifocus.js";
import { toHome, toWork } from "./keys/pages.js";
import { style } from "./keys/style.js";
import { clockKey, nightKey } from "./keys/time.js";

const work = page("work", [
  [sessionKey(0), sessionKey(1), sessionKey(2), sessionKey(3), allClaude, ring("pastDue"), ring("dueToday"), ring("dueSoon"), quickEntryKey],
  (view) => taskRow(view) ?? launchers,
  [],
  [null, null, null, null, null, focusKey, clockKey, lightKey("desk"), toHome],
]);

const home = page("home", [
  LIGHTS.map(({ id }) => lightKey(id)),
  [],
  [],
  [null, nightKey, clockKey, null, allClaude, ring("dueToday"), null, null, toWork],
]);

export default defineDeck({
  device: "stream-deck-plus-xl",
  pages: [work, home],
  start: (now) => (isWeekend(now) ? home : work),
  dials: [null, null, goveeKnob, null, null, focusDial],
  style,
});
```

## `deck/src/state/night.ts`

```ts
/**
 * Night mode: on from a tap until the next tap or 08:00.
 */
import { defineStore } from "liquideck";
import { nextMorning } from "shared/domain.js";

interface Night {
  readonly on: boolean;
  readonly until: Date | undefined;
}

const off: Night = { on: false, until: undefined };

export const night = defineStore({
  name: "night",
  initial: off,
  on: {
    toggle: (state, _none, { now }) => (state.on ? off : { on: true, until: nextMorning(now) }),
  },
  wake: (state) => state.until,
  woke: () => off,
});
```

## `deck/src/keys/style.ts`

```ts
/**
 * The deck's look by time of day. Work: every key as drawn. Evening:
 * launchers and shortcuts dim grey, white text warm. Night (22:00 to 08:00,
 * or Night mode): every key black but the clock in dim red, a Claude
 * session that needs Mike, the lights and scenes at half, and Night mode.
 */
import { BLANK, dim, recolor, recolorStrip, recolorWhite, type Style } from "liquideck";
import { PALETTE, dayLook } from "shared/domain.js";
import { night } from "../state/night.js";

export const style: Style = {
  key: (look, role, view) => {
    const day = dayLook(view.now, view.get(night).on);
    if (day === "work") return look;
    if (day === "evening") return role === "launcher" || role === "shortcut" ? recolor(look, PALETTE.evenGrey) : recolorWhite(look, PALETTE.warmWhite);
    if (role === "clock") return recolor(look, PALETTE.nightRed);
    if (role === "light" || role === "scene") return dim(look, 0.5);
    return role === "claude-needs-me" || role === "night" ? look : BLANK;
  },
  strip: (look, _role, view) => (dayLook(view.now, view.get(night).on) === "night" ? recolorStrip(look, PALETTE.nightRed) : look),
};
```

## `deck/src/state/cascade.ts`

```ts
/**
 * The OmniFocus cascade's state: which ring's list is laid over Work row 2,
 * which task is chosen, and the tasks finished from the deck since the last
 * report. The row's keys are drawn from this and the OmniFocus data in
 * `keys/omnifocus.ts`; the launchers own nothing, so nothing is given back.
 */
import { defineStore, whenData } from "liquideck";
import { omnifocus, type List } from "shared/sources/omnifocus.js";

interface Cascade {
  readonly list: List | undefined;
  readonly task: string | undefined;
  /** Done or pushed to tomorrow from the deck, hidden until OmniFocus next reports. */
  readonly finished: readonly string[];
}

const closed: Cascade = { list: undefined, task: undefined, finished: [] };

export const cascade = defineStore({
  name: "cascade",
  initial: closed,
  on: {
    /** A ring tapped: open its list, show another ring's list, or close the open one. */
    ring: (state, list: List) => (state.list === list ? { ...closed, finished: state.finished } : { ...state, list, task: undefined }),
    choose: (state, id: string) => ({ ...state, task: id }),
    back: (state) => ({ ...state, task: undefined }),
    /** A task done or deferred; the row closes when it was the last. */
    finish: (state, { id, left }: { readonly id: string; readonly left: number }) =>
      left === 0 ? { ...closed, finished: [...state.finished, id] } : { ...state, task: undefined, finished: [...state.finished, id] },
    close: (state) => ({ ...closed, finished: state.finished }),
  },
  idle: { afterMs: 20_000, to: (state) => ({ ...closed, finished: state.finished }) },
  listens: [whenData(omnifocus, (state: Cascade) => ({ ...state, finished: [] }))],
});
```

## `deck/src/keys/omnifocus.ts`

```ts
/**
 * The OmniFocus keys: the three rings, the cascade's row of tasks over the
 * launchers, and quick entry.
 *
 * A ring is its list's count in its colour; zero is dim and still, a count
 * lights it, past due with a count breathes. On Work a tap opens its list
 * across row 2 and the open ring stays lit; a hold opens the perspective.
 */
import { BLANK, breathe, key, type Color, type Look, type Row, type View } from "liquideck";
import { PALETTE, cut } from "shared/domain.js";
import { completeTask, deferToTomorrow, omnifocus, openInbox, openPerspective, openTask, quickEntry, type List } from "shared/sources/omnifocus.js";
import { cascade } from "../state/cascade.js";

const RINGS: Readonly<Record<List, { readonly color: Color; readonly label: string; readonly breathes: boolean }>> = {
  pastDue: { color: "#ff3b30", label: "past due", breathes: true },
  dueToday: { color: "#ff9500", label: "due today", breathes: false },
  dueSoon: { color: "#ffcc00", label: "due soon", breathes: false },
};

export function ring(list: List): ReturnType<typeof key> {
  const { color, label, breathes } = RINGS[list];
  return key({
    role: "omnifocus",
    show: (view) => {
      const { value, stale } = view.data(omnifocus);
      const count = value?.[list].length;
      const open = view.page === "work" && view.get(cascade).list === list;
      const frame = { type: "ring", color, text: count === undefined ? "…" : String(count), label: stale ? `${label} (stale)` : label, glow: count || open ? 1 : 0 } as const;
      return breathes && count ? breathe(frame, 1200) : frame;
    },
    tap: (view) => (view.page === "work" ? cascade.ring(list) : undefined),
    hold: openPerspective(list),
  });
}

/** The open list's tasks, oldest due first, without those finished from the deck. */
function openTasks(view: View, list: List) {
  const tasks = view.data(omnifocus).value?.[list] ?? [];
  const finished = view.get(cascade).finished;
  return tasks.filter((task) => !finished.includes(task.id)).sort((a, b) => a.due.getTime() - b.due.getTime());
}

const word = (text: string, color: Color, glow = 1): Look => ({ type: "text", text, color, glow });

/** Work row 2 while a ring's list is open; undefined while it is closed. */
export function taskRow(view: View): Row | undefined {
  const { list, task: chosen } = view.get(cascade);
  if (list === undefined) return undefined;
  const tasks = openTasks(view, list);
  const stale = view.data(omnifocus).stale;
  const task = tasks.find((candidate) => candidate.id === chosen);
  if (task !== undefined) {
    const left = tasks.length - 1;
    return [
      key({ show: () => ({ type: "text", text: cut(task.title, 3) }) }),
      key({ show: () => word("Done", PALETTE.green), tap: [completeTask(task.id), cascade.finish({ id: task.id, left })] }),
      key({ show: () => word("Tomorrow", PALETTE.blue), tap: [deferToTomorrow(task.id), cascade.finish({ id: task.id, left })] }),
      key({ show: () => word("Open", PALETTE.grey), tap: [openTask(task.id), cascade.close()] }),
      key({ show: () => word("Back", PALETTE.grey), tap: cascade.back() }),
    ];
  }
  const shown = tasks.length > 8 ? tasks.slice(0, 8) : tasks;
  return [
    ...shown.map((each, index) =>
      key({
        show: () => ({ type: "text", text: `${each.flagged ? "⚑ " : ""}${cut(each.title)}`, ...(index === 0 && stale ? { label: "(stale)" } : {}) }),
        tap: cascade.choose(each.id),
      }),
    ),
    ...(tasks.length > 8 ? [key({ show: () => word(`+${String(tasks.length - 8)}`, PALETTE.grey), tap: openPerspective(list) })] : []),
  ];
}

export const quickEntryKey = key({
  role: "omnifocus",
  show: () => ({ type: "text", text: "+ task", color: PALETTE.purple, label: "omnifocus" }),
  tap: quickEntry(),
  hold: openInbox(),
});

export { BLANK };
```

## `deck/src/state/focus-timer.ts`

```ts
/**
 * The focus timer, one timer for the focus key and dial 6. Starting turns
 * Do Not Disturb on; finishing turns it off, flashes the desk bar and plays
 * Glass, then shows done for 30 s.
 */
import { defineStore } from "liquideck";
import { flashDeskGreen } from "shared/sources/govee.js";
import { focusOff, focusOn, playSound } from "shared/sources/mac.js";

export type Focus =
  | { readonly status: "stopped"; readonly minutes: number }
  | { readonly status: "running"; readonly minutes: number; readonly endsAt: Date }
  | { readonly status: "paused"; readonly minutes: number; readonly leftMs: number }
  | { readonly status: "done"; readonly minutes: number; readonly until: Date };

const later = (from: Date, ms: number) => new Date(from.getTime() + ms);

export const focusTimer = defineStore({
  name: "focus timer",
  initial: { status: "stopped", minutes: 25 } as Focus,
  on: {
    /** Turned while stopped: 5 to 90 minutes in steps of 5. */
    lengthen: (state, ticks: number): Focus =>
      state.status === "stopped" ? { ...state, minutes: Math.min(90, Math.max(5, state.minutes + 5 * ticks)) } : state,
    startPause: (state, _none, { now, do: perform }): Focus => {
      if (state.status === "running") return { status: "paused", minutes: state.minutes, leftMs: state.endsAt.getTime() - now.getTime() };
      if (state.status === "paused") return { status: "running", minutes: state.minutes, endsAt: later(now, state.leftMs) };
      perform(focusOn());
      return { status: "running", minutes: state.minutes, endsAt: later(now, state.minutes * 60_000) };
    },
    reset: (state): Focus => ({ status: "stopped", minutes: state.minutes }),
  },
  wake: (state) => (state.status === "running" ? state.endsAt : state.status === "done" ? state.until : undefined),
  woke: (state, { now, do: perform }): Focus => {
    if (state.status !== "running") return { status: "stopped", minutes: state.minutes };
    perform(focusOff(), flashDeskGreen(), playSound("Glass"));
    return { status: "done", minutes: state.minutes, until: later(now, 30_000) };
  },
});
```

## `deck/src/keys/focus.ts`

```ts
/**
 * The focus timer's key and dial 6, two views of one timer.
 */
import { breathe, dial, key, type Look, type StripLook } from "liquideck";
import { PALETTE, mmss } from "shared/domain.js";
import { focusTimer, type Focus } from "../state/focus-timer.js";

const leftMs = (focus: Focus, now: Date) =>
  focus.status === "running" ? focus.endsAt.getTime() - now.getTime() : focus.status === "paused" ? focus.leftMs : focus.minutes * 60_000;

export const focusKey = key({
  role: "focus",
  show: (view): Look => {
    const focus = view.get(focusTimer);
    const left = mmss(leftMs(focus, view.now));
    if (focus.status === "done") return breathe({ type: "ring", color: PALETTE.green, text: "done", label: "focus", glow: 1 }, 600);
    if (focus.status === "running") return { type: "ring", color: PALETTE.indigo, text: left, label: "focus", glow: 1 };
    if (focus.status === "paused") return { type: "ring", color: PALETTE.indigo, text: left, label: "paused", glow: 0 };
    return { type: "ring", color: PALETTE.grey, text: left, label: "focus", glow: 0 };
  },
  tap: focusTimer.startPause(),
  hold: focusTimer.reset(),
});

export const focusDial = dial({
  role: "focus",
  strip: (view): StripLook => {
    const focus = view.get(focusTimer);
    if (focus.status === "done") return { lines: ["done"], color: PALETTE.green };
    return { lines: [focus.status === "paused" ? "paused" : "focus", mmss(leftMs(focus, view.now))] };
  },
  turn: (ticks) => focusTimer.lengthen(ticks),
  press: focusTimer.startPause(),
  hold: focusTimer.reset(),
});
```

## `deck/test/cascade.test.ts`

```ts
/**
 * The OmniFocus cascade, as the ask describes it: a ring tap lays its list
 * over Work row 2, oldest due first; a task tap shows the task with Done,
 * Tomorrow, Open and Back; Done completes it and returns to the list without
 * it; 20 s with no tap gives the launchers back. Every expected look is
 * written from the ask, not read from a run.
 *
 * @see whole-deck-ask.md, "OmniFocus" and "What each app serves in a test"
 */
import { BLANK, serving, startDeck } from "liquideck";
import { OMNIFOCUS_NORMAL } from "shared/test-data.js";
import { omnifocus } from "shared/sources/omnifocus.js";
import { describe, expect, it } from "vitest";
import deck from "../src/deck.js";

describe("the OmniFocus cascade", () => {
  it("opens past due over the launchers, completes a task on Done, and gives the launchers back after 20 s", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T10:40", data: [serving(omnifocus, OMNIFOCUS_NORMAL)] });

    await live.key(0, 5).tap();
    expect(live.key(1, 0).shows).toEqual({ type: "text", text: "⚑ Renew passport appl…" });
    expect(live.key(1, 1).shows).toEqual({ type: "text", text: "Expense October tra…" });
    expect(live.key(1, 2).shows).toEqual({ type: "text", text: "Reply to Priya abou…" });
    expect(live.key(1, 3).shows).toEqual(BLANK);

    await live.key(1, 0).tap();
    expect(live.key(1, 0).shows).toEqual({ type: "text", text: "Renew passport application" });
    expect(live.key(1, 1).shows).toEqual({ type: "text", text: "Done", color: "#30d158", glow: 1 });

    await live.key(1, 1).tap();
    expect(live.fired).toEqual([{ action: "completeTask", payload: "of-101" }]);
    expect(live.key(1, 0).shows).toEqual({ type: "text", text: "Expense October tra…" });

    await live.advance(20_000);
    expect(live.key(1, 0).shows).toEqual({ type: "text", text: "Ghostty", color: "#5e5ce6" });
  });

  it("shows eight of nine tasks, then +1, which opens OmniFocus on the list", async () => {
    const pastDue = Array.from({ length: 9 }, (_, index) => ({
      id: `of-nine-${String(index + 1)}`,
      title: `Task ${String(index + 1)}`,
      due: new Date(2026, 9, index + 1),
      flagged: false,
    }));
    const live = await startDeck(deck, { at: "2026-11-02T10:40", data: [serving(omnifocus, { ...OMNIFOCUS_NORMAL, pastDue })] });

    await live.key(0, 5).tap();
    expect(live.key(1, 7).shows).toEqual({ type: "text", text: "Task 8" });
    expect(live.key(1, 8).shows).toMatchObject({ text: "+1" });

    await live.key(1, 8).tap();
    expect(live.fired).toEqual([{ action: "openPerspective", payload: "pastDue" }]);
  });
});
```

## `deck/test/night.test.ts`

```ts
/**
 * Night mode, as the ask describes it: a tap puts the whole deck in the
 * Night look whatever the time, until the next tap or 08:00. The clock goes
 * dim red, lights go to half, Night mode is lit, all of Claude is black.
 *
 * @see whole-deck-ask.md, "Time of day", "Clock" and "Govee lights"
 */
import { BLANK, serving, startDeck } from "liquideck";
import { CLAUDE_NORMAL, GOVEE_NORMAL, UNTIL_MORNING_MS } from "shared/test-data.js";
import { claude } from "shared/sources/claude.js";
import { govee } from "shared/sources/govee.js";
import { describe, expect, it } from "vitest";
import deck from "../src/deck.js";

describe("Night mode", () => {
  it("darkens the deck on a tap in the evening and lets go at 08:00", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T19:15", data: [serving(govee, GOVEE_NORMAL), serving(claude, CLAUDE_NORMAL)] });
    await live.key(3, 8).tap();
    expect(live.page).toBe("home");

    await live.key(3, 1).tap();
    expect(live.key(3, 1).shows).toEqual({ type: "icon", icon: "moon", color: "#5e5ce6", glow: 1, label: "night" });
    expect(live.key(3, 2).shows).toEqual({ type: "text", text: "19:15", label: "Mon 2 Nov", size: "large", color: "#a00000" });
    expect(live.key(3, 4).shows).toEqual(BLANK);
    expect(live.key(0, 0).shows).toEqual({ type: "icon", icon: "bulb", color: "#ffe4ce", glow: 0.4, label: "desk", mark: "◉" });

    await live.advance(UNTIL_MORNING_MS);
    expect(live.key(3, 1).shows).toEqual({ type: "icon", icon: "moon", color: "#5e5ce6", glow: 0, label: "night" });
    expect(live.key(3, 2).shows).toEqual({ type: "text", text: "08:00", label: "Tue 3 Nov", size: "large" });
  });
});
```

## `shared/frames.d.ts`

```ts
/**
 * What a key and a strip slice can draw, shared by all three alternative
 * models so that the comparison is about the programming model, not the
 * frame vocabulary (X2). Any model, today's included, could adopt it.
 *
 * Differences from today's `FrameDescription` (core/src/frame.ts:20-125):
 * text has a colour, a glow and a label; there are more icons; a blank key
 * is a frame; breathing is a frame wrapper usable anywhere (today a flow's
 * keys and strips cannot breathe, N2); a strip slice has lines, a tint and
 * a bar.
 */

/** A colour as hex. */
export type Color = `#${string}`;

export interface TextFrame {
  readonly type: "text";
  readonly text: string;
  readonly color?: Color;
  /** Small caps under the text, as under a ring. */
  readonly label?: string;
  /** 0 is dim, 1 is lit. Text is lit when left out. */
  readonly glow?: number;
  readonly size?: "large" | "normal" | "small";
}

export interface RingFrame {
  readonly type: "ring";
  readonly color: Color;
  readonly text: string;
  readonly label: string;
  readonly glow: number;
}

export type IconName = "bell" | "moon" | "bulb" | "bulb-slash" | "sun" | "mic" | "mic-slash" | "cup" | "speaker" | "heart" | "padlock";

export interface IconFrame {
  readonly type: "icon";
  readonly icon: IconName;
  readonly color: Color;
  readonly glow: number;
  readonly label?: string;
  /** A small mark above the icon, such as `◉`. */
  readonly mark?: string;
}

export interface BlankFrame {
  readonly type: "blank";
}

export type Frame = TextFrame | RingFrame | IconFrame | BlankFrame;

/** A frame whose glow breathes with the period given; today's `pulse`. */
export interface Breathing {
  readonly type: "breathe";
  readonly frame: Frame;
  readonly periodMs: number;
}

/** What a key shows. */
export type Look = Frame | Breathing;

/** What a strip slice shows. */
export interface StripLook {
  readonly lines: readonly string[];
  readonly color?: Color;
  /** The slice's background tint. */
  readonly tint?: Color;
  /** A bar under the text, 0 to 1. */
  readonly bar?: number;
}

export declare const BLANK: BlankFrame;
export declare function breathe(frame: Frame, periodMs: number): Breathing;
```

## `shared/layer1.d.ts`

```ts
/**
 * Layer 1, sources and actions, as all three alternative models write it.
 *
 * A source is today's `defineSource` (core/src/source.ts:243) unchanged:
 * the same shape kinds, cadence, secrets and freshness. An action becomes a
 * definition beside it (inventory opportunity 4, F10): it declares its
 * secrets as a source does (X11), its payload is the type of `run`'s
 * parameter rather than a kind in a table (X14), and calling it makes a
 * `Do`, a value that names what to perform. Nothing runs when a `Do` is
 * made; the runtime performs it after the handler that made it returns, as
 * `act` is recorded and performed today (legibility-phase.md:206-207).
 */
import type { DataOf, DataShape } from "@liquideck/core";

/** Something to perform: an action with its payload, or a message to a piece of deck state. */
export interface Do {
  readonly do: string;
  readonly payload?: unknown;
}

/** A source definition. The phantom field carries its data's type. */
export interface Source<Data> {
  readonly name: string;
  readonly cadenceMs: number;
  readonly __data?: Data;
}

export declare function defineSource<const Shape extends DataShape, const Secret extends string = never>(client: {
  readonly name: string;
  readonly shape: Shape;
  readonly cadenceMs?: number;
  readonly secrets?: readonly Secret[];
  fetch(context: { readonly secrets: Readonly<Record<Secret, string>> }): Promise<DataOf<Shape>>;
}): Source<DataOf<Shape>>;

/** Calling an action with its payload makes a `Do`; an action without a payload takes nothing. */
export type Action<Payload> = (unknown extends Payload ? () => Do : (payload: Payload) => Do) & { readonly actionName: string };

export declare function defineAction<Payload = unknown, const Secret extends string = never>(action: {
  readonly name: string;
  readonly secrets?: readonly Secret[];
  run(payload: Payload, context: { readonly secrets: Readonly<Record<Secret, string>> }): unknown;
}): Action<Payload>;
```

## `shared/testing.d.ts`

```ts
/**
 * The test idiom all three alternatives share: start the whole deck at a
 * fixed local time with the data each source serves, press controls by
 * where they sit, read what they show and what fired. One mount, one way to
 * give data, one way to read a key (inventory F4), addressed as the user
 * says it (page, row, column) rather than by definition (F9). Because no
 * model keeps state in a placement, there is no unit surface to choose
 * between; a model may add its own (modes adds `runMode`).
 *
 * A source the test does not serve is quiet and its keys show their
 * waiting look; every action is recorded, none runs (ticket 22's default).
 */
import type { Look, StripLook } from "./frames.js";
import type { Source } from "./layer1.js";

export interface Serving<Data> {
  readonly source: Source<Data>;
  readonly data: Data;
}

export declare function serving<Data>(source: Source<Data>, data: NoInfer<Data>): Serving<Data>;

export interface Fired {
  readonly action: string;
  readonly payload?: unknown;
}

export interface TestKey {
  readonly shows: Look;
  tap(): Promise<void>;
  hold(): Promise<void>;
}

export interface TestDial {
  readonly strip: StripLook;
  turn(ticks: number): Promise<void>;
  press(): Promise<void>;
  hold(): Promise<void>;
}

export interface TestDeck {
  /** The page showing. */
  readonly page: string;
  /** The key at a row and column (from 0) of the page showing. */
  key(row: number, column: number): TestKey;
  dial(index: number): TestDial;
  /** Move the deck's clock; timers, wakes and polls fire on the way. */
  advance(ms: number): Promise<void>;
  /** Every action performed so far, in order. */
  readonly fired: readonly Fired[];
  serve<Data>(source: Source<Data>, data: NoInfer<Data>): Promise<void>;
  fail(source: Source<unknown>, message: string): Promise<void>;
}

export interface StartOptions {
  /** Local time, ISO without a zone: `2026-11-02T10:40`. */
  readonly at: string;
  readonly data?: readonly Serving<unknown>[];
}
```
