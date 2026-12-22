# Delivery misses in whole-deck run 032, by cause

**Research, 2026-11-11; no code or deck-kit changed.** Whole-deck run 032
delivered 240 of its 255 checklist items. The other 15 were graded _changed_:
the deck does something close to what was asked, but not the asked thing.
None was graded missing. This document gives each of the 15 one cause: the
framework, what deck-kit teaches, or the agent. For each framework or
teaching cause it proposes a change and its size. Run 033 is graded on a
delivered checklist, so these 15 items count toward its result as much as
the intent share does.

The short answer:

- **Seven misses are the framework's.** Two share one cause: a key's release
  is handed what the key reads _after_ its own down press changed it, so a
  key cannot tell at release what it showed when it went down (G05-03,
  G06-11). The other five each have their own gap: nothing starts an action
  when data or the clock changes (G06-08); a press cannot perform something
  _after_ an action's run has worked (G06-20); `Words` always allows three
  lines (G07-04); there is no image node (G18-06); and the only white
  restyle repaints shapes as well as text (G18-11).
- **One miss is deck-kit's.** The examples draw secondary words in a grey
  that no design asked for, and nothing says a palette's text colour holds
  for every text a design does not colour itself (G18-01).
- **Seven misses are the agent's.** In each, the framework and deck-kit had
  already made the right thing a one-line change, often one the deck made
  elsewhere in the same file (G02-13, G09-07, G10-13, G15-07, G16-10,
  G18-14, G18-18).
- **Seven proposals** follow, in the order of items they would recover. The
  first recovers two items; each of the others recovers one. Four are
  small. Three need design work before any code.

The grading charged all 15 to the agent. That is not a contradiction: the
grading asked whether the run proved an unavoidable limit, and in no case
did it. This document asks a different question: where was the easy path?
A cause is the agent's only when the framework and deck-kit made the right
thing easy. Each row below says what made it easy, or what made it hard.

## Evidence and method

All evidence is local and unpublished.

| Evidence                                 | Location                                                                                                                                                                                                              |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The final delivery grades, one per item  | `whole-deck-032-final-archive-049/hand-grading/final-raw-grades.json` (`items`)                                                                                                                                       |
| The first reading and its report         | `hand-grading/delivery-grades.json`, `hand-grading/delivery-report.md`                                                                                                                                                |
| The second reading's overrides           | `hand-grading/delivery-root-decisions.json`                                                                                                                                                                           |
| The checklist                            | `whole-deck-032-evidence/instruments/grading/checklist.json`                                                                                                                                                          |
| The kept project                         | `whole-deck-032-evidence/project/` (`src/`, `test/`, `notes/deviations.md`). The archive's `attempt/scoring/deck/project/` holds the same bytes                                                                        |
| The framework and deck-kit as run 032 saw them | commit `3cfaa2c` (`packages/core/src`, `deck-kit/`). The run's frozen `frozen-deck-kit/` is identical to `deck-kit/` at that commit                                                                              |
| The framework and deck-kit now          | `main` at `4699e07`                                                                                                                                                                                                   |

Code locations `src/…`, `test/…` and `notes/…` are relative to the kept
project. Framework locations are given at `3cfaa2c` and, where the line
moved, at `4699e07`. Where neither changed, one location stands for both.

**Which items count.** The first reading graded 20 items changed. The second
reading moved five of them to delivered (G02-18, G05-10, G07-15, G08-17,
G09-09), and the final grades keep those five as delivered. They are not
misses and are left out. Two of them, G05-10 and G09-09, are recorded as a
limit instead: a polled key can show `0m` for one report after its timer
ends. The 15 here are every item the final grades record as changed.

**How a cause was given.** Each item's evidence was read in the kept
project, then the framework surface it used and the deck-kit pages that
teach it were read at the run's commit and on `main`. Since the run,
`main` has added `SourceData`, `MountedDeck.read` and `perform`, refusals
after `stop`, and deck-kit teaching on reading sources, test values and the
closing list. None of these changes the cause of any of the 15. Each section
below says what was checked.

The checklist's `limits` refer to an assessment of the framework as it
stood before the current model (pages, presses on down and up, and the
deck's style did not exist then). They are out of date, and this document
does not rely on them.

## The misses

| Item | What the deck does | Evidence | Cause | Proposed change |
| --- | --- | --- | --- | --- |
| G05-03 | Holding the mic while it is already live mutes it at once, instead of keeping it live for the hold | `src/keys/toggles.tsx:24-40`; `notes/deviations.md:26-30` | **Framework**: release presses read after the down press's own expected change | [1. Release presses read what the key showed at down](#1-release-presses-read-what-the-key-showed-at-down) |
| G06-11 | The meeting row's mic, the same key, does the same | `src/keys/meeting.tsx:71-72`; `src/keys/toggles.tsx:24-40` | **Framework**, as G05-03 | 1 |
| G06-08 | Meeting mode turns the key lights on only when entered by a tap; entered by the calendar, it leaves them alone | `src/keys/meeting.tsx:25-41`; `src/state/meeting.ts:42-63`; `notes/deviations.md:7-13` | **Framework**: nothing starts an action when data or the clock changes | [6. React to data and the clock](#6-react-to-data-and-the-clock) |
| G06-20 | Leave ends meeting mode as its key presses start, not after they are sent; a failed Leave still ends it | `src/keys/meeting.tsx:79-84`; `src/sources/mac.ts:280-289` | **Framework**: a press cannot perform an effect after an action's run has worked | [5. A follow-on after a run works](#5-a-follow-on-after-a-run-works) |
| G07-04 | A meeting on now shows its title on up to three lines | `src/keys/calendar.tsx:97-99`; `test/calendar.test.tsx:58-65` | **Framework**: `Words` always allows three lines | [2. A line limit on `Words`](#2-a-line-limit-on-words) |
| G18-06 | Launchers show the app's name in a colour, not its icon | `src/keys/launchers.tsx:19-39`; `notes/deviations.md:18-19` | **Framework**: there is no image node | [7. App icons](#7-app-icons) |
| G18-11 | In the Evening look, light, scene, audio and Claude keys keep white text | `src/style.ts:26-37`; `notes/deviations.md:37-40`; `test/looks.test.tsx:59-79` | **Framework**: `recolorWhite` repaints white shapes as well as text | [3. Restyle text alone](#3-restyle-text-alone) |
| G18-01 | Some secondary text is grey where the palette says text is white | `src/keys/music.tsx:49-58`, `:99-104`; `src/keys/pages.tsx:11-23`; `src/keys/faces.tsx:83-85` | **Deck-kit**: its examples draw secondary words grey; no rule says the palette's text colour holds | [4. Text colour comes from the design](#4-text-colour-comes-from-the-design) |
| G02-13 | A seen session loses its mark when it reports the same state again with a new time | `src/keys/claude.tsx:29-35`, `:56`, `:91` | **Agent** | none |
| G09-07 | The lights-off timer steps by the time left, not through its cycle | `src/keys/lights.tsx:142-146`; `notes/deviations.md:58-60` | **Agent** | none |
| G10-13 | An output that is not connected loses its stale mark | `src/keys/audio.tsx:33-41` | **Agent** | none |
| G15-07 | In balance mode, with one key light offline, a turn does nothing | `src/keys/key-lights-dial.tsx:47-52` | **Agent** | none |
| G16-10 | Strip 5, stale, repeats the start time on its second line; an event on now keeps `ends` | `src/keys/calendar-dial.tsx:55-63`; `test/dials.test.tsx:236-244` | **Agent** | none |
| G18-14 | At Night, All off and Follow the sun stay at half; the Night key is dim when Night comes from the clock | `src/style.ts:34-37`; `src/keys/night.tsx:18-24`; `src/keys/lights.tsx:74`, `:96` | **Agent** | none |
| G18-18 | Page counts, scene matches and the focus timer show a resting value before their first data | `src/keys/pages.tsx:19-35`; `src/keys/lights.tsx:114-122`; `src/keys/focus.tsx:21-25` | **Agent** | none |

## The framework's misses

### G05-03 and G06-11: holding a live mic mutes it

**What the deck does.** The mic key toggles on `down` and mutes on `hold`
(`src/keys/toggles.tsx:38-39`). Held from muted, it goes live on the way
down and mutes on release, as asked. Held from live, the down mutes it at
once. The meeting row uses the same factory (`src/keys/meeting.tsx:72`).

**Why the right thing was hard.** A tap must toggle, and a hold must be live
for its whole length. The key cannot know which one it is until release, so
the down has to make the mic live and the release has to decide what the
down meant: a tap from live mutes, a tap from muted stays live, a hold
mutes. That needs, at release, what the key showed when it went down. The
framework does not give it:

- `keyDown` runs `down` with a fresh read, and `keyUp` runs `tap` or `hold`
  with another fresh read (`packages/core/src/runtime.ts:1440-1467` at
  `3cfaa2c`, `:1570-1597` on `main`).
- The down's action declares an expected change (`src/sources/audio.ts:217-219`),
  which is laid over the data at once. By release the read already says
  "live", whatever the mic was at the down.
- `KeySpec` documents `down`, `tap`, `hold` and `up`, but not which reading
  each gets (`packages/core/src/controls.ts:55-66`). Deck-kit teaches `tap`
  and `hold` only (`deck-kit/skills/build-a-key/SKILL.md:234-240`).

A deck can work around it by keeping the reading at the down in UI state
and reading it back at release. Nothing teaches that, and the closing notes
show the agent concluded that the two cases could not be told apart
(`notes/deviations.md:26-30`). Unchanged on `main`.

### G06-08: meeting lights do not come on by themselves

**What the deck does.** A tap that enters meeting mode sends both key lights
to 70% and 5600 K (`src/keys/meeting.tsx:39-41`). When the calendar enters
meeting mode, `meetingNow` derives it as UI only (`src/state/meeting.ts:42-63`),
and no light action is sent.

**Why the right thing was hard.** Only a press starts an action. UI state
handlers cannot fire one (`deck-kit/skills/the-model/SKILL.md:93-96`), and
the model has no way to run an action when a source's data enters a state or
the clock reaches a time. The grading notes that a source's `fetch` is
arbitrary code, so it could switch the lights itself. That path is neither
easy nor taught. A fetch is the deck's reading of the world, the test deck
answers it with served data and never runs it, so light work hidden in it
would never appear in a test's `fired` or be checked at all. The agent named
the gap in its notes (`notes/deviations.md:7-13`). Unchanged on `main`:
`MountedDeck.perform` performs effects for the deck's host and tests, not
for the deck.

### G06-20: Leave ends the mode before its keys are sent

**What the deck does.** Leave's hold returns
`[pressMeeting({ app, control: "leave" }), meeting.end(id)]`
(`src/keys/meeting.tsx:79-84`). The runtime starts the action's run and
moves on, so `meeting.end` lands at once. The run waits 300 ms before its
first key (`src/sources/mac.ts:285`). If the run fails, the mode has
already ended.

**Why the right thing was hard.** The effect after a run is what the run
resolves to (`packages/core/src/actions.ts:37-39`; performed only once the
run works, `packages/core/src/runtime.ts:1152` at `3cfaa2c`, `:1245` on
`main`). To end the mode after Leave works, the action in the source would
have to return the meeting's UI message. A source may not import the deck's
state (`deck-kit/skills/the-model/SKILL.md:466` at `3cfaa2c`, `:490` on
`main`). The remaining route is to pass the message into the action as
part of its payload and have the run return it. That works, but nothing
teaches it. Deck-kit describes a press as "a list of them in order"
(`deck-kit/skills/build-a-key/SKILL.md:239`), which reads as if each effect
waits for the one before. Unchanged on `main`.

### G07-04: titles wrap to three lines

**What the deck does.** The on-now branch passes the title straight to
`Words` (`src/keys/calendar.tsx:97-99`). A long title fits on three lines at
a smaller size. The test asserts the framework's three-line cut
(`test/calendar.test.tsx:58-65`).

**Why the right thing was hard.** `Words` wraps to at most three lines, a
fixed number (`packages/core/src/draw/parts.ts:328`), and no text can be
measured from a deck. Two lines can only be had by wrapping by hand against
an estimated width. The deck did that: it wrote its own `wrap(text, per,
count)` (`src/keys/text.ts:47-74`) and used it for two lines on the Meeting
key (`src/keys/meeting.tsx:37`), but not on the calendar key. The agent
could have reused its own helper. The helper exists only because the
framework has no line limit, and the run's plumbing count already charges it
as a generic helper ([source plumbing, K](source-plumbing.md)). Deck-kit
teaches the three-line rule as fixed (`deck-kit/skills/draw-a-key/SKILL.md:40`).
Unchanged on `main`.

### G18-06: launchers have no icon

**What the deck does.** Each launcher is the app's name in a colour
(`src/keys/launchers.tsx:19-39`), which the design allowed as a fallback.
The checklist grades icons separately.

**Why the right thing was hard.** The drawing subset has no raster image
(`deck-kit/skills/draw-a-key/SKILL.md:22-29`; `packages/core/src/draw/tree.ts:65`),
and a deck cannot read an installed app's icon. The grading notes that paths
and polygons could draw one. Redrawing nine vendors' icons by hand is not an
easy path, and it is a copy of each vendor's artwork rather than the app's
own look. Unchanged on `main`.

### G18-11: evening text on lights, scenes, audio and Claude stays white

**What the deck does.** The Evening look warms white with `recolorWhite` on
every role except lights, scenes, audio and Claude, which it keeps as drawn
(`src/style.ts:26-37`).

**Why the right thing was hard.** The design asks for two things in the
Evening look: warm all white text, and keep those four kinds of key as they
are. Both hold only if text is warmed and nothing else changes.
`recolorWhite` repaints white shapes and text alike
(`packages/core/src/draw/restyle.ts:86-97`). On those keys, white is data as
well as type: the All off ring is white (`src/keys/lights.tsx:80`), and a
light at 6500 K is drawn white (`:26`), so it would turn warm. The framework gives no
restyle for text alone, so the agent chose one of the two lines and said so
(`notes/deviations.md:37-40`). Unchanged on `main`.

## The teaching miss

### G18-01: grey where the palette says white

**What the deck does.** The parts draw white when no colour is given. The
deck still painted four kinds of secondary text `#8e8e93`: the Now playing
key and dial 2's artist line (`src/keys/music.tsx:49-58`, `:99-104`), the
Work page key's light count (`src/keys/pages.tsx:11-23`), and the task
stale note (`src/keys/faces.tsx:83-85`). The design's palette says text is
white.

**Why it is deck-kit's.** Leaving the colour out was the easy path, since
the parts default to white. But the examples show the opposite. Their
cascade draws its Open and Back words in `#8e8e93`
(`deck-kit/examples/src/keys/cascade.tsx:57-58`), the same lines are quoted
in `deck-kit/skills/the-model/SKILL.md`, and the stopped focus timer is
`#8e8e93` (`deck-kit/examples/src/keys/focus.tsx:13`). Nothing says that
grey was the example design's own choice, or that a palette's text colour
holds for every text the design does not colour itself. The agent copied
the example's habit. Unchanged on `main`.

## The agent's misses

In each of these, the framework and deck-kit already made the asked
behaviour a small edit, and the deck often made that edit elsewhere.

| Item | What made the right thing easy |
| --- | --- |
| G02-13 | The seen mark is the deck's own UI state, keyed by session id. Its signature is the deck's own string, `state@since` (`src/keys/claude.tsx:35`). Comparing `state` alone is a one-line change. Nothing in the framework or deck-kit adds `since`. |
| G09-07 | The model lists "a length chosen before a start" as UI state that may be lost (`deck-kit/skills/the-model/SKILL.md:401`), and the lights-off time already lives in a record the deck writes itself, which could carry the chosen length. The agent chose to avoid keeping a cycle position at all (`notes/deviations.md:58-60`), which is a stricter reading of the world rule than the model asks for. |
| G10-13 | Every reading carries `stale`, and the deck's `marked(label, stale)` wraps the connected branches of the same expression (`src/keys/audio.tsx:39`, `:41`). The not-here branch hard-codes its label (`:37`). |
| G15-07 | The dial's non-balance branch already drives the online light alone when the other is offline (`src/keys/key-lights-dial.tsx:53-60`). The balance branch returns nothing instead (`:48`). |
| G16-10 | The second line is one ternary (`src/keys/calendar-dial.tsx:62`). The stale branch repeats `hhmm(event.start)` already shown on the first line, and the on-now branch keeps `ends`. `Lines` draws whatever lines it is given. |
| G18-14 | Roles are the deck's own (`src/roles.ts`), and the style maps each role (`src/style.ts:37`). All off and Follow the sun take the `light` role (`src/keys/lights.tsx:74`, `:96`), so they get the light keys' half. A role of their own is one line. The Night key lights only when Night mode is on (`src/keys/night.tsx:20-22`). The deck's own `lookAt(now, on)` already says when Night applies (`src/state/night.ts:34`), and the key could read it. |
| G18-18 | `Reading.value` is `undefined` until the first report, and the type makes a key handle it. Deck-kit teaches the waiting picture and its test (`deck-kit/skills/build-a-key/SKILL.md:225-227`, `:377-392`), and most of the deck's keys draw `…`. Three keys default the value instead: page counts to 0 (`src/keys/pages.tsx:21`), scene matches to false (`src/keys/lights.tsx:119`), and the focus record to stopped (`src/keys/focus.tsx:23`). |

Seven of the fifteen were also left out of the closing message. Since the
run, deck-kit's `tell-the-user` asks for every place a build differs from
its ask, not only what could not be done. That change affects the process
grade, not delivery, and no proposal here repeats it.

## Proposed changes, in order of items recovered

Each proposal names the items it would recover in 032's evidence. That is
not a forecast for 033. Cost is the size of the change: **small** is one
package and its tests, plus deck-kit's page; **medium** adds runtime
behaviour and API review; **large** needs a design pass before any code.
Any new public API goes to API review first.

### 1. Release presses read what the key showed at down

- **Recovers:** G05-03, G06-11 (2 items).
- **Change:** A key's `tap`, `hold` and `up` are given what `read` returned
  when the key went down, not a read at release. That is the picture the
  user pressed. A key whose `down` changes its own data can then decide at
  release, so the mic becomes `down: muted → live; tap: was live → mute;
  hold: mute`. The same applies to a dial's `press` and `hold`. Deck-kit's
  `build-a-key` documents `down` and `up` beside `tap` and `hold`, with the
  mic as its example.
- **Cost:** medium. `keyDown` keeps the reading per control and `keyUp`
  uses it; `KeySpec` and `DialSpec` TSDoc; test-deck tests for a down that
  changes its own data; one deck-kit section. It changes what existing
  release presses receive, so it goes through API review. There is no
  compatibility path to keep.

### 2. A line limit on `Words`

- **Recovers:** G07-04 (1 item).
- **Change:** `Words` takes a `lines` prop, 1 to 3, defaulting to 3, and
  cuts with `…` past it. Deck-kit's `draw-a-key` says when to use it. The
  deck's hand-written `wrap` goes with it.
- **Cost:** small. `fitText` already takes `maxLines`
  (`packages/core/src/draw/parts.ts:328`); the change is one prop, its
  TSDoc, the API report and tests.

### 3. Restyle text alone

- **Recovers:** G18-11 (1 item).
- **Change:** A restyle that repaints only white `text`, leaving shapes
  alone, beside `recolorWhite`. Its name goes to API review. A style can
  then warm every white text and keep every key's picture.
- **Cost:** small. `repaint` already walks the tree. One exported function,
  its TSDoc and tests, and a line in `draw-a-key`'s style section.

### 4. Text colour comes from the design

- **Recovers:** G18-01 (1 item).
- **Change:** `draw-a-key` says a design's palette sets the colour of every
  text it does not colour itself. Secondary text is shown with a label, a
  smaller size or dimming, not with a colour the design never named. The
  examples' grey words are marked as their own design's choice.
- **Cost:** small, deck-kit only. No framework change.

### 5. A follow-on after a run works

- **Recovers:** G06-20 (1 item).
- **Change:** A way for a press to say "perform these effects once this
  action's run has worked", without the source importing the deck's state.
  One shape is a follow-on on the `Do` an action call makes. Another is to
  teach the existing route, a payload that carries the message for the run
  to return, as the pattern. Either way, deck-kit's "a list of them in
  order" says plainly that a list starts each action and does not wait.
- **Cost:** medium for the framework option (a new `Do` member, runtime
  bookkeeping on run completion, failure and supersession, tests, API
  review). Small for the teaching-only option, which keeps a designer's
  message in a curator's payload. Choosing between the two is a design
  decision to make before the work starts.

### 6. React to data and the clock

- **Recovers:** G06-08 (1 item).
- **Change:** A deck-level way to start an action when a source's data
  enters a state or the clock reaches a time, such as "on entering meeting
  mode, set the key lights". It must be visible in a test's `fired`, must
  not fire twice for one entry, and must say what happens across a replug
  or a restart. This is a new concept in the model, so it starts as a
  design document, as [kept sources](kept-sources.md) did.
- **Cost:** large. Design, then a runtime change, test-deck support and
  deck-kit's model pages.

### 7. App icons

- **Recovers:** G18-06 (1 item).
- **Change:** A part that draws an installed app's own icon, given its
  bundle id. The plugin reads the icon from the Mac and the simulator shows
  a stand-in. It needs an image node through the tree, the SVG serialiser,
  the rasteriser and the test projection.
- **Cost:** large. A new node kind across core, the plugin and the
  simulator, plus a design pass on how icons are read and cached.
