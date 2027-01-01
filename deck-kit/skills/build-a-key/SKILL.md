---
name: build-a-key
description: This skill should be used when building an agreed design into a LiquiDeck user project on `@liquideck/core`: adding a key, a dial, a strip layer, a container, a page or a source, wiring a key to data, or making a press change the world. It gives the walk through the project's places, in order, from the source to a green `pnpm run check` and `pnpm test`.
---

# Build a key

A user project on `@liquideck/core` has its code in a few places under
`src/`, each written by the role that owns it (`the-model` has the table).
The walk goes through them in this order, because each step is typed by the
one before. Nothing is written outside these places.

## 0. Learn the API from what ships

The authoring API is the declaration files `@liquideck/core` ships, with
a doc comment on every symbol. `@liquideck/testing` documents the test
deck the same way. Read the symbols a step needs before writing it, and read
the project's existing files in the same place for the house style. The
project's `README.md` says what is already there. `${CLAUDE_PLUGIN_ROOT}/skills/the-model/SKILL.md`
gives the model and its rules, and `${CLAUDE_PLUGIN_ROOT}/skills/draw-a-key/SKILL.md`
covers what a key draws. `${CLAUDE_PLUGIN_ROOT}/examples/` is a small deck in
this form, every file of which type-checks.

## 1. The source and its actions (the curator)

`src/sources/<app>.ts`, one file per app:

- **The source.** `defineSource` with a name, the shape of its data (the
  fields the keys will show, with their kinds), and a fetch. It names a
  cadence only when the design gives a reason (below).
  `defineFeed` is for data pushed rather than polled.
- **A kept source, when no app holds the data.** Data that must outlast a
  press and that no app holds, such as when a focus timer ends, is a
  `defineKeptSource` with a name, a shape and the `initial` data, and no fetch
  or cadence. Its actions say what they expect with `source.patch`, which is
  also what is kept, written at the press. Do not write a record file of the
  deck's own for it. When an app already holds the data (a task's due date,
  whether Do Not Disturb is on), it stays a source of that app: a kept copy
  would disagree with the app the moment the app changed it. The worked
  example is `src/sources/focus.ts`.
- **The name.** The name is the word the plugin's log, the test deck's
  `logged` and the deck's refusals use for the source: `omnifocus: OmniFocus
is not running`. Write it, usually the export's own word. The deck cannot
  take it from the export, because the packed plugin is one bundle that
  keeps no export names, and a source made in a function has no export.
  It is a label, not behaviour: a test of the source doesn't assert the
  name on its own, though a `logged` line a test checks contains it. The
  deck's one rule for it is that two sources may not share one.
- **The cadence.** Leave `cadenceMs` out: the deck fetches every 30 s by
  default. Name one only when the design gives a reason: a permission
  prompt that must reach its key in seconds, or an app's request budget.
  Then export it as `<APP>_CADENCE_MS`, the one place the number lives, and
  say the reason in its comment. A test that waits for a fetch uses
  `live.advanceToNextFetch(source)` and never restates the number.
- **The shape.**
  - A date is `"date"`, and the fetch returns a `Date`, never its string.
  - Which day a date falls on is `within(due, days(now))` (today) or
    `within(due, days(now, 1, 3))` (the three days after today), from
    `@liquideck/core`, never hand-written day arithmetic.
  - A field that may be missing ends in `?`. The fetch may omit it or set it
    to `undefined`; either way the field reads `undefined`, never `null`.
  - A closed set of strings is `oneOf(...)`.
  - Parse a client's date string with `parseDate(value)` from
    `@liquideck/core`, before counting or filtering. Only `null` and
    `undefined` mean no date. A valid `Date` is returned as is; invalid
    dates, non-ISO strings and other types throw so the refresh fails.
    Date-only strings mean local midnight of that calendar day;
    date-times without an offset also mean local time.
  - The deck refuses data outside the shape.
- **The logic.** Business logic lives here: which tasks count as past due
  belongs to the source, not to a key.
- **A failed fetch rejects.** The deck keeps the last data and marks it
  stale, so the source never catches its way to a zero.
- **The actions.** The source's actions sit beside it, in `defineActions`.
  Each is `action(run, { expect })`, and `expect` says what the data becomes
  when it works.
- **Writes that undo each other.** A key can start something as it goes down
  and stop it when the press ends (`down` and `end`, step 3). Run those two
  writes one at a time in the source, so that a slow start cannot land after
  the stop. Put a time limit on each, or a write that hangs blocks the stop.
  The limit must end the write itself, as killing its process does; giving up
  waiting lets it land late. Where a write may still land after its limit, as
  a network request may, the order is not certain: tell the user. An
  `exclusive` group does not replace this, since it only signals the earlier
  run to stop. [`src/sources/mic.ts`](../../examples/src/sources/mic.ts) does
  this with `oneAtATime`, whose test hands it writes of its own.
- **Opening.** Opening a URL is an action `@liquideck/core` ships,
  `openUrl(url)`, macOS only; an app is opened through its URL scheme.
  Nobody writes a process for it, and no action of the deck's own is named
  `openUrl`. The app's URL is the source's knowledge, so name it here,
  `export const openForecast = () => openUrl("omnifocus:///forecast")`.
  Encode free-form path values with `encodeURIComponent`. For an OmniFocus
  task, the [source recipe](../the-model/SKILL.md#actions-and-what-they-expect) uses
  the explicit `omnifocus:///task/<id>` route and validates the selected ID
  on press. The SDK's ID alphabet includes repeating IDs such as
  `ab7XE6LYJBv.0`; the URL segment also excludes complete dot segments.
  An invalid ID logs `openTask failed: …` without requesting a launch.
  `openUrl` cannot observe whether the target app opened the intended item
  after macOS accepts the URL. Never promise an automatic fallback for that
  failure; offer a separate gesture for a manual fallback.
- **Secrets.** A secret is declared by name, `secrets: ["mactsApiKey"]` on
  the source or once on the action group, and handed to the fetch or the
  run as `secrets.mactsApiKey`. The source reads no file and no variable for
  it.

From [`src/sources/omnifocus.ts`](../../examples/src/sources/omnifocus.ts):

```ts
/**
 * Only the task fields this source consumes. The client's id and name stay
 * derived, so changing either contract breaks the source or its fixtures.
 * 0.8.0 omits the projected effective date from OFTask: the wire is an ISO
 * string or null, and parseDate also accepts an already parsed Date. An
 * absent projection is representable here so the source can reject it;
 * a present undefined means no deadline, just like null.
 */
export type TaskInput = Pick<OFTask, "id" | "name"> & { effectiveDueDate?: Date | string | null | undefined };

/**
 * The client's arguments and result envelope, with only its task payload
 * narrowed. The real call must remain assignable at the fetch below; test
 * answers need no unused OFTask fields and cannot hide a changed argument.
 */
type Query = (...args: Parameters<typeof queryTasks>) => Promise<CliOutput<QueryResult<TaskInput>>>;

/**
 * The three lists as OmniFocus holds them at `now`. The fetch is this
 * function and one call of it, so the logic is a function a test can call.
 * `query` is the client's call, taken as a parameter with no default: the
 * fetch hands the real call (built from `secrets` when the client needs a
 * key), and a test hands a stand-in and checks what the lists ask for and
 * what they make of the answer, with no module mocked.
 */
export async function listsAt(now: Date, query: Query) {
  // The SDK's own-date predicates would discard inherited deadlines before
  // projection. Select the effective field and request the complete list.
  const result = answer(await query({ all: true, effectivelyCompleted: false, effectivelyDropped: false, fields: ["id", "name", "effectiveDueDate"] }));
  if (result.kind !== "list") throw new Error(`OmniFocus answered a ${result.kind}, not a list`);
  if (result.hasMore) throw new Error("OmniFocus returned an incomplete task list");
  const today = days(now);
  const soon = days(now, 1, 3);
  /** One dated task, with the client's string converted at the source boundary. */
  type DatedTask = { id: string; title: string; due: Date };
  const lists: Record<List, DatedTask[]> = { pastDue: [], dueToday: [], dueSoon: [] };
  for (const each of result.items) {
    // 0.8.0 projects this field but its OFTask type omits it. Refuse an
    // absent projection rather than treating every task as having no date.
    if (!("effectiveDueDate" in each)) throw new Error("OmniFocus did not return effectiveDueDate");
    const due = parseDate(each.effectiveDueDate);
    if (due === undefined) continue;
    const item = { id: each.id, title: each.name, due };
    if (due < now) lists.pastDue.push(item);
    else if (within(due, today)) lists.dueToday.push(item);
    else if (within(due, soon)) lists.dueSoon.push(item);
  }
  return lists;
}

/** The three lists, fetched at the deck's default cadence: nothing in the design asks for another. */
export const omnifocus = defineSource({
  name: "omnifocus",
  shape: { pastDue: [task], dueToday: [task], dueSoon: [task] },
  fetch: () => listsAt(new Date(), queryTasks),
});
```

Before writing the actions, apply the rule from `the-model`: anything that
must later be undone lives in the world as data. Write the record and the
source that reads it back here, not as UI state in a key.

Test the fetch through a function, never a module mock. A source's `fetch` is
not reachable from a test: `defineSource` keeps it for the runtime, and the
test deck serves each source's data instead of running it. So the fetch is one
line, `fetch: () => listsAt(new Date(), queryTasks)`, and the logic is the
exported function it calls. That function takes the clock and the client's call
as parameters, with no default client. A client built from `secrets` is built
inside `fetch`, which hands its call to the logic function; no factory takes
the key. A deck test uses `serving(source, data)`, which never runs the fetch;
see [the source](../../examples/src/sources/account.ts) and
[its test](../../examples/test/account.test.tsx).

The logic may take the client's exact call type, or a narrow input answer
whose consumed task fields come from `Pick` of the client's imported type.
Derive the call's arguments with `Parameters<typeof queryTasks>` (or the
client method's type), and keep its result envelope: discriminants, error
information and pagination still mean what the client says. In the example,
`QueryResult<TaskInput>` retains list/count/ids and completeness metadata,
while `TaskInput` derives id and name from `OFTask`. The real call stays
assignable to this seam at the production fetch wiring; the example's
`listsAt(new Date(), queryTasks)` is that compile-time check. Never cast an
incompatible call or restate the other fields in a parallel interface.
A newly consumed field requires expanding the client-derived input and
explicit test values. Never fill it with an automatic fixture or default.
Keep task lists when the design selects or opens tasks; a count cannot
preserve their identity, order or cascade actions.

Date types must tell the truth at the boundary. `@macts/omnifocus` 0.2.0
declares `Date` but returns unparsed JSON strings. Use `Pick` for the
unaffected fields, then declare the date separately as
`effectiveDueDate?: Date | string | null | undefined`, with a durable comment
explaining the published/wire mismatch and accepted absence. For a client
whose date field is truthful, derive it too. This example's `@ofocus/sdk`
0.8.0 omits the projected effective date from `OFTask`, so `TaskInput`
documents its representation and the logic rejects an absent projection.
Call `parseDate` explicitly before counting or filtering; types describe
the boundary but do not validate runtime input. Malformed dates reject the
refresh, never become an undated task or a zero.

`test/<app>.test.ts` hands the function the date and a stand-in for the call,
typed against that seam. Supply only consumed fields, with explicit values
for inherited-only deadlines, no deadline, past due, exactly now, local
midnight and each boundary of the design's own due-soon window. Keep windows
specific to the design. Check query options, complete-list handling and
rejections as well as the answer. This exercises the source logic, including
date conversion; `serving` cannot prove any of it. The fetch's one line of
wiring is checked by TypeScript, and not executed in a test. Do not `vi.mock`
the client's module: the parameter already lets the test replace the call,
while deriving the seam and checking the real call keeps client changes
visible to the build. A source that only forwards the client's answer, with
no logic of its own, has nothing to test and needs no function. A test never
reaches the user's real app.

## 2. The deck's UI state, if more than one control reads it (the designer)

`src/state/<name>.ts`, made at module scope, so the owner is the deck. Only
state that more than one control reads goes here. State that only one
control reads stays beside it in `src/keys/`, never in `src/state/`: in that
key's factory (step 3) when each placement keeps its own, in its `content`
(step 4) when it is a container's, and at module scope in the control's own
file when the deck has one value that only this control reads (`dismissed` in
`src/keys/toast.tsx`). A second control that comes to read it moves it to
`src/state/`. `liquideck-testing places` allows `state(...)` in both places
and does not count readers, so this rule is the guide's. Each handler is pure. A revert after idle
is derived from a `touchedAt`, as `the-model` says, and a moment that ends a
value is an `expires`.

## 3. The key (the designer)

`src/keys/<design>.tsx`, one design per file. `key({ read, role, show, tap,
hold, down, up, end })`:

- **App actions belong to the source.** Import named action helpers from
  `src/sources/`; never import or call `openUrl` or construct an app URL in
  `src/keys/`. URL schemes, paths and parameters are app knowledge, even
  when the action is built in and opening is the key's only job. If the
  helper is missing, ask the orchestrating agent for the curator to add it.
- `read` takes from the view what the key needs: `view.data(source)`,
  `view.state(state)`, `view.now`, `view.page`. Return one value, the whole of
  what `show` and the presses need. Write it first. If the first fetch fails,
  `view.data(source).value` is still `undefined` and `stale` is `true`:
  draw the missing value and the stale mark together. While the first
  fetch is pending, `stale` is `false`. A key that only shows one source
  returns the reading itself: `read: (view) => view.data(omnifocus)`,
  with no copy into a new object on the way.
- **Missing secrets.** If the source declares secrets, carry
  `missingSecret` from the reading into what `show` receives. When set,
  draw its name and what to store, ahead of a generic stale or offline
  mark. The name is safe to show; the secret's value is never shown.
- `show` draws from that value alone, as `draw-a-key` says, with the look as
  a table when it depends on a status.
- `tap` and `hold` return effects. A release before `HOLD_MS` is a tap and
  does `tap`; a release at or after it is a hold and does `hold`. A key with
  no `hold` does its `tap` on a hold, so a key with only a `tap` runs it on a
  hold too; to make a hold do nothing, give `hold: []`. A key with only a
  `hold` does nothing on a tap. A press is an action (`openForecast()`), a
  message (`cascade.ring(list)`), a list of them, or nothing. A list starts
  each action in turn and does not wait for the one before to finish, so a
  step that must wait for an action to have worked is not a later item of the
  list: it is that action's follow-on, given with `whenWorked`, which the
  deck performs once the run has worked and drops if it fails:
  `tap: () => openTask(task.id).whenWorked(cascade.close())` checks the
  captured task's ID on press and closes the cascade after the launch
  command succeeds. An invalid ID or launch failure leaves the cascade
  open. A press function may also use what `read` returned and
  the view: `tap: ({ task }) => task && completeTask(task.id)`.
- `down` and `up` return effects too. `down` happens as the key goes down,
  before the release says whether it is a tap or a hold. On a matching release,
  `up` follows `tap` or `hold`. Every handler for that press is handed
  what `read` returned at the down, the picture the user pressed, even when
  the data has changed since: by the `down`'s own action, a fetch that
  landed, or the clock. So a key whose `down` changes its own data still
  decides at release from what it showed before. The mic below goes live on
  `down`, so the user is heard from the moment they press; on release, a tap
  mutes only a mic that was already live, and a hold mutes. Use `down` only
  when something must happen before the release can be told apart, as going
  live does; anything that can wait belongs in `tap` or `hold`.
- `end` runs at most once, for the control that went down. It receives the
  reason, the reading at down and the current view. On a matching release it
  receives `released` after the release handlers. A page change, the device no
  longer showing the key or dial (a swipe to another page), a container closing
  or showing another item, or a container opening over the key ends the press
  with `cancelled`; step 4 covers a key replaced inside a container. An up
  without a matching down does nothing.
- **When not to rely on `end`.** An undo that must happen regardless is data,
  by the model's rule for changes to the world
  ([`the-model`](../the-model/SKILL.md#the-rule-what-must-be-undone-lives-in-the-world)).
  `end` may never run when the deck stops, a push replaces the build, the
  device disconnects, the app misreports which keys are showing or a drawing
  throws while the press is held.
- **Which gesture opens an app.** A key that shows something opens its app
  on a `hold`, and keeps its `tap` for the deck: a ring's tap opens its list
  in the cascade, and its hold opens OmniFocus. A key whose only job is to
  open (the cascade's Open, a key that opens a web page) opens on a `tap`. Opening takes the
  user away from the deck and to another window, so it goes on the
  deliberate press unless opening is what the key is for.
- `role` names the key's role for the deck's style. Leave it out when the
  deck has no style (`arc` says when it should).

From [`src/keys/mic.tsx`](../../examples/src/keys/mic.tsx):

```tsx
export const micKey = key({
  read: (view) => view.data(mic),
  show: ({ value, stale }) =>
    stale && value !== undefined ? (
      <Words text={value.live ? "live stale" : "muted stale"} scroll />
    ) : value?.live === true ? (
      <Icon name="mic" color="#ff3b30" glow={1} label="live" />
    ) : (
      <Icon name="mic-slash" color="#ffffff" glow={0} label={value === undefined ? (stale ? "unavailable" : "…") : "muted"} />
    ),
  down: ({ value }) => (value?.live === true ? [] : goLive()),
  tap: ({ value }) => (value?.live === true ? mute() : []),
  hold: mute(),
  end: (reason) => (reason === "cancelled" ? mute() : []),
});
```

When its press is cancelled, the mic mutes. The actions of a press start in
turn without waiting for each other, so a slow unmute could land after that
mute. The mic's source prevents this by sending its volume writes one at a time
and killing one that hangs
([`src/sources/mic.ts`](../../examples/src/sources/mic.ts)). A key whose `end`
undoes its `down` needs the same from its source: ask the orchestrating agent
for the curator to follow "Writes that undo each other" in step 1. If the mute
command fails, the mic stays live and the failure is logged without a retry.
The mic can also stay live in the cases above where `end` never runs. Tell the
user so, and do not promise that it always mutes.

Its test presses each case, a tap and a hold from muted and from live, and
asserts what fired and what the key shows after. The test deck's `tap()` and
`hold()` go down and up in one call, so a test cancels a press by having
something the `down` causes hide the key. Here a reaction in the test's own
deck changes the page. The device no longer showing the key cannot be tested
there.

From [`test/mic.test.tsx`](../../examples/test/mic.test.tsx):

```tsx
  it("stays live while held from live, and mutes on release", async () => {
    const live = await startedWith(true);
    await live.key(0, 0).hold();
    expect(live.fired).toEqual([{ action: "mute" }]);
    expect(live.key(0, 0).shows).toEqual(<Icon name="mic-slash" color="#ffffff" glow={0} label="muted" />);
  });
```

The cancelled press has its own case.

From [`test/mic.test.tsx`](../../examples/test/mic.test.tsx):

```tsx
  it("mutes when the deck leaves its page while it is down", async () => {
    // Going live moves this deck to another page, so the press is cancelled before its release.
    const leave = reaction({ name: "leave on live", read: (view) => (view.data(mic).value?.live ? "live" : undefined), enter: showPage("away") });
    const leaving = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("call", [at(0, 0, micKey)]), page("away", [])], reactions: [leave] });
    const live = await startDeck(leaving, { at: "2026-11-02T10:40", data: [serving(mic, { live: false })] });
    await live.key(0, 0).tap();
    expect(live.page).toBe("away");
    expect(live.fired).toEqual([{ action: "goLive" }, { action: "mute" }]);
  });
```

A dial is `dial({ read, role, show, turn, press, hold, tap, end })`. `turn` is
handed the ticks, and `step(value, ticks, range)` keeps a number within a
range. Like a key's release, `press`, `hold` and `end` are handed what the dial
read when it went down. A page change or a swipe ends a held dial too.
`show` draws the dial's own 200 × 100 slice of the strip, and `tap` is a tap on it. A strip layer is
`stripLayer({ read, show, tap })`. While `show` returns a tree, it covers
the strip and takes every tap on it.

A key that needs its own state is a factory that makes it, so each call is
a key with its own. A key that shares state is handed it. Say which the
design means before writing it (`the-model`, "Coupling is where state is
made").

## 4. A container, if keys appear over part of a page (the designer)

`container({ area, shows, content })` in `src/keys/`: an area of rows and
columns, the item it shows for (or `undefined` while closed), and the keys
for an item. It is keyed by the item, and state made in `content` is its own.
A showing lasts from the container opening for an item until it closes or
shows another. Inside one showing, replacing or removing a key with `end`
cancels its press. Create such a key in `content`, outside the function of the
view it returns, and use `read` for changes to what it displays. A key without
`end` can finish its press across a redraw of the same showing.

## 5. The deck (the designer)

`src/deck.ts`, the default export:

- `page(name, placements)` is a page.
- `at(row, column, key)`, `across(row, column, keys)` and `columns(row,
column, keyColumns)` place controls, by row and column from 0.
- `showPage(name)` is the effect that shows a page.
- `defineDeck({ device, pages, start, dials: { 1: …, 6: … }, strip, style })`
  is the deck. `style` is optional: leave it out until the deck has a reason
  for one, and delete the starter counter when the first real key is placed
  (`arc`, "The starter and the style").
- The deck refuses at start a placement that overlaps another (except a
  container over keys), a page name no page has, and the two refusals of
  `the-model`.

Choose the device from the user's model. The 15-key Stream Deck uses
`STREAM_DECK`, has 5 columns by 3 rows (columns 0–4, rows 0–2), and has
no dials or strip. It has not yet been checked on hardware. Add `showPage`
keys for navigation: it has no touch-strip swipe. For example:

From [`test/model-15.test.ts`](../../examples/test/model-15.test.ts):

```ts
const go = (name: string) => key({ show: () => Words({ text: name }), tap: showPage(name) });
const deck = defineDeck({ device: STREAM_DECK, pages: [
  page("home", [at(2, 4, go("tasks"))]),
  page("tasks", [at(2, 4, go("home"))]),
] });
```

The + XL example below uses `STREAM_DECK_PLUS_XL`, a 9 × 4 grid, dials and a strip.

From [`src/deck.ts`](../../examples/src/deck.ts):

```ts
/**
 * The deck: Work and Tasks, dial 6 and the strip. Work has the three rings
 * and the focus and Night keys on row 0, and the cascade over row 1 while a
 * ring has it open; Tasks has the grid, one armed state per column.
 */
import { STREAM_DECK_PLUS_XL, across, at, defineDeck, page } from "@liquideck/core";
import { cascadeRow } from "./keys/cascade.js";
import { focusDial, focusKey } from "./keys/focus.js";
import { perColumn } from "./keys/grid.js";
import { nightKey } from "./keys/night.js";
import { goTo } from "./keys/pages.js";
import { ring } from "./keys/rings.js";
import { toast } from "./keys/toast.js";
import { focus } from "./sources/focus.js";
import { style } from "./style.js";

const work = page("work", [
  across(0, 0, [ring("pastDue"), ring("dueToday"), ring("dueSoon"), focusKey, nightKey]),
  at(1, 0, cascadeRow),
  at(3, 8, goTo("tasks")),
]);

const tasks = page("tasks", [perColumn, at(3, 8, goTo("work"))]);

export default defineDeck({
  device: STREAM_DECK_PLUS_XL,
  pages: [work, tasks],
  dueSources: [focus],
  dials: { 6: focusDial },
  strip: toast,
  style,
});
```

## 6. Tests on the test deck (both roles, their own places)

`test/<design>.test.tsx` starts the whole deck headless with `startDeck(deck,
{ at, data })`: at a fixed local time, with the data each source serves as
`serving(source, data)`. `serving` types the data by the source's shape, so a wrong field is a
compile error.

- **The default world is a fixture, made once.** `test/world.ts` is
  Vitest's `test.extend`: it starts the deck in the world most tests share
  (a weekday morning, with each source answering the lists the design
  names) and hands it to a test as `live`. A test takes `{ live }` and
  begins at its first press or reading: no start line of its own. A test
  that needs a different world (another clock, no data yet, a secret
  missing) imports `startDeck` and starts the deck itself, so the
  difference is in that test's own line. Vitest starts the fixture only for
  a test that asks for `live`. The fixture takes no parameters: one that
  changes some of the data has to decide what happens to the rest, and
  that rule would live in a helper the reader must open. It belongs to the
  project, not to `@liquideck/testing`, which stays free of any runner.
  Both the starter and the examples have one:

From [`test/world.ts`](../../examples/test/world.ts):

```ts
/**
 * The world every test starts in unless it says otherwise: a weekday
 * morning, OmniFocus answering the test lists and no focus timer running.
 * A test takes `{ live }` from `test` and gets the deck already started in
 * it; a test that needs another clock or another serving imports
 * `startDeck` and starts the deck itself, so its own line carries the
 * difference.
 *
 * The fixture is Vitest's `test.extend`, in the project: `@liquideck/testing`
 * stays free of any runner.
 */
import { serving, startDeck, type TestDeck } from "@liquideck/testing";
import { test as base } from "vitest";
import deck from "../src/deck.js";
import { focus } from "../src/sources/focus.js";
import { omnifocus } from "../src/sources/omnifocus.js";
import { LISTS } from "./data.js";

/** The moment the default world starts at. */
export const MORNING = "2026-11-02T10:40";

/** `test`, with the started deck as `live`. */
export const test = base.extend<{ live: TestDeck }>({
  // Vitest reads the fixtures a function wants from its first argument's pattern, so it must be a pattern, even an empty one.
  // eslint-disable-next-line no-empty-pattern
  live: async ({}, use) => {
    await use(await startDeck(deck, { at: MORNING, data: [serving(omnifocus, LISTS), serving(focus, { endsAt: undefined, pausedLeftMs: undefined, ended: undefined })] }));
  },
});
```

- **Reading a control.** `live.key(row, column)`, `live.dial(n)` and
  `live.strip` read what a control shows now. `shows` is its tree after the
  style. Animations are declared there, not evaluated. `texts` is the text
  in it, in order.
- **What a control looks like.** A picture drawn from the parts is compared
  whole: `expect(live.key(0, 0).shows).toEqual(<Ring … />)`, the part's own
  tree written from the design. A picture of the deck's own is compared
  through its projection, `projectTree(shows)` from `@liquideck/core`,
  which reduces the tree to what it means without its coordinates:
  - `texts`: the words, in drawing order;
  - `color`: the main colour, its first paint that is not black;
  - `glow`: the halo's opacity, 0 without one;
  - `textOpacity`: how dimmed it is, the opacity its first words are drawn
    at, from 0 to 1, and `undefined` when it has none;
  - `moves`: how its first animation is timed, `undefined` when still.

  Use `toEqual` when the design says every field, and `toMatchObject` with
  the fields it names. Never search a tree for a look: not
  `JSON.stringify(shows)`, and not `keySvg(shows)` searched for an
  attribute. A string search couples the test to how the picture is drawn,
  passes on a paint the picture no longer shows, and cannot say which part
  is dimmed.

  For scrolling pictures, follow the
  [scrolling-picture test guidance](../draw-a-key/SKILL.md#testing-a-scrolling-picture)
  to check the complete text and that `moves` is present; the part computes
  the period.

- **Presses and data.** Press with `tap()`, `hold()`, `turn(ticks)`,
  `press()` and `touch()`. `live.serve(source, data)` sets what a polled
  source's fetches answer, and `live.fail(source, message)` makes them fail
  until the next `serve`. The deck sees either at its next fetch, as it
  would from the real source: one still open is answered at once (before
  the source first answers), and otherwise the deck fetches again one
  cadence later. `live.advanceToNextFetch(source)` moves the clock to that
  fetch, whatever the source's cadence, so a test never types or imports a
  cadence. `live.replug()` is the device being replugged: every control is
  drawn again and every source fetched at once, so use it to test what a
  replug keeps, never to reach a fetch. `live.emit(feed, event)` delivers an
  event to a feed, and `live.disconnect(feed)` drops its connection: the feed
  is stale until the deck connects again a second later (`live.advance(1_000)`).
- **Reading a source.** `await live.read(source)` is the reading a key
  gets from `view.data(source)`: `value` with open expected changes laid
  over it, `stale`, `expected` and `missingSecret`. The source need not be
  on any key, so a test of a source and its actions needs no key to find its
  data. An unserved polled source reads `value: undefined`, not stale; a
  feed reads `value: []` once connected, then its stamped events.
- **Performing an action.** `await live.perform(effects)` does what a press
  would give, with no control to press: one effect, a list (which starts each and does not wait for the one before), or
  `undefined`. The action is recorded in `fired` and its expected change is
  laid over the data, so a test of an action does not press a key that
  happens to carry it. It rejects for the reasons the mounted deck's
  `perform` documents, before performing any effect when the first check fails.
- **The clock.** `live.advance(ms)` moves it, and
  `live.advanceToNextFetch(source)` moves it to that source's next fetch.
  What falls due happens on the way: expiries and `after`s on the beat,
  fetches and reconnections at their exact moments.
- **A kept source.** Start the deck as if data had been kept before it started
  with `serving(source, data)`, as after a plugin restart, and read what the
  keys show. `live.read(source)` sees what is kept. `live.fail(source, message)`
  makes a save fail: the deck holds the value, marked stale, because a restart
  would lose it. `live.replug()` leaves kept data as the deck holds it. The
  test deck keeps the data in memory, so it shows a replug and a restart as the
  deck sees them (the data read as the deck starts) but cannot restart the
  plugin, push a build or reinstall; the TSDoc on `KeptSource` says what
  survives those.
- **Actions.** Every action is recorded in `live.fired` and none runs, so
  nothing real is touched. A recorded run stays open, with its expected
  change laid over the data. `live.failRun(action, message)` fails the
  oldest open run, and its change drops. The next `serve` of the source
  settles it as worked, and the change comes off at the deck's next fetch.
  `live.workRun(action)` works the oldest open run, which is how a run that
  expects no change works in a test. A run that works has its follow-on
  performed, and the follow-on's actions join `fired` after it.

From [`test/sources.test.ts`](../../examples/test/sources.test.ts):

```ts
  test("completing a task fires the action and hides the task from the lists at once", async ({ live }) => {
    await live.perform(completeTask("a"));
    expect(live.fired).toEqual([{ action: "completeTask", payload: "a" }]);

    const reading = await live.read(omnifocus);
    expect(reading.expected).toBe(true);
    expect(reading.value?.pastDue.map((each) => each.id)).toEqual(["b"]);
  });

  test("puts the task back when OmniFocus refuses", async ({ live }) => {
    await live.perform(completeTask("a"));
    await live.failRun(completeTask, "OmniFocus is not running");

    const reading = await live.read(omnifocus);
    expect(reading.expected).toBe(false);
    expect(reading.value?.pastDue.map((each) => each.id)).toEqual(["a", "b"]);
  });
```

Assert what the design says, written by hand: the picture before the first
data, with data, when the source fails and goes stale, what a press fires,
what an expected change shows at once and what a refusal puts back.
Rendered content and press-emitted actions must both be asserted on the
served deck; they may be in separate tests. This does not replace any of
the lifecycle or behavior cases the design requires. Expected
values come from the design, never from running the code and copying what
came out.

Test the first failure separately: before any value has arrived, pending
means `value` is `undefined` and `stale` is false; after a failed fetch,
`value` is still `undefined` and `stale` is true. The key chooses its picture;
the framework does not add a label. This generic account key chooses “…”
while waiting and “unavailable” after that first failure, then shows the
login when a fresh fetch succeeds. A failure after good data is a separate
case: keep testing the last value and its stale presentation as well.

The account source is declared in
[`src/sources/account.ts`](../../examples/src/sources/account.ts). Its fetch
never runs on the test deck: `fail` and `serve` provide its answers.
`advanceToNextFetch` reaches the recovery fetch, so this example does not depend
on its cadence.
The same test file defines the key and its complete first-failure test:

From [`test/account.test.tsx`](../../examples/test/account.test.tsx):

```tsx
/** A single account key: pending and failed-before-data have different pictures; a missing credential names what to store. */
const deck = defineDeck({
  device: STREAM_DECK_PLUS_XL,
  pages: [page("account", [at(0, 0, key({
    read: (view) => view.data(account),
    show: ({ value, stale, missingSecret }) => <Words text={missingSecret ? `store ${missingSecret.name}` : value === undefined ? (stale ? "unavailable" : "…") : `${value.login}${stale ? " stale" : ""}`} scroll />,
  }))])],
});
```

From [`test/account.test.tsx`](../../examples/test/account.test.tsx):

```tsx
it("distinguishes waiting from a first failure, then recovers when the account answers", async () => {
  const live = await startDeck(deck, { at: "2026-11-04T10:00" });
  expect(live.key(0, 0).shows).toEqual(<Words text="…" scroll />);

  await live.fail(account, "Account is unavailable");
  expect(live.key(0, 0).shows).toEqual(<Words text="unavailable" scroll />);
  expect(live.key(0, 0).texts).toEqual(["unavailable"]);

  await live.serve(account, { login: "sentinel" });
  // Serving alone does not fetch again: the deck sees the account at its next fetch.
  await live.advanceToNextFetch(account);
  expect(live.key(0, 0).shows).toEqual(<Words text="sentinel" scroll />);
});

it("keeps the last login and its stale status readable after a failure", async () => {
  const live = await startDeck(deck, { at: "2026-11-04T10:00", data: [serving(account, { login: "sentinel" })] });
  await live.fail(account, "Account is unavailable");
  await live.advanceToNextFetch(account);
  expect(live.key(0, 0).texts).toEqual(["sentinel stale"]);
  expect(live.key(0, 0).shows).toEqual(<Words text="sentinel stale" scroll />);
});
```

For a source that declares secrets, also start with `missingSecrets: [name]`
and assert that the key names what to store, before any data and with data
served; see [the account test](../../examples/test/account.test.tsx).

From [`test/rings.test.tsx`](../../examples/test/rings.test.tsx):

```tsx
/**
 * The rings, as the design says: each list's count in its colour, lit when
 * there is a count and breathing for past due; "…" before OmniFocus first
 * answers; the last counts marked stale when it stops answering; Forecast
 * on a hold. Every expected tree is written from the design.
 */
import { Ring } from "@liquideck/core";
import { startDeck } from "@liquideck/testing";
import { describe, expect } from "vitest";
import deck from "../src/deck.js";
import { omnifocus } from "../src/sources/omnifocus.js";
import { LISTS } from "./data.js";
import { MORNING, test } from "./world.js";

describe("the rings", () => {
  test("shows each list's count in its colour", async ({ live }) => {
    expect(live.key(0, 0).shows).toEqual(<Ring color="#ff3b30" text="2" label="past due" glow={1} breathe={1200} />);
    expect(live.key(0, 1).shows).toEqual(<Ring color="#ff9500" text="0" label="due today" glow={0} />);
  });

  test("waits with … for the first data, and keeps the last counts, marked stale, when OmniFocus stops answering", async () => {
    const live = await startDeck(deck, { at: MORNING });
    expect(live.key(0, 2).shows).toEqual(<Ring color="#ffcc00" text="…" label="due soon" glow={0} />);

    await live.serve(omnifocus, LISTS);
    await live.fail(omnifocus, "OmniFocus is not running");
    // The deck sees the failure at its next fetch.
    await live.advanceToNextFetch(omnifocus);
    expect(live.key(0, 2).shows).toEqual(<Ring color="#ffcc00" text="1" label={"due soon\nstale"} glow={1} />);
  });

  test("opens Forecast on a hold", async ({ live }) => {
    await live.key(0, 0).hold();
    expect(live.fired).toEqual([{ action: "openUrl", payload: "omnifocus:///forecast" }]);
  });
});
```

From [`test/focus.test.ts`](../../examples/test/focus.test.ts):

```ts
  test("draws dial 6's meter in the timer's colour, dim until the timer runs", async ({ live }) => {
    expect(projectTree(live.dial(6).shows)).toEqual({ texts: ["focus 25:00"], color: "#8e8e93", glow: 0, textOpacity: 0.45, moves: undefined });

    await live.key(0, 3).tap();
    expect(projectTree(live.dial(6).shows)).toMatchObject({ texts: ["focus 25:00"], color: "#5e5ce6", textOpacity: 1 });

    await live.dial(6).press();
    expect(projectTree(live.dial(6).shows)).toMatchObject({ texts: ["paused 25:00"], color: "#5e5ce6", textOpacity: 0.45 });
  });
```

From [`test/focus.test.ts`](../../examples/test/focus.test.ts):

```ts
  test("keeps the end time of a timer that was running before a restart", async () => {
    const endsAt = new Date("2026-11-02T11:00");
    const restarted = await startDeck(deck, { at: MORNING, data: [serving(focus, { endsAt, pausedLeftMs: undefined, ended: undefined })] });

    expect(restarted.key(0, 3).texts).toContain("20:00");
    expect(restarted.dial(6).texts).toEqual(["focus 20:00"]);
  });
```

A save that fails is shown stale:

From [`test/focus.test.ts`](../../examples/test/focus.test.ts):

```ts
  test("shows a start stale when its end time could not be kept, so a restart would lose it", async ({ live }) => {
    await live.fail(focus, "the disk is full");
    await live.key(0, 3).tap();

    // The timer counts down from the value the deck holds, and the reading says it is not safely kept.
    expect(live.key(0, 3).texts).toContain("25:00");
    expect(await live.read(focus)).toMatchObject({ value: { endsAt: new Date("2026-11-02T11:05") }, stale: true });
    expect(live.logged).toContainEqual(expect.stringContaining("focus: could not be kept: the disk is full"));
  });
```

From [`test/cascade.test.ts`](../../examples/test/cascade.test.ts):

```ts
/**
 * The cascade, as the design says: a tap on a ring lays its list over
 * row 1; a tap on a task offers Done, Open and Back; Done hides the task at
 * once, because `completeTask` expects it gone, and a refusal brings it
 * back. Open closes the row after the launch command succeeds. A failed
 * launch command leaves the selected task visible. Twenty seconds with no
 * tap closes the row.
 */
import { openUrl } from "@liquideck/core";
import { describe, expect } from "vitest";
import { completeTask } from "../src/sources/omnifocus.js";
import { test } from "./world.js";


const words = (texts: readonly string[]) => texts.join(" ");

describe("the cascade", () => {
  test("hides a task at once on Done, and shows it again when OmniFocus refuses", async ({ live }) => {
    await live.key(0, 0).tap();
    expect(words(live.key(1, 0).texts)).toContain("Send the invoice");

    await live.key(1, 0).tap();
    await live.key(1, 1).tap();
    expect(live.fired).toEqual([{ action: "completeTask", payload: "a" }]);
    expect(words(live.key(1, 0).texts)).toContain("Call the bank");
    expect(words(live.key(0, 0).texts)).toContain("1");

    await live.failRun(completeTask, "OmniFocus is not running");
    expect(words(live.key(1, 0).texts)).toContain("Send the invoice");
  });

  test("requests the task URL on Open and closes the row after the launch command succeeds", async ({ live }) => {
    await live.key(0, 0).tap();
    await live.key(1, 0).tap();
    await live.key(1, 2).tap();
    expect(live.fired).toEqual([{ action: "openUrl", payload: "omnifocus:///task/a" }]);
    expect(words(live.key(1, 0).texts)).toContain("Send the invoice");

    await live.workRun(openUrl);
    expect(live.key(1, 0).shows).toBeNull();
  });

  test("keeps the task on the row when the launch command fails", async ({ live }) => {
    await live.key(0, 0).tap();
    await live.key(1, 0).tap();
    await live.key(1, 2).tap();
    await live.failRun(openUrl, "no app handles omnifocus:");
    expect(words(live.key(1, 0).texts)).toContain("Send the invoice");
  });

  test("closes 20 s after the last tap in it", async ({ live }) => {
    await live.key(0, 0).tap();
    await live.advance(20_000);
    expect(live.key(1, 0).shows).toBeNull();
  });
});
```

## 7. `pnpm run check` and `pnpm test` in the project

Types and places, then the tests, green, before anything is said to be done.
`pnpm run check` runs the types and the places; `pnpm test` runs the tests, and
the project's `check` does not. The
places are checked by `liquideck-testing places`, from `@liquideck/testing`,
which the project's `check:places` script runs:

```bash
pnpm run check
pnpm test
```

It names each break with the file, the line, the rule and where the thing
belongs, and it holds the project to these rules:

- every module under `src/` is in one of the places;
- a source imports no key, state, roles, style or deck, not even a type;
- each part is made in its place: sources, feeds and actions in
  `src/sources/`, controls in `src/keys/`, UI state in `src/state/` or, beside the
  one control that reads it, in `src/keys/`, and the roles, the style, the
  pages and the deck in their own files;
- only a source or an action imports `child_process`, `http`, `https` or
  `http2`, or calls `fetch`. A process or a request made through another
  package passes the check, and still belongs in a source.

Before you say you are done, also read your imports for what the check
cannot see: a key imports only the sources and actions it reads and fires.

## Throughout

Every line that exists to satisfy the framework rather than to express the
design, and would read the same in any deck, is written as short as the API
allows and listed in the report. Those lines are LiquiDeck's findings. The
user is not told about them; the project is.

## Checking a kept obligation

For an owed end, the start writes its moment and finishes. Follow the model's [registration rule](../the-model/SKILL.md#work-owed-by-kept-data). A restart
with an old record must still select a late ending; guard optional feedback in
pure `perform(now)` using the current beat, not the old time.

On the test deck, actions are recorded and no body runs. The focus start stays
open until the test calls `await live.workRun(startFocus)`, even though its
actual body returns immediately. These checks are executable in
[focus-due.test.ts](../../examples/test/focus-due.test.ts):

- **Designer:** Settle the start with `workRun(startFocus)`, then `advance` to its end.
  Inspect `fired` for `endFocus`, work that run, then expect its selected
  `chime` follow-on. This proves selection and sequencing, not sound playback.
- **Designer:** Leave the start open at the end and expect no ending yet. Work the start at
  that moment; one end appears, with a chime only after the end works.
- **Designer:** Leave the start open beyond its end and expect no ending. Tap the page key:
  it must change page while the ending still waits. Work the start and expect
  exactly one late end. Work that end and advance again: no old chime or
  duplicate ending appears.
- **Designer:** Compare the unconditional ended-marker reaction with the alternative that
  checks its own clock, as explained in [Reaction guards](../the-model/SKILL.md#reaction-guards).
- **Designer:** Serve the still-owed record (`ended` unset, a past `endsAt`) and
  expect one late end, then serve the consumed record (`ended: true`, which this
  example's `endFocus` writes when it dispatches) and expect none. With the
  post-success acknowledgement below, `ended: true` is instead the acknowledged
  record. These check registration at restart.

A due body that writes another kept source follows the model's [cross-source rule](../the-model/SKILL.md#choosing-when-to-mark-completion).
For the consumption choice and its limits, read
[Choosing when to mark completion](../the-model/SKILL.md#choosing-when-to-mark-completion).
These checks belong to the curator:

- **Curator:** In [focus-late.test.ts](../../examples/test/focus-late.test.ts),
  serve a past `endsAt` and work the selected late end; expect no old chime.
  This checks the source’s `perform(now)` choice.
- **Curator:** Test `endFocusAfterUndo` with stand-in undo and write functions in [focus-undo.test.ts](../../examples/test/focus-undo.test.ts); `workRun` cannot execute it.

The test deck cannot control kept-load delivery or denial, retire a build or
stop it. Those lifecycle and storage checks belong to the framework's mounted
deck and plugin tests; do not invent test-deck methods for them.
