> Kept as written for the assessment in `../paradigm-assessment.md`. Paths under `scratch/` and `runs/scale-01` refer to the worktrees and the eval run it was written in; they are not in the repository. Model A's sketch is in `model-a-sketch.md`.
>
> Corrected after the study (2026-12-22): the count of missed behaviours is 18, not 19 (section 4, item 3), and the migration plan in section 5 is superseded. The other counts and sentences that follow from the first were changed to match.
>
> A record, not a plan. "Today" is the model [PR 164](https://github.com/mike-north/liquideck/pull/164) deleted, and the experiments and next steps proposed here are not open work. The code in `packages/` is the authority now.

# LiquiDeck programming model: three alternatives

A design study at `aa2b7ae` on `worktree-paradigm-inventory`. Nothing outside
`scratch/` was changed, and nothing was committed, posted or installed.
`pnpm exec tsc` installed the lockfile's dependencies into the git-ignored
`node_modules/`. No package was added, and `git status` stays clean.

The baseline is [`inventory.md`](inventory.md) ("the inventory"). The limits
X1 to X15 come from [`whole-deck-notes.md`](whole-deck-notes.md) ("the
notes").

**Where the code is.** Everything is under `scratch/alternatives/`:
- `shared/` holds what is the same in all three models: frames, sources and
  actions, domain helpers, the test deck and test data.
- `stores/`, `modes/` and `entities/` each hold an `api.d.ts`, a `deck/src/`,
  a `deck/test/` and a `tsconfig.json`.
- `measure/scrutinized.py` sets aside the lines the standard does not
  scrutinize.

All three type-check clean: `cd scratch/alternatives/<model> && pnpm exec tsc
--noEmit -p tsconfig.json`, with TypeScript from the repository and the strict
`tsconfig.base.json`. Each `tsconfig` maps `@liquideck/core` to the real
`packages/core/src` (for `DataShape` and `DataOf`) and `liquideck` to the
model's `api.d.ts`.

---

## 1. Prior art, briefly

The question for each system: how does it handle many controls, each showing
state, some sharing it, grouped into pages or modes, driven by polled data and
time? For each, one idea worth taking and one that does not fit decks written
only by agents.

**Elm and reducer architectures.**
- **Take:** state changes only through named messages to a pure update, and
  effects come back as data (`Cmd`) rather than being performed. That is
  today's `act` (`packages/core/src/actions.ts:47`), kept in every alternative
  as `Do`: a press returns things to do, the runtime performs them, and a test
  reads `fired`.
- **Doesn't fit:** one `Model` and one `update` for the whole program. It is
  the standard's anti-goal ("a single global store … a global tree is the
  contorted code in a new costume", `docs/legibility-phase.md:192-193`). An
  agent then routes every message through one switch, which is where plumbing
  compounds at 70 keys.

**SwiftUI and React (declarative views over shared state).**
- **Take:** a view is a function of what it reads, and it is redrawn when what
  it read changes. Shared state is lifted out of views into observable objects
  that any view may read. All three alternatives make keys and dials views
  that read through a tracked `View` (`stores/api.d.ts:41-47`).
- **Doesn't fit:** state and effects inside views (`useState`, `useEffect`
  timers). They give a key a hidden lifetime: it loses its state when a page
  or an overlay unmounts it, and an agent puts timers where no test controls
  the clock. Today's overlay needs its "covered keys stay mounted, given back
  as they were" rules (`docs/legibility-phase.md:735-753`) for exactly that
  reason. In the alternatives keys own nothing.

**Statecharts (XState).**
- **Take:** time as a transition.
  - A delayed transition ("after 20 s") is cancelled when another event
    arrives first ([Stately: state machines](https://stately.ai/docs/category/state-machines),
    [statecharts.dev: delayed transition](https://statecharts.dev/glossary/delayed-transition.html),
    [XState delays](https://xstate.js.org/docs/guides/delays)).
  - That is exactly the cascade's and the Govee dial's "put it back after a
    bit". Named states also give the layout something to bind to.
  - Model B takes all of it. A and C take the delayed transition as `idle`.
- **Doesn't fit:** the full apparatus of named states, an events table,
  guards, a flat context, and actors, for modes that have two or three states.
  - Model B measured it: more lines, more concepts and a lower intent share
    than A (section 4).
  - A flat context forces `list === undefined` checks in states where the
    list is always set (`modes/deck/src/keys/omnifocus.ts`).

**Bitfocus Companion.**
- **Take:** two ideas.
  - Custom variables are shared by every button. Triggers fire on a time of
    day or on a variable changing
    ([Companion releases](https://github.com/bitfocus/companion/releases?page=3)).
  - Boolean feedbacks override a button's style while a condition holds and
    revert when it turns false
    ([Companion user guide](https://docsearch.algolia.com/mcp/docs/website/companion.free)).
  - The alternatives take these as the deck `style` (Night mode restyles every
    key while the condition holds, with nothing to give back) and as time
    triggers (`wake`, `at`, `at("08:00")`).
- **Doesn't fit:** everything is addressed by strings, such as
  `$(internal:time_hms)` and per-button steps configured in a UI. No type
  catches a misspelt variable. For agent-only code that is the class of silent
  mistake the inventory lists as N4 (inventory §5). The alternatives address
  stores, modes and entities by identity, and a misspelt message or state
  fails to compile (checked with negative probes).

**The Stream Deck app's profiles, pages and folders.**
- **Take:** a deck page should be a page of the profile.
  - On a profile with two or more pages the app flips pages on a swipe. The
    plugin sees `willDisappear` and `willAppear` for each action
    (`findings/03-dials-and-touch-strip.md:34-37`).
  - A plugin can switch to a page of its own bundled profile with
    `switchToProfile(deviceId, name?, page?)`
    (`docs/research/elgato-hardware-and-prior-art.md:201-203`).
  - The profile manifest already lists pages
    (`docs/research/elgato-hardware-and-prior-art.md:273`).
  - So pages come almost free: the profile generator writes one page today
    (`packages/plugin/src/profile.ts:184-187`). See also
    [Elgato: profiles](https://docs.elgato.com/streamdeck/sdk/guides/profiles).
- **Doesn't fit:** folders as the way to show a mode. A folder replaces the
  whole grid behind a back key. A mode that borrows one row (the cascade over
  the launchers) keeps the rest of the page in view, and the ask wants that.
  The app's per-key settings are configured outside code, so they cannot be
  tested.

**Home-automation dashboards (Home Assistant).**
- **Take:** typed helpers, each with its own operations and events.
  - Helpers include `input_boolean` and a `timer` that counts down and whose
    end drives automations
    ([HVAC sleep timer](https://community.home-assistant.io/t/dashboard-simple-hvac-sleep-timer/831834)).
  - A conditional card shows only while an entity is in a state
    ([conditional card](https://community.home-assistant.io/t/help-with-conditional-card/102884)).
  - Model C is built on the helpers, and Model B's `during` is the conditional
    card.
- **Doesn't fit:** a flat registry of entities addressed by string, with
  automations as a second world. Anything a helper doesn't cover becomes a
  template sensor
  ([condition entities](https://github.com/raman325/lock_code_manager/wiki/Using-Condition-Entities)).
  A reader predicting one key reads two places. Model C inherits a milder
  form of this (section 2.C, Mike's test).

---

## 2. Three models

### What all three share

Writing the deck showed that the presentation layer converges. A, B and C
differ in layer 2 (state) and in how time enters. These decisions are common
to all three, and they answer several X limits the same way:

- **Frames** (`shared/frames.d.ts`).
  - Text has a colour, a label, a glow and a size.
  - There are eleven icons, plus a mark, a blank key, a breathing frame and a
    strip look with lines, a tint and a bar.
  - Today text has no colour and `IconName` is `"bell"`
    (`packages/core/src/frame.ts:20-24,37`).
  - This is orthogonal to the model (X2).
- **Actions are definitions** (`shared/layer1.d.ts`).
  - `defineAction({ name, secrets?, run(payload, { secrets }) })` returns a
    function that makes a `Do`, so an action's payload is a TypeScript type.
  - Today a placement binds sinks (`packages/core/src/layout.ts:66,87`), and a
    sink cannot declare a secret (X11).
- **Sources** are today's `defineSource` with `shape`, `cadenceMs`, `secrets`
  and `fetch`, typed by `DataShape` from core.
- **Keys and dials are views.**
  - A key is `key({ role?, show(view), tap?, hold?, down?, up? })`. A dial is
    `dial({ strip(view), turn?(ticks, view), press?, hold? })`.
  - `view` reads `now`, `page`, `data(source)` (with `stale`) and the model's
    state.
  - A press returns `Do | Do[]`, and a hold left out does what a tap does.
- **Pages are rows.** `page(name, rows)` takes rows. A row may be a function
  of what a view reads, and that is how a mode borrows keys: the keys it
  covers own nothing, so nothing is kept mounted or given back.
  `showPage(name)` and `defineDeck({ start(now) })` choose the page.
- **The deck style.** `style.key(look, role, view)` restyles every key by the
  role it declares. The looks by time of day and Night mode live there, not in
  each key.
- **One test idiom** (`shared/testing.d.ts`).
  - `startDeck(deck, { at, data })` starts the deck on a fixed clock with a
    `serving` per source.
  - `key(row, col)` addresses a key on the current page, which shows `.shows`
    and takes `.tap()` and `.hold()`.
  - Tests read `fired` and drive time with `advance(ms)`.

### Model A, stores and views (`scratch/alternatives/stores/`)

**The newcomer paragraph.** "A deck is pages of keys and six dials. A key is a
view: what it shows is a function of what it reads (sources' data, stores'
state and the clock), and a press returns things to do: actions, which reach
the world, and messages, which change a store. A store is a small named
reducer for one concern; it can say when it next wants the time, or put
itself back after a while with nothing sent. A row of a page can be a
function of state, which is how a mode borrows keys. The deck's style
restyles every key by its role."

This is one model with no join at the placement. Compare inventory §5: "a key
holds a button; a dial … holds a flow".

**The 16 concepts:**
1. deck
2. page and row (a row may be a function)
3. `showPage`
4. key
5. dial
6. view (`now`, `page`, `data`, `get`)
7. frames and looks (`breathe`)
8. strip look
9. source
10. reading (`value`, `stale`)
11. action and `Do`
12. store (`defineStore`, whose handlers name its messages)
13. store time (`idle`, `wake`, `woke`)
14. store listeners (`whenData`, `whenFailed`)
15. style by role
16. test deck (`startDeck`, `serving`, `key(row, col)`, `fired`, `advance`)

The authoring API is in `stores/api.d.ts`.

**X1 to X15:**

| X | Answer | How |
|---|---|---|
| X1 pages | **Solved** | `page()` and `showPage()`; `start: (now) => isWeekend(now) ? home : work` (`stores/deck/src/deck.ts`). The runtime makes each page a profile page, so the swipe works, and learns the page from `willAppear` (`findings/03-dials-and-touch-strip.md:36`). A page key is `key({ show, tap: showPage("home") })`. |
| X2 frames | **Solved** (shared) | `shared/frames.d.ts`. |
| X3 time | **Solved** | Views read `view.now`; one that reads it is redrawn each second (the focus countdown, the clock, "waited 4m"). A store says `wake(state)` and `woke`, or `idle: { afterMs }`. The deck clock is the test's clock (`at`, `advance`). |
| X4 one source | **Solved** | A view reads any number of sources by `view.data(source)`. |
| X5 shared state | **Solved** | Stores are read and messaged by any key or dial. **Night:** a `night` store with `wake: until`, which is 08:00, and `woke: off` (`stores/deck/src/state/night.ts`); `style` reads it. **Hold a light to choose what dial 3 drives:** the light key's `hold: goveeDial.drive(id)`, and the dial reads `goveeDial` (`stores/deck/src/keys/lights.ts:45`). **Focus key and dial 6:** one `focusTimer` store read by both (`stores/deck/src/state/focus-timer.ts`). |
| Cascade | **Solved** | A `cascade` store with five messages and `idle: 20 s`, and Work row 2 as `(view) => taskRow(view) ?? launchers`. Finished tasks are hidden until OmniFocus reports again (`whenData`). |
| X6 flow keys | **Solved** | Borrowed keys are ordinary keys: they can tap, hold, breathe and carry a role. No home key. |
| X7 hold on release | **Solved with `down`/`up`** | A hold is still known only on release (the device sends down and up only). "Live while held" uses `down` and `up`. |
| X8 taps-only key | **Solved** | `key({ show, tap })`. The launchers are a table mapped to keys (`stores/deck/src/keys/launchers.ts`). |
| X9 sets by field | **Solved** | `sessionKey(i)` reads item *i* of the list. No set concept. |
| X10 state beside data | **Solved with plumbing** | Optimistic light power is a `lightWrites` store with `whenData` and `whenFailed`: 6 of 6 lines plumbing. |
| X11 sink secrets | **Solved** (shared) | `defineAction({ secrets })`. |
| X12 dials | **Partly** | Steps, wrap and seeding from the reported value: `step(value, ticks, { by, min, max, wrap })` and `value ?? reported`. **Still impossible:** one dial drawing on all six slices (Dial 5's timeline; the notes, X12). |
| X13 freshness | Unchanged, within capability | `Reading` is `{ value, stale }`. `value === undefined` is "never answered". |
| X14 payloads | **Solved** (shared) | A payload is any TypeScript type, `Date` included. |
| X15 tests at scale | **Solved** | Keys are addressed by position on the current page, so a design placed twice is not ambiguous. Data comes as `serving` and the clock is fixed. |

**What it keeps.**
- **Degrees of freedom** (inventory §6, "What not to take away"):
  - **The stale look is the deck's.** The key reads `stale` and draws
    "(stale)" itself, and the runtime adds nothing.
  - **Cadence per source** and **logic in the client.** `classify` and
    `byNeed` run in the Claude source's fetch.
  - **The frame at zero and before data.** A ring draws "…" before data.
  - **Slot choice** is row position.
- **Guarantees:**
  - **Layers.** Layer 1 is sources and actions, layer 2 stores, layer 3 keys
    and dials, layer 4 the deck. One rule changes: today "a button or a flow
    never imports a source" (`docs/legibility-phase.md:690-691`). In A a key
    imports the source and action definitions it reads and fires. Stores never
    import keys, and sources import nothing above them.
  - **Locality.** Each store owns one concern. It is not a global tree: six
    stores here, each 3 to 17 scrutinized lines. The cost is that any key can
    message any store, so the layer check would need "a store is messaged
    only by keys and dials".
  - **Tests without hardware.** `startDeck` with a fixed clock.

**Mike's test.** Nothing a deck does today is lost. Three things move:
- **Per-placement sink rebinding** (`packages/core/src/layout.ts:66,87`)
  becomes a key factory with an action parameter. No deck written so far uses
  it (inventory §6 item 4).
- **Feeding one definition from different sources by placement**
  (`layout.ts:59`) becomes a factory parameter.
- **A key's own state** (`defineButton`'s `initialState`,
  `packages/core/src/button.ts:99-116`) becomes a store and a key. That is
  about one line more than today's 4-line toggle (inventory §4).

The study's frames sketch only `breathe`, so today's `defineEffect` must be
carried over, or custom animation is lost.

### Model B, modes (statecharts) (`scratch/alternatives/modes/`)

**The newcomer paragraph.** "A deck is pages of keys and six dials. Behaviour
lives in modes: small statecharts with named states, the events they take, and
what each event does in each state (where it goes, what it changes, what it
fires); a state can be left after an idle span or at a moment. Keys are views
over modes, sources and the clock, and a press sends a mode an event or
performs an action. The deck binds rows, dials and styles to states: while
the cascade is in `list`, Work row 2 is the task row; while the look is in
`night`, the night style holds."

**The 19 concepts:**
1. deck
2. page and row
3. `showPage`
4. key
5. dial
6. view (`now`, `page`, `data`, `in`, `context`)
7. frames
8. strip look
9. source
10. reading
11. action
12. mode (`context`, `events` with `payload<T>()` and `NONE`, `states`)
13. transition (`to`, `if`, `set`, `do`, and a mode-level `on`)
14. state time (`idle`, `at`, `entry`)
15. raised events (`raisedBy`, `fromData`, `fromFailure`)
16. bindings (`during`, `row`, `dialAt`, `restyle`)
17. style
18. test deck
19. `runMode` (a mode tested alone)

The authoring API is in `modes/api.d.ts`.

**X1 to X15.** These are the same as A except where noted:

| X | Answer | How |
|---|---|---|
| X3 time | **Solved** | `idle: { ms }` and `at: { when(context) }` on a state. `view.now` in views. |
| X5 shared state | **Solved** | **Night:** a `look` mode in `day` or `night`, with `at: until` back to `day`, and `during(look, "night", restyle(nightStyle))`. **Hold a light for dial 3:** a `goveeDial` mode in `bright`, `warm` or `hue`, whose context holds the light. **Focus:** a `focusTimer` mode in `stopped`, `running`, `paused` or `done`, sent to by both the key and dial 6. |
| Cascade | **Solved** | `closed`, `list` and `task` states, `idle: 20 s` on the open ones, and `during(cascade, "list", row(work, 1, taskList))` (`modes/deck/src/modes/cascade.ts`). |
| X10 state beside data | **Solved with plumbing** | A `lights` mode with one state, 9 of 9 lines plumbing. A mode with one state is a store dressed as a chart. |
| others | As A | |

**What it keeps.** The same degrees of freedom and guarantees as A. Locality is
stronger: a mode's states are explicit and checked. The layer rule changes the
same way.

**Mike's test.** The same as A, plus two costs that are not power lost:
- **A mode for a value with no states** is a one-state chart: claude-seen is
  6 lines, 5½ of them plumbing.
- **The context is flat across states**, so views re-check fields that their
  state guarantees.

### Model C, entities and rules (`scratch/alternatives/entities/`)

**The newcomer paragraph.** "A deck is pages of keys and six dials. Its state
is a set of named entities of kinds the framework knows (toggles, values,
choices, marks, timers and optimistic writes), each with its own operations.
Rules say what happens on its own: at 08:00, after 20 s with nothing done,
when a source reports, when a timer finishes. Keys are views over entities,
sources and the clock, and a press performs operations and actions. Anything
no kind covers is a custom reducer."

**The 15 concepts, plus a vocabulary of kinds:**
1. deck
2. page and row
3. `showPage`
4. key
5. dial
6. view (`get`)
7. frames
8. strip look
9. source
10. reading
11. action
12. entity kinds: `toggle`, `value`, `choice`, `marks`, `timer`. That is five
    kinds with 2 to 4 operations each, about 15 names a reader must know
    exactly.
13. `optimistic` writes
14. rules (`when` with `at`, `idle`, `reports`, `changes`, and `timer.started`
    and `timer.finished`), plus `custom` as the escape hatch, plus the style
15. test deck

The authoring API is in `entities/api.d.ts`.

**X1 to X15.** These are the same as A except where noted:

| X | Answer | How |
|---|---|---|
| X3 time | **Solved** | `at("08:00")`, `idle(entities, ms)`, and the `timer` kind. |
| X5 shared state | **Solved** | **Night:** `toggle("night")` and `when(at("08:00"), night.off())`, two lines. **Dial 3:** `drivenLight.set(id)` on the light's hold. **Focus:** one `timer` entity, read by the key and by dial 6. |
| Cascade | **Solved** | `openList`, `chosenTask`, `finished`, and two rules: idle 20 s resets, and a report clears (`entities/deck/src/state/cascade.ts`). |
| X10 state beside data | **Solved** | `optimistic("light power", { action: setPower, key, value, until: govee })`, one line. |
| others | As A | |

**What it keeps.** The same degrees of freedom. Locality is weaker:
- Entities are flat and named, and the rules list is deck-wide, so `when` can
  reach any entity from anywhere. That is the Home Assistant registry the
  anti-goal warns against (`docs/legibility-phase.md:192-193`).
- Predicting a key means reading the entity, the kind's documented meaning and
  every rule that names the entity.

**Mike's test.** Nothing is lost while `custom` exists. But C's power lives in
its escape hatch. Anything no kind covers is a reducer, so C is two models
joined at `custom`, which is the inventory's §5 finding in a new place. Two
examples: the cascade's finish-closes-when-last, and a capped counter.

The kinds' exact meanings are new silent-mistake territory:
- whether `idle` counts reads;
- what `value.toggle(v)` does when the value is already `v`;
- whether `marks.clear()` fires `changes`.

Each must be learned, and a wrong guess still type-checks.

---

## 3. The deck written in each model

**The parts written in all three:**
- the two pages and the page keys;
- the Claude row (keys 1 to 5);
- the OmniFocus rings and the cascade;
- the nine launchers;
- Night mode and the look by time of day;
- the Govee row and dial 3;
- the focus key and dial 6;
- two tests: `cascade.test.ts` and `night.test.ts`.

B adds `cascade-mode.test.ts` in its own idiom (`runMode`). Keys outside these
parts are `null`.

**The tests assert the same things in every model.**
- **Cascade** (`*/deck/test/cascade.test.ts`):
  - Tapping Past Due (0,5) lays the list over row 2: `"⚑ Renew passport
    appl…"`, `"Expense October tra…"`, `"Reply to Priya abou…"`, then a blank
    key.
  - Choosing a task and tapping Done fires `completeTask("of-101")`.
  - After 20 s of nothing, row 2 is the launchers again (Ghostty, `#5e5ce6`).
- **Night** (`*/deck/test/night.test.ts`), starting at 19:15 on a Monday:
  - The page key goes to Home, and the moon lights.
  - The clock reads `19:15` / `Mon 2 Nov` in Night red `#a00000`.
  - The desk bulb is dimmed and wears `◉`.
  - At 08:00 the moon is off, and the clock reads `08:00` / `Tue 3 Nov`.

**How lines were counted.** The standard's conventions apply
(`docs/legibility-phase.md:52-60`). Set aside imports, declaration lines and
braces; of the rest, a line is intent if it states the customization and
plumbing if it would read the same in any deck. `measure/scrutinized.py`
sets aside:
- blank lines, comments, imports and re-exports;
- `define…({`, `key({`, function, interface and type openings;
- `describe`/`it` lines and lines that only close.

Then each remaining line was classified by hand:
- Halves are used as in the inventory.
- A `name:` line is 1 of plumbing, or ½ when it shares a line with intent.
- A cast or annotation on an intent line is ½.
- Arrow and handler openings, placeholder `[]` rows and closing `as const`
  lines are set aside.

**Deck code** (each model's `deck/src/`):

| Model | Scrutinized | Plumbing | Intent share |
|---|---|---|---|
| A stores | 247 | 42 | **83.0%** |
| B modes | 270 | 56½ | **79.1%** |
| C entities | 202 | 31 | **84.7%** |

**Shared layer 1 and domain** (`shared/sources/*.ts`, `shared/domain.ts`) are
the same in all three: 129 scrutinized lines, about 23 of them plumbing (82%).
The plumbing is:
- 14 for action `name:` fields;
- 3 for source names;
- 4 for `secrets: ["goveeApiKey"]` repeated on the second to fifth Govee
  actions;
- 2 for casts.

With layer 1 included: A is 376 lines and 65 plumbing (82.7%), B is 399 and
79½ (80.1%), and C is 331 and 54 (83.7%).

**Tests** are 25, 47 and 25 scrutinized lines. They are nearly all assertions
and are not counted in the share.

**Where the plumbing is, by file.** Scrutinized lines first, then plumbing.

*Model A:*
- `keys/claude` 39/5: the Y1 casts (below), the `RingFrame` annotation, and a
  re-derived session at two places.
- `keys/lights` 44/9½: the item-by-id `lightIn` and `labelOf` lookups, and a
  `reported` annotation.
- `keys/launchers` 14/4½: the `Launcher` interface.
- `keys/omnifocus` 37/2.
- `state/light-writes` 6/6.
- `state/govee-dial` 13/4½.
- `state/cascade` 14/2½.
- `state/focus-timer` 17/2½.
- `state/claude-seen` 3/2½.
- `state/night` 8/1½.
- `deck` 12/1.
- `keys/pages` 10/½.
- `keys/focus` 17/0, `keys/style` 7/0 and `keys/time` 6/0.

*Model B:*
- Keys are as A. `keys/lights` is 48/11½ because it adds `modeOf`, and
  `keys/omnifocus` is 38/4½ because of flat-context checks.
- `modes/lights` 9/9.
- `modes/govee-dial` 15/6.
- `modes/claude-seen` 6/5½.
- `modes/cascade` 21/4½.
- `modes/focus-timer` 17/2½.
- `modes/look` 6/2.
- `deck` 16/1 (the `modes:` list).

*Model C:*
- Keys are as A.
- State totals 16 lines with 6 plumbing, across `cascade`, `claude-seen`,
  `focus-timer`, `lights` and `night`.
- `deck` 13/2.

**Plumbing common to all three, about 20 lines in presentation.** Each item is
a further finding against the framework:
- **Y1: no enum kind in `DataShape`.** A session's `state` is `"string"`, so
  `state as ClaudeState` appears at two places in keys and once in the domain.
- **Handlers can't receive what `show` computed.** A tap re-finds the session
  or light that `show` already found (`stores/deck/src/keys/claude.ts`,
  `keys/lights.ts`). A `key({ read(view), show(it), tap(it) })` would absorb
  it.
- **Finding a list item by id** is written twice in lights (`lightIn`,
  `labelOf`).
- **The launcher table needs its own interface.**
- **Action names are restated** (`defineAction({ name: "openApp", … })`).
  `defineActions({ openApp: …, newWindow: … })`, keyed by name, would absorb
  14 lines of layer 1.

**Concepts the code used.**
- **A** used 15 of its 16. `down`/`up` were not needed in these parts. It used
  `whenData` six times, `whenFailed` twice, `wake`/`woke` twice, `idle` twice,
  `role` on 13 keys, `breathe` four times and `showPage` three times.
- **B** used 18 of 19. `dialAt` was not used. It used `view.in` nine times,
  `view.context` 11 times, `set:` 26 times, `idle` six times, `at` seven times,
  `fromData` six times, `fromFailure` twice and `restyle` three times.
- **C** used all 15. It used `toggle`, `value`, `choice`, `marks`, `timer`
  and `optimistic`, the rules `at`, `idle` and `reports` and the timer's
  triggers, but not `changes` or `custom`.

---

## 4. Comparison

Today's model has two columns. The first is my estimate, made before the
builder's code arrived. The second is today's model measured on the
builder's real deck (subsection below). The estimate's calibration:
- **Run 1** of the three-key OmniFocus scenario:
  `scenarios/omnifocus-counts/results/run-01.json`, share 0.441 (82 intent,
  104 plumbing).
- **Run 2:** `run-02.json`, share 0.582 (89 intent, 64 plumbing).
- **The inventory's small-thing costs** (inventory §4 summary): a launcher is
  3½ plumbing in 7 lines, a data key 2 in 6, a dial 2 to 3 in 6 to 8, and a
  borrowing flow 1 or more in 8.
- **The notes' expected workarounds:**
  - for X1, a Home flow whose region covers 32 keys;
  - for X3, a clock as a source;
  - for X4, merged sources;
  - for X5, a store module in `src/sources/` written by a sink and read back
    on the next poll.

These all add plumbing, so the estimate sits at or below run 1's share.

| | Today (estimate) | Today (measured: the builder's deck) | A stores | B modes | C entities |
|---|---|---|---|---|---|
| **Concepts to hold** | 22 (inventory §1), plus about 3 workaround idioms (clock source, round-trip store, merged source) | 20 of the 22 used (not the set, not children or routing), plus 7 workaround idioms (listed below): about 27 | 16 | 19 | 15, plus about 15 kind operations |
| **Intent share, step 3 parts** (without / with layer 1) | about 45% (range 35–55%); 5 of the 8 parts only as workarounds or not as asked | **58.1% / 61.2%** (545 lines with 228½ plumbing / 639 with 248). Whole deck: 59.5% for presentation, state and layout (1,224 / 495½); 69.9% with the sources (1,750 / 526) | 83.0% / 82.7% (247 / 376 lines) | 79.1% / 80.1% | 84.7% / 83.7% |
| **What the parts do** | — | 18 asked behaviours in these parts are missing or changed, 17 of them because of framework limits (listed below). The share cannot see them | as asked | as asked | as asked |
| **X limits left** | X1 to X12, X14 and X15 (13 of them; X13 is within capability) | the same 13. X5's couplings were dropped, not plumbed | X12's six-slice strip; X7 only through `down`/`up` | as A | as A |
| **Power lost** | — | — | None. Per-placement sink and source binding moves into code; `defineEffect` must be kept | as A; a stateless value becomes a one-state mode | None while `custom` exists; behaviour beyond the kinds becomes a second model |
| **Predict the cascade** | Region and home-key rules, `FlowKey` frames, give-back (`legibility-phase.md:735-753`), child-first routing (`flow.ts:551-562`), and 20 s only through a clock in data (X3) | `flows/omnifocus-row.ts` (125 lines): the home key stepping through `ORDER`; `IDLE_REFRESHES`, which closes after two OmniFocus reports (30–60 s); the `gone` list; task keys routed by string name in a `switch`; `FlowKey` columns relative to the region; plus `layout.ts:152`, which places the region | `state/cascade.ts` (5 messages, `idle` from the last message) and `deck.ts` row 2 `taskRow(view) ?? launchers` | the chart's 3 states and their transitions, plus the `during` bindings and their order | 3 entities, 2 rules, and the exact meaning of `value.reset`, `marks.clear` and `idle(...)` |
| **Predict Night mode** | Which source each key reads (X4), the round-trip store and its poll delay (X5) | `buttons/night-mode.ts` reaches nothing. Each key's look is `atNight(now, …)` (look.ts:84-88, called 37 times), with `now` from that key's own source, so a key turns at its source's cadence (1 s for the clock, 90 s for Govee) | `state/night.ts` (`wake: until`) and `style` by role | `look` mode with `at`, plus `during(look, "night", restyle)` | `toggle` + `when(at("08:00"))` + style |

### Today, measured on the builder's deck

The builder's project is in the session scratchpad at
`runs/scale-01/project`. I read it with read-only commands and changed
nothing there.

**How it was measured.**
- `measure/scrutinized.py` keeps 2,062 lines across `src/`.
- I classified each line by hand under the step 3 rules, in the same halves.
  The totals are in `measure/builder-ledger.py`, which re-adds them; run
  `python3 measure/builder-ledger.py <project>`.
- In addition to the script's set-asides, I set aside by hand:
  - import continuations;
  - the openings of declarations and handlers;
  - lone braces and `} as const` lines.
- The rules the builder's code needed:
  - **Definition boilerplate** is 1 of plumbing: `accepts`, a definition's
    `actions` declarations, an `initialState` that only holds data, `if
    (event.type === "data") return …data…`, and an unchanged `return
    state`/`data`/`now`.
  - **A placement line** is ½ when it also binds sinks (the third naming of
    an action, inventory §6 item 4) or feeds the clock only for the look.
  - **A line that exists only because of a limit** is plumbing. Examples:
    `IDLE_REFRESHES`, `now` fields, the no-op `showPage`, word wrap, the
    restated shapes in `buttons/shapes.ts`, and `FlowKey` constructors.
  - **Domain code is intent:** the scenes table, calendar views,
    `classify` and colours.
- `buttons/counter.ts` is the scaffold's counter, placed nowhere, so it is
  left out.

**Like for like.**
- The step 3 parts are:
  - Work and Home with the page keys;
  - the Claude row;
  - the rings, cascade and quick entry;
  - the launchers;
  - Night mode, the clock and the looks;
  - the Govee row and dial 3;
  - the focus key and dial 6.
- They take:
  - `layout.ts` lines 59–218 for these placements (49 lines);
  - `claude.ts`, `omnifocus-rings.ts`, `omnifocus-row.ts`, `govee-light.ts`,
    `govee-dial.ts`, `focus-key.ts`, `focus-timer.ts`, `night-mode.ts`,
    `clock-key.ts` and `look.ts`;
  - the launchers and quick entry in `launcher.ts`;
  - the page keys in `away-and-pages.ts`;
  - the four shapes these parts use in `shapes.ts`.
- **Layer 1** counts as the study's shared layer 1 does: each source's
  definition and one line per sink, with client internals left out, because
  the study declares its clients and does not count them. Examples of
  internals: `parseSession`, `bucketTasks`, the Govee HTTP calls, the
  AppleScript bodies.
- **The whole-deck figure with sources** counts client internals as intent.
  They are the deck's own reading of the world, not framework plumbing. That
  is why it is higher (69.9%) than the presentation figure (59.5%).

**Where today's plumbing is, whole deck:**
- **Definition boilerplate, about 155 lines.** There are 37 definitions
  with 36 `accepts`, 35 `actions` declarations, 35 `initialState`, 35 data
  merges and 20 unchanged returns. This is X10 and X8 at scale: a key that
  only shows its data still keeps it as state.
- **`layout.ts`, 50½ of 97.** Every placement re-binds its sinks, 25
  placements are fed `source: clock` only so the key knows the look
  (`layout.ts:115-139,145-146,179,187,193,195,203-204`), and there are four
  sink-grouping constants (`layout.ts:98-102`).
- **`buttons/shapes.ts`, 51 of 51.** Every source's shape is written again so
  buttons can type their data without importing a source. That is the layer
  rule at `docs/legibility-phase.md:690-691`, the cost inventory §6 item 5
  names.
- **`buttons/look.ts`, 31½.**
  - Word wrap, 20 lines (`look.ts:111-135`), because a text frame doesn't fit
    its text.
  - Frame constructors (`look.ts:27-40`).
  - A second Night function for flow keys, which cannot be effects
    (`look.ts:91-92`).
- **Flow-key plumbing** in the cascade and meeting mode.
  - The cascade has 34 of 75 (`omnifocus-row.ts`) and meeting mode 38½ of
    101 (`meeting-mode.ts`).
  - The plumbing is `HOME_KEY` routing, string key names, `FlowKey`
    constructors, `dark(...)`, and a two-tap `armed` flag standing in for a
    hold.
- **Time:**
  - the clock source (`sources/clock.ts:17-22`);
  - `now` in every source's shape and fetch;
  - `now` fields in key state;
  - idles counted in reports (`omnifocus-row.ts:20`, `govee-dial.ts:30`,
    `calendar-dial.ts:17`, `key-lights-dial.ts:40`).

**The 18 behaviours in the step 3 parts that today's deck doesn't deliver as
asked.** Each is from the closing report unless marked. The study listed 19;
item 3 is struck out, and the other numbers are kept.

*Pages:*
1. The page key does nothing.
2. The swipe doesn't flip.
3. ~~Home at weekends is chosen only when the module loads.~~ Not a miss. The
   ask says which page the deck starts on, not that a running deck changes
   page at the weekend. A Saturday cold start loads the module on Saturday, so
   the runtime picks Home, as asked. What the code does leave open is a
   mismatch between packing and running: the profile gets the slots of the
   page chosen on the day it was packed. Packed on a weekday (36 slots) and
   started at a weekend, Home's 33 keys all have a slot and three slots are
   left over. Packed at a weekend and started on a weekday, three Work keys
   have no slot. This is read from the code (`pack.ts:157-174`,
   `plugin.ts:20`); nobody has packed and started the deck across that
   boundary, so it is not counted.

*Night and the looks:*
4. Night mode changes no other key.
5. Under Night mode, dials aren't dimmed and strip text isn't Night red.
6. Evening doesn't recolour text.
7. A look lands at each source's next report, up to 90 s late.

*OmniFocus:*
8. Only past due opens the row, and its taps step through the three lists.
9. Due today and due soon open the perspective instead.
10. A hold on past due doesn't open OmniFocus.
11. Past due never breathes (misreported as only while open).
12. The row closes after 30–60 s, not 20 s.

*Launchers:*
13. Names instead of icons.

*Govee:*
14. A hold on a light toggles it instead of choosing it for dial 3, and no
    key wears `◉`.
15. Dial 3 always drives the desk bar.
16. Dial 3 goes back to brightness after 1.5–3 minutes, not 10 s.
17. A failed toggle goes back only at the next report.

*Focus:*
18. The key and dial 6 are separate timers.

*Not a framework limit:*
19. A Claude key fronts Ghostty and not the session's pane.

**Where it differs from my estimate.**
- **The share is about 16 points higher than I expected.** The parts score
  61.2% against my 45%, for three reasons:
  - **The builder dropped most couplings instead of plumbing them.** The
    notes expected a round-trip store for Night mode, the dial-3 light and
    the shared timer, and a Home region flow. Those workarounds would have
    been plumbing; dropping them left a smaller deck, and the share counts
    only lines that were written.
  - **At scale, factories and shared helpers spread the fixed cost of each
    definition.** Examples are `sessionKey(i)`, `light(id)`, `launcher(…)`,
    `ring` and `atNight`. Run 1 and run 2 were three keys each, where that
    cost dominates.
  - **The domain code is large and all intent:** calendar views, the scenes
    table and the classifiers.
- **The cost is in lines.** The same parts take 639 lines against A's 376
  (1.7×) and 248 plumbing against 65 (3.8×), while doing less. That gap is
  what the share alone hides: a measure that only counts written lines
  rewards a deck that drops a coupling. Section 5 adds a delivered count to
  the measure.
- **The concept count is close** to what I expected, at about 27, but made
  of different idioms. There is no round-trip store for state; the one
  round-trip store is the applied-scene map. Instead there is a clock in
  every source.

### The builder's code against the expected workarounds (X1 to X15)

"Reported" means in [`builder-closing-report.md`](builder-closing-report.md). "Unreported" means
I found it in the code and the closing report does not say it.

| X | Notes expected | The builder did | Reported? |
|---|---|---|---|
| X1 pages | Home as one region flow (most likely), two layouts, 36 keys only, or a page key with no action | Two `defineLayout`s in the one `layout.ts` (`layout.ts:105,169`). The page keys fire `show` into a no-op (`layout.ts:66,148,210`). The default export picks a page with `startPage(new Date())` (`layout.ts:216-218`) | Page flip and swipe: reported. **The page is chosen once, when the module loads: unreported.** `pack` evaluates the module to write the profile (`packages/plugin/src/pack/pack.ts:157-174`), and the plugin evaluates it again at start (`packages/plugin/src/plugin.ts:20`). So the profile carries the page of the day `build:deck` ran, and the runtime mounts the page of the day the plugin started. A Saturday cold start does show Home, as asked; the two can differ when packing and starting fall on different sides of a weekend (section 4, item 3). The tests check `startPage(date)` (`test/work-rest.test.ts:354-356`), never the default export |
| X2 frames | The ring as the general key, Unicode glyphs, many compromises | Rings everywhere (`look.ts:27-33`), and Unicode glyphs for every icon (💡 ☾ 🎙 ☕ 🔒 ♥). Text is always white. App names stand in for icons. Word wrap is written by hand (`look.ts:111-135`). A marquee is a `defineEffect` (`music-keys.ts:47-53`), which the notes thought nothing drew | White text and names for icons: reported. Not reported: whether the app draws the glyphs, which is unverified, and the notes flagged it |
| X3 time | A clock source; time computed in fetches | A 1 s clock source (`sources/clock.ts:17-22`), and `now` served by every source (`shapes.ts:1-7`). Each key's time moves at its source's cadence. Idles are counted in reports | Reported, effect by effect (looks up to 90 s late, countdowns once a minute, the cascade 30–60 s, dial 3 1.5–3 min, dial 5 1–2 min, Away's hint about 3 s) |
| X4 one source | Merged sources | No merged sources. The clock feeds 25 keys that need only the look. The page keys read Govee and Claude to show what waits. Meeting mode's mic keeps its own idea, because the row's source is the calendar | The mic: reported |
| X5 shared state | A round-trip store in `src/sources/` | **Dropped, not plumbed:** Night mode reaches no key, dial 3 always drives the desk bar, the focus key and dial 6 are two copies sharing `step` (`focus-timer.ts:40`, `focus-key.ts:16-19`), and only past due opens the cascade. One round-trip store was built: the applied scene in a module-level map (`govee.ts:176,253,263,273,279,299`) | The four drops: reported. **The scene map: unreported.** A scene shows as matching only if this plugin process applied it. Also unreported: each focus copy fires DND, the flash and the chime on its own, so with both running the first to finish turns DND off under the other |
| X6 flow keys | Taps only, frames only | As expected: Leave takes two taps through an `armed` flag (`meeting-mode.ts:122-125`), the mic key is a tap, and time left goes solid red. **The past-due ring never breathes:** it is the cascade's home key, drawn with `stillRing` (`omnifocus-row.ts:95`), and no other key draws past due | Leave, mic and red: reported. **Past due: misreported.** The report says it "doesn't breathe while the row is open", but it never breathes |
| X7 hold on release | Hold-to-talk impossible | As expected | Reported |
| X8 taps-only keys | `defineButton` with a dummy state, or a factory | A factory over `defineButton` fed by the clock (`launcher.ts:24-36`), and the same for the shortcuts and transport keys | — (a cost, not a change) |
| X9 sets by field | One definition per key, each reading the whole list with its index | As expected: `sessionKey(i)` (`claude.ts:82-122`), `light(id)` (`govee-light.ts:24`), outputs by device (`audio-outputs.ts:25`). The rings read all of OmniFocus because a set cannot see `now` (`omnifocus-rings.ts:37-41`) | — |
| X10 state beside data | `defineButton` merging taps and data | As expected: `wanted` and `own` (`govee-light.ts:14-18`, `toggles.ts:14-17`). A failed write corrects at the next report | Govee: reported |
| X11 sink secrets | A sink reads `userSecrets`, a module-level key, or the key passed through a source | A module-level key that the Govee fetch sets (`govee.ts:173,249`) and the sinks read (`govee.ts:180`) | **Unreported:** until the Govee source's first successful fetch, every Govee sink rejects with "Govee API key not loaded yet" (`govee.ts:180`). The mechanism is in the file's doc comment (`govee.ts:29-31`), not in the report |
| X12 dials | Hand reducers; `level` unused | As expected: every dial is a hand reducer and `level` goes unused. Dial 1 has no bar, dial 2's title is cut at 16 characters, and dial 5 shows a summary instead of six slices | Reported |
| X13 freshness | Within capability | `…` before data and `(stale)` labels, as asked | — |
| X14 payloads | "Tomorrow" computed in the sink | As expected (`omnifocus.ts:156-163`), with object payloads for Govee | — |
| X15 tests at scale | `startHeadlessDeck` with `serving` holds | It held: 133 tests, 43 `startHeadlessDeck` and 12 `deck.home` uses, with `now` served per source. The gap is the default export (X1) | — |

**The workaround idioms today's deck needed** (the "+7" in the table):
1. the clock as a source, plus `now` in every source;
2. every shape restated in `buttons/shapes.ts`;
3. module-level state in sources (the Govee key, the applied scene);
4. one `step` function shared by a key and a flow;
5. idles counted in reports;
6. the page chosen by `new Date()` when the module loads;
7. a separate definition for each placement variant (`deskBarOnWork`,
   `govee-light.ts:52`).

**Reported compromises that are not framework limits**, so no model fixes
them:
- terminals not targeted by pane;
- a fixed two-day due-soon window;
- Teams links unmapped;
- `caffeinate` tied to the deck's process;
- the generic manual Meeting;
- Govee at 90 s for the API's quota;
- mute as input level 0;
- the integrations guide not written.

---

## 5. Recommendation and migration

### Recommendation: Model A, with two of C's kinds as helpers over stores, and B's test idiom

**Why A:**
- **It is one model.** A key is a view; state is a small store; time is
  `wake`/`idle`; a mode is a row that is a function of state. The newcomer
  paragraph has no join at the placement, and that join is the inventory's
  central incoherence (§5).
- **It keeps locality.** Stores are named per concern, and the anti-goal's
  global tree is not invited.
- **It needs the fewest kinds of thing to predict the cascade:** one file of
  14 lines and one row function.

**Why not B as the base.**
- Statecharts buy explicit states, and the cascade is the one place that
  shows it.
- B pays everywhere else: 19 concepts, 79% intent, one-state charts for plain
  values, and flat-context checks.
- Keep its idea for the cascade only as a test idiom: a `runStore(store, {
  at })` that sends messages and moves the clock with no keys, as B's
  `runMode` does.

**Why not C as the base.**
- C scores highest, but A's gap to C is almost all in two files:
  `light-writes` (6/6) and `focus-timer` (17/2½).
- So take those two kinds as helpers built on stores, not as a model:
  - `optimistic(action, { key, value, until: source })` returns a store;
  - `timer({ minutes, doneForMs, onStart, onFinish })` returns a store with
    `startPause`, `reset` and `lengthen`.
- With both, A's deck code is about 227 scrutinized lines and 34½ plumbing:
  **about 85%**, level with C. A keeps one way to write state, and a reader
  never needs a kind's hidden meaning to predict the rest.

**Then absorb the common plumbing found in section 3.** These changes are
model-independent, worth about 20 lines in presentation and 14 in layer 1:
- an enum kind in `DataShape` (Y1);
- `key({ read, show, tap })`, so handlers get what was read;
- `defineActions({...})`, keyed by name;
- secrets declared once per action group.

**What the builder's deck changes: the recommendation stands.**
- **The builder named the same four missing pieces.** Its closing report
  says most gaps trace to "a page-switch sink, a ticking clock available to
  every key, state shared between keys, press-down and release events on a
  key". These are A's `showPage`, `view.now`, stores, and `down`/`up`.
- **Its largest plumbing is what views and first-class actions absorb.**
  - Definition boilerplate is about 155 lines.
  - Sink re-binding is half of `layout.ts`.
  - The restated shapes are 51 lines.

  So tickets 2 and 4 carry most of the line savings, while tickets 5 and 6
  carry the missing capability.
- **The gap is smaller than I estimated, but still large.** On like-for-like
  parts, today scores 61.2% against A's 82.7%, in 1.7× the lines, while
  missing 18 asked behaviours.
- **Four changes to the plan:**
  - **Ticket 1 adds fitting text to lines** (wrap and truncate). It replaces
    `look.ts:111-135`.
  - **Ticket 6 says when the page is chosen.** The profile generator writes
    every page whatever `start` says. The runtime evaluates `start` once, at
    mount, on the deck clock, and no deck module reads the clock when it
    loads. There is a headless test of the deck as packed, not only of
    `start(date)`. The default-export trap in the builder's deck
    (`layout.ts:218`) is what this prevents.
  - **Ticket 7 (style by role) moves up to land with ticket 4.** The builder
    wrote `atNight` 37 times and fed 25 keys the clock only for the look.
    Without a deck style, views would repeat that.
  - **The measure gets a delivered count** (below).

### Migration, in ticket order

> **Superseded; do not follow this sequence.** It keeps the old forms beside
> the new until ticket 9. The project then decided on a hard pivot with no
> compatibility path (`../paradigm-assessment.md`, "Decided"), and
> [PR 164](https://github.com/mike-north/liquideck/pull/164) made it on
> 2026-11-03: one pull request deleted the old model, moved the new one to
> the root imports and moved their callers. The plan is kept as the study wrote it.

Each ticket lands green on its own, with the old forms living beside the new
until ticket 9.

1. **Frames.** Text colour, size, label and glow; text fitted to lines (wrap,
   then truncate with `…`); the icon set; marks; blank; breathing; the strip
   look with lines, tint and bar.
   - Core `frame.ts` (`packages/core/src/frame.ts:20-37`), and the key-image
     renderers in plugin, simulator and testing.
   - Independent of the model.
   - *Carries over:* the existing frame and render tests, and `pulse` and
     `defineEffect`.
2. **Actions as definitions.** `defineAction` with `secrets` and a typed
   payload, plus `Do`; the runtime performs actions after the handler.
   - Core `actions.ts` and `wiring.ts`; the headless and simulator
     stand-ins, matched by action name.
   - Inventory §6 item 4, and X11 and X14.
   - *Carries over:* the sink-failure log tests (`SinkLog`), and the
     `failing`/`real` stand-ins by name.
3. **The authoring entry point without the runtime.** Inventory §6 item 3:
   about 60 runtime-only exports move to a surface entry. Independent; this is
   the cheapest win.
4. **Views and the deck clock.**
   - `key()`, `dial()`, a tracked `View` (`now`, `page`, `data`) and
     `defineDeck` with one page.
   - A runtime clock that redraws views which read `now` each second, and that
     a test moves.
   - `startDeck(deck, { at, data })`, plus `key(row, col)`, `shows` and
     `advance`.
   - `@liquideck/layers`: keys may import source and action definitions;
     sources still import nothing above them.
   - Depends on 2.
   - *Carries over:* `defineSource`, the `DataShape` schema, freshness
     semantics and their tests, secrets, the source poller and cadence tests,
     and `serving`.
5. **Stores.** `defineStore` with `idle`, `wake`/`woke`, `whenData`,
   `whenFailed` and `runStore`; rows as functions of state.
   - Port `task-cascade.ts` and `av-dial.ts` (sample deck) to stores.
   - Depends on 4.
6. **Pages.**
   - `page()`, `showPage()` and `start(now)`. The runtime evaluates `start`
     at mount on the deck clock; no deck module reads the clock when it loads.
   - **Profile generator:** write every page whatever `start` says, placing
     the six dials on every page (`packages/plugin/src/profile.ts:184-187`
     today writes one). Add a headless test of the deck as packed.
   - **Adapter:** take the current page from `willAppear`
     (`findings/03-dials-and-touch-strip.md:36`), and perform `showPage` as
     `switchToProfile(device, name, page)`
     (`docs/research/elgato-hardware-and-prior-art.md:201-203`).
   - **Simulator:** page tabs and a swipe. **Headless:** `page`.
   - Depends on 4.
7. **Style by role.** `style.key` and `style.strip`. Depends on 4, and should
   land with 4: without it, views repeat the per-key Night look that the
   builder wrote 37 times.
8. **Helpers on stores.** `optimistic` and `timer`, plus the plumbing
   absorbers from section 3: the enum kind, `key({ read })` and
   `defineActions`.
9. **Rewrite and remove.** Remove `defineButton`, `defineDataButton`,
   `defineDataButtonSet`, `defineFlow`, `defineReducer`, `level`, regions,
   `HOME_KEY`, `FlowKey` and the overlay. Rewrite:
   - the deck-kit plugin's `build-a-key/SKILL.md`, `designer.md` and
     `curator.md`;
   - the sample deck's sources, buttons, flows, layout and its 9 tests;
   - `fixtures/counter-only`;
   - the scenarios `add-toggle`, `add-overdue-count` and `omnifocus-counts`;
   - the run-03 snapshot.

   Then re-run the eval harness's fixture checks.

**What carries over unchanged:**
- **Code and tests:** the sources layer and its tests, the secrets package,
  the cadence and freshness tests, the profile zip layout and its tests, and
  the adapter's dial-event mapping (ticks, press, hold).
- **The headless deck as the eval's truth** (`docs/legibility-phase.md:1185-1201`).
- **Measurements:** the scenario asks and their `results/run-*.json` stay as
  the before-numbers; the layer check stays as a tool, with one rule changed.

**The builder's deck carries over as the before-fixture** for the whole-deck
scenario:
- `runs/scale-01/project`;
- its 133 tests;
- the list of missed behaviours in section 4.

The same tests, rewritten in `startDeck` and `key(row, col)`, measure the
rerun.

**What does not carry over:**
- button, flow, overlay and region unit tests;
- `createHeadlessSurface` and `createHeadlessFlow`;
- `deck.key(button)` addressing;
- the simulator's slot-only verbs.

### Least sure, and the cheapest experiment for each

1. **Pages on the hardware.** I have not verified two things:
   - whether `switchToProfile(device, name, page)` selects a page of the
     plugin's own profile on the + XL;
   - whether dials placed on both pages keep one dial's state continuous
     across the `willDisappear`/`willAppear` pair (6 of each on a flip,
     `findings/03-dials-and-touch-strip.md:36`).

   *Experiment* (Mike, on hardware, about an hour, like experiment 03):
   - generate a two-page profile;
   - add a key that calls `switchToProfile` with page 1;
   - log appear and disappear;
   - turn dial 3 on both pages.
2. **Whether agents keep stores small.** Locality is the anti-goal's
   guarantee, and my decks are one author's.

   *Experiment:*
   - implement ticket 4 and 5 in `@liquideck/testing` only, with no plugin;
   - have a fresh agent write the three existing scenarios plus a "Night mode
     and cascade" scenario from `stores/api.d.ts` alone;
   - measure intent share and store size with `measure/scrutinized.py`.
3. **My counts are biased by one author.** The 83.0 against 84.7 gap is
   within that noise. Today's measured 61.2% comes from an independent
   builder, so the gap between today and A doesn't rest on my writing alone.
   A's 82.7% still does.

   *Experiment:* a blind second write of these parts from each `api.d.ts`
   alone, counted by the same script and rules, which costs no framework
   work.
5. **Intent share alone rewards dropping a coupling.** The builder's deck
   scored higher than I estimated partly because it left out what it could
   not express (section 4).

   *Experiment, free:* from now on, every scenario run also scores
   *delivered*. That is the ask's behaviours, each marked delivered, changed
   or missing, as the builder's closing report already lists them. Report it
   beside the intent share, and count the 18 above as today's baseline for
   the parts.
6. **Whether A holds at the whole deck's scale.** I wrote seven parts, not 69
   keys and six dials. Meeting mode, the calendar keys and dial 5 are the
   untested places.

   *Experiment:* once tickets 1 to 7 land, the builder reruns the whole-deck
   scenario on A. Compare the intent share, the delivered count and the line
   count against `scale-01`.
4. **Redrawing every key that reads `now` each second.** Fine in the
   headless deck. Experiment 01's animation stress data should be checked for
   36 keys at 1 Hz before ticket 4 commits to it.

Two process notes:
- The dream-pending check was not run, because the brief allows no
  sub-agents.
- The builder's project was only read, with `rg`, `cat` and `sed`, and
  through `measure/scrutinized.py` and `measure/builder-ledger.py` run from
  this worktree. Nothing in it was changed or run.
