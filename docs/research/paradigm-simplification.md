# The simplification pass on model A

> This records a design pass that has already been acted on. The shipped code in
> `packages/` is now the authority. The files it names under `scratch/alternatives/`
> were working files and aren't in the repo. `paradigm-alternatives.md` is now
> `paradigm/alternatives.md`, and `builder-closing-report.md` is in `paradigm/` too; line
> numbers cited here are from the working copies.

This pass applies the decisions under "Decided" in
`docs/research/paradigm-assessment.md` to model A from the alternatives study.
It also answers the questions those decisions leave open, and gets A ready for
a validation run.

The code is in `scratch/alternatives/stores-v2/`:
- **API:** `api/liquideck.d.ts` (the model), `api/tree.d.ts` (frames),
  `api/jsx-runtime.d.ts` (the JSX factory and namespace), `api/shape.d.ts`
  (data shapes), `api/testing.d.ts` (the test deck).
- **Layer 1:** `shared/` (sources, actions, domain, test data).
- **JSX arm:** `deck/src/` and `deck/test/`.
- **Object arm:** `deck-objects/src/`, and `deck-objects/test/same-as-jsx.test.ts`,
  which checks the two arms draw the same trees.

Everything type-checks against the strict `tsconfig.base.json`:
`pnpm exec tsc --noEmit -p scratch/alternatives/stores-v2/tsconfig.json` exits
0, with 44 files under `stores-v2/`. No package was added. The JSX namespace is
declared in `api/jsx-runtime.d.ts`, and `jsxImportSource: "liquideck"` is
mapped to it by `paths`.

**The tests type-check but do not run, because there is no framework to run
them against.** Every expected value in them was written by hand from the ask
or the brief, not read from a run.

## 1. Results in brief

- **Intent share on the study's seven parts.**

  | | v1 | v2 JSX | v2 objects |
  |---|---|---|---|
  | Deck code | 83.0% | **90.6%** | **90.5%** |
  | With layer 1 | 82.7% | **89.5%** | **89.5%** |

- **The two forms score the same.** The extra lines JSX costs (`return (`, a
  lone `<Ring`, `/>`) are lines the counting rules set aside anyway.
- **The object form needed one cast that JSX did not**: a conditional SVG
  child (`deck-objects/src/keys/gauge.ts:47`). Otherwise the two arms differ
  only in syntax.
- **There are 22 concepts, against v1's 16.** The extra six are the new cases
  (event source, strip layer, container), plus expected changes, owners and
  animation.
- **Changing what is coupled costs two or three lines.** The four-columns case
  moves between per key, per column and deck-wide by changing only where
  `armedState()` is called (`deck/src/grid/per-*.ts`, `deck-wide.ts`).

## 2. The decisions, and how the API applies them

### 1. Data, UI state and the clock

- **Data:**
  - `view.data(source)` returns a `Reading` with `value`, `stale` and `pending`
    (`api/liquideck.d.ts`, "reading").
  - Sources are `defineSource` for polled data and `defineEventSource` for
    pushed data.
- **UI state:**
  - `state({ initial, on, expires?, clearedBy? })` makes it, and
    `view.get(state)` reads it.
  - The word "store" appears nowhere in the API.
  - A handler is pure: `(state, { now, payload }) => state`. It has no `do(...)`
    and cannot fire an action, so UI state cannot owe the world anything.
    Effects come only from presses. In v1, `StoreContext.do` let a handler
    fire actions (`stores/api.d.ts`, `StoreContext`).
- **The clock:**
  - `view.now`, on the beat.
- **The newcomer paragraph** is in section 4.

### 2. Owners and lifetimes

- **The owner is where `state(...)` is called:**
  - at module scope, the deck;
  - in a factory, whatever the factory's result is part of (each call makes
    its own);
  - in a container's `content`, the container. `content` runs each time the
    container shows, so its state is fresh each time, and dropped when it
    closes.
- **`state(...)` makes a definition.** The value lives in the running deck,
  once per owner, so the same module run by two test decks gives each deck its
  own value.
- **A container has an identity**: the object placed with `at(...)`. Its state
  survives redraws.
- **A container is keyed by its item.** When `shows` returns a different string
  or number, the container closes and shows again, fresh.
- **The four lifetimes:**
  - until changed: any message;
  - expires: `expires(state)` returns a moment, after which the value goes back
    to `initial`;
  - cleared by data: `clearedBy: source`;
  - the owner closes: a container collapsing.
- **The cascade is a container**, `cascadeRow` (`deck/src/keys/omnifocus.tsx`):
  - It is keyed by the open list and owns the chosen task.
  - The state that outlives the row moves to the deck: the open list and when
    it was last touched (`deck/src/state/cascade.ts`).
  - v1's `finished` list is gone. It is now what `completeTask` and
    `deferToTomorrow` expect.

### 3. Coupling by where state is created

- **The documented way to give a key state** is a higher-order factory that
  calls `state(...)` itself. Examples are `gaugeDial()`
  (`deck/src/keys/gauge.tsx`) and `ownArmedKey` (`deck/src/grid/per-key.ts`).
- **Sharing** is making one state and passing it to two factories:
  `per-column.ts` and `deck-wide.ts`.
- **The two refusals** are specified in `api/liquideck.d.ts` (`state` and
  `KeySpec`) and asserted with exact messages in `deck/test/refusals.test.tsx`:
  - "state(...) was made while drawing the key at p 0,0, so it would be new
    every frame. Make it in the key's factory, a container's content, or at
    module scope."
  - "The key at p 0,0 is also at p 0,1, and its presses change UI state, which
    the two would share. Call its factory once for each place, or make the
    state outside and pass it to each."
- **What counts as drawing:** `read`, `show`, `strip`, `draw`, a press, and a
  container's `shows`.
- **When the second refusal fires:** at start if the key's presses are values;
  otherwise at the first press that sends a message.
- **A key placed twice that only fires actions is fine.** `clockKey`,
  `allClaude` and `toWork` each sit on two pages.

### 4. Pending writes are not UI state

- **How an action declares its expected change:**
  `action(run, { expect: (payload) => source.patch(data => ...) })`.
- **How long it shows:** the framework lays the change over the source's data
  from the press until the first report fetched after the action finished. If
  the action fails, the change is dropped and the key reverts. `Reading.pending`
  says an overlay is on.
- **"After it finished" is deliberate.** A report already in flight when the
  write lands would otherwise drop the overlay early. Govee is a cloud API
  polled every 60 s (`shared/sources/govee.ts`).
- **What goes:**
  - `optimistic(...)` and `light-writes`. The Govee setters expect their change
    (`expectLight`), and `lightWrites` has no successor.
  - The Govee dial's remembered `value` goes too: turning steps from the
    expected brightness.
  - The cascade's `finished` list: `completeTask` expects the task gone from
    every list, and `deferToTomorrow` from past due and due today
    (`shared/sources/omnifocus.ts`).
- **Tests:**
  - `deck/test/lights.test.tsx` checks the toggle shows at once, reverts on
    `failRun`, and holds once Govee reports.
  - `deck/test/cascade.test.tsx` checks a refused completion reappears.

### 5. The rule

"Anything that changes the world and must later be undone lives in the world
as data; UI state never owes the world anything."

- **Focus timer: data** (`shared/sources/focus.ts`).
  - `startFocus` writes the end time to the timer's record, sets Do Not Disturb
    until that time, waits with `after(...)`, then chains the flash and the
    chime.
  - `pauseFocus` and `resetFocus` write the record and turn DND off.
  - All three are one `exclusive` group, so a pause aborts the start's wait and
    there is no chime from a paused timer.
  - The `focus` source reads the record back. The status and time left are
    derived from it (`focusStatus`, `leftMs`).
  - The only UI state is the length before starting (`deck/src/state/focus-length.ts`).
  - The key and dial 6 read the same data, so they cannot disagree. The builder
    reported that its two copies could (`builder-closing-report.md:74`).
  - Unverified: that a Shortcut can set Focus until a time.
- **Keep awake: data.**
  - The action starts `caffeinate` detached from the plugin, with `-t` for a
    timed keep-awake. The key reads the assertion back from `pmset -g
    assertions`.
  - Nothing is owed: a timed one ends by itself, and an indefinite one is
    visible in the world and can be turned off from the key.
  - The builder's version tied `caffeinate` to the deck process
    (`builder-closing-report.md:70`). That makes the world depend on the
    plugin, which is the coupling the rule forbids.
- **Lights-off timer: the end time is data; the firing is an action.**
  - I know of no Govee timer in its cloud API (unverified). So the action
    writes the end time to a deck file that a source reads back, then waits
    with `after` in an exclusive group. A second press replaces the first; a
    cancel aborts it.
  - If the plugin restarts mid-timer, the lights stay on, and the key shows the
    end time as passed. That is the honest state.
  - No UI state is involved.
- **Meeting mode started by hand: data.**
  - Starting it sets a "Meeting" Focus until an end time. The meeting row is a
    container that shows while the source reports that Focus.
  - Each of its effects (mic, DND, lights) is read back from its own source.
  - So it ends by itself, and a replug finds it still on.
  - The builder's mic key kept "its own idea of muted"
    (`builder-closing-report.md:63`). That is what this removes.
- **Night mode: UI state** (`deck/src/state/night.ts`).
  - Losing it on unplug is acceptable, and it changes nothing in the world.
  - It expires at 08:00.
  - As data, it would be a Focus mode that the toggle sets through a Shortcut
    and a source reads back. It would then survive a replug and follow the
    Mac's own schedule. The change is local: replace `state(...)` with a source
    and an action, and the style reads `view.data(...)` in place of
    `view.get(night)`.

### 6. One clock, quantized

- **The beat** is `BEAT_MS = 125`, set once in `api/liquideck.d.ts`.
  - These snap to it: `view.now`, a message's `now`, expiries, `after(ms)`, an
    event's `at`, and `Animate`'s `start`.
  - Input already arrives on a 50 ms grid (`findings/03-dials-and-touch-strip.md:30`),
    so a 125 ms beat adds at most one beat to what a press shows.
- **The frame tick** is `FRAME_MS = 66.67`, 15 fps: what all 36 keys sustain
  without the app queuing (`findings/01-animation-stress.md:16`).
  - Only controls whose tree holds a moving `animate` node are drawn on the
    tick.
  - An image is sent only when a tree changed. Cost is per image
    (`findings/01-animation-stress.md:17`), so a still key costs nothing.
- **Exact timing is the explicit opt-out**:
  - `exact(moment)` for an expiry or an animation's start;
  - `after(ms, { exact: true })` in an action.
- **`after(ms)` is for actions only**, on `RunContext`, and rejects when the
  run is aborted. UI state handlers have no `after`: the same idea there is an
  expiry.
- **A scheduled message is not provided.** No worked case needed one once
  reverts are derived. I left it out rather than teach two forms.
- **Reverts after idle are derived, and that is the one form taught.**
  - The cascade's 20 s, the Govee dial's 10 s, the gauge's 20 s and the grid's
    3 s confirm are all written `now - touchedAt < limit` in a helper that the
    view and the handlers share (`openList`, `modeNow`, `shownIndex`, the
    `isArmed` test in `ops.tsx`).
  - The cost is a `touch` message where presses must keep a derived idle fresh:
    `cascade.touch()` and `goveeDial.touched()`. I counted these as plumbing.

### 7. Animations are SVG, drawn at the root

- **A control's look is a pure function.** `show(it)`, `strip(it)` and
  `draw(it)` are pure functions of what `read` returned, which is the props,
  data, UI state and clock the control asked for.
- **An animation is a node**, `animate` (`api/tree.d.ts`, `AnimateNode`).
  - **What moves:** `rotate`, `translate`, `scale` or `opacity`, each between
    two ends. Clip is a static `clipPath` on any element.
  - **When:** `start`, a `duration` or `period`, and `easing`.
  - **Nesting:** nesting in the tree.
  - **Phase:** taken from the clock, not from the key's own start. Today's
    effects count from the key's own start
    (`packages/core/src/effect.ts:42`). Two keys breathing at one period
    breathe together.
  - **Built on it:** `Breathe` and `Ring`'s `breathe` prop.
- **There is no canvas escape hatch.**
- **How `now` reaches a component: as a prop, through `read`.**
  - A key's `read` returns what its `show` needs, `now` included when it needs
    it (`clockKey`: `read: (view) => view.now`). `show` is then a function of
    that value alone.
  - **Why not a root-provided `useNow`:**
    - `read` already exists to take data and UI state, and the clock is one
      more thing read.
    - The runtime already tracks what `read` touched, so "views that read the
      clock" are exactly the controls whose `read` read `view.now`, with no
      second mechanism.
    - A hook would make `show` impure in the one way that matters for redraws.
    - Animation needs no `now` in the component at all, because the root
      evaluates `animate` nodes.
  - **The cost** is threading `now` through `read`'s return in a few keys
    (`readSessions`, `toast`). I counted it as ½ where the threading is only
    for the clock.
- **Redrawing:**
  - A control whose `read` read `now` is drawn again each beat.
  - A tree with a moving `animate` node is drawn on the frame tick.
  - Either is sent only if it changed.

### 8. JSX, decided

- **The element set** (`api/tree.d.ts`, `Intrinsics`): `g`, `rect`, `circle`,
  `ellipse`, `line`, `path`, `polygon`, `text`, `tspan`, `defs`,
  `linearGradient`, `radialGradient`, `stop` and `clipPath`. They share
  presentation attributes: paint, stroke, opacity, a static transform and a
  clip.
- **Framework parts** are functions from props to nodes: `Ring`, `Icon`,
  `Words` (fitted, wrapped text), `Lines` (a strip slice), `Animate` and
  `Breathe`.
- **No React, no dependency.** `jsx(tag, props)` builds
  `{ type: tag, ...props, children }` and calls a function tag with its props.
  `<Ring ... />` is exactly `Ring({...})`.
- **The object arm** calls the parts as functions and writes SVG as node
  literals (`deck-objects/src/keys/toast.ts`).
- **The one real difference:** JSX drops a `false` child for you. In object
  form, a conditional child needs a spread and an `as const` cast
  (`deck-objects/src/keys/gauge.ts:47`).
- **How the deck style applies to a tree** (`deck/src/style.ts`):
  - It applies to the finished tree, after `show`, never to props.
  - `defineStyle(roles, { look, key, strip })` computes `look` once a frame from
    the view, and `key(tree, roleName, look)` returns the tree to draw, or
    `null` for blank.
  - The tree helpers are `recolor`, `recolorWhite` and `dim`.
  - The style is a table by look and role, which also fixes v1's `dayLook(...)`
    computed twice.
- **Why the finished tree:** the style cannot reach into a key's props without
  coupling to every key's prop names. A tree transform needs only the paint
  conventions the parts already follow.

### 9. Lookup tables

- **Every look that varies by a status is a table:**
  - Claude `STATES`, OmniFocus `RINGS`, the light `LOOKS`, Govee `MODES`, focus
    `STATUS`, grid `COLUMNS` and `OPS`, toast `LEVELS`, and the style's
    `LOOKS`.
- **`focusKey.show` is the project owner's example**, a table, one ring and a ternary for
  the glow:

  ```ts
  show: ({ status, left }) => {
    const { color, label, lit, breathe } = STATUS[status];
    return <Ring color={color} text={status === "done" ? "done" : mmss(left)} label={label} glow={lit ? 1 : 0} breathe={breathe} />;
  },
  ```

  v1's had four branches (`stores/deck/src/keys/focus.ts`).
- **The guidance line for deck-kit's designer:**

  > When a key's look depends on a status, write a table from each status to its look (colour, label, glow, motion) and draw one shape from the row; keep conditionals for values that are not a status, such as a zero count or a stale mark.

### The API roughness, folded in

- **`wake`/`woke`** are gone. Time is an expiry (`expires`) or derived in the
  view.
- **The `_none` payload slot** is gone from UI state. A handler takes
  `{ now, payload }`, so reaching `now` needs no placeholder:
  `toggle: (night, { now }) => ...`.
  - One placeholder is left in layer 1: an action with no payload that needs
    its context writes `(_: void, { secrets, after })` (`flashDeskGreen`).
    See open question 13.
- **Positional rows, `null` and `[]`** are gone:
  - `at(row, column, x)`, `across(row, column, keys)` and
    `columns(row, column, cols)` place things;
  - dials are `{ 1: ..., 3: ..., 6: ... }`;
  - overlaps are refused except a container over keys.
- **`(view) => taskRow(view) ?? launchers`** is now a named container placed
  over the launchers.
- **`dayLook(...)` computed twice:** `look` is computed once a frame.
- **Roles as strings:** `defineRoles(...)` gives typed values; a misspelt role
  fails to compile (checked). The style is given role names typed from the
  same list.

### The plumbing absorbers, folded in

- **An enum kind:** `oneOf(...)` in `api/shape.d.ts`. The Claude state is
  `oneOf(...CLAUDE_STATES)`, so v1's `as ClaudeState` casts are gone, and
  NEEDS_ME and STATES need no cast.
- **`key({ read, show, tap })`:** what a key reads is said once, and `show` and
  the presses take it. The lights key's re-derived lookups are one `read`.
- **`defineActions({...})`:** actions are named by their keys.
- **Secrets once per group:** `defineActions({ secrets: ["goveeApiKey"] }, {...})`.
  v1 repeated them on each Govee action.

## 3. Open questions, answered

1. **How does `now` reach a component?**
   - As a prop, through `read` (decision 7 above).
   - `useNow` would be the only hook, and it buys nothing that `read` doesn't.
2. **Derived or expiry for a revert after idle?**
   - Derived, taught as the one form.
   - `expires` stays for moments that really end a value: Night at 08:00.
3. **How long are the beat and the tick?**
   - 125 ms and 15 fps, from findings 01 and 03 as cited.
   - Over budget (about 540 images/s for 36 keys at 15 fps), the root draws
     moving trees on the beat in place of the tick. The deck then falls to
     8 fps rather than queuing, since the app never drops a queued frame
     (`findings/01-animation-stress.md:15`).
4. **How does the style apply to a tree?**
   - To the finished tree, with the look computed once a frame.
5. **What do failure and staleness mean for an event source?**
   (`api/liquideck.d.ts`, `EventSource`)
   - Its data is the last `keep` events, each stamped with `at` and `seq`.
   - Before the first connection the data is `undefined`; connected with no
     events it is `[]`.
   - **Stale** means not connected now, so events may be missed. The events
     already received stay.
   - **Failure:** `connect` rejects or resolves. The runtime connects again
     after 1 s, doubling to 60 s.
   - **After a replug** the events are gone, since an event source has no past
     to fetch.
   - For the toast, staleness changes nothing on screen. A toast you never
     received cannot show.
6. **How does strip touch route?**
   - While the strip layer draws, a tap anywhere on the strip is the layer's.
   - Otherwise it is the tapped dial's `touch`.
   - The layer draws over the dials, which show through where it draws nothing.
     So a sliding toast reveals the dials beneath, slice by slice.
   - The runtime cuts the 1200 × 100 tree into six 200 × 100 images. No item
     may cross a slice boundary on the device
     (`findings/03-dials-and-touch-strip.md:16`).
   - Swipes produce no event (`:28`), so the layer cannot be swiped away.
7. **What is a container's content?**
   - Keys in reading order, or a function of the view that returns them.
   - Keys may be made while drawing; state may not.
   - The cascade's list of tasks is drawn this way.
8. **What does `expect` overlay, and until when?**
   - From the press until the first report fetched after the action finished.
   - Several overlays on one source apply in order.
   - A failure drops only that run's change.
9. **Is `clearedBy` still needed?**
   - Keep it, because it is a decided lifetime. But note that no worked case
     uses it now: pending writes, its main use, became `expect`.
   - If the validation run finds no use, drop it.
10. **Does a source keep its name?**
    - Yes. Names appear in logs, the simulator and the packed profile.
    - State names are optional (the file and line are used), so deck code
      writes none.
11. **Why is it `action(run, { expect })` and not `{ run, expect }`?**
    - TypeScript does not infer `expect`'s payload from `run` inside a mapped
      object when `run`'s context parameter is unannotated. It comes out
      `unknown` or `any`.
    - Each `action(...)` call is generic on its own, so the payload, `expect`
      and the group's secrets all type correctly. I checked this with probes
      that put a wrong type in each place.
12. **Gauge: "or when another key is tapped"?** I left this open, with options:
    1. **A deck-wide last press**, `view.lastPress: { at, control }`. The gauge
       shows its default when another control was pressed since its last turn.
       It is one field on `View`, and it would also let the cascade drop its
       `touch` messages, since "20 s with no tap" becomes
       `now - lastPress.at`.
    2. **A deck event that clears**: `clearedBy: anyPress`. It is cheap, but it
       adds an event concept the model has avoided.
    3. **Not supported**: the gauge reverts only on time.

    My lean is option 1, because it removes plumbing elsewhere. The risk is
    that every view reading `lastPress` is redrawn on every press.
13. **What about the `_: void` placeholder for actions?**
    - It remains for an action with no payload that needs its context. It is
      one line in layer 1.
    - The alternative, a context-first `run`, would make every payload action
      worse.

## 4. The newcomer paragraph and the concepts

**The newcomer paragraph.**

> A deck is pages of keys, six dials and a strip. A key reads what it needs (data from sources, the deck's UI state, and the clock) and draws a picture from it; a press returns things to do: actions, which change the world, and messages, which change UI state. Data is what the world says; it can be stale, and when an action changes it the deck shows the change it expects until the world reports. UI state is anything else the deck must remember, and is owned by whatever made it: the deck, a key's factory, or a container that appears over part of a page. A picture is SVG, written as JSX, and motion is declared in it and timed by the deck's one clock. The deck's style restyles every finished picture by the key's role.

**The 22 concepts:**
1. deck (`defineDeck`)
2. page and placement (`page`, `at`, `across`, `columns`)
3. `showPage`
4. key (`read`, `show`, presses)
5. dial (`strip`, `turn`, `press`, `hold`, `touch`)
6. strip layer
7. container (`area`, `shows`, `content`, keyed by item)
8. view (`now`, `page`, `data`, `get`)
9. source
10. event source
11. reading (`value`, `stale`, `pending`)
12. action and `Do` (`action`, `defineActions`, groups: secrets, exclusive)
13. expected change (`expect`, `source.patch`)
14. UI state (`state`, messages, `Message`)
15. owner (where `state` is called)
16. lifetime (`expires`, `clearedBy`, owner closes)
17. the clock (beat, `exact`, `after`)
18. tree (the SVG subset; JSX or objects)
19. parts (`Ring`, `Icon`, `Words`, `Lines`)
20. animation (`Animate`, `Breathe`)
21. style and roles (`defineRoles`, `defineStyle`)
22. test deck (`startDeck`, `serving`, `key`, `dial`, `strip`, `fired`,
    `advance`, `emit`, `failRun`)

**Against v1's 16:**
- Three concepts are for things v1 could not do: the event source, the strip
  layer and the container.
- Three replace v1 concepts with more exact ones:
  - expected change, owner and lifetime replace store time and store listeners;
  - the tree, parts and animation replace frames and looks.
- One splits from style: roles.
- v1's `idle`, `wake`/`woke`, `whenData`, `whenFailed` and `defineStore` are
  gone.

## 5. Intent share

Counted under the study's rules (`paradigm-alternatives.md:405-420`), with
`measure/scrutinized.py` and then by hand. The per-file ledger, with the
reason for each half, is `scratch/alternatives/measure/v2-ledger.py`.

**The hand rules, extended to JSX:**
- A lone opening tag (`<Ring`), `/>`, `) : (`, a closing tag, a lone `<g>` and
  `return Ring({` are set aside, as openings and closings are.
- An element with attributes on its line is counted.

**The parts** are the study's seven:
- pages, the Claude row, the rings and cascade, launchers, Night and the looks,
  the Govee row with dial 3, and the focus key with dial 6;
- the new Tasks key, Tasks page and strip are left out of `deck.ts` and
  `pages.tsx`.

**Deck code:**

| | Script kept | Counted | Plumbing | Intent share |
|---|---|---|---|---|
| v1 (`stores/deck/src`) | 287 | 247 | 42 | **83.0%** |
| v2, JSX | 263 | 223 | 21 | **90.6%** |
| v2, objects | 253 | 222 | 21 | **90.5%** |

**With layer 1.** Layer 1 is `shared/sources/{claude,mac,govee,omnifocus,focus}.ts`
and `shared/domain.ts`, counted as the study counted v1's (script total):

| | Counted | Plumbing | Intent share |
|---|---|---|---|
| v1 | 376 | 65 | **82.7%** |
| v2, JSX | 395 | 41½ | **89.5%** |
| v2, objects | 394 | 41½ | **89.5%** |

The with-layer-1 figure is the fair one. The focus timer moved out of the deck
(v1's `state/focus-timer.ts`, 17 lines) into layer 1 (`sources/focus.ts`, 32
lines), because it is now data.

**Where v2's plumbing is:**
- **Lights, 5:** the `labelOf` and `lightIn` lookups, annotations, and two
  narrowing guards where `status !== "on"` already implies a light.
- **Style, 4:** two type aliases and the restyle annotations.
- **OmniFocus keys, 2½:** the `RingList` alias, the `touching` helper and a
  cast.
- **State files, 6:** casts on `initial` and `Message<...>` annotations.
- **Govee layer 1, 9:** the Light alias, the `Setting` interface, the
  destructuring lines.
- **Focus layer 1, 6½.**

**What went, against v1's 42:**
- `light-writes` (6);
- the Y1 casts;
- action `name:` fields (14 in layer 1);
- repeated secrets (4);
- the `Launcher` interface (4½).

**Physical size.** The parts take 422 non-comment lines in the JSX arm, 410 in
the object arm, and 435 in v1.

**The new cases (JSX form), for context:** the grid in three ways, the gauge
and the toast. 81 lines counted, 9 plumbing, **88.9%**:
- the grid is 34/3½;
- the gauge is 27/4½, most of it the `Gauge` interface typing its table;
- the toast is 20/1.

**Bias.** As in the study, one author wrote and counted both arms
(`paradigm-alternatives.md:919`). Equal shares for the two forms say the
counting rules don't see syntax. They don't say that a fresh agent writes both
equally well; the validation run measures that.

## 6. Four columns of three, three ways

The key is written once (`deck/src/grid/ops.tsx`):
- `opKey(list, op, armed)`: its colour and label from `COLUMNS[list]`, its
  word and action from `OPS[op]`;
- Done and Tomorrow take a second tap within 3 s.

`columns(row, column, cols)` is the new layout form. Only where
`armedState()` is called differs:

| Way | Where the state is made | Lines that differ | Behaviour (`deck/test/grid.test.tsx`) |
|---|---|---|---|
| Per key | in `ownArmedKey`, once per key (`per-key.ts`) | 2 | any number armed at once |
| Per column | in `column(list)`, once per column (`per-column.ts`) | 3 | arming one disarms the others in its column |
| Deck-wide | at module scope (`deck-wide.ts`) | 2 | at most one armed on the deck |

This is decision 3 in practice: the coupling is visible in where one line
sits, and no key changes.

## 7. What still needs the project owner

1. **The gauge's "or when another key is tapped".** The options and my lean
   (a deck-wide last press) are in section 3, question 12. If he takes it, the
   cascade's `touch` messages go too.
2. **Whether to keep `clearedBy`** (section 3, question 9).
3. **Night mode as data**, if he ever wants it to survive a replug
   (section 2, decision 5).
4. **The overlay's end:** "the first report fetched after the action finished"
   is stricter than "the next report", the decision's words. I chose it so a
   cloud API's in-flight poll does not undo a tap. He should confirm.
5. **Unverified world facts the rule now depends on:**
   - Focus set until a time by a Shortcut;
   - reading DND state, which the builder found may need a system file
     (`builder-closing-report.md:38`);
   - a Govee timer;
   - `caffeinate` detached from the plugin.

   Each is a hardware or permissions check, which I did not run.
6. **The beat at 125 ms.** It is the decision's "about ⅛ s", and fine against
   the 50 ms input grid. A press-to-picture check on the device would confirm
   it.

## 8. The validation run

**The question.** Does a fresh agent, given only the v2 API and its docs, build
the asked behaviour more faithfully and more legibly than today? Does the frame
form (JSX or objects) change that?

**The arms.** One model, two frame forms:
- **Arm J:** the API with `liquideck/jsx-runtime`, and examples in JSX.
- **Arm O:** the same API without the JSX runtime, and the same examples as
  object calls.
- The docs, the scenarios and the persona are identical.
- Two runs per scenario per arm, as `scenarios/omnifocus-counts/results/run-01.json`
  and `run-02.json` do today.

**The scenarios.** Each is an agent-driven scenario (`scripts/evals/scenario.ts:1-19`):
1. `add-overdue-count`, `add-toggle`, `omnifocus-counts`: the existing three,
   rewritten for v2, so the run has a baseline against today.
2. `night-and-looks`: Night mode and the three looks by time of day.
3. `cascade`: the rings and the cascade, with Done hiding a task at once and
   reverting on failure.
4. `four-columns`: the project owner's case, asked once with "per column" in the persona's
   answer, to see whether the agent puts the state there.
5. `toast`: an event source and the strip layer.
6. `gauge`: the gauge dial, with the open question put to the persona as
   "only on time", so the scenario has one answer.
7. `focus-as-data`: the focus key and dial 6, checking the key and dial agree
   and nothing is owed on unplug.

**The minimum framework, headless only:**
- **Runtime:** `startDeck` with every part of `api/testing.d.ts`, and
  `defineDeck`, `page`, `at`, `across`, `columns`.
- **Controls and state:**
  - `key`, `dial`, `stripLayer`;
  - `container`, keyed by item;
  - `state`, with its owners, its three timed and data lifetimes, and the two
    refusals.
- **Clock:** the beat-snapped clock with `advance`.
- **Data and actions:**
  - `defineSource`, `defineEventSource`, `defineActions`, `action`, and
    `source.patch` overlays settled by `serve` and `failRun`;
  - exclusive groups and `after` on the deck clock.
- **Drawing:**
  - the tree, parts and `animate` as data;
  - the style over finished trees;
  - the JSX factory.
- **Not needed:**
  - rasterising, the simulator, the plugin, the profile, a real frame tick;
  - animations evaluated per frame: the test deck reports declared animation
    nodes, as `api/testing.d.ts` says.

**How `scripts/evals` would score it:**
- **Finding keys** (`truth.ts`). Keys are found today by a label pattern in a
  flat render description, and by probe numbers in integer fields. With trees,
  the pattern is matched against the key's `texts`, the strings in the tree in
  order, which `TestKey` already returns. Probe numbers work unchanged, since
  they show up as text.
- **Prediction** (`prediction.ts:1-21`). The whole frame is compared field by
  field today. A tree is too detailed to predict, so the reader predicts a
  projection:
  - the texts;
  - the main colour (the first non-black paint);
  - the glow (the outer opacity);
  - whether it moves (an `animate` node, with its period or start).

  The truth side computes the same projection from the tree. The fired-actions
  comparison is unchanged, and `pending` is added to what the reader predicts
  for a source with an expected change.
- **Intent share** (`results.ts`, `intentShare`). It is counted as here:
  `scrutinized.py`, plus the JSX set-aside rules in section 5. These must be
  written into the judge's instructions, or JSX is penalised for its closing
  tags.
- **Delivered count.** The proposal from the study's section 5 stands: each
  asked behaviour is checked as delivered, partly delivered or not.
  `results.ts` already has `delivered` (`:85`).
- **The visual check of layout**, which the Decided section names. Render each
  key's tree to SVG and lay out the page. This needs only the tree-to-SVG
  serialiser, not the device.
- **Distance findings and arc checkpoints** are unchanged.

## 9. Least sure

1. **The counts reward the API.** I designed it and counted it.
2. **Whether a fresh agent finds the ownership rule** from where `state(...)`
   is called, without the refusals teaching it first.
3. **Whether the overlay rule** ("the first report fetched after finish") is
   implementable for event sources. I defined it for polled sources only.
4. **The 15 fps tick holds** only while a few controls animate. A full-deck
   animation still needs the budget fallback, which I specified but which no
   case exercises.
