> A record, not a work list. This reviewed the spike that became today's model, before [PR 164](https://github.com/mike-north/liquideck/pull/164) moved it to the packages' root imports. The `next/` paths no longer exist, and "Change" items describe the spike, not the shipped code. The code in `packages/` is the authority now.

# Architecture review: model A, "stores and views", v2

Reviewed on branch `claude/model-a-spike` at `ab6b5c821687dfc794dc987cf333c93336cf6857`. HEAD moved from
`5444791` to `ab6b5c8` while I read (three commits from spike-runtime: fetch-order settling of expected
changes, the runtime's unit tests, the declaration-rollup check). The runtime I quote is the one at
`ab6b5c8`; the only uncommitted change at the end was `.gitignore`. Read only; nothing run.

Inputs: the "Decided" section of `paradigm-assessment.md`, `paradigm-simplification.md` (the design),
the contract under `stores-v2/api/*.d.ts`, `packages/core/src/next/**`, `packages/testing/src/next/**`,
the two acceptance decks, the spike's scratch notes, today's `packages/core/src/**` and
`packages/plugin/src/**`, `docs/legibility-phase.md`, and `findings/01-animation-stress.md`.

## Verdict

The model is sound enough to build on. The three-way split of data, UI state and the clock is clean,
each concept has one meaning, and the spike shows the hard parts (expected changes settled by fetch
order, containers with their own state, exclusive action groups, trees equal across JSX and objects)
working headless with no special cases in deck code. What is not yet there is the other half of a
runtime: the spike is a pull-only simulation that a test drives, and the plugin needs a surface-facing
contract it does not have. Two gaps are blocking: the deck cannot learn that the device flipped a
page, and nothing tells a surface what changed or holds the frame budget. Neither is a flaw in the
model; both are missing pieces of the runtime's shape that the design's claims about redrawing depend
on. Fix those, prune a handful of scale problems that will bite within days on a real deck, and settle
the import path and three names before any agent writes a deck against it.

## Findings, most severe first

### 1. The device can flip pages, and the deck will not know

- **Severity:** blocking. **Where:** design and spike.
- **Evidence.** `MountedDeck` has `page` as a read-only getter and `showPage` as the only way a page
  changes (`packages/core/src/next/runtime.ts:107-143`, `:857-867`). The contract's `View.page` and
  `showPage` are outbound only (`api/liquideck.d.ts`, "layout"). The design says a page "is a page of
  the profile, so the swipe flips it" (`paradigm-simplification.md:324`, `layout.ts:102-103`). Today's
  SDK seam reports a slot appearing with coordinates and a device type, never a page
  (`packages/plugin/src/sdk.ts:29-46`, `:51-66`); the adapter "hosts by coordinates, not by device"
  (`adapter.ts:39-44`). Every v2 page places keys at the same coordinates.
- **Failure.** Deck on Work. Mike swipes the strip; the app shows the Home page of the profile. The
  runtime's `page` is still `"work"`. `ring("dueToday")` on Home reads `view.page === "work"`
  (`fixtures/model-a-deck-jsx/src/keys/omnifocus.tsx:122`), so it draws as if on Work, and its tap
  opens the cascade (`:136`) over Work's row 1, which is not on screen. Containers are resolved only
  for the runtime's page (`runtime.ts:893-894`), so Home's keys are drawn from Work's cells
  (`runtime.ts:927-936` looks cells up by `this.page`). The plugin would be sending Work's images to
  Home's contexts.
- **Change.** Add the inbound half: `MountedDeck.pageShown(name)` (the surface tells the deck which
  page the device shows) and an outbound notification when a press changes the page. The profile
  generator must make the page identifiable from `willAppear`: write a per-placement setting
  (`{ page: "home" }`) that the app hands back with the action instance. Decide also whether
  `showPage` from a press means `switchToProfile` or a page flip, since the design's least-sure item
  about `switchToProfile(device, profile, page)` is exactly this.

### 2. The runtime is pull-only: no surface can learn what changed, and nothing holds the frame budget

- **Severity:** blocking (for the plugin and simulator; the headless deck is fine). **Where:** spike,
  with a design claim resting on it.
- **Evidence.** The design promises "the framework tracks which views read the clock, and redraws only
  those each frame" and "an image is sent only when a tree changed" (`paradigm-assessment.md`,
  Decided; `paradigm-simplification.md:255-258`), plus a budget fallback to 8 fps when over budget
  (`:352-357`). `MountedDeck` exposes `key(row, column)`, `dial(n)` and `layer` as on-demand getters
  (`runtime.ts:113-117`) and nothing else: no dirty set, no version per control, no frame call, no
  "moving controls" list. Tracked reads cache the pre-style tree (`runtime.ts:961-972`), but the style
  is applied afresh on every call (`runtime.ts:974-980`) and `lookVersion` is incremented and never
  read (`runtime.ts:301`, `:948`). Today's scheduler holds the budget and coalesces to the newest frame
  per key (`packages/core/src/scheduler.ts:1-19`, `budget.ts:14-39`); nothing in `next/` uses or
  replaces it, and "what carries over" (`paradigm-assessment.md`, "What it costs") does not list it.
- **Failure.** A plugin built on this must, every 125 ms, call `advance`, call `key()` 36 times, run
  the style 36 times, serialize 36 SVGs with `now`, string-compare each against the last one sent, and
  then run a second 15 fps loop doing the same for moving trees. With the day/night `look` reading
  `view.now` (`fixtures/.../style.ts:36`), every key is restyled every beat whether or not its look
  changed. If the plugin skips the compare, 36 images every beat is 288 images/s, well under the 740/s
  ceiling. A breathing row of nine at 15 fps adds 135, and a page flip's 36 `willAppear` redraws make at
  most 459 in that second. That is under the 540 images/s the experiment sustained with no backlog (36
  keys at 15 fps), so this workload fits too. (Corrected 2026-12-22: the review first said it crossed
  the ceiling.) The flip's redraws arrive as a burst, though, and the app queues rather
  than drops (`findings/01-animation-stress.md`, "The pipe never drops"); whether that burst is visible
  is unmeasured. Faster motion on every key is what does back up: at 20 fps the 36 keys queued and
  delivered 16.4 updates/s each, about 590 images/s. The design's 8 fps fallback has nowhere to live.
- **Change.** Give `MountedDeck` a frame contract: `frame(now): { changed: Cell[]; moving: Cell[] }`
  (or a per-control `version`), computed from the tracked deps plus `isMoving`. Cache the _styled_
  tree per control keyed on (drawing, `lookVersion`), and bump `lookVersion` only when the look value
  changed. Then port today's scheduler as the budget holder the surface feeds. This is runtime shape,
  so settle it before the plugin ticket, not during it.

### 3. `down` and `up` cannot be driven from the device

- **Severity:** should fix before adoption. **Where:** spike (the contract has `down`/`up`).
- **Evidence.** `KeySpec.down`/`up` exist (`controls.ts:45-48`; `api/liquideck.d.ts`, `KeySpec`), but
  the only entry point is `pressKey(row, column, "tap" | "hold")`, which performs down, then tap or
  hold, then up, in one call at one `now` (`runtime.ts:122`, `:1038-1049`). The same for dials
  (`:1051-1069`). Today's adapter measures the down/up pair itself and knows the two moments
  (`adapter.ts:491-523`).
- **Failure.** A push-to-talk key: `down: unmute(), up: mute()`. On the device the plugin receives
  keyDown at t and keyUp at t+2 s; it can only call `pressKey` at t+2 s, so unmute and mute fire in the
  same beat and the mic never opens. Any `down` that should show something while held (the design's
  "press-down and release events on a key", one of the builder's four missing pieces) has the same
  problem.
- **Change.** Split the entry points: `keyDown(row, column)` and `keyUp(row, column, how)` (the surface
  still decides tap versus hold from the pair's length, as today). Keep `pressKey` as a convenience on
  the test deck only.

### 4. Runs are never pruned, and every read walks all of them

- **Severity:** should fix before adoption. **Where:** spike.
- **Evidence.** Every performed action is pushed to `this.runs` and nothing removes one
  (`runtime.ts:297`, `:788`). `reading()` does `this.runs.flatMap(...)` on every `view.data` call
  (`:518-523`); `takeReport` (`:604-606`), `startRun` for an exclusive group (`:771-775`) and the
  `runs` getter (`:1115-1117`) all iterate it.
- **Failure.** A week of use at a few hundred presses a day is a few thousand runs. Each beat, 36 keys
  call `view.data` once or twice (`lights.tsx:35` calls it twice), so the deck does tens of thousands
  of overlay filters per beat, growing without bound. Memory grows with it, since each run holds its
  payload and controller.
- **Change.** Keep a run only while it is open or has an overlay; drop a worked run with no overlays
  when its overlays drop. Index overlays by source (`Map<Source, Overlay[]>`) so `reading()` is
  O(overlays on this source). Let the test deck keep its own bounded `fired` list.

### 5. A source read only on a page not yet shown is never polled until that page is shown

- **Severity:** should fix before adoption. **Where:** spike.
- **Evidence.** A source starts polling the first time any `view.data` touches it
  (`runtime.ts:525-551`). At mount, `drawEverything` draws only the page showing (`:1027-1034`), and
  `drawKey` only ever draws cells of `this.page`. Today's adapter polls "visible or not, so a key that
  reappears shows current data" (`adapter.ts:53-58`).
- **Failure.** The deck starts on Work on a weekday. The Home page's six light keys read `govee`
  (`lights.tsx:35`); Work has one light key, so `govee` is polled. But `notifications` is read only by
  the strip layer and `system` only by dial 1, which are drawn at mount, so they are fine. Now add a
  page that alone reads a `calendar` source. Mike flips to it: every key shows "…" until the first
  fetch returns, every time the plugin restarts. The design's "a key that reappears shows current
  data" property is lost by accident of lazy registration.
- **Change.** At mount, draw every page once (or evaluate every key's `read` once) to register every
  source, then keep polling all of them. The cost is one extra frame at mount.

### 6. The second refusal fires on the device, as a crash

- **Severity:** should fix before adoption. **Where:** design (it chose the timing) and spike.
- **Evidence.** A key placed twice whose presses are functions is refused "at the first press that
  sends a message" (`paradigm-simplification.md:115-116`; `runtime.ts:870-874`). Only value presses
  are checked at mount (`:395-413`).
- **Failure.** `toWork` is placed on Home and Tasks (`fixtures/.../deck.ts:32`, `:35`) with
  `tap: showPage("work")`. An agent later writes
  `tap: (_, view) => view.page === "tasks" ? [showPage("work"), cascade.close()] : showPage("work")`.
  Tests that press `toWork` on Home pass. On the device, the first press on Tasks throws inside the
  plugin's keyUp handler. The refusal exists to teach the author at build time; at press time on the
  hardware it is an outage with a lecture in the log.
- **Change.** Make the rule static: refuse any one key object placed twice, full stop. A key that only
  fires actions costs one factory call per place (`() => key({...})`), which is cheaper to explain
  than a rule with a dynamic half. If sharing a stateless key must stay allowed, run every placed
  key's function presses once at mount against the start view as a probe, and accept that it is a
  heuristic.

### 7. `clearedBy` means "reset on every poll", which nobody wants

- **Severity:** should fix before adoption. **Where:** design.
- **Evidence.** The lifetime is "cleared by data: `clearedBy: source`" (`paradigm-simplification.md:89`).
  The runtime resets the state on every report of that source, changed or not (`runtime.ts:610-612`),
  and the unit test asserts exactly that (`packages/core/test/next/runtime/lifetimes.test.ts:93-102`).
  The design notes no worked case uses it (`:390-393`).
- **Failure.** `clearedBy: focus` on a "show details" toggle. The focus source polls every 5 s
  (`sources/focus.ts:21`), so the toggle snaps back within 5 s of every tap whether or not the record
  changed. For a 60 s source it is a toggle with a random lifetime of 0 to 60 s.
- **Change.** Drop it (section 7, question 2). If a data-driven reset is ever needed, define it as
  "cleared when this source's data changes" and name it so (`resetWhenDataChanges`), compared by value.

### 8. An expected change lasts as long as the run, including waits the run chains

- **Severity:** should fix before adoption (a contract clarification). **Where:** design.
- **Evidence.** The overlay lasts "until the first report fetched after the action finished"
  (`paradigm-simplification.md:124-130`; `types.ts:55-60`). "Finished" is the run's promise resolving
  (`runtime.ts:798-801`, `:835-843`). `startFocus` writes the record, sets DND, then `await after(25 min)`
  before resolving (`sources/focus.ts:46-54`) with `expect` on `focus`.
- **Failure.** Today the record is written only by the deck, so the overlay and the truth agree and
  nothing shows. The design's own direction for Focus and Night (`paradigm-simplification.md:186-192`)
  is to read the Mac's real Focus state. The moment a second writer exists, Mike ending Focus from the
  menu bar at 10:05 leaves the key showing "running, 20:00 left" until 10:25, because the overlay is
  held for the whole wait and every 5 s poll is "fetched before the run finished".
- **Change.** Say in the contract that `expect` describes the _write_, and that a run which must wait
  after its write chains the wait as a second action (the runtime already performs what a run resolves
  to: `runtime.ts:841`). Or add `context.wrote()` to end the overlay window early. Either way, write
  the rule down; the spike's `startFocus` is the pattern a fresh agent will copy.

### 9. Any control that touches `now` is fully re-evaluated every beat; the "still key costs nothing" claim holds only for sending

- **Severity:** should fix before adoption. **Where:** spike (design relies on tracking).
- **Evidence.** `fresh()` invalidates a drawing whenever `deps.now` and the beat moved
  (`runtime.ts:952-959`), with no comparison of what `read` returned. In the fixture, the clock,
  focus key and dial, gauge, all three rings (via `shownList` → `openList(…, view.now)`,
  `omnifocus.tsx:31-34`, `:122`), the Govee dial (`lights.tsx:65`), the twelve grid keys
  (`grid/ops.tsx:59`), the cascade container's `shows`, the toast (`toast.tsx:26`) and the style's look
  (`style.ts:36`) all read `now`. That is most of the deck, redrawn 8 times a second to produce the same
  tree. Function-content containers re-run `content(view)` once per covered cell per frame with no
  tracking (`runtime.ts:918-936`, `:991-992`), and `resolveContainers` runs every container's `shows`
  at the top of every `drawKey` (`:987`).
- **Failure.** Not a wrong picture, but a wrong cost model. A 36-key page with the cascade open does
  36 × (shows + read + show + style + textsOf) + 9 × content per beat, before the surface serializes
  anything. On a laptop under load (finding 01: the ceiling drops 25% with busy cores) this is the
  plugin competing with the app for the CPU the app needs to rasterize.
- **Change.** Memoize on `it`: when a drawing's only stale dependency is the beat, re-run `read` and
  compare its result by value to the last one; re-run `show`, the style and `textsOf` only when it
  changed. Track `content(view)` like `read` and evaluate it once per frame, not per cell. Resolve
  containers once per frame, not per key.

### 10. `advance` over a long gap walks every beat when a container reads the clock

- **Severity:** should fix before adoption. **Where:** spike.
- **Evidence.** `nextDue()` returns the next beat whenever a container on the page read `now`
  (`runtime.ts:440`); `advance` loops to each due moment, firing and settling (`:464-477`); in live
  mode `settle` is four `setImmediate` turns (`:480-485`).
- **Failure.** The cascade container's `shows` reads `now`. The Mac sleeps eight hours with the deck
  on Work. On wake the plugin calls `advance(28_800_000)`: 230,400 iterations of `nextDue`, `fireDue`,
  `resolveContainers` and four macrotask turns each, before a single key is redrawn.
- **Change.** Containers are resolved on every draw anyway; drop `readsNow` from `nextDue` and resolve
  them at the target. In general `advance` should jump to the next expiry, timer or poll, never to a
  beat for its own sake. Consider `advanceTo(Date)` for the live surface, since a relative `advance`
  accumulates timer jitter.

### 11. The import path and three names follow convenience, not meaning

- **Severity:** should fix before adoption (deck code, which only agents write, will import these
  everywhere). **Where:** spike for the path; design for the names.
- `@liquideck/core/next` (`scratch/contract-changes.md`, "Import paths"; `packages/core/package.json:13-24`)
  is a temporal label. The day v2 is the model it is wrong, and until then every deck encodes a
  staging decision. Nothing is published, so make v2 `@liquideck/core` and today's model the subpath
  that goes away, or name the subpath by what it is. Decide before the validation run, since the
  run's decks are the first deck code.
- `strip` means three things: a dial's own slice (`controls.ts:67-73`, `DialSpec.strip(it)`), the
  layer over the whole strip (`layout.ts:177-178`, `defineDeck.strip`) and the whole strip in tests
  (`testing/src/next/index.ts:109-117`). The dial's drawing should be `slice`.
- `view.data(source)` returns a `Reading`; `view.get(state)` returns the bare value (`types.ts:122-131`).
  One is named by what it returns, the other by the operation. `view.state(x)` pairs with
  `view.data(x)` and avoids "store" as required.
- `Reading.pending` (`types.ts:99-100`) says "not yet arrived"; it means "an expected change is laid
  over this". `expected` reads as what it is. `Source.patch` (`types.ts:63`) names the mechanism;
  the concept is an expected change.
- `Do` is a verb for a noun, and `Do.do` is a string the runtime never reads: a `Do` is performable
  only as the very object (`actions.ts:160-189`, a `WeakMap` by identity), so `{ ...effect }` or a
  JSON round trip is a `TypeError` at press time. Either make it data (name plus payload, looked up
  by name) or stop shaping it like data.

### 12. The runtime's test seam is a mode flag, not a port

- **Severity:** later. **Where:** spike.
- `mode: "live" | "record"` branches in eight places (`runtime.ts:455`, `:481`, `:544`, `:634`, `:682`,
  `:789`, and the recording-only `settleRecordedRuns`, `:641-645`). `settle()`'s four `setImmediate`
  turns are a test heuristic living in core. A `World` port (perform a run, fetch, connect, read a
  secret) with a recording implementation in `@liquideck/testing/next` would make the runtime testable
  with no special cases and give the plugin a seam for its own fakes.

### 13. Device facts are hardcoded past the `device` field

- **Severity:** later. **Where:** spike.
- `layout.ts:18` fixes `DEVICE` to the + XL whatever `defineDeck({ device })` says; `DialNumber` is
  `1 | 2 | 3 | 4 | 5 | 6` (`layout.ts:161`); `drawEverything` iterates six dials (`runtime.ts:1032`);
  `KEY_SIZE`, `SLICE_SIZE`, `STRIP_SIZE` are constants in the parts (`draw/parts.ts:34-48`). Stream Deck
  Mobile already exists in `device.ts:122-129` with no dials. Read facts from `spec.device`, type dial
  numbers from them, and give the parts their box as an argument. The device-neutral form is also what
  the simulator needs.

### 14. The clock's `now` runs ahead of the clock

- **Severity:** later. **Where:** spike.
- `view.now` is the beat at or _after_ the exact clock (`runtime.ts:497-500`, `clock.ts:85-100`). In
  live mode the clock sits wherever the surface's jittery timer put it, so `now` leads real time by up
  to 125 ms, always. Harmless for a clock key; odd against "nothing happens before the moment it was
  asked for" (`clock.ts:7`). Also `FRAME_MS` 66.67 does not divide `BEAT_MS` 125 (`clock.ts:22`, `:32`):
  frames and beats coincide once a second, so an animation that starts on a beat is first drawn up to
  66 ms late, and a key can be sent twice within a few ms (beat redraw, then frame redraw). Pick a beat
  that is a whole number of frames.

### 15. Smaller leaks and wrinkles

- **Severity:** later.
- `state()` is refused while drawing or pressing but not inside an action's run or a fetch
  (`state.ts:90`, `:162-167`): an action that calls `state()` per run leaks a deck-owned definition
  each time. Refuse it whenever a deck is running and the phase is not `content` or module load.
- A container placed on two pages is two instances with two scopes (`runtime.ts:365`), while a key
  placed twice is one definition's state. The rules differ; say so, or forbid placing one container
  twice.
- A run may resolve to a _message_ (`actions.ts:45`, `Run` returns `Effects`; `runtime.ts:841`), so
  UI state can change on the world's reply. That is harmless (UI state still owes nothing) but it
  contradicts "effects come only from presses" (`paradigm-simplification.md:62`). Document it.
- `EventSource` extends `Source`, so `notifications.patch(...)` type-checks; an expected change to an
  event log has no meaning. `takeReport` on an event drops overlays of finished runs on any event
  (`runtime.ts:663-666`), which the design flags as unsettled (`:661-662`).
- `effectsOf` accepts `false | null | "" | 0` (`runtime.ts:251-252`) that `Effects` does not
  (`types.ts:30`): the runtime is kinder than the type, which hides the mismatch from the compiler.
- Layering nits: `makeDo` and the `Do` registry live in `actions.ts` but serve messages and pages
  (`state.ts:19`, `layout.ts:12`); `step` is a dial-value helper in `layout.ts:232`; the runtime
  computes `texts` with `textsOf` (`runtime.ts:44`, `:982-984`), a projection for tests and the eval
  that core need not know. `callerLocation()` parses stack traces for a state's name
  (`state.ts:125-130`) and will give odd names under a bundler.
- Page names are untyped strings in `view.page` and `showPage` (`types.ts:125-126`, `layout.ts:152`);
  a misspelt comparison in `read` compiles. `showPage` must take a name because pages refer to each
  other, but `view.page` could be compared against the `Page` object.

## What's strong

- **The vocabulary holds.** Data, UI state and the clock each have one meaning, and the spike never
  needed a fourth thing. "A handler cannot fire an action" is enforced by the types (`state.ts:43`)
  and makes the undo rule true by construction.
- **Expected changes settled by order of events, not by the clock** (`runtime.ts:302-307`, `:603-606`)
  is the right answer to the in-flight poll, and the fixture's lights and cascade tests show it doing
  exactly what the ask wanted (`test/lights.test.tsx:20-37`, `test/cascade.test.tsx:39-47`).
- **Exclusive groups with `AbortSignal` and `after` on the deck clock** (`actions.ts:120-125`,
  `runtime.ts:769-796`, `:818-852`) make the focus timer and the lights-off timer honest; a pause
  really aborts the chime.
- **Tracked reads** (`runtime.ts:493-516`, `:952-959`) are the right mechanism; finding 9 is about
  what they compare, not whether to have them.
- **Containers keyed by item with content-scoped state** (`runtime.ts:897-915`) replace the 125-line
  flow with 35 lines that a reader can predict (`omnifocus.tsx:63-97`).
- **Trees as plain data, equal across forms** (`draw/tree.ts:10-16`, the `same-as-jsx` test), the
  style over the finished tree (`draw/style.ts:1-15`), and animation as a node the root evaluates with
  one `now` (`draw/motion.ts`) keep drawing pure and testable without a device.
- **Refusals that name the fix** (`state.ts:164-166`, `runtime.ts:235-236`, `:353-355`, `:390`) are the
  best teaching surface the framework has.
- **v2 reuses v1's source base** (`source.ts:12-13`, `runtime.ts:39`) rather than forking it, so
  secrets, cadence and shape validation carry over with their tests.

## On the open questions in section 7

1. **Gauge: "or when another key is tapped".** Take option 1 but name it for what it is,
   `view.lastInput: { at, control }`, and do not use it to remove the cascade's `touch` messages.
   "20 s with no tap _in the cascade_" is not "20 s with no tap on the deck": with `lastInput` a tap on
   the clock key would keep the cascade open. The redraw risk the design names is already bounded,
   since only readers of `lastInput` are invalidated. It is deck-wide UI state the runtime owns, and
   that is fine so long as the contract says so.
2. **`clearedBy`.** Drop it (finding 7). As implemented it is "reset on every poll".
3. **Night as data.** Keep it UI state for now; the swap is local as the design says. Note what falls
   out: Night at 08:00 is the only worked case of `expires`. If Night ever becomes data, the four
   lifetimes shrink to two (until changed, until the owner closes), and the model is simpler for it.
   Do not add lifetimes for cases that no longer exist.
4. **The overlay's end.** Agree with "the first report fetched after the action finished" over "the
   next report", for the reason given. Add the sentence from finding 8: `expect` describes the write;
   a run that waits after its write chains the wait as another action.
5. **Unverified world facts.** Nothing to add except that the rule's strength is exactly the strength
   of these. If a Shortcut cannot set Focus until a time, the focus timer's "world" is a file the deck
   writes, and the rule protects against a replug but not against a second writer. That is still
   better than UI state; just do not oversell it in deck-kit's guidance.
6. **The beat at 125 ms.** Fine against the 50 ms input grid. Make the frame a divisor of the beat
   (finding 14), and decide whether `view.now` is the beat before or after the clock.

## Migration cost, in one paragraph

Sources, secrets and shapes carry over as they are (v2 wraps them). Buttons become keys by hand:
`accepts`/`initialState`/`onInput`/`render` become `read`/`show`/`tap`, and the 35 data merges go.
Flows become containers plus `state`. Frames become parts; `look.ts` goes. The expensive pieces are
the surfaces: the adapter must become a frame-driven consumer of a runtime that does not yet have a
frame contract (findings 1 to 3), the simulator consumes today's `RenderDescription` and must learn
trees, and the profile generator must write a page per `page()` with a per-placement page setting.
The eval harness's projection is specified and small. Budget the surfaces as the largest ticket, not
the smallest.
