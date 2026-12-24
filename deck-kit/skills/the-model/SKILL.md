---
name: the-model
description: This skill should be used before writing or reading the code of a LiquiDeck deck built on `@liquideck/core`. Typical triggers are a key that must remember something, a press that changes the world, a timer or a mode, two keys that should or should not move together, and a question about what a key will show after an interaction. It gives the model's three things (data, UI state and the clock) and the rules that follow from them.
---

# Data, UI state and the clock

A deck is pages of keys and, on models that have them, dials and a strip. A key reads what it needs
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

## Reacting to an entry

Use a reaction when entering a state should change the world, remember the
entry, or show a page. Showing the Meeting page when a meeting starts is a
proper use: a page change is an entry action, not a picture derived in
`read`.

Give each reaction its own file in `src/keys/`. Keep it in a key's file only
when it needs a constant owned by that file, so the definition stays with its
reason. List the reaction once in the deck's `reactions`; it runs on every page.

Give each listed reaction a unique, explicit `name` and keep it stable across
pushes. For continuity, have its read capture module-level `const` declarations
rather than factory parameters or mutable bindings. Treat captured objects as
fixed too: later property edits are not tracked.

The name matches the previous item across a push and labels its log. When that
match cannot be established, starting fresh takes the new build's current item
as its starting point; an entry near the push can be missed or repeated, and the
plugin logs `the reaction <name>: starting fresh on push: <why>`.
A reassigned binding, an enclosing parameter or an unresolved import prevents
matching. Moving captured definitions across files can also start fresh.

From [`src/keys/mic-chime.ts`](../../examples/src/keys/mic-chime.ts):

```ts
/** Chime once on entering live mic mode, whether a press or reported data enters it. */
export const liveChime = reaction({
  name: "live mic chime",
  read: (view) => (view.data(mic).value?.live ? "live" : undefined),
  enter: chime(),
});
```

The item says what counts as one entry: a string or number, compared with
`===`. A different defined item enters; `undefined` means none. An
event ID enters for each event, while a single mode name enters only when
the mode comes on. Avoid `NaN`: it differs from itself and enters again
on each tracked read.

Returning a defined item such as `"off"` when a mode is off makes that
state an entry too; `undefined` means no entry. Do not use the off entry to
undo the on entry: after a restart with the mode off, it is only a starting
point and performs no undo. There is no separate leave callback.

Put the entry's work in one place. The mic press changes the mic; the
reaction chimes. Repeating the chime in the press would chime twice.
`enter` accepts actions, messages and page changes. UI that follows data
is derived in `read`, never latched by a reaction. Use a message only
when remembering the entry is itself the requirement.

Before an entry remembers a value with a message, apply
[the unplug test](#the-rule-what-must-be-undone-lives-in-the-world) to that value.
If losing it would leave an obligation in the world, keep it as data through
an action instead of UI state.

Reactions run in listing order after the effects of what changed the
item. Each can enter only once in that change; another entry caused by
their effects is logged and suppressed.

A clock walk is one movement of the deck clock to a target time, even
when expiries or other work happen along the way. A worker that resumes
moves to the wall clock in one walk: a walk across a whole meeting never
enters it, while a walk ending during it enters that state. Whether macOS
sleep preserves the worker needs a device observation; if it restarts,
startup rules apply instead.
In a test, `live.advance(ms)` is one walk with the same endpoint rule.

For each reaction, write tests of its starting point and of what counts as
another entry. Compare `live.fired` with the expected actions after each step;
use `live.logged` for failures. Use these test-deck operations:

- For a polled or kept source, start with the state already on using `startDeck`
  and served data: no entry. A second `startDeck` with that data checks a restart.
- A feed starts from empty data at its first connection attempt. Its first event
  can enter, even after the connection initially failed. Use `startDeck` without
  served feed data, then `emit(feed, event)` with the state already on: expect
  the entry's actions. Emit that same item again: expect no additional actions.
- For a polled source, call `serve(source, data)` then
  `advanceToNextFetch(source)` to enter a different item. Serve the same item
  again and advance to the next fetch again: expect no additional actions.
  See [when served data reaches the deck](../build-a-key/SKILL.md#6-tests-on-the-test-deck-both-roles-their-own-places).
- Check startup failures with `fail(source, reason)` followed by
  `advanceToNextFetch(source)`, then `serve(source, data)` followed by
  `advanceToNextFetch(source)`: the first successful polled value is still a
  starting point. Check a failed refresh after an entry with the same sequence:
  unchanged recovered data does not enter again.
- Call `replug()` while the item stays the same: no additional actions.
- Use one `advance(ms)` to cross an entire short state, then another test that
  ends the walk inside it: only the endpoint in the state enters.
- Use `failRun(action, reason)` after an entry and trigger another unchanged
  read: require the failure log and no retry of that entry.

The test deck does not push or reinstall. Those lifecycle guarantees come from
the framework: a reinstall starts fresh, and a push can continue an unchanged
reaction with a unique stable name. Do not describe a new `startDeck` as a push
check. A reaction that reads UI state with `view.state(...)`, or reads the page,
can enter again after a push because those local values can start afresh even
when its previous item carries on. For example, a local dismiss switch that
made the old item absent is not restored in the new build. When the ask relies
on that dismissal surviving an edit, record the limit in what the design cannot
do and return the unmet requirement; do not promise continuity for that UI
choice or silently put it in a source. Keep the state-based entry tests above
so ordinary operation still has an executable check.

Must the work happen even if the deck was down when the state began?
Then a reaction cannot meet it. Record the requirement under what the
design cannot do, explain that a restart cannot recover entries the deck
did not observe, and do not build that behavior as a reaction.

## UI state, its owner and its lifetime

`state({ initial, on, expires? })` makes a definition. Its value
lives in the running deck, once per owner. Each handler in `on` is pure:
the state and a message, `{ now, payload }`, in; the new state out.
A handler cannot start an action: the UI value carries no obligation to the
world. `night.toggle()` makes the message; a press returns it.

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
that function; state may not. Make a key with `end` outside it, though: a new key object there cancels its press (`build-a-key`, step 4).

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
          // Both ID and launch failures leave the selected task available for Back or Done.
          key({ show: () => word("Open", GREY), tap: () => openTask(task.id).whenWorked(cascade.close()) }),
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
  `secrets`, the clock's `now`, an abort `signal`, `after(ms)`, and
  `read(kept)` and `write(kept, change)` for a kept source.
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
The cascade's Open closes the row after the launch command succeeds. An
invalid ID or a failed launch command leaves the selected task visible.
OmniFocus can still fail to resolve the task after macOS accepts the URL.

From [`src/keys/cascade.tsx`](../../examples/src/keys/cascade.tsx):

```tsx
          // Both ID and launch failures leave the selected task available for Back or Done.
          key({ show: () => word("Open", GREY), tap: () => openTask(task.id).whenWorked(cascade.close()) }),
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

/**
 * The nonempty ID alphabet accepted by `@ofocus/sdk` 0.8.0's `validateId`,
 * including repeating instances such as `ab7XE6LYJBv.0`. Exclude complete
 * URL dot segments so every match passes unchanged as one task path segment.
 */
const TASK_URL_ID = /^(?!\.{1,2}$)[A-Za-z0-9._-]+$/u;

/** Report an invalid ID through the action log without making a launch request. */
const { openTask: refuseTaskOpen } = defineActions({
  openTask: action((id: string) => {
    throw new Error(`${JSON.stringify(id)} is not a task id.`);
  }),
});

/** Target the selected task or return the failed Open action for an invalid ID. */
export const openTask = (id: string) => (TASK_URL_ID.test(id) ? openUrl(`omnifocus:///task/${id}`) : refuseTaskOpen(id));
```

**Opening a URL** is an action the framework ships, so no deck writes a
process for it: `openUrl(url)` makes a `Do` that opens the URL in the app
that handles its scheme, as above, so an app is opened through its URL
scheme. It is macOS only, as the deck is; in the simulator nothing opens.
The curator calls `openUrl` in `src/sources/` and exports a named action
helper that keys import. An app's URL scheme, paths and parameters are app
knowledge: never import or call `openUrl` or construct an app URL in
`src/keys/`, even when opening is the key's only job.
The Open key calls `openTask` in a tap function. A valid task ID produces
an `openUrl` action, which a recording test sees in `fired` with the URL
as the payload. An invalid ID produces an action that logs
`openTask failed: …` without requesting a launch. A failed launch command
logs `openUrl failed: …`. Both failures leave the selected task visible.
`openUrl(url)` throws a `TypeError` for a value that is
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
/** The timer's record, kept by the deck. A stopped timer is where it starts. */
export const focus = defineKeptSource({
  name: "focus", shape: record, initial: { endsAt: undefined, pausedLeftMs: undefined, ended: undefined },
  due: ({ endsAt, ended }): DueWork | undefined => endsAt === undefined || ended === true ? undefined : {
    at: endsAt,
    // The end is still meaningful late; the optional sound is not.
    perform: now => endFocus().whenWorked(now.getTime() - endsAt.getTime() <= 1000 ? chime() : undefined),
  },
});
```

The actions write it through their expected changes:

From [`src/sources/focus.ts`](../../examples/src/sources/focus.ts):

```ts
const expectRecord = (next: FocusRecord) => focus.patch(() => next);

/** The chime, in a group of its own, so the timer's group can chain it. */
export const { chime } = defineActions({
  chime: action(async () => {
    await run("afplay", ["/System/Library/Sounds/Glass.aiff"]);
  }),
});

export const { startFocus, pauseFocus, resetFocus, endFocus } = defineActions(
  { exclusive: true },
  {
    /** Record a start and finish; the kept obligation, rather than this run, owns its end. */
    startFocus: action((_timer: { readonly endsAt: Date }) => undefined, {
      expect: ({ endsAt }) => expectRecord({ endsAt, pausedLeftMs: undefined, ended: undefined }),
    }),
    /** Consume optional feedback at dispatch while retaining the end for the elapsed display. */
    endFocus: action(() => undefined, {
      expect: () => focus.patch(timer => ({ ...timer, ended: true })),
    }),
    pauseFocus: action((_left: number) => undefined, {
      expect: (left) => expectRecord({ endsAt: undefined, pausedLeftMs: left, ended: undefined }),
    }),
    resetFocus: action(() => undefined, {
      expect: () => expectRecord({ endsAt: undefined, pausedLeftMs: undefined, ended: undefined }),
    }),
  },
);
```

### Work owed by kept data

The start records the moment and finishes. `due(data)` describes what the record
owes, and `perform(now)` chooses its effects. Both callbacks are pure: planning
may repeat while a group or another source is unavailable. Do not call an app,
write data or change UI state from either callback. After the first part begins,
the selected set is stable and the parts that have begun are never replayed.

List every source with `due` in the deck's `dueSources`, including sources no
control reads and sources read only inside closed content. Adding `due` requires
adding the source to that list in the same change.

From [`src/deck.ts`](../../examples/src/deck.ts):

```ts
  dueSources: [focus],
```

Every entry loads at mount. Ordinary kept sources stay lazy and need no list.
An encountered unlisted due source is refused, but a wholly unseen omission
cannot be detected.

The refusal an author sees is
`<name> has due work but is not listed in the deck's dueSources.` It appears
whenever the running deck first reaches the source: a control or reaction
reads it, an action's expected change names it, an action body reads or
writes it, or a fetch reads it. In tests it also appears when a test serves
the source's data or starts the test deck with it. A source nothing reaches
never shows it. Exercise conditional reads, hidden pages, containers, dials
and strip controls, and restart from saved data in a registration test: a designer-owned test that exercises the deck with saved records (the kept data supplied at restart). The framework calls `assertDueSourceRegistration`; authors do not call it themselves.

Future moments wake the deck. Equal or past moments become ready after the
current event; a clock jump selects at its endpoint. A loaded old end runs late,
logged, with the current beat as `now`. The example still ends that timer but
selects its optional chime only within a second of the scheduled end. `after`
belongs to a live run and ends with it; a kept obligation belongs to data and is
derived again after restart.

#### Waiting

A waiting due plan reserves no place in input order, so ordinary presses and
writes can overtake it. An external action in the same exclusive group delays
admission until it settles, even if it has been aborted. A waiting press in that group
also delays admission.

If expected data is still loading, the whole initial set waits, including
messages and pages. An unfinished external change holds the due check until its
accepted runs and writes settle; intermediate writes do not cancel the moment.
If an external writer never settles, due work can wait indefinitely.

#### Exclusivity

Exclusive has one meaning: a later admitted action in the same group supersedes
its earlier sibling, even in one due set. Use separate groups for overlap and
`whenWorked` for sequencing.

#### Reaction guards

Due-caused reactions are ordinary input: a reaction
can still supersede a press. Give feedback reactions their own late guard;
a guard in `perform(now)` does not guard the reactions it causes.
The executable comparison is in
[focus-due.test.ts](../../examples/test/focus-due.test.ts). An unconditional
completed-marker reaction chimes after a late end; the alternative reads the
clock and the timer's own end before entering.

From [`test/focus-due.test.ts`](../../examples/test/focus-due.test.ts):

```ts
/** A completed marker is an entry even when the source's due plan omitted old feedback. */
const unconditionalEndedChime = reaction({
  name: "ended chime",
  read: (view) =>
    view.data(focus).value?.ended === true ? "ended" : undefined,
  enter: chime(),
});

/** Optional feedback guards its own entry with the same clock used by due selection. */
const timelyEndedChime = reaction({
  name: "timely ended chime",
  read: (view) => {
    const timer = view.data(focus).value;
    return timer?.ended === true &&
      timer.endsAt !== undefined &&
      view.now.getTime() - timer.endsAt.getTime() <= 1000
      ? "ended"
      : undefined;
  },
  enter: chime(),
});
```

#### Attempts and completion

Admission, failure, refusal, a throwing plan and a valid empty plan each consume
that source/moment's attempt in this mount. Waiting and an unreadable required
source do not. After a required read recovers, fresh planning can admit the work
late. The failed read has its own not-performed reason, not an invalid-effects
refusal. Returning
`undefined` or `[]` logs once that no effects were selected; it does not consume
the stored record. Restarting from that unchanged record selects and logs again. To consume
optional work durably, use a data-changing action, as `endFocus` marks `ended`
while keeping the timestamp for the elapsed display.

#### Choosing when to mark completion

The `endFocus` expected change marks `ended` at dispatch; that marker can lose optional feedback after abort, an unsaved
failure take-back or a push after the end begins but before its chime follow-on begins. It is
not durable completion of a required action that reverses an earlier change.
For required undo that is safe to repeat, put the acknowledgement in the
dispatched body after all required external steps succeed. For example, when
focus also turns on Do Not Disturb, replace the optional end above with this
body and omit its consuming `expect`:

From [`src/sources/focus.ts`](../../examples/src/sources/focus.ts):

```ts
/**
 * Alternative ending for a focus mode that owes required, idempotent undo.
 * Use this as the end action's body without a consuming expected change.
 * A saved marker suppresses another ending after restart; failed undo or an
 * unsaved marker leaves the loaded record free to repeat the undo.
 */
export async function endFocusAfterUndo(
  turnOff: (signal: AbortSignal) => Promise<void>,
  {
    write,
    signal,
  }: {
    readonly signal: AbortSignal;
    readonly write: (
      source: typeof focus,
      change: (data: FocusRecord) => FocusRecord,
    ) => Promise<void>;
  },
): Promise<void> {
  if (signal.aborted) return;
  await turnOff(signal);
  if (signal.aborted) return;
  await write(focus, (timer) => ({ ...timer, ended: true }));
}
```

Pass the action's context and the integration's idempotent undo function to
`endFocusAfterUndo`, without a consuming expected change. Its tests supply
a stand-in undo function, with no live integration.
The helper passes the run signal to the undo, and checks it before undo and before writing. The undo must honor the signal during external work. Those tests prove no write before success, no write after failed undo, and
one acknowledgement after success. They also prove that an already-aborted run
performs no undo, and that an abort during the undo writes no acknowledgement. `workRun` never executes that body or its
write. A separate test starts from an acknowledged saved record and proves
that it owes no ending; it does not prove how the marker was saved.

Only a saved acknowledgement prevents the next mount's replay. `write`
fulfills when its covering save settles, even if storage failed; failure
marks the source stale and logs a warning. A refused write rejects. Failed undo,
an aborted run (an exclusive sibling superseding the end, a moved or removed moment, an ordinary write or press overtaking one of the piece's due writes, a sibling run's write refused as conflicting, or [final stop](#restart-and-push)),
a refused or failed acknowledgement write, a missed retirement deadline or
abrupt termination can leave the record owing another undo, even after external
success. Refusal includes overtaking, detach, a write that would wait during
retirement, and a required read that fails. Use an idempotent undo.
Do not move the acknowledgement to `whenWorked`: a push can drop that
unstarted follow-on. Independent required steps need their own obligations
or externally recorded completion.

A due piece's expected changes and its body's writes may change its own
source, ordinary kept data or another listed due source. Changing another
listed due source is an external change of that obligation: its moment is
compared once the changing piece's whole operation settles, meaning its runs
and their writes, not a follow-on still waiting to be admitted. A final move
or clear cancels that obligation's piece, logged as `was not performed: a complete external change moved or removed its moment`. A change restored to the same moment before that comparison cancels nothing.

A due write of a listed due source that another due piece is still changing is refused at
once, without waiting, and cancels the writer's remaining work, logged as
`its write of <name> was refused: what <other> had due at <at> is changing <name>`.
The refusal is deliberately broad: it does not check whether the two pieces
could ever wait on each other. A piece not yet admitted waits instead while another piece is changing its source or a source its expected change names. To
wait rather than be refused, declare the change of the other source as the
action's expected change: the set is then not admitted while another piece is
changing that source. This moves the refusal rather than removing it: if the
declaring set is admitted first, it holds the source, and the other piece's
later write of it is refused instead.

To carry a result-dependent change to another piece's source across a push or restart, keep the result and an owed moment in the piece's own kept source. Its `due` describes a piece at that moment whose `perform` passes the stored result as an action's payload. The action's expected changes clear the owed moment and apply the result to the other source. A waiting follow-on carrying the result is dropped on push and forgotten on restart. Make the owed action tolerate a repeat: a push or restart after admission but before its clearing is saved can leave the moment owed. Each source saves separately. If the clearing saves but the other change does not, the other source is marked stale and a warning is logged. Unless a later save of that source succeeds while the deck runs, the change is gone after a push or restart and is not owed again. If the clearing fails instead, the change can be made again.

On ordinary kept data, two pieces' body writes never hold, refuse or overtake one
another. An expected change of ordinary data still waits for another piece's unfinished change of that source. Writes released together apply by scheduled moment, then
`dueSources` order, then call order, whatever each body's timing; when a
field must end with the fresher value, put its writers in one exclusive
group, or write with an updater that compares a stored time.

Due writes reserve no place ahead of ordinary input.
A newer ordinary body write, or a newer ordinary press whose expected change
targets that same kept source, can overtake a parked due write. Only requests
to that source are overtaken; overtaking rejects them and cancels the
piece's remaining work and aborts every open body. That ordinary change applies after the
cancelled piece's fields are taken back, so a cancelled consumption marker
cannot return through an unrelated edit. An older held ordinary write does
not overtake a newer due request. Storage saves still run serially.

#### One current moment

A source exposes one current moment, not a history of timers. A piece is open only while its own actions run, not while saves are in flight or a follow-on waits. Its own timeline judges reachedness: it starts at the piece's begin and advances only while the piece is open.

A piece's begin separates what its plan could see from what elapsed during its work. It is the later of its moment and the previous piece's settlement on that piece's own timeline, or the clock at derivation if there is no previous piece or an external change moved or removed its moment. Other work can hold admission without moving the begin; `perform` receives the real clock as `now`.

When a piece settles, its next moment is judged by the begin and its own timeline:

- a future moment is scheduled as usual, subject to the hold rule below;
- a moment already due when the piece began is skipped for this mount with `it was already due when the work before it began`;
- a moment after its begin that elapsed while the piece, if it is not catching up, was open is performed at once, late, as catching up, subject to the hold rule below;
- a moment after its begin reached on a catching-up piece's own timeline at settlement is skipped with `it elapsed while the work before it was catching up`.

Readiness is the later of the piece's moment and the previous piece's clock settlement: the clock time when that piece settled. If there is no previous piece, or an external change moved or removed the moment, the clock at derivation replaces that settlement, while the piece's moment remains a lower bound. For a waiting follow-on, readiness is the preceding set's settlement on the clock.

A hold runs from readiness to admission, whether waiting for other work, a load, or a later clock step. Its effects on the next moment correspond to the settlement cases above:

- a moment still future on the piece's own timeline that a hold covers runs late unless that hold's one late run was already used; then it is skipped with `it elapsed while the work before it was catching up`. This also applies when the piece is catching up; the future moment is not itself catching up;
- a moment already due when the piece began remains skipped;
- a moment that would otherwise run as catching up is skipped if the hold's late run was already used;
- a moment reached on a catching-up piece's own timeline remains skipped.

The next-but-one moment is the moment after the held piece's next moment. For A, B, C and D at successive seconds, C is A's next-but-one moment and D is B's. If a hold of B ends before D, runtime perform/skip decisions match those without the hold; if it ends at or after D, at most one moment that elapsed in that hold runs late and the rest are skipped with the catching-up reason. For an unchanged earliest-only schedule where B's own timeline has not reached C at settlement, if B's hold covers C but ends before D, C runs. If B's hold covers both C and D, C runs and D is skipped. Each hold has its own late run; a moment between holds is judged as if no hold had happened. `perform(now)` still sees the later clock, so a recurrence based on `now` can shift.

A new mount may attempt a skipped stored moment once. Derive recurrence from the admission's `now`: after a mount, an old-time next moment already due when its piece began is skipped, and the recurrence stops for that mount. For example, a 15-minute tick due at 18:30 mounted at 18:50 runs once; writing 18:45 from the old time skips it with `it was already due when the work before it began`. Writing 19:05 from the run's `now` instead schedules the next tick. A body that outlasts its period once is followed by one catching-up tick; one that always outlasts it runs twice and then stops for the mount.

For a list of reminders, use `due(data, wasSkipped)` to filter `items` to
`items.filter(({ at }) => !wasSkipped?.(at))`. Choose the earliest eligible
moment, or return `undefined` when no item is eligible. After a skip, the deck
asks `due` again and judges the next moment against the same piece and holds.
The skipped item stays in kept data and can run on a new mount. Returning a
skipped moment again ends the search.

`wasSkipped(at)` uses the same scheduled beat or exact time as `DueWork.at`
and reports skips under the elapsed and hold rules above. Reminders on the
same scheduled beat or at the same exact time share a moment and are skipped
together. Batch reminders that share a moment in one `perform` plan. For
distinct times within one beat, use matching `exact(...)` values for `at`
and `wasSkipped(at)` to schedule them separately.

To sweep reminders at admission, have `perform(now)` select eligible items
through the later of the selected moment and `now`. Admission has reached the
selected moment even when `now`, the current beat, trails an exact time.
Use the same filtered list that selected the moment so the sweep leaves
skipped items in kept data. Put the actions in a non-exclusive group so each
can consume its own item. See the
[reminders example](../../examples/src/sources/reminders.ts). Use independent
obligations for reminders that each have to run even when a preceding reminder
catches up.

#### Restart and push

After a push, the new build waits to read kept files until the old build's
accepted work has settled and its saves have finished, or their deadline has
passed. The loaded record decides what the new build owes; remembering that
an earlier build tried an action is not proof that it completed.

After the new build takes over, the old build starts no new due work or
follow-on. Work it already started may finish while the old build is retiring.
Detach rejects every parked due write. An active dispatched body can still
write during the remaining grace, before release or final stop, only when the
write can apply without waiting. A request that would wait rejects and cannot
apply later when its blocker clears. Calls made while the deck is handling
an event or already checking due work are refused too: they would need
another admission turn. A refused grace write starts no kept read or retry.
At final stop, an open body's completion is unknown; its known follow-ons are
logged as not performed.

A future moment produces no missed-work line when the old build is replaced,
even if that moment passes while it retires. The new build can perform it late
from its loaded record.

When a new build loads an older saved record, that load alone does not enter a
reaction. Ordinary input can proceed while the new build reconciles that data.
A press can change data without a new reaction entry during that reconciliation;
put work the press must perform in its own effects. See [Reaction guards](#reaction-guards) for late feedback.

If a save fails or does not finish before the old build must release its files,
the new build can load older data. Seeing a value restored on the old deck does
not prove it was saved. Check the kept-data diagnostics when persistence
matters; `MountOptions.log` in `@liquideck/core` lists their meanings.

What may stay UI state is what costs nothing to lose: a mode the deck is
in, which key is armed, which list is open, a length chosen before a start.

## The beat

The clock has one time base and two rates:

- **The beat**, `BEAT_MS`, 125 ms, is when things happen. These all snap to
  it: `view.now`, a message's `now`, an expiry, an action's `after(ms)`, an
  event's arrival and an animation's start. Things started close together
  are visibly in step.
- **The frame tick**, `FRAME_MS`, draws motion between beats. With at most 33
  moving keys and slices on the page shown (the image budget,
  `IMAGES_PER_SECOND`, divided by 16), motion is drawn at 16 frames a second.
  With more, every moving picture moves on the beat. A moving strip layer
  counts as six slices. Only controls whose picture holds a
  moving `animate` node are drawn on the frame tick. A picture is sent to the
  device only when it changed.

Exact timing is the explicit opt-out: `exact(moment)` for an expiry or an
animation's start, `after(ms, { exact: true })` in an action. `after` exists
only in actions. UI state has no timer and no scheduled message.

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

Return plain data from a poll or feed. The deck validates and keeps a
plain-data snapshot. Records keep own enumerable string fields, lists keep
their items, and dates keep timestamps as plain `Date` values. The copy drops
custom prototypes and methods, shared object identity, non-enumerable record
properties, symbol keys, extra list properties, and `Date` subclasses and
their extra properties.
Reusing a result object leaves the deck's accepted data intact. On a feed
event the `at` and `seq` stamps replace fields with those names, so leave both
out of a feed's shape.

**A kept source** is `defineKeptSource({ name, shape, initial, due? })`, for world
data only the deck knows. It is never fetched, so it has no cadence and no
secrets. The deck saves its data as JSON and reads it back, rebuilding
Dates. Use plain object literals, lists of records, scalar values and Dates
that match the shape; class instances, getters and missing list items are
refused because that save and read cannot preserve them. If
`serving(source, data)` supplies unfit kept data, the first read uses
`initial` and logs why. The `KeptSourceSpec.initial`
and `KeptSource.patch` doc comments in the installed `@liquideck/core`
declarations give the complete data rules.

For a kept source whose data is `{ ended: false, extra: 0 }`, `end` sets `ended: true` and
`annotate` sets `extra: 7` with `{ ...data, extra: 7 }`. The expected change
is kept at the press. If the run fails, or a later run of its exclusive
group aborts it, before it writes that source itself, the deck restores the
fields it changed that still hold the values it set. Outside a shared
exclusive group, actions that set different fields cannot undo each
other's changes. A run can also `write` a kept source from its context;
that ends its own take-back of the source.

A later equal value can still be undone: if a second `end` works and the
first then fails, `ended` returns to `false` although the world is ended.
While the first `end` is open, a second `end` leaves `ended: true`
unchanged, as does an annotation using `{ ...data, extra: 7 }`. The deck
cannot distinguish those equal values.
Nothing fetches kept data to correct it.

Put actions that can set the same top-level field in one exclusive group
when a later press should replace the earlier run: repeated `end`, or
different actions such as `end` and `finish`. This cancels the earlier run:
every later group press aborts it and takes its change back before applying
the replacement. Leave `annotate` outside that group; grouping it would
make an annotation abort `end` and take back the change to `ended` too.
If the earlier run must finish, leave the actions ungrouped and accept that
a late failure can undo a later equal write. If ungrouped runs set different
values and fail in press order, a failed run’s value can also remain kept.

Restoring flat fields separately can combine values no press produced.
That is useful for independent facts. For one fact whose parts must stay
together, fields can stay flat if all the actions that set them share a
group. The focus example above uses that protection: `startFocus`,
`pauseFocus`, `resetFocus` and `endFocus` share one exclusive group, so `endsAt` and
`pausedLeftMs` need no nesting. When actions outside the group must stay
independent while setting parts of that fact, use a nested object.
Restoration treats it as one value: a later change to any part prevents
taking back the whole object, so the failed change to that object remains.

A key reads a kept source with `view.data` like any source, and sees `value`, `stale` and `expected`.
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

| Place                          | What                                                                                   | Whose          |
| ------------------------------ | -------------------------------------------------------------------------------------- | -------------- |
| `src/sources/`                 | sources, feeds and the actions that change what they read                              | the curator's  |
| `src/state/`                   | the deck's own UI state, read by more than one control                                 | the designer's |
| `src/keys/`                    | keys, dials, the strip layer, containers, reactions, and the components they draw with | the designer's |
| `src/roles.ts`, `src/style.ts` | the roles and the deck's style                                                         | the designer's |
| `src/deck.ts`                  | pages, placements, dials, the strip, reactions and the deck                            | the designer's |
| `test/`                        | each role's tests, for what it wrote                                                   | both           |

The layer rule:

- A source imports nothing from a key, the deck's state, the style or the
  deck.
- Keys and reactions import the source and action definitions they read and perform.
- UI state that only one control reads is made beside it in `src/keys/`
  (in its factory, its `content`, or at its file's module scope for a value
  the whole deck has once), not in `src/state/`. `state(...)` is allowed in
  both places, and the check does not count readers.
- `src/deck.ts` alone places controls and lists deck-wide reactions.

`pnpm run check` holds a project to these places (`build-a-key`, step 7).

A project targets one device: `STREAM_DECK` is the 15-key model (5 columns,
3 rows, no dials or strip), and `STREAM_DECK_PLUS_XL` is the + XL. The
15-key has not yet been checked on hardware. Both use the same 144 × 144
key drawing canvas. A 15-key project needs keys that return `showPage(name)`
to navigate its pages; it has no strip to swipe.
