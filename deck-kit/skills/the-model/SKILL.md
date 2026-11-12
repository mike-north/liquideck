---
name: the-model
description: This skill should be used before writing or reading the code of a LiquiDeck deck built on `@liquideck/core`. Typical triggers are a key that must remember something, a press that changes the world, a timer or a mode, two keys that should or should not move together, and a question about what a key will show after an interaction. It gives the model's three things (data, UI state and the clock) and the rules that follow from them.
---

# Data, UI state and the clock

A deck is pages of keys, six dials and a strip. A key reads what it needs
(data from sources, the deck's UI state, and the clock) and draws a picture
from it. A press returns things to do: actions, which change the world, and
messages, which change UI state. Data is what the world says. It can be
stale, and when an action changes it the deck shows the change it expects
until the world reports. UI state is anything else the deck must remember.
It is owned by whatever made it: the deck, a key's factory, or a container
that appears over part of a page. A picture is SVG, written as JSX,
and motion is declared in it and timed by the deck's one clock. The deck's
style restyles every finished picture by the key's role.

Everything below is in the declaration files `@liquideck/core` ships,
with a doc comment on every symbol. Read them; this skill says which rule
each part serves.

## The three things a key reads

A control's `read` is handed the view and returns what its `show` needs.
`show` is then a pure function of that value, and the presses get it too.
The view has three things in it:

- **Data**, `view.data(source)`: what the world says, as a reading.
  - `value` is undefined before the first report.
  - `stale` is true when the last refresh failed. If the first fetch fails,
    `value` is still `undefined` and `stale` is `true`: a key can have no
    value and be stale. While the first fetch is pending, `stale` is
    `false`. After a successful report, a failed refresh keeps the last data.
  - `expected` is true while an action's expected change is laid over the
    data (below).
  - `missingSecret` is set while the source is stale because a secret it
    declares is not stored: its `name` and the store's `howToStore`
    sentence, never a value. A key that reads a source with secrets draws
    the name where it would draw the stale mark, such as
    ``label={missingSecret ? `store ${missingSecret.name}` : label}``, so a
    person can tell a missing key from an app that stopped answering. A
    test starts the deck with `missingSecrets: ["mactsApiKey"]` to see it.
  - A polled source's data comes back after a replug, fetched again, not held. A kept source's is held (below).
- **UI state**, `view.state(state)`: anything else the deck must remember.
  Losing all of it on an unplug is acceptable. "Store" is not a word of the
  model: UI state is never business data.
- **The clock**, `view.now`: the deck's one time, on the beat. A test moves
  it. A control whose `read` read `now` is drawn again each beat. One that
  did not is drawn only when what it read changed. Days are counted from it
  with `days(now, first, last)`, local calendar days from the start of the
  first to the end of the last, and `within(moment, span)`: no deck writes
  its own day arithmetic, and a day that daylight saving makes 23 or 25
  hours long comes out right.

`read` is written first, because the rest of the key is typed from it. A
key with no `read` has a `show` that takes nothing. A key that only shows a
source returns its reading directly, `read: (view) => view.data(account)`
(the key in `test/account.test.tsx`), and one that shows one piece of state
returns that, `read: (view) => view.state(night).on`; it does not copy the
reading into an object to return it.

From [`src/keys/rings.tsx`](../../examples/src/keys/rings.tsx):

```tsx
const RINGS = {
  pastDue: { color: "#ff3b30", label: "past due", breathe: 1200 },
  dueToday: { color: "#ff9500", label: "due today", breathe: undefined },
  dueSoon: { color: "#ffcc00", label: "due soon", breathe: undefined },
} as const;

export function ring(list: keyof typeof RINGS) {
  const { color, label, breathe } = RINGS[list];
  return key({
    read: (view) => ({ ...view.data(omnifocus), open: openList(view.state(cascade), view.now) === list }),
    role: roles.omnifocus,
    show: ({ value, stale, expected, open }) => {
      const count = value?.[list].length;
      return (
        <Ring
          color={color}
          text={count === undefined ? "…" : String(count)}
          label={stale ? `${label} (stale)` : expected ? `${label} …` : label}
          glow={count || open ? 1 : 0}
          breathe={count ? breathe : undefined}
        />
      );
    },
    tap: cascade.ring(list),
    hold: openForecast(),
  });
}
```

## UI state, its owner and its lifetime

`state({ initial, on, expires? })` makes a definition. Its value
lives in the running deck, once per owner. Each handler in `on` is pure:
the state and a message, `{ now, payload }`, in; the new state out. A handler
cannot fire an action, so UI state can never owe the world anything.
`night.toggle()` makes the message; a press returns it.

From [`src/state/night.ts`](../../examples/src/state/night.ts):

```ts
/**
 * Night mode: on from a tap until the next tap or 08:00. It is UI state:
 * it changes nothing in the world, so losing it on an unplug costs only a
 * tap. It is the deck's, made at module scope, because the style and the
 * Night key both read it.
 */
import { state } from "@liquideck/core";

/** 08:00 on the morning after `now`, or on the same morning before 08:00. */
function nextMorning(now: Date): Date {
  const morning = new Date(now);
  morning.setHours(8, 0, 0, 0);
  if (morning.getTime() <= now.getTime()) morning.setDate(morning.getDate() + 1);
  return morning;
}

export const night = state({
  initial: { on: false, until: undefined as Date | undefined },
  on: {
    toggle: (current, { now }) => (current.on ? { on: false, until: undefined } : { on: true, until: nextMorning(now) }),
  },
  expires: (current) => current.until,
});
```

**The owner is where `state(...)` is called.**

- At module scope, the owner is the deck. `src/state/` holds the deck's UI
  state: what more than one control reads, such as Night mode, which the
  style and the Night key both read.
- In a factory, the owner is whatever the factory's result is part of. Each
  call makes its own.
- In a container's `content`, the owner is the container. `content` runs
  each time the container shows, so its state is fresh each time and is
  dropped when it closes.

**A value lasts** until a message changes it, until it expires (`expires`
returns the moment it goes back to `initial`), or until its owner closes.
Use `expires` for a moment that really ends a value, such as Night mode at
08:00. New data never resets UI state. A change the deck made to the world
is not UI state at all: that is an expected change.

## Coupling is where state is made

Two controls share state only when they are handed the same state. The way
to give a key state of its own is a **higher-order key**: a factory that
calls `state(...)` itself and returns the key. The way to make keys share
is to make one state and pass it to each. The key is written once, and what
is coupled is decided by where one line sits:

From [`src/keys/ops.tsx`](../../examples/src/keys/ops.tsx):

```tsx
/** Which key is armed, and since when: one value, owned wherever this is called. */
export const armedState = () =>
  state({
    initial: { target: "", at: new Date(0) },
    on: {
      arm: (_, { now, payload: target }: Message<string>) => ({ target, at: now }),
      disarm: () => ({ target: "", at: new Date(0) }),
    },
  });

export type Armed = ReturnType<typeof armedState>;

export function opKey(list: List, op: Op, armed: Armed) {
  const target = `${list}/${op}`;
  const { word, perform, confirms } = OPS[op];
  const { color, label } = COLUMNS[list];
  return key({
    read: (view) => {
      const current = view.state(armed);
      return { task: view.data(omnifocus).value?.[list][0], isArmed: current.target === target && view.now.getTime() - current.at.getTime() < ARMED_MS };
    },
    role: roles.omnifocus,
    show: ({ task, isArmed }) =>
      task === undefined ? (
        // The dark grey of an empty key is this example design's own choice.
        <Words text={word} color="#3a3a3c" label={label} glow={0} />
      ) : (
        <Words text={isArmed ? `${word}?` : word} color={color} label={label} glow={isArmed ? 1 : 0.6} />
      ),
    tap: ({ task, isArmed }) => (task === undefined ? undefined : !confirms || isArmed ? [perform(task.id), armed.disarm()] : armed.arm(target)),
  });
}
```

From [`src/keys/grid.ts`](../../examples/src/keys/grid.ts):

```ts
/**
 * The task grid three ways: four columns of three keys, one column per
 * list, one key per operation. The key is written once (./ops), and what is
 * coupled is decided only by where `armedState()` is called.
 */
import { columns, type Key } from "@liquideck/core";
import type { List } from "../sources/omnifocus.js";
import { LISTS, OPS_IN_ORDER, armedState, opKey, type Op } from "./ops.js";

/** Per key: each key makes its own armed state, so any number can be armed at once. */
const ownArmedKey = (list: List, op: Op): Key => opKey(list, op, armedState());
export const perKey = columns(0, 0, LISTS.map((list) => OPS_IN_ORDER.map((op) => ownArmedKey(list, op))));

/** Per column: a column's three keys share one state, so arming one disarms the others in its column. */
const column = (list: List) => {
  const armed = armedState();
  return OPS_IN_ORDER.map((op) => opKey(list, op, armed));
};
export const perColumn = columns(0, 0, LISTS.map(column));

/** Deck-wide: one state for the whole grid, so at most one key is armed. */
const armed = armedState();
export const deckWide = columns(0, 0, LISTS.map((list) => OPS_IN_ORDER.map((op) => opKey(list, op, armed))));
```

Before you write a key with state, say which of these the design means: its
own, shared by a group, or the deck's. Then put the `state(...)` call there.

**The two refusals.** The deck refuses two mistakes when it starts, each
with an error that names the fix:

- _State made while drawing._ `state(...)` called inside `read`, `show`, a press or a container's
  `shows` would make a new value every frame. The error reads: "state(...) was made while drawing the key
  at p 0,0, so it would be new every frame. Make it in the key's factory, a
  container's content, or at module scope."
- _One stateful key placed twice._ One key object at two places, whose
  presses send a message to UI state, would make the two share that state
  by accident. It is refused when the deck starts if the presses are values,
  and otherwise at the first press that sends a message. The error reads:
  "The key at p 0,0 is also at p 0,1, and its presses change UI state, which
  the two would share. Call its factory once for each place, or make the
  state outside and pass it to each."

A key placed twice that only fires actions is fine. A page key or a launcher
can sit on every page.

## Containers

A container is keys that appear over part of a page while `shows` returns
an item, covering what is placed beneath. Two placements may not overlap,
except a container over keys. A container has an identity, the object
placed with `at(...)`, so its UI state survives redraws. It is keyed by its
item: when `shows` returns a different string or number, it closes and
shows again, fresh. `content(item)` returns its keys in reading order, or a
function of the view for keys that follow the data. Keys may be made in
that function; state may not.

From [`src/keys/cascade.tsx`](../../examples/src/keys/cascade.tsx):

```tsx
export const cascadeRow = container({
  area: { rows: 1, columns: 9 },
  shows: shownList,
  content: (list) => {
    const chosen = state({
      initial: undefined as string | undefined,
      on: { choose: (_, { payload: id }: Message<string>) => id, back: () => undefined },
    });
    return (view) => {
      const tasks = tasksIn(view, list);
      const task = tasks.find((each) => each.id === view.state(chosen));
      if (task !== undefined) {
        return [
          key({ show: () => <Words text={task.title} /> }),
          key({ show: () => word("Done", "#34c759"), tap: touching(completeTask(task.id), chosen.back()) }),
          key({ show: () => word("Open", GREY), tap: openTask(task.id).whenWorked(cascade.close()) }),
          key({ show: () => word("Back", GREY), tap: touching(chosen.back()) }),
        ];
      }
      return tasks.slice(0, 9).map((each) =>
        key({
          show: () => <Words text={each.title} maxLines={2} label={dueLabel(each.due, view.now)} />,
          tap: touching(chosen.choose(each.id)),
        }),
      );
    };
  },
});
```

## Actions, and what they expect

An action changes the world. The curator writes actions beside the source
they change, with `defineActions`, which names each by its key.
`action(run, options)` makes one:

- `run(payload, context)` changes the world. Its context has the group's
  `secrets`, the clock's `now`, an abort `signal`, and `after(ms)`.
- It rejects when it fails, and catches nothing to hide a failure.
- What it writes to the console goes to the deck's log, with the deck's
  own failures: the plugin's log on the device, the browser's console in
  the simulator. Write what helps debug the run; never a secret's value.
- What it resolves to is performed next, once the run has worked. That is how
  an action chains one from another group.
- A group's options are given once: `secrets` for every action in it, and
  `exclusive: true`, under which a run of any action in the group aborts the
  run before it.

**A step that waits for a run.** A list of effects in a press starts each in
turn and does not wait for the one before. A step that must wait until an
action's run has worked, such as ending a mode once the keys that leave a call
were sent, is that action's follow-on, given by the press with `whenWorked`.
The cascade's Open closes the row once the task has opened, and keeps it when
OmniFocus cannot open it:

From [`src/keys/cascade.tsx`](../../examples/src/keys/cascade.tsx):

```tsx
          key({ show: () => word("Open", GREY), tap: openTask(task.id).whenWorked(cascade.close()) }),
```

The follow-on is performed once the run has worked, after what the run
resolves to. It is dropped when the run fails, when another run of an
exclusive group aborts it, and when the press is refused, so the run never
starts. It holds what a press holds: messages, `showPage`, and actions, each
of which starts its own run. The key gives it, so the action stays the
curator's and knows nothing of the key's UI state. A test works the run with
`live.workRun(action)`, or by serving the source it expects a change of; a
follow-on's actions appear in `fired` after the action they waited on.

**Expected changes.** An action that changes data a source reads says what
it expects the data to become: `action(run, { expect: (payload) =>
source.patch((data) => …) })`. The deck lays the change over the source's
data from the press until the first report fetched after the action
finished, so every key that reads the data shows it at once. If the action
fails, the change is dropped and the keys go back to what the world said.
While it is laid over the data the reading's `expected` is true. Several
overlays on one source apply in order, and a failure drops only that run's.

A pending write is never UI state. There is no "optimistic" flag, no list of
things just finished, no remembered value a dial turns from. A key that
hides a finished task, or a dial that turns from the brightness it just set,
reads the data with the expected change already laid over it.

From [`src/sources/omnifocus.ts`](../../examples/src/sources/omnifocus.ts):

```ts
/** The lists without one task: what completing it makes them. */
const expectGone = (id: string) =>
  omnifocus.patch((lists) => ({
    pastDue: lists.pastDue.filter((each) => each.id !== id),
    dueToday: lists.dueToday.filter((each) => each.id !== id),
    dueSoon: lists.dueSoon.filter((each) => each.id !== id),
  }));

export const { completeTask } = defineActions({
  completeTask: action(
    async (id: string) => {
      answer(await complete(id));
    },
    { expect: expectGone },
  ),
});

/** Forecast shows past due and due today together; the Mac has no URL for one state alone. */
export const openForecast = () => openUrl("omnifocus:///forecast");

/** One task, by the id OmniFocus gave it. */
export const openTask = (id: string) => openUrl(`omnifocus:///task/${encodeURIComponent(id)}`);
```

**Opening a URL** is an action the framework ships, so no deck writes a
process for it: `openUrl(url)` makes a `Do` that opens the URL in the app
that handles its scheme, as above, so an app is opened through its URL
scheme. It is macOS only, as the deck is; in the simulator nothing opens.
The curator calls `openUrl` in `src/sources/` and exports a named action
helper that keys import. An app's URL scheme, paths and parameters are app
knowledge: never import or call `openUrl` or construct an app URL in
`src/keys/`, even when opening is the key's only job.
A test sees it as it sees any action, in `fired` with the URL as the
payload, and nothing opens; a failed open reaches the deck's log as
`openUrl failed: …`. `openUrl(url)` throws a `TypeError` for a value that is
not a URL with a scheme, or a `file:` URL, so a test catches it. A deck's own action is never named `openUrl`, since a
test tells actions apart by name. Which gesture opens an app is in
`build-a-key`, step 3.

## The rule: what must be undone lives in the world

> Anything that changes the world and must later be undone lives in the
> world as data; UI state never owes the world anything.

A timer that must end, a Focus mode that must be turned off, a keep-awake,
a lights-off time: each is written to the world by an action and read back
by a source. The deck's UI state holds none of them, so an unplug, a replug
or a crash leaves nothing owed. Two controls that show the same thing read
the same data and cannot disagree. Apply it before writing state. Ask:
_if the deck is unplugged now, does the world need something undone?_ If
yes, it is data.

Where the data lives depends on who holds it. If an app already holds it
(OmniFocus holds a task's due date, Do Not Disturb holds whether it is on),
it stays a source of that app, and the deck never keeps a copy. If no app
holds it, such as when a focus timer ends, the deck keeps it itself: a kept
source, `defineKeptSource({ name, shape, initial })`, written by actions and
read like any source. The curator does not make a record file of its own for
it.

From [`src/sources/focus.ts`](../../examples/src/sources/focus.ts):

```ts
export const focus = defineKeptSource({
  name: "focus",
  shape: record,
  initial: { endsAt: undefined, pausedLeftMs: undefined, ended: undefined },
  due: ({ endsAt, ended }): DueWork | undefined =>
    endsAt === undefined || ended === true
      ? undefined
      : { at: endsAt, perform: (now) => endFocus({ late: now.getTime() - endsAt.getTime() > LATE_MS }) },
});
```

The actions write it through their expected changes; the end is work the kept source has due:

From [`src/sources/focus.ts`](../../examples/src/sources/focus.ts):

```ts
const expectRecord = (next: FocusRecord) => focus.patch(() => next);

/** The chime, in a group of its own, so the timer's end can chain it. */
export const { chime } = defineActions({
  chime: action(async () => {
    await run("afplay", ["/System/Library/Sounds/Glass.aiff"]);
  }),
});

export const { startFocus, pauseFocus, resetFocus, endFocus } = defineActions(
  { exclusive: true },
  {
    /** Start, or resume, until `endsAt`. The end is due work, so this run does not wait for it. */
    startFocus: action((_: { readonly endsAt: Date }) => undefined, {
      expect: ({ endsAt }) => expectRecord({ endsAt, pausedLeftMs: undefined, ended: undefined }),
    }),
    pauseFocus: action((_left: number) => undefined, {
      expect: (left) => expectRecord({ endsAt: undefined, pausedLeftMs: left, ended: undefined }),
    }),
    resetFocus: action(() => undefined, {
      expect: () => expectRecord({ endsAt: undefined, pausedLeftMs: undefined, ended: undefined }),
    }),
    /** The end, which the deck performs because `focus` has it due: it sets `ended`, so it is due no more, and chimes unless it is more than LATE_MS past the end. */
    endFocus: action(({ late }: { readonly late: boolean }) => (late ? undefined : chime()), {
      expect: () => focus.patch((timer) => ({ ...timer, ended: true })),
    }),
  },
);
```

What may stay UI state is what costs nothing to lose: a mode the deck is
in, which key is armed, which list is open, a length chosen before a start.

## Work that falls due

Some of what the world is owed happens at a moment: the focus timer's end,
a lights-off time. Ask: _must the end happen even if the plugin stops
first?_

- **No:** a short wait whose end may be lost with the plugin, such as a
  flash's steps or a pause between two keystrokes, is `after(ms)` inside the
  action's run. A restart, a push or a crash ends every run, and the end
  with it.
- **Yes:** it is due work on a kept source. The moment is kept data, and the
  kept source says what it has due with `due`, which the deck works out
  again from the data whenever it changes, a restart included. The start
  action keeps the moment and does not wait for it.

- **`due(data)`** is pure. It returns `{ at, perform }`, or `undefined` when
  nothing is due. Write its return type, `DueWork | undefined`: when its
  work is an action whose expected change writes the same kept source,
  TypeScript cannot type the kept source and that action from each other,
  and without the annotation reports that the kept source implicitly has
  type `any` (TS7022).
- **The work changes the kept data** so that it is no longer due, by the
  action's expected change: here `endFocus` sets `ended`. The deck checks
  this as the work's runs start, so end the work there, not in a run's
  `write` or a follow-on: work that ends only that way is logged as still
  due, and a push that lands while its run is going can have it performed
  twice. A pause or a reset changes the data too, so nothing is due, and no
  run is aborted to cancel it.
- **Late work is performed, once, and logged.** When the deck starts, or is
  pushed, after the moment passed, or the clock jumps past it as when the
  Mac wakes from sleep, it performs the work at once and logs
  `focus: what was due at … was performed late, at …`. `perform` is given
  the clock, so the deck leaves out what is wrong to do late: here the end
  still counts, but plays nothing when it is more than `LATE_MS` (one
  minute) past the end. An end late by a minute or less still chimes.
  Here `late` is the end action's payload, worked out by `perform(now)`.
  It omits what is wrong to do late; it does not confirm whether an action
  reached the world or succeeded.
- **Work that moves itself on catches up.** A kept source has one piece of
  due work open at a time. The deck asks what is due again after its runs,
  their results and follow-ons settle, fail or are superseded. Only then
  can the next period change data, send messages or change pages; a long
  run delays all of that next period. Due work waits for an open run in
  its exclusive group, rather than superseding that run, including work
  from another source. Moving a waiting source's due moment replaces its
  waiting description. A recurring source stopped for an
  hour catches up in this loop, each missed period performed late and
  logged. To skip missed periods, work out the next moment from `now`
  in `perform`, not from the moment that was due.
- **A failed end is reported, not retried while the deck runs.** The deck
  logs one `not performed` line naming the source, moment and failed run.
  Its change follows ordinary failed-action rollback. A failed end is
  tried again at the next start because its change was taken back; the
  data says it is due, so that start performs it late and logs it late.
  A run's own kept write remains kept under the ordinary rule. If that
  write ended the work, it is no longer due and is not redone. A failed
  run may already have affected the world before failing: turning Do Not
  Disturb off twice is fine, and a second chime is the cost. Make those
  effects safe to repeat; `late` omits what is wrong late, not what might
  already have happened in an earlier attempt.
- **A moment is not performed twice while this deck runs.** A stop before
  completion can lose the one open period, but no later periods were
  prepared. Nothing about the work is kept beyond its source's data.
- **A placed control must read the kept source.** Startup reads keys placed
  on every page, dials and the strip layer. A kept source whose due work
  must survive a restart is read by a placed key, a dial or the strip,
  not only inside a container's content. Container content is read only
  while open on the page showing. The designer's whole-deck restart test
  starts with kept data past its moment and asserts `fired` before reading
  the source: `live.read` itself discovers it and would hide a missing
  placed reader.

From [`test/focus.test.ts`](../../examples/test/focus.test.ts):

```ts
const END = new Date("2026-11-02T11:05");
const runningUntilEnd = [serving(omnifocus, LISTS), serving(focus, { endsAt: END, pausedLeftMs: undefined, ended: undefined })];
```

From [`test/focus.test.ts`](../../examples/test/focus.test.ts):

```ts
  test("is performed late, without the chime, when the deck starts again after the end", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T11:30", data: runningUntilEnd });
    expect(live.fired).toEqual([{ action: "endFocus", payload: { late: true } }]);
    expect(live.logged).toEqual([`focus: what was due at ${END.toISOString()} was performed late, at ${new Date("2026-11-02T11:30").toISOString()}`]);
  });
```

## The beat

The clock has one time base and two rates:

- **The beat**, `BEAT_MS`, 125 ms, is when things happen. These all snap to
  it: `view.now`, a message's `now`, an expiry, an action's `after(ms)`, an
  event's arrival, `DueWork.at` and an animation's start. Things started close together
  are visibly in step.
- **The frame tick**, `FRAME_MS`, 15 frames a second, is how motion is drawn
  between beats. Only controls whose picture holds a moving `animate` node
  are drawn on it. A picture is sent to the device only when it changed.

Exact timing is the explicit opt-out: `exact(moment)` for an expiry,
`DueWork.at` or an animation's start, `after(ms, { exact: true })` in an action. `after` exists
only in actions, and ends with the run. UI state has no timer and no
scheduled message.

**A revert after idle is derived.** "Back to the first gauge 20 s after the
last turn" or "the cascade closes 20 s after the last tap" is written as
`now - touchedAt < limit`, in a helper the view and the handlers share. The
press that keeps it fresh sends a `touch` message. Nothing has to wake.

From [`src/state/cascade.ts`](../../examples/src/state/cascade.ts):

```ts
/** The open list: open until 20 s pass with no tap in the cascade. */
export const openList = (cascade: Cascade, now: Date): List | undefined =>
  now.getTime() - cascade.touchedAt.getTime() < 20_000 ? cascade.list : undefined;

export const cascade = state({
  initial: closed,
  on: {
    /** A ring tapped: open its list, or close it when it is the one open. */
    ring: (current, { now, payload: list }: Message<List>) => (openList(current, now) === list ? closed : { list, touchedAt: now }),
    touch: (current, { now }) => ({ ...current, touchedAt: now }),
    close: () => closed,
  },
});
```

## Sources

The curator's. A source is `defineSource({ name, shape, secrets, fetch })`, with a
`cadenceMs` only when the design gives a reason (the default is 30 s), for data the deck polls, or `defineFeed({ name, shape,
keep, secrets, connect })` for data pushed to it. A feed's data is
the last `keep` events, oldest first, each stamped with `at` and `seq`. It
is `undefined` before the first connection and `[]` when connected with
nothing yet. It is stale while not connected, and it is empty again after a
replug, because it has no past to fetch. A shape names each field's kind;
`oneOf(...)` is a closed set of strings, so a status read from the world is
typed as its values and a table keyed by it needs no cast.

**A kept source** is `defineKeptSource({ name, shape, initial })`, for world
data only the deck knows. It is never fetched, so it has no cadence and no
secrets. An action changes it: its `expect` is written at the press and
taken back if the run fails, and a run can also `write` it. A key reads it
with `view.data` like any source, and sees `value`, `stale` and `expected`.
Its `value` is `undefined` for a moment as the deck starts, while what is
kept loads, so a key draws that as it draws any missing value. It survives a
replug, a plugin restart, a push and a reinstall. A run does not survive a
restart, so only the data is there afterwards. Use one only when no app
holds the data; data an app holds stays a source of that app. The doc
comments on `defineKeptSource` and `KeptSource` have the full contract.

**Naming a source's data.** Never restate a source's shape as a type to
type a fixture, the data a test serves, or a function over the data.
`SourceData<typeof source>` is the data the source delivers, the same type
`view.data(source).value` and `patch` use. For a feed it is the kept events,
each stamped.

From [`test/data.ts`](../../examples/test/data.ts):

```ts
export const LISTS: SourceData<typeof omnifocus> = {
  pastDue: [
    { id: "a", title: "Send the invoice", due: DUE },
    { id: "b", title: "Call the bank", due: DUE },
  ],
  dueToday: [],
  dueSoon: [{ id: "c", title: "Book the flight", due: undefined }],
};
```

`DataOf<typeof shape>` names what a bare shape describes, for the one place
that needs the type before the source exists: the source's own `fetch`, or
the event a feed's `connect` emits.

## Where each thing lives in the project

| Place                          | What                                                                        | Whose          |
| ------------------------------ | --------------------------------------------------------------------------- | -------------- |
| `src/sources/`                 | sources, feeds and the actions that change what they read                   | the curator's  |
| `src/state/`                   | the deck's own UI state, read by more than one control                      | the designer's |
| `src/keys/`                    | keys, dials, the strip layer, containers, and the components they draw with | the designer's |
| `src/roles.ts`, `src/style.ts` | the roles and the deck's style                                              | the designer's |
| `src/deck.ts`                  | pages, placements, dials, the strip and the deck                            | the designer's |
| `test/`                        | each role's tests, for what it wrote                                        | both           |

The layer rule:

- A source imports nothing from a key, the deck's state, the style or the
  deck.
- A key may import the source and action definitions it reads and fires.
- UI state that only one control reads is made beside it in `src/keys/`
  (in its factory, its `content`, or at its file's module scope for a value
  the whole deck has once), not in `src/state/`. `state(...)` is allowed in
  both places, and the check does not count readers.
- Only `src/deck.ts` places controls.

`pnpm run check` holds a project to these places (`build-a-key`, step 7).
