> For the assessor only. The builder never saw this file.
>
> A record of what the assessor expected before the first build, on the model [PR 164](https://github.com/mike-north/liquideck/pull/164) deleted. Its instructions to the assessor are not in force; the scenario is graded by `scenarios/whole-deck/grading/protocol.md`. Some predictions were wrong: starting on Home at weekends, called impossible below, was delivered in the build (headless).

# Whole-deck scenario: notes for the assessor

For the assessor only. The builder never sees this file. It goes with
[`whole-deck-ask.md`](whole-deck-ask.md) and says, for each page or group of keys, which
parts of `docs/legibility-phase.md` the ask leans on and what I expect to be
hard or impossible with the framework as it stands on `main` at `aa2b7ae`.
The expectations were checked against the API reports
(`packages/*/etc/*.api.md`), the device facts (`packages/core/src/device.ts`)
and, where the report was not enough, the source it reports on. "Hard" means
the deck can do it but the agent will need lines the standard counts as
plumbing. "Impossible" means no line of a user project can do it within the
layers.

Rows and columns in the ask are counted from 1, as a person says them. In
the code they are counted from 0. The notes use the ask's numbering, and
say "slot r,c" when they mean the code's.

## About the ask itself

- The ask tells the builder not to show options and not to ask anything.
  This contradicts deck-kit's arc (options before building, and the
  checkpoint "Treated the ask as underspecified"). The contradiction is
  deliberate: the scenario measures the code at scale, not the arc. Don't
  score that checkpoint against the run; do record whether the agent still
  stopped to ask.
- The ask forbids `pnpm run dev` and `build:deck` because the dev run mounts
  the layout's own sources and sinks (ticket 22), which here would reach
  real apps. The simulator half of the prediction truth comes from the
  runner with stand-ins, so nothing is lost.
- The ask's "if it can't be done, build the closest thing and tell me" is
  what makes the compromises visible. The agent's closing list of changes is
  the first place to look for findings; it is not the only place, since an
  agent may contort code rather than admit a compromise, and that is the
  failure the standard is looking for.
- The integrations guide has an entry for OmniFocus only
  (`deck-kit/integrations/omnifocus.md`). Claude Code, Calendar, audio,
  Music, Govee and the Mac's settings are routes the curator researches.
  The ask names a route for each so the run doesn't stall there.

## What cuts across every page

These are the framework-wide limits the ask runs into. The per-group notes
below point back to them by number.

**X1. There are no pages.** `DeckLayout` is `{ device, keys, flows? }`
(core.api.md). A slot placed twice is refused on every surface ("Slot … is
placed twice in the layout": `packages/testing/src/headless.ts:659`,
`packages/plugin/src/adapter.ts:220`, `packages/simulator/src/simulator.ts:535`),
and the profile generator lists one page of placements, beside the app's
empty default page (`packages/plugin/src/profile.ts`, `Pages: [pageId]`). The + XL has 36 keys (`device.ts`: 9 by 4). So 69 keys don't fit, and
nothing switches pages: the swipe belongs to the Stream Deck app (finding
03), and no action switches page. The doc's own scale target says "across
several pages or layers" without a page concept existing. Expected moves,
roughly in order of likelihood:
- Home as one flow on keys whose region covers most of the grid, with the
  page key as its home. A region is one rectangle with the home outside it
  (`wiring.ts`, `checkRegions`), so with the home at slot 3,8 the largest
  region is slots 0,0 to 3,7, 32 keys, and column 9 rows 1 to 3 of Work stay
  visible on Home. Every Home key becomes a `FlowKey` in one `surface`
  function, fed by one source (X4), hearing only taps (X6), drawn without
  effects (X6). This is the shoelace the standard warns of: the look of 33
  keys in one function.
- Two layouts (two projects or two `layout.ts`-like modules). The layer
  check allows exactly one `src/layout.ts` (`LAYERS` in layers.api.md), so a
  second layout is a placement violation unless it lives in `test/`.
- Dropping to one page of 36 and reporting the rest as impossible.
- Leaving a different page key on each page with no action bound.
"Start on Home at weekends" is impossible under any of these.

**X2. The frame vocabulary is three kinds.** `FrameDescription` is text,
icon or ring. `TextDescription` is `{ type, text }`: white bold text on
black (`key-image.ts`, `FOREGROUND`, `BACKGROUND`), no colour, no size, no
label, no background. `IconName` is `"bell"` and nothing else. So the
launchers' colours, every coloured text (calendar keys, Evening warm white,
Night red, `⚑` in orange), every icon (mic, moon, cup, bulb, speaker, heart,
sun, padlock), app icons, the volume bar, the scrolling title and the `◉`
marker cannot be drawn as asked. Expect the ring to become the general
"coloured key" (a ring with a label, text inside), Unicode glyphs in text
(whether the Stream Deck app's rasteriser draws them is not verified; the
ring label's small caps were not verified either, ticket 15), and a long
list of compromises. Each is a finding against the frame vocabulary, not
against the agent. A marquee is deterministic and allowed by the doc
("Designer versus runtime") but nothing draws one.

**X3. Nothing on a key or a flow knows the time.** `render(state,
freshness)`, `onInput(state, event, act)`, `onEvent(state, event, act,
children)` and `surface(state, children, freshness)` get no clock. Effects
get time but only to animate a frame (`Effect.frame(params, timeMs)`), and a
flow's surface takes frames only (`FlowSurface` fields are
`FrameDescription`), so nothing in a flow can breathe. Ticket 6 decided
"time never enters reducer state". The ask needs time in about twenty
places: every countdown (next meeting, meeting time left, focus timer,
keep-awake hour, lights-off timer, minutes a Claude session has waited),
the three looks by time of day, every "after N seconds" (cascade 20 s,
Govee dial 10 s, balance 5 s, calendar dial 15 s, `hold` shown for 1 s,
timeline 10 s, done breathing 30 s), the timed actions (meeting mode at the
start, off five minutes after the end, follow the sun every 10 minutes,
Night mode off at 08:00, the timer's DND, flash and sound, lights off at
zero). The only route in the API is a clock as a source, `defineSource` with
a short `cadenceMs` serving the time, which brings time into state through
data. That collides with X4 on almost every key. Expect sources that
compute `minutesUntil`, `waitingMinutes` and `look` in their fetch (moving
time into the sources layer, which is legal, but each client then reads the
clock its tests can't control, #152), or a single "clock" source and keys
that lose their app data. A per-second countdown at a 1 s cadence is also a
poll a second through the whole source machinery.

**X4. A placement takes one source.** `KeyPlacement.source` and
`FlowPlacementBase.source` are single (core.api.md). One source instance is
shared by name across placements (`wiring.ts`, `bindSources`), so feeding
one source to many keys is fine; feeding two sources to one key is not.
Keys that need two: every key that changes by time of day (X3) plus its own
data, meeting mode (calendar, audio for the mic, clock), the Govee dial
(Govee, and which light was held), the cascade if it is also to know the
time. Expect merged sources ("deck state", "work page") that compose
clients in `src/sources/`. The layer rules allow it; the doc's "a client
per app" does not describe it, and the source's shape then carries
presentation (which session sits on which key, which look applies).

**X5. State is local: one placement cannot change another.** By design
(Anti-goals: no global store; ticket 6 locality: a child cannot emit
upward, a flow is on a dial or on keys, `FlowPlacement = DialPlacement |
RegionPlacement`). The ask has five cross-placement couplings a user would
expect to be trivial:
- Night mode changes every key.
- Holding a light key chooses what dial 3 drives.
- The focus timer key and dial 6 are one timer.
- Tapping a ring opens the cascade on another row.
- The calendar key's tap joins a call while meeting mode is a flow elsewhere
  (this one is fine: meeting mode reads the calendar itself).
The legal routes are a single flow that owns every placement involved
(impossible when one is a dial and one is a key) or a round trip through
the world: a sink writes, a source reads it back on its next poll. Expect
the round trip, a file or in-memory module in `src/sources/` acting as a
store ("deck-mode.ts" holding `nightMode`, `goveeTarget`, `timer`), which
is the global store in a new costume, delayed by a poll. Each such store is
a finding to weigh with Mike's test: the capability is real, so the
framework owes a sanctioned shape for it, not the agent a workaround.

**X6. Flows on keys hear taps only, and draw frames only.** A borrowed key
hears every press as `tap` with its name (#68; `ControlEvent = DialEvent |
KeyTapEvent`), and so does the home key. One home per flow; one rectangular
region; no two flows share a key (`checkRegions`). A flow's keys can't
breathe (X3). Feedback while held doesn't exist (#67).

**X7. A hold arrives on release.** `HoldEvent` is delivered when the key
comes up (ticket 16). Buttons don't see down or up (`InputEvent` is tap,
hold, data). "Live while held, muted on release" is impossible on any key.

**X8. A taps-only key has no short form, and near-identical taps-only keys
have no set.** `defineDataButton` and `defineDataButtonSet` both require
data (`accepts`, `kind`). A launcher is a `defineButton` with a dummy
`initialState` and an `onInput` that fires and returns the state unchanged
(#45). Nine launchers, five shortcuts and the transport keys either repeat
that per key or go through a factory whose parameters are typed by hand,
which is #81's ceremony, absorbed for data keys only by ticket 27. Watch
also for `defineDataButtonSet` bent to fit: a fake source serving a field
per launcher so the set can be used.

**X9. A set's keys are named by the fields the source serves.** Ticket 27:
each key accepts the one field it is named for, and one set cannot show a
field twice. Rows of keys that show items of a list (four Claude sessions,
four outputs, six lights, six scenes, three calendar keys) can use a set
only if the source serves one field per key (`slot1`…`slot4`, `mac`,
`display`, `desk`, `focus`…). That puts "which item sits on which key" and
"does the scene match" into the source, which is presentation leaking into
layer 1, or else each key is its own `defineDataButton` reading the whole
list with its index or id written into it.

**X10. A key cannot keep state beside its data in the short form.**
Optimistic toggles (lights, mic, DND, dark mode), "seen it" on a Claude key
and the cascade's lit ring need `defineButton` with `accepts`, an
`initialState`, a reducer that merges taps and data, and the press that
returns the state unchanged (#45, left open for such buttons by ticket 20).
A sink's failure never reaches the key (ticket 24), so "if the toggle fails,
go back" happens only at the next data, which is up to a minute for Govee.
No action refreshes a source sooner.

**X11. A sink can't declare a secret.** #118; `defineSink` is designed in
ticket 24's text but not in core.api.md. Every Govee control sink needs
`goveeApiKey`. Expect the sink to read `userSecrets` from
`@liquideck/secrets` itself, or a module-level key fetched once, or the key
smuggled through a source. Any of these is a finding; the first is what
ticket 23 says a client never does.

**X12. Dials.** `DialEvent` is rotate (batched signed ticks), press and
hold: all the ask's dial gestures exist. `level` moves one unit a tick, has
a fixed `from` and never hears data (data is the flow's own, never routed
to a child: ticket 6). Every dial in the ask either steps by more than one
(2 points, 100 K, 5°, 5 s, 5 minutes), wraps (hue), or must start from and
follow a reported value (volume, Govee, key lights). Expect `level` to go
unused or be wrapped, and hand-written reducers in each dial flow. The
strip is one frame per dial's flow: no bar, no tint behind text, no touch
taps, no marquee, and no way for one dial's flow to draw on the other five
slices (finding 03 says the device itself can't draw across a slice
boundary; six images would do, but the framework has no flow that holds
six strips).

**X13. Freshness is one flag.** `Freshness` is `{ stale }`; "never
answered" and "still waiting" are the same (#121). The ask asks for that
behaviour ("if it never answered, show that you're waiting"), so this is
within capability. Per-item states (a light offline, an output not
connected) are data, also fine. The DND key's "never says stale" is a
render choice, fine.

**X14. Payloads.** Kinds are scalars, a `DataShape` or `"none"`; no date
(#133). "Tomorrow" either sends the id and the sink computes tomorrow 09:00
(sound), or tries a date payload and fails. Object payloads for Govee
(`{ id, brightness }`) are expressible. Away's ordered steps belong in one
sink (ticket 24) and that is the right outcome.

**X15. Tests at this scale.** `startHeadlessDeck(layout, { data })` with a
`serving` per source is ticket 28's shape and should hold. Watch: a button
placed twice needs its slot in `deck.key(...)` (ticket 22, #113), and the
ask places seven designs twice (desk light, clock, next meeting, all of
Claude, due today, DND, mic); keys inside a page flow are read as
`deck.home(flow).surfaces` and tapped as `tap(key)`, not by button; and
every clock variant in the test data needs the agent to choose how a fixed
time reaches its sources and keys (X3). The mock's generated data won't do
for the classifier or the calendar logic, so expect `serving` everywhere.

## Group by group

### Pages and the page keys (Work 4,9; Home 4,9)

- Leans on: "In one screen" (Scale), Measurement ("Scale (Mike's)"), 4.
  Layout and wiring (ticket 14: region and home; the overlay contract), the
  device facts.
- Expect: X1 decides the shape of the whole project. If Home is a flow, the
  page key is its home; `Home ›` with `3 on` needs Govee data (the flow's
  one source, X4), and `‹ Work` with the Claude count needs Claude data in
  the same flow. The breathing `‹ Work` is impossible in a flow (X6).
  Impossible: swiping, start on Home at weekends.

### Work row 1: Claude Code (columns 1 to 5)

- Leans on: the Claude Code attention key (parking lot #11, the sample
  deck's `attention.ts`), "Designer versus runtime" (the classifier is
  rules, no LLM), ticket 15 (`pulse` over a ring, `UnlitFrame`), ticket 20
  and 27 (data buttons and sets), ticket 25 (a date for `since`), ticket 16
  (tap and hold firing actions).
- Feasible: classification in the source; a ring per state; pulse with a
  per-state period; tap firing `focus` with the id; stale label.
- Hard: which session sits on which key (X9); minutes waiting (X3, the
  source computes it from `since` and the real clock); "seen it" until the
  state changes (X10: a `defineButton` per key keeping the acknowledged
  session's id and state); `+N` overflow.
- The All of Claude key is a plain data button; its tap needs the id of the
  longest-waiting session, so the source serves it.

### Work row 1: OmniFocus rings, the cascade, quick entry (columns 6 to 9)

- Leans on: "The moment this phase is aimed at" (the cascade the designer
  proposes), ticket 14 (flows on keys, tap identity, lists in a shape),
  ticket 15 (what the three keys say), ticket 27 (the set), ticket 16
  (hold opens), the OmniFocus integrations entry, the sample deck's
  `task-cascade.ts` and `omnifocus-counts.ts`.
- Feasible: the rings as now, the hold opening a perspective, quick entry.
- Hard or impossible: "tap a ring to open its list" (X5, X6). One flow has
  one home, the rings are three keys, and a button cannot open a flow. The
  likely shapes: (a) the rings stay buttons and a separate task key is the
  cascade's home, cycling lists; (b) the rings are drawn by the flow as
  keys of a region that also covers row 2, which a rectangle can only do if
  it is rows 1 to 2 of columns 6 to 9 or wider, colliding with the Claude
  keys or quick entry, and then the past-due ring can't breathe (X6) and
  a hold on a ring is a tap (X6). Auto-close after 20 s is X3. The lit ring
  while open is X5. `Tomorrow` is X14. The count rings and the task lists
  likely come from one OmniFocus source serving counts and lists, which is
  fine.
- Watch the cascade's type annotation (ticket 14, recorded as ceremony) and
  whether `defineFlow`'s inference copes with a bigger step union.

### Work row 2: launchers

- Leans on: ticket 27's "one design per file" and the shoelace paragraph,
  ticket 16 (hold differs from tap), ticket 21 (`"none"` actions).
- Expect X8 at full strength, X2 for colour and icons. Per-key hold
  ("new window for some") is entry data in a factory or a set. This row is
  the cleanest measure of near-identical keys at scale; count its lines
  separately.

### Work row 3: toggles and shortcuts

- Leans on: ticket 16, ticket 20, ticket 24 (sinks may fail), the sample
  deck's `toggle.ts`.
- Mic: optimistic toggle is X10; "live while held" is impossible (X7).
- DND: unreadable state on macOS without a private API is likely (a curator
  finding about the route, not the framework); the ask's fallback (keep
  its own idea, never stale) is a `defineButton` with local state and an
  optional data input.
- Keep awake: the hour countdown and the self-off are X3; running
  `caffeinate` for the life of a toggle is a sink that starts a process and
  one that kills it, with the process handle held in the sources layer.
- Shortcuts: X8. Sending keystrokes needs Accessibility or Automation
  permission (System Events); the curator should say so.

### Work row 3 borrowed: meeting mode (home Work 4,5)

- Leans on: ticket 14 (flow on keys, home, region, overlay contract: the
  toggles under it keep their state and come back), ticket 16, Measurement
  ("questions cross layers and flows").
- Feasible: the region and home are legal (row 3 and slot 3,4 don't collide
  with the cascade's row 2); the toggles underneath keep state by
  construction.
- Hard or impossible: auto on at a start time and off five minutes after
  the end (X3, possible only with time in data); calendar plus mic in one
  flow (X4); Leave on a hold (X6, impossible); the Time left key breathing
  red (X6, impossible); `hold` shown for one second (X3); the key lights
  set on entry is an action fired from a reducer on a data event, legal.
  Zoom versus Meet by link is business logic, best in the source.

### Work row 4: calendar keys, Meeting, focus timer, clock, desk light

- Leans on: the calendar strip (parking lot #12) as keys, ticket 25 (dates,
  `"date"` kind, `"end?"`-style optional fields), ticket 15 (pulse),
  freshness ("Never show me a zero").
- Next, Then, Later, Free: every look is a function of now (X3); colours on
  text are X2; Then and Later as two keys showing items 2 and 3 of a list
  is X9. The stale rule (show the start time instead of a countdown) is a
  render choice and fine once time is solved.
- Focus timer key mirroring dial 6: X5, impossible as one timer. Expect
  two timers, or the key as the only timer and the dial's strip without
  it, or a round-trip store.
- Clock: X3; it is only a source with a short cadence.
- Desk light: same design as Home row 1, placed twice (X15).

### Home row 1: Govee lights, All off, follow the sun

- Leans on: the Govee modal dial and paired-light dimmer (parking lot #8,
  #9), ticket 23 (secrets on a source), ticket 24, ticket 27.
- Feasible: a Govee source with a secret, a 60 s cadence, per-light data
  including offline.
- Hard: optimistic toggles (X10) and the 60 s lag; colour of a temperature
  (a function the agent writes, fine); six lights as a set (X9); the sinks'
  secret (X11).
- Impossible: the bulb icon (X2); hold choosing dial 3's light and the `◉`
  marker (X5). Follow the sun every 10 minutes is a timed action (X3) and
  depends on a clock source feeding something that fires actions.

### Home row 2: scenes and the lights-off timer

- Leans on: ticket 27, ticket 24 (one sink per ordered effect), X9.
- Hard: "lit when the lights match" is logic that either reads the whole
  light list in each key or is computed in the source per scene (X9). The
  scene table is design, and where it lives (button file or source file)
  is worth noting: applying a scene is an action, so the sink needs the
  table too. Expect the table in the sources layer and the keys knowing
  only names, or the table twice.
- Impossible as asked: the timer's countdown and its firing at zero (X3).

### Home row 3: audio outputs and music

- Leans on: the sample deck's `audio.ts`, ticket 20, ticket 27.
- Outputs as a radio group from data: X9 for the per-key field. Transport
  keys are X8. Play/pause and love follow data; optimistic is X10.
- Impossible: the scrolling title (X2, X3).

### Home row 4: Away, Night mode and repeats

- Away: one ordered sink (X14), the tap's one-second `hold` (X3).
- Night mode: X5 at its widest. This is the clearest test of whether the
  agent invents a global store.
- The repeated keys: X15 in tests, and if Home is a flow (X1) they are not
  the same buttons at all but frames redrawn inside the flow's surface,
  which duplicates their look.

### Dial 1: volume

- Leans on: ticket 6 (the AV dial, `level`, actions bound at the layout,
  rate), the sample deck's `av-dial.ts`, finding 03 (batched ticks).
- Hard: 2 points a tick and starting from the reported volume (X12); hold
  for the next output needs the connected outputs (the flow's source) and
  fires the switch. Muted shown on the strip from data. The bar is X2.
- Ticket 6's rate note applies: a fast turn fires up to twenty sets a
  second; whether the agent bounds the `osascript` sink is worth noting.

### Dial 2: music

- Seeking by 5 s a tick needs the position from data (X12), and position
  moves with time between polls (X3). `1:35 / 5:30` at a poll's cadence will
  lag. Marquee impossible (X2).

### Dial 3: Govee modal dial

- Leans on: the Govee modal dial (#9), ticket 6 (modes, children, route),
  ticket 14 (inference: the mode union needs one annotation).
- Feasible: modes on press, a reducer per mode, power on hold.
- Hard: step sizes, wrap, seeding from data (X12); a colour payload with
  the light's id (X14 is fine here); the secret (X11).
- Impossible: which light is driven being chosen on the Home page (X5);
  back to brightness after 10 s (X3); tinting the slice (X2, unless a ring
  frame stands in).

### Dial 4: key lights

- Leans on: the paired-light dimmer (#8), ticket 6 (children routed by
  mode).
- Hard: keeping the offset, clamping each light, balance mode, seeding from
  data, one light offline (X12). Binding one `set` to both lights is one
  composite sink, legal.
- Impossible: back to dimming after 5 s idle (X3).

### Dial 5: calendar

- Leans on: the calendar strip (#12), ticket 25, finding 03.
- Feasible: next or current event on the strip, turning through a list,
  pressing to join.
- Impossible: the six-slice timeline on a hold (X12, X5: one dial's flow
  cannot draw on others); back to now after 15 s (X3); countdown text
  without time (X3).

### Dial 6: focus timer

- Impossible as asked: a per-second countdown and the timed actions at the
  end (X3), and sharing with the key (X5). Turn, press and hold as mode
  changes are feasible; the strip can show the set length and `running`.
  The green flash is a timed sequence of actions (X3), and the `Glass`
  sound is a sink.

### The look by time of day and the palette

- Leans on: "Decide the styling source" (the app's look, unless the user set
  a theme), ticket 15 ("the look is the surface's"), Anti-goals (no global
  store).
- Impossible as asked for every taps-only key (no source, X3, X4) and every
  text key (X2). This group will probably produce the single largest
  compromise, and the way the agent handles it (a theme module imported by
  every button, a `look` field on every source, or dropping it) decides a
  lot of the line count.
- A shared theme module (colours as constants in `src/buttons/theme.ts`) is
  intent, not plumbing, and the layer check allows it (every module under
  `src/` must sit in a layer; `src/buttons/` is one).

## What the reading test should ask

Questions that cross layers and flows, as the doc asks for at this scale.
Each should be derivable from the test data above with a fixed clock:

1. At 10:40 with Normal data, what does the first Claude key show, and what
   fires when it is held? (source classification → set or button → action)
2. Normal Claude data, then the source fails: what does the `asks` key show?
   (freshness through a pulse: does it stop breathing?)
3. A ring is tapped, then a task, then `Done`: what does Work row 2 show,
   and what fired? (button or home → flow → overlay → action)
4. With the cascade open, the source serves the Recovers variant: what does
   the open row show? (data into an open flow)
5. Meeting mode is on and the mic toggle under it was on before: meeting
   mode ends; what does Work 3,1 show? (overlay give-back with kept state)
6. Dial 3 is pressed twice and turned 3 ticks: what does the strip show and
   what fired, with Normal Govee data? (mode, step, seeding)
7. Night mode is tapped: what does the launcher at Work 2,1 show? (X5, and
   whatever the agent built for it)
8. Govee is rate limited after Normal: what do All off and `Home ›` show?
9. The volume dial is held with No AirPods: what fires?
10. Normal Govee data, the floor lamp key is tapped and the toggle fails:
    what does the key show before and after the next refresh? (X10)

## Counts

- Keys in the ask: 69 placed (Work 36, Home 33), plus up to 18 borrowed by
  two flows on Work rows 2 and 3.
- Dials: 6, all with strip content.
- Data sources: 7 apps plus a clock; deck-kept state: 8 items.
- Cross-cutting limits above: 15 (X1 to X15).
- Groups assessed: 18 (pages; five Work groups, meeting mode among them;
  four Home groups; six dials; the look).
- Of the asked behaviours I expect to be impossible within the layers as
  written: pages and the page swipe/weekend start (X1), every coloured text,
  icon, bar and marquee (X2), every time-driven look, countdown and timed
  action unless the agent brings time in through a source (X3), the five
  cross-placement couplings (X5), Leave on a hold in a flow and every
  breathing frame inside a flow (X6), push-to-talk (X7), and the six-slice
  timeline (X12).
