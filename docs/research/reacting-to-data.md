# Reacting to data: what a deck does when it enters a state

**Design for #301, begun 2026-11-12; updated 2026-11-14.** The meeting-light
scenario below develops the use case described in
[delivery misses, proposal 6](delivery-misses-032.md#6-react-to-data-and-the-clock).
The underlying run 032 evidence is not published at this revision; this note
states its example requirements directly rather than relying on that evidence.
Reactions and continuity of their items through a push are the
selected behavior for #301. This document explains that choice, its costs,
the public contracts under review, and the limits that remain. [Section 6](#6-how-a-test-shows-it)
defines the behavioral checks, and [Limits](#limits) describes the boundaries
that the product still has. Due work is a separate design
in [owed work](owed-work.md), not an API supplied by this change.

The short answer:

- **It is a framework concept.** No deck can do it cleanly
  with what exists or with what is being built. A fetch must not change the
  world and cannot read UI state. Due work only sees kept data, and meeting
  mode is derived from fetched data, UI state and the clock. A looping run
  has to be started by a press. [The options](#3-options) include leaving it.
- **A reaction is a press the deck makes itself.** `reaction({ read, enter })`
  reads the view as a key does and returns an item, as a container's `shows`
  does. When the item changes to a new one, the deck performs `enter`, as it
  performs a tap. The deck lists its reactions in `defineDeck`. It reads the
  same data, UI state and clock a key reads, and returns the same effects a
  press returns. Its comparison records are [transient hand-over evidence under
  #369's chosen design](push-hand-over.md#4-comparison-memory-lifecycle-and-the-clock).
- **Within a running deck, an item change enters once.** Staying in an item,
  redrawing, stale data and a replug do not enter again. A start or reinstall
  learns its starting points without entering them. A push continues matching
  items instead; it can still repeat or miss entries under the seven conditions
  in [the push limits](#known-limits-at-a-push).
- **Two concepts, not one.** Due work is owed: its moment is kept data, it
  survives a restart, and work found past due is performed late. A reaction
  is not owed: its item history is transient, lost at a restart,
  and a state found at the start is a starting point, not an entry. One
  concept would need a switch between those two rules. The test between them
  is one question: must it happen even if the deck was not running when the
  state began? If yes, it is due work.
- **A test sees it in `fired`**, as it sees a tap's actions. `advance` to
  11:30 and `fired` holds the two `setLight`s. No new testing member is needed.

## Evidence

| Evidence | Location |
| --- | --- |
| The model and its vocabulary | `BRIEF.md`, "The model"; `deck-kit/skills/the-model/SKILL.md`, “UI state, its owner and its lifetime” |
| Meeting scenario background | `docs/research/delivery-misses-032.md`, proposal 6; historical context, not validation of this design |
| The designs this sits beside | `docs/research/kept-sources.md` (§3 push hand-over, §4 writes, §7 test deck) and `docs/research/due-work.md` (§5 and its hand-over dependencies), the design for kept obligations at a moment |
| What can start an action today | `packages/core/src/runtime.ts`, `MountedDeck.perform` and `Running.performAfterRun`; `packages/core/src/world.ts` (the World port contract) |
| The closest existing shape | `packages/core/src/controls.ts`, `ContainerSpec.shows`; `packages/core/src/runtime.ts`, `Running.nextDue`, `fireDue`, `advanceTo` and `resolveContainers` |
| Replug | `packages/core/src/runtime.ts`, `Running.replugged` (refetch while retaining data) |
| The surface's wake | `packages/stream-deck-app/src/surface.ts`, `hostInspectableDeck` scheduling from frames and `nextDue` |
| Push | `packages/plugin/src/live/shell.ts`, `DeckWorker.retire`, `settle` and `stop`; `packages/plugin/src/live/protocol.ts`, `ToWorker` and `FromWorker` |
| What the test deck records | `packages/testing/src/index.ts`, `TestDeck.fired`, `startDeck` and its recording world's unanswered fetch for an unserved source |
| Places | `packages/testing/src/places.ts` (`PLACES`, `made-in-its-place`) |
| Run 032 evidence | Not published at this revision. The scenario and expected outcomes below are stated independently; this note supplies no claim of reproducing or regrading that run. |

## 1. The meeting scenario

Consider a deck with these requirements:

- Meeting mode can begin through a press or when the calendar and clock show
  an accepted Work meeting with a video link. A local choice can dismiss it.
- On each entry, both key lights are set to 70% at 5600 K. Leaving the mode
  changes nothing back.
- The Meeting key and its row appear on Work; Home has neither. The entry
  must set the lights even while Home is showing.
- Starting the deck while the mode is already on must not set the lights
  merely because that state was found at startup.

A control can derive the mode from calendar data, local UI state and the clock.
That changes its picture as a meeting begins, but drawing performs no world
change. A press can return the light actions; a calendar or clock transition
needs a separate path to the same entry effects.

The polling examples below assume a 60-second calendar cadence. These are
requirements and inputs for the design example, not claims about unpublished
run artifacts. The executable framework tests named in §6 establish the
runtime contracts used to meet them.

## 2. What reacting is

A reaction is a change to the world that the deck makes because what it reads
entered a state. Three properties follow, and the design keeps all three:

- **The state is anything a key can read.** Meeting mode is fetched data
  (the calendar), UI state (started or dismissed by hand) and the clock.
  Nothing about it is kept across a restart, and nothing should be.
- **It is an entry, not a level.** The lights are set once when the mode
  comes on, not again on every beat the mode stays on. Leaving and entering
  again is a second entry: a tap on Done, then a tap on Meeting, sets the
  lights again.
- **Nothing is owed afterwards.** The lights stay as set, and leaving does
  not put them back. If a deck needed the change undone later, that would be
  owed work, which the BRIEF's rule puts in the world as data: a kept source,
  with [due work](due-work.md) where the undoing falls at a moment.

That last property is what keeps the BRIEF's rule intact. UI state still owes
the world nothing. A reaction may read UI state and change the world, but what
it does is complete once performed, as a tap's actions are.

## 3. Options

| Option | What it costs | Verdict |
| --- | --- | --- |
| **A. Leave it.** Teach that a deck sets the lights on a tap only. | The calendar-driven entry requirement remains unmet; the designer must return that limitation. | Rejected. |
| **B. A fetch that acts.** The calendar's `fetch` sets the lights when it sees a meeting start. | A fetch hears from the world and must not change it (the World port contract in `packages/core/src/world.ts`). The test deck answers fetches with served data and never runs them, so the lights would never appear in `fired` or be tested. A source may not import the deck's UI state (the places rule `sources-know-nothing-of-the-deck`), so the fetch cannot see a mode turned on by hand or dismissed with Done. With the example's 60-second cadence, so the lights would lag the Meeting key by up to a minute. With no memory it acts on every poll; with memory in a module variable it is hidden state that a test cannot reach. | Rejected: it breaks the model. |
| **C. Ask for a press.** A tap sets the lights; entering by itself does not. | Already the case. It does not do what was asked. | Rejected as the answer. |
| **D. Due work.** A kept source holds "the lights were set for this meeting", and its `due` sets them at the meeting's start. | `due(data)` sees only the kept source's own data ([owed work §4](owed-work.md#4-the-design)). The meeting's start is in the fetched calendar and the mode depends on UI state, so `due` cannot know either. A source's fetch cannot write a kept source, and a UI handler cannot fire an action, so nothing can copy the start into kept data except a run, which needs a press. Widening `due` to read the view would perform the lights late after every restart mid-meeting, contrary to the startup requirement in §1. | Rejected: it cannot see the state. |
| **E. A watching run.** A long-running action watches the calendar in its run and sets the lights at each start. | A press must start it. A restart or a push ends it ([kept sources §3](kept-sources.md#3-where-it-lives)). A run cannot read UI state, so it cannot see a tap or a Done. | Rejected. |
| **F. Handlers that act.** A UI state handler may return effects. | Breaks the rule that a handler is pure and UI state owes the world nothing (the “UI state, its owner and its lifetime” section of `deck-kit/skills/the-model/SKILL.md`). It also misses the case that matters: entering by itself is not a message at all, but the clock passing a meeting's start. | Rejected. |
| **G. Effects on a container's showing.** A container gains a member performed when `shows` returns a new item. A meeting row could return `"meeting"` exactly while the mode is on. | Containers are resolved only for the page showing (`Running.resolveContainers` in `packages/core/src/runtime.ts`), and the meeting row is on Work only. A meeting that starts while Home shows,  would not set the lights. It ties a change to the world to where a row of keys is drawn. | Rejected. |
| **H. A reaction.** The deck lists reactions. Each reads the view and returns an item; the deck performs its `enter` when the item changes to a new one. | The author adds one definer and one deck list. The runtime tracks another read after changes and uses the existing press path and `fired`. Continuity through a push also needs history transfer, a host clock and read analysis; their cost is weighed below. | **Recommended.** |

H supplies the missing entry behavior. Its cross-push continuity has additional costs, described under [push history](#push-history-and-its-cost). It keeps the three
properties of §2, and it puts both entries, by a tap and by itself, on one
path, so one test proves both.

## 4. The design

### Saying it

A reaction reads like a key and enters like a tap:

```tsx
// src/keys/meeting.tsx
/** The key lights as a meeting wants them on entering: 70 % at 5600 K. */
const LIGHTS_FOR_MEETING = { on: true, brightness: 70, kelvin: 5600 } as const;

/** Entering meeting mode, by a tap or by itself, brings both key lights up. Leaving changes nothing back. */
export const meetingLights = reaction({
  name: "meetingLights",
  read: (view) => (meetingNow(view.data(calendar).value, view.state(meeting), view.now).on ? "meeting" : undefined),
  enter: [setLight({ light: "keyL", ...LIGHTS_FOR_MEETING }), setLight({ light: "keyR", ...LIGHTS_FOR_MEETING })],
});
```

```ts
// src/deck.ts
export default defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [work, home], reactions: [meetingLights], … });
```

- **`read(view)`** returns the item the deck is in, or `undefined` for none.
  It reads exactly what a key's `read` may: data, the deck's UI state, the
  page and the clock. Like a container's item, it is a string or a number
  and is compared with `===`, so what counts as one entry is explicit.
- **`enter`** is what a key's `tap` is: effects, or a function of the item
  and the view that returns them. The deck performs it when `read` returns a
  defined item different from the one before.
- **`name`** identifies the reaction to both the log and the next build. It
  defaults to the file and line containing `reaction(...)`. Stable, distinct
  explicit names preserve that identity when source lines move.

The Meeting key's tap shrinks to the mode alone:
`tap: ({ on, event, anchor }) => (on ? meeting.end(event?.id ?? "") : meeting.start(anchor?.id ?? ""))`.
The reaction then sets the lights for both entries. If the tap kept its own
`setLight`s, a tap would set the lights twice; the tap test below shows that
at once, since `fired` would hold four actions.

The item says what one entry is, and the deck chooses it. `"meeting"` makes
two back-to-back meetings one entry, which is "entering meeting mode". An
item of `event.id` would set the lights again at each new meeting. A deck that
wants to react to leaving returns a defined item for the off state too, such
as `"off"`; there is no separate `leave`.

### When the deck reads a reaction

- **After every event the deck handles**: an input, a `perform`, a page
  flip, a source's report or failure, a feed's events, a run's outcome, an
  expiry, and the end of a clock walk. Reading is tracked as a control's is,
  so a reaction is read again only when something it read changed.
- **After that event's own effects.** A tap's `meeting.start` is applied,
  then the reaction reads the mode as on and performs the lights. In `fired`
  a tap's own actions come first, then the reaction's.
- **In the order `reactions` lists them.**
- **Its effects are part of the same event**, so after them the deck reads
  the reactions again. Within one event a reaction enters at most once. If
  its own effects, or another reaction's, would make it enter again, the deck
  does not perform it a second time and logs
  `the reaction meetingLights: entered again within one event; not performed`.
  This stops a reaction whose effects flip its own item from looping.
- **A reaction that read the clock makes the next beat due**, as a container
  on the page showing does (`Running.nextDue`), so a surface wakes for it
  (`hostInspectableDeck` in `packages/stream-deck-app/src/surface.ts`). That beat is a wake, not a step:
  a walk does not stop on it (next section).

### Once per entry

The deck holds each reaction's last item, in memory, for as long as the deck
runs. It performs `enter` only for a change to a defined item. So:

- **Staying in a state does nothing.** Every beat of a meeting reads
  `"meeting"` again.
- **A stale source does nothing.** A failed fetch keeps the reading's value
  and marks it stale, so the item does not change. A reaction reacts to the
  data the deck shows, expected changes included, and not to `stale`.
- **A replug does nothing.** Sources are fetched again, but each keeps its
  reading until the new report (`Running.replugged`). Only a report that
  really changes the item enters it.
- **What the deck learns is not a change.** When the deck starts, its sources
  have not answered. The first data a polled or kept source reports after the deck starts
  is something the deck learns: every reaction that read that source takes
  what it now reads as its starting point, without entering it. A kept
  source's load counts as its first report. A press before the first report
  still enters, since a press is a change. A feed instead starts with empty
  data at its first connection attempt; its later events can enter, including
  after an initial connection failure.
  A matching push instead compares later observations with the transferred point.
- **A clock walk reacts to where it ends.** The deck reads its reactions once
  at the end of an `advanceTo` walk, with the clock at the target, not at the
  steps on the way. A surviving worker advanced from 11:20 to 11:45 enters
  meeting mode at 11:45; a walk across the whole meeting ends off and does
  nothing. Whether macOS sleep leaves that worker alive is unobserved: a
  restarted worker instead learns a starting point. The device check in
  Limits distinguishes those cases. This is the rule
  [owed work question 5](owed-work.md#9-open-questions) recommends for due
  work, so one rule covers both.
- **A reaction listed twice is refused**: `mountDeck` throws, since it would
  enter twice for every entry.

### Replug, restart, push

| Event | What the deck remembers | What is performed |
| --- | --- | --- |
| Replug | Everything: the worker and its memory stay | Nothing, unless a new report really changes an item |
| Plugin restart (app quit, crash, login, reboot) | Nothing: the last items go, as UI state goes | Nothing for what the deck finds. Each first report is a starting point, so a restart mid-meeting does not set the lights, as required in §1 |
| Push | Retired reaction items and report evidence travel to the new build; control UI state and the selected page do not | A matching name and read can continue after its source data catches up. Changed or unidentifiable reads start fresh with a reason. A failed predecessor starts fresh. An unanswered retirement waits for the old worker to stop before the new reactions start fresh; a late answer is ignored. The limits below apply |
| Reinstall | As a restart | As a restart |
| Simulator page reload | As a restart | As a restart |
| Clock jump in a surviving worker | Everything | An entry where the walk ends, once; none for a state entered and left during the jump |

### Push history and its cost

The chosen rule continues matching reactions from the old build's last eligible
item. Without that point, a new build can repeat an entry the old build already
performed, or miss one that arrived only in the new build during preparation.
For example, the old calendar still reports no meeting while the new connection
has already reported one: using that new value as a starting point loses its
entry. Conversely, a new connection that still reports no meeting can later
enter a meeting already handled by the old connection. One shared host clock
orders observations even when the polls have different schedules.

The cheaper rule is to discard history and use each source's first successful
report after commitment as a starting point. It avoids those stale-start repeats
without a retire reply or read identity. It also discards a genuine transition
between the last old report and that first new report, including a meeting that
begins just after the old build retires and is still on when the new report
arrives. With successful polls on schedule that blind interval lasts up to a
cadence; a failed source can take longer. The example calendar polls every 60 seconds. This alternative loses that entry even when no other dependency
is lagging. The chosen rule preserves it when the evidence can be compared,
while accepting the narrower misses and repeats below. Neither rule guarantees
an entry for every real-world transition.

The concrete boundary is exercised by
`reaction-handover-contract.test.ts`, “observes the entry lost by taking the
first post-commit report as a starting point”. The old build reads off at :00
and retires at :20; the new build commits at :21 and receives its first on
report at :22. With the carried off point it performs one meeting entry;
with a fresh starting point it performs none. No earlier build performed that
entry. This is a controlled counterexample to the cheaper rule, not an estimate
of how often a user pushes near an entry.

The recommendation prefers preserving that observed transition while the
user edits a running deck. It is a product trade, not a demonstrated frequency
advantage: no measurement says how often that entry is recovered compared with
the repeats caused by a local dismissal resetting. On the meeting deck, Done
can make the old item absent; pushing during that meeting can then set both
lights again. The cheaper rule would absorb that on value as its new starting
point and avoid that repeat. History retains the transition at :22 above at
the cost of that repeat, the compiler and host contracts below, protocol 11's
shell reinstall and all seven push limits. If avoiding repeated light changes
after Done matters more than recovering entries within the calendar's
60-second polling gap, the cheaper rule is the better choice for that need.
The current choice accepts the former cost; it does not establish that history
is necessary to satisfy the original already-on-at-push example.

Continuity costs a cloneable token, a retire reply within the predecessor's
one-second grace, the public host operations in §9, and dependency analysis of
reaction reads. The plugin therefore includes TypeScript 6.0.3 as a runtime
dependency, loaded for deck builds rather than shell startup. Later edits to
captured objects are outside that analysis: captured values are treated as
fixed at declaration.

Read analysis is a choice with cheaper alternatives:

| Alternative | Cost or behavior sacrificed |
| --- | --- |
| An explicit stable key, checked only for equality | The author must change it whenever a read, helper, captured constant or source contract changes meaning. Forgetting keeps an old item under a new meaning and can perform or suppress the wrong entry. A stable diagnostic name alone has this same problem |
| A version supplied by the author in addition to `name` | Avoids TypeScript, but adds another public identity and an update obligation to every meaningful read edit; it cannot check that the version was changed |
| The containing bundle or module's output hash | Existing build output is cheap evidence, but an unrelated entry action, picture or declaration also changes it and discards valid continuity |
| Dependency-based analysis | Costs the compiler and has the conservative capture limits below, but separates meaningful read changes from unrelated edits automatically |

The selected analysis keeps a defined identity through unrelated effect changes
and changes it for captured constants and source contracts; these distinctions
are asserted in `reaction-identity.test.ts`. It does not claim complete
JavaScript execution analysis. An explicit key would trade those automatic
checks for a convention, while a bundle hash would frequently choose a fresh
start for an unchanged read. Either is a smaller implementation, with the
stated continuity cost. No new key/version member is introduced.

The package comparison measured the plugin and four framework packages
without and with dependency-based read analysis. The before artifacts came
from `1e6386a`; the after artifacts were built from working sources based on
`157733d`. These are the saved comparison snapshots, not measurements of
`ffec185` or the changes described here:

| Quantity | Before | With read analysis | Ratio |
| --- | ---: | ---: | ---: |
| Plugin npm archive | 67,410 bytes | 73,987 bytes | 1.098× |
| Four framework archives | 252,329 bytes | 270,309 bytes | 1.071× |
| Packed runtime dependencies | 5,624,997 bytes | 10,158,831 bytes | 1.806× |
| Installed file contents | 17,131,074 bytes | 41,556,835 bytes | 2.426× |
| Median warm-cache clean installation | 0.415868 s | 0.429044 s | 1.032× |

Those figures used Node 24.14.0 and npm 11.21.1 on one machine. Each installation
median used three fresh destinations, local archives, a seeded lockfile, a warm
offline cache and disabled installation scripts. Downloads and Stream Deck app
installation were excluded. Runtime dependency size sums distinct platform
archives, including esbuild; installed size sums regular-file lengths. These
conditions do not describe a cold network installation.

### Comparing a continued item

The build follows a read's helpers, fixed captures and source contracts. An
unrelated entry action does not change that identity. Captured destructuring
follows its initializer; a mutable or reassigned binding, an enclosing factory
parameter or an unresolved import supplies no identity. Such a reaction starts
fresh on every push. Names must also be unique. Two reactions sharing a name,
including unnamed instances made at one call site, cannot continue history.
Moving a default file-and-line name or moving captured definitions between
files can also start fresh.

The host passes the retired token unchanged, including across structured
cloning. Both mounts use the same observation clock, separate from the deck
clock's simulated walks. An observation must be strictly later than the carried
point. At an equal timestamp it enters nothing and the point remains pending;
only a later tracked observation can compare it. If none happens, that entry
is not recovered. Source reports keep their own times: a clock tick or failed
poll cannot date cached data anew.

This ordering cannot use the last drawn deck time alone. Two fetches may
complete at host times :00.100 and :00.101 while neither surface has yet called
`advanceTo`; both mounted clocks still equal :00.000 and both views read the
same beat. `reaction-handover-contract.test.ts`, “orders two asynchronous
reports while both deck clocks remain at mount time”, requires the :00.101
report to enter after the carried :00.100 point. A deck-clock timestamp would
treat them as equal. `MountOptions.now` is host-side observation metadata, not
a fourth input to an authored read: timers, animations and `view.now` still
use the single deck clock defined by BRIEF.md. The host dates I/O between those
clock updates without advancing simulated time. A standalone mount that does
not exchange history can omit it and use its exact deck clock.

Two hand-over calls describe different host situations. `handover.commit()` with no token
is an initial mount or reinstall with no expected predecessor. The separate
`handover.commitWithoutHistory(cause)` reports that an expected reply was lost and must
name why every reaction starts fresh, after its required reads succeed. The
data comparison starts afresh in both cases; there is no claim of a different
entry policy. Keeping the cause mandatory on the failure path prevents a host
from silently presenting a failed hand-over as a cold start, and keeps history
token validation separate from JavaScript cause validation. A token-or-cause
union would make the call shorter but combine those boundary jobs. The
explicit pair is retained; it adds no retry of failed entry effects.

Retirement ends new automatic entries, not the requested work already admitted.
If a press starts `record().whenWorked(setLight(...))`, a successful record
inside the grace still performs its returned effects and then its follow-on.
Each effect set retains the normal admission/refusal logs. After stop neither
set performs; work still open is aborted under the host's existing bound.
`reaction-boundaries.test.ts` checks that retirement suppresses a later automatic
entry while a serial result and `whenWorked` both remain performed.

The plugin waits up to one second for a retirement reply. If it receives no
reply, it cannot assume the old runtime processed retirement. It stops and
joins that worker's native termination before sending the new deck
`handover.commitWithoutHistory("timeout")`. The candidate keeps drawing while its
reactions remain held. After the running acknowledgement, control input waits
for that same hand-over; appearances still reach the mounted surface. A
successful hand-over sends the waiting input to the build that accepted it.
The unanswered-reply path can hold presses for the one-second reply wait,
the stop-message wait (up to 250 ms), and the native join (up to ten seconds).

If that join fails, automatic entries remain held and every waiting input is
refused with `The queued <method> was not delivered because the reaction
hand-over failed: <why>`. Later input to that build receives the same refusal
immediately until a push retries the hand-over. A later termination receipt does
not revive those requests or release that build's reactions. A push of the same
build rejoins that native result; once joined, the build starts with the hand-over
chosen at its acknowledgement, and input received during that join waits under
the same bound. A push of another build rejoins it before its own hand-over.
Neither receives the refused input. If termination remains unconfirmed, the
same refusal rule applies. The shell retains the worker for cleanup throughout.
This prevents both unbounded input retention and automatic work under unconfirmed
ownership.

A late history reply is ignored and cannot change the chosen starting point or commit twice. The existing stop
and termination bounds also govern this wait. They do not extend the reply
deadline or give the old build a renewed run grace. A healthy predecessor that
answers retirement may still finish admitted work within its original grace.

Each source must reach its inherited report boundary by time or matching data.
For a feed, any retained event matching the old last event qualifies; a later
received event also qualifies. Delivery timestamps and counters are local to
each connection and do not identify an event. An empty connection cannot meet
a boundary that names an event. Each met source boundary clears independently;
an unread source's boundary remains for later branches and can cross another
push. A waiting reaction logs once per source. Equal cached data stays usable
after a failed refresh; differing cached data waits for another report. These
rules reduce staggered-poll errors, subject to the limits below.

Kept data adds a storage-order requirement. The predecessor retains file access
through retirement and the covering-save drain, including accepted queues and
saves coalesced in core. The host shares one second from its first retire
request across history waiting, work and saves; zero open runs cannot bypass
a queued save. The host stops the outgoing deck, finishes the bounded file
release wait and delivers evidence before enabling kept reads.
Retirement freezes reaction history immediately; release supplies separate
saved-revision receipts bound to the loaded JSON. Failed saves settle without
retrying. A deadline or unconfirmed release is logged during this hand-over.
The host delivers `"unknown"` when replacing an outgoing deck while an
earlier writer may still save. Late confirmation invalidates possibly
overwritten save evidence without automatically rewriting held values; only a later successful
save establishes new evidence. A carried read compares only after
its required kept loads succeed and have comparable applied revisions. Older
saved data, an unprovable revision, a changed shape or an omitted kept dependency
can instead establish a fresh starting point, logged by cause. These starting
points can absorb an entry during the wait; they do not replay preparation.
A required unreadable source keeps the old point pending. Unknown revision
identity takes precedence over a shape reset, then an omitted dependency, then
a proven older revision. Synchronous accepted work during load is included
before choosing the new starting point; later asynchronous work is a new event.

Inputs and successful reports from another source the reaction read can ask
for a failed kept load again. Clock beats, redraws, failure delivery and reports
outside that read grant no attempt. The storage owner can withdraw this
permission through `canRetryLoad`; that is permission to load data, not a retry
of an entry that failed. Explicit requested runs and already admitted presses
continue under the same grace rules independently of automatic entries.

### Hand-over decision for #369

[Small Option A is chosen](push-hand-over.md#4-comparison-memory-lifecycle-and-the-clock):
only a sufficiently recent report consumes a source floor. Older matching
content can permit a comparison and entry, but leaves the floor live. The
floor and carried comparison records are transient hand-over evidence, not
owned UI state; they introduce no owner or extended UI lifetime. BRIEF's owner
rule holds as written, and A makes no BRIEF change.

[Option B remains deferred](push-hand-over.md#3-concrete-option-b-candidate-deferred).
Any future BRIEF sentence about comparison memory belongs to those contracts
and requires explicit approval if B is pursued. The runtime implements A: an
inherited floor stays live until a report at least as recent arrives.

A new mount initializes the controls' local UI state and its page; a host
can also supply page events, independently
of the history token. If Done suppressed a meeting in the old build, resetting
that suppression can make the new item `"meeting"` while the carried item is
`undefined`. That difference currently enters. A [kept dismissal](push-hand-over.md#does-a-kept-dismissal-already-solve-done)
already covers Done when the preference should persist through restart and
reinstall; it does not provide the same lifetime as transient UI. Limits 1, 4, 5
and 7 and the page case remain open under the selected correction.

### Known limits at a push

A notice identifies a comparison that can expose a limit; it does not prove
that an entry was actually repeated or missed. Limits 2 and 3 are fixed by
retaining the floor; limits 1, 4, 5 and 7 remain under the source-boundary
rules. The sixth concerns a different lifetime.

| Possible result | Condition | Notice |
| --- | --- | --- |
| An entry repeats before and after a delayed event | Repeated feed content matches an older retained occurrence, and another read happens before the newest occurrence arrives | `the reaction <name>: on push: <source> used an earlier matching report` |
| Fixed: previously handled states entered again | An older matching observation no longer clears the boundary, so older differing cached data remains held until a recent report arrives | The earlier-matching-report and waiting notices |
| Fixed: a custom host repeated entries across two pushes | An early prepared third build now inherits the outstanding boundary from the middle build. The plugin serializes activation and avoids this preparation order | The earlier-matching-report notice in the middle build |
| Intermediate and final feed states enter again | A connection several events behind supplies an intermediate event whose receipt time reaches the inherited time, while its latest content still differs | `the reaction <name>: on push: <source> met the report time but may still lag in events` |
| Short branch visits are missed | A branch enters and leaves while a lagging polled dependency awaits its next report. With successful on-schedule polling, the wait fits within one cadence | `the reaction <name>: waiting on push: <source> has not caught up` |
| An item dismissed with Done, or left on another page, can enter again | History continues an old item while local UI state or the page restarts. The first accepted comparison has a different defined item and reads local UI or page state | `the reaction <name>: on push: UI state or page may have restarted` |
| A polled state enters again | A candidate fetch samples before the predecessor enters but is received afterward, clearing the boundary by receipt time before a later poll returns the entered state | The waiting-on-push notice while pending; no receipt-time warning for the polled report |

The UI/page notice is emitted once for that initial differing comparison,
including when it waits for data. A later ordinary local change after a
completed comparison does not emit it. It cannot establish whether the reset,
new data or an explicit preparation input caused the difference.

Commitment starts reactions and checks scheduled due work and protected undo.
As kept reads finish, the successor can check the work owed from its loaded
records. Retirement ends new reaction entries and due admissions, refuses new
protected undo commands and cancels retries. A reversal waiting for its slot
to load stays counted until the read settles or the deck stops. Retirement
prevents it from reaching the service. Saves already issued can settle during
the drain. [Scheduled due work](due-work.md#reactions-remain-ordinary-presses)
shares the event boundaries and ordinary press path with reactions.

The cost of not surviving a restart is that an entry the deck did not see is
lost. A meeting that starts while the plugin is down does not set the lights
when it comes back. That is the point, not a gap: the deck cannot tell an
entry it missed from a state the user has since changed by hand. Whatever must
happen even when the deck was not running is owed, and belongs in a kept
source with due work (§5).

### Failures and refusals

- **A failed run is the run's.** If a `setLight` fails, the deck logs
  `setLight failed: …`, as for a tap. The entry has been made and is not
  tried again; the mode stays on. A deck that wants a failure shown reads the
  light's data, as it already does.
- **Refused effects are logged, not thrown.** There is no caller to throw to,
  so what a press would have thrown (an unknown page, an action name clash, an
  `expect` that throws) is logged as `the reaction <name>: <why>`, the same
  form as a run's follow-on effects. None of the set is performed, and the
  entry counts as made, so the line is not repeated every beat.
- **A `read` that throws** refuses the deck at mount, as a control's does,
  because the deck reads every reaction once when it mounts. After that it is
  logged once per reason as `the reaction <name>: <why>`, and the item is
  taken as unchanged.
- **After `stop`** no reaction is read or performed.

### Where else it runs

| Surface | Reactions |
| --- | --- |
| Plugin | Read and performed by the committed build |
| Simulator | Read and performed by the page, as on the plugin. A reload is a restart |
| Test deck | Read as on the plugin. Their actions are recorded in `fired` and never run. `startDeck` is a start, `replug` a replug, `advance` one walk |

### Where it lives in a project

A reaction is the designer's. It reads UI state, which a source may not
import, and it says what the deck does, as a key does. It is made in
`src/keys/`, beside the control that shows the state it reacts to: the
meeting lights beside the Meeting key, sharing `LIGHTS_FOR_MEETING`. It is
listed in `src/deck.ts`, as a key is placed there. The `made-in-its-place`
rule learns that `reaction` is made in `src/keys/`. See
[question 6](#10-open-questions).

## 5. Due work and reactions: two concepts

Both start effects without a press, and both read the clock. They still
answer different questions:

| | Due work ([owed work](owed-work.md)) | Reaction |
| --- | --- | --- |
| What it says | Work the deck owes at a moment | What to do on entering a state |
| Derived from | One kept source's data | Anything a key reads: data, UI state, the page, the clock |
| Performed | When the clock reaches the moment | When the item read changes to a new one |
| Performed once because | The deck attempts each due moment at most once per mount. If the saved record still owes it, a later mount can admit it again | The deck remembers the last item, in memory |
| Found when the deck starts | Performed, late, and logged | A starting point, not performed |
| Survives a restart | Yes: it is a function of kept data | No. Items may cross a push as [transient hand-over evidence under chosen small A](push-hand-over.md#4-comparison-memory-lifecycle-and-the-clock), without changing UI ownership or BRIEF |
| Made by | The curator, on a kept source in `src/sources/` | The designer, in `src/keys/`, listed on the deck |

The row that decides it is the fourth. The focus timer's end must turn Do Not
Disturb off even if the plugin restarted after the end. The meeting lights
must not come on because the plugin restarted during a meeting. The rule at the
start is opposite, and each rule follows from where the memory lives: kept
data survives, so what it owes is still owed; a reaction's memory does not,
so the deck cannot tell a missed entry from a state already dealt with.

Merging them would need either a switch for the start rule, which is a mode
inside one definer, or a single rule that is wrong for one of the two. A
reaction cannot do the focus timer's end: after a restart past the end, the
first report is a starting point and Do Not Disturb stays on, which is the
bug owed work fixes. Due work cannot do the meeting lights (option D). So
they are two concepts.

Reactions and scheduled due work share these mechanisms:

- both perform through the press path, with the same checks and the same
  `fired`;
- both are scheduled through `nextDue` and performed by `advanceTo`, with
  one rule for a clock walk: at its end;
- both wait for the plugin's commitment signal, and only the committed build
  performs them;
- both log refusals. Reaction logs name the reaction, and due-work logs
  name the kept source and the moment the work was due.

Scheduled [due work](due-work.md) waits outside input order before entering
an externally busy group and waits for kept reads after the built retirement
drain. Within an admitted set it retains ordinary exclusive-group supersession.
A reaction caused by a due change is still an ordinary press: it may supersede
another press in its exclusive group. A late restart end is a change after the
load baseline, so an unconditional reaction to that end can play late feedback.
Keep optional end feedback in `perform(now)` or give the reaction its own clock
guard. Due work's direct no-supersession rule does not change either behaviour.

The question a curator or a designer asks to choose is: **must it happen even
if the deck was not running when the state began?** If yes, it is owed: keep
the state in a kept source and give it `due`. If no, it is a reaction.

**Dependencies.** Reactions use the existing source/load and press paths.
A kept load is a first report; kept storage authority also constrains push
history. Reactions have their own authoring API and do not wait for due work.
The due-work design states how due work and reactions share an event
([reactions remain ordinary presses](due-work.md#reactions-remain-ordinary-presses))
and how [kept revisions qualify transferred reaction points](due-work.md#kept-revisions-qualify-transferred-reaction-points).

Under the [due-work hand-over rules](due-work.md#hand-over-dependencies),
the outgoing deck keeps file access through the covering-save drain, then
stops before its files are released.

## 6. How a test shows it

The test deck records actions in `fired`; tests serve data and move the clock.
The meeting example in §4 has the following expected outcomes. They are
specification cases, not results attributed to run 032:

| Starting point and change | Expected actions |
| --- | --- |
| Start off at 11:27; a meeting begins at 11:30; advance to 11:29:59, then 11:30 | None before 11:30; one `setLight` for keyL, then one for keyR, both on at 70% and 5600 K |
| Start off; a press turns meeting mode on | The same two light actions, once |
| Stay in that meeting for another 30 minutes | No additional light actions |
| Leave the mode, then enter it again | The two light actions for the second entry |
| Start at 11:40 with meeting mode already on | No light action from the starting point |
| Replug while the same meeting stays on | No additional light actions |
| Move a surviving deck from before the meeting to after its end in one walk | No light action for the state crossed along the way |

The executable teaching example is
`deck-kit/examples/test/mic-chime.test.tsx`: it checks an entry from a press,
an observed polling transition, unchanged and recovered reports, a first feed
event, replug and a new start. The core tests listed below check clock-walk
and hand-over boundaries independently of an authored meeting deck. Neither
those tests nor this table claim to reproduce an unpublished run.

The framework checks the runtime behavior at three layers:

- **Core, unit.** A reaction enters on a change to a defined item and not on
  the same item. A fresh mount's first report is a starting point; a matching
  push instead compares against the transferred point. A press before the
  first report still enters. A walk reacts at its end only. A reaction entering again within one
  event is logged once and not performed. Refusals and a throwing `read` are
  logged in their forms. A reaction listed twice and one whose `read` throws
  at mount refuse the deck. A reaction that read the clock makes the next beat
  due. Nothing is performed after `stop`.
- **Plugin, integration through the emulated app**, which can restart and
  push. A held candidate and a refused candidate perform no automatic entry.
  Restart or reinstall with the source already on and expect no action. For
  continuity, check which build actually observed the transition, rather than
  assuming the predecessor performs it. The cases below define that boundary.
- **Simulator.** A reload in a state performs nothing.

The hand-over checks need two mounts or the emulated plugin shell; `startDeck`
alone cannot push a replacement. With `meeting lights` entering the action
`light`, these are the required observations. Times use one host clock, source
reports are successful unless the row says otherwise, and kept-file loads wait
for predecessor saves where used.

| Case | Starting data and push | Expected result |
| --- | --- | --- |
| Entry seen by the old build | Old report off at :00, on at :30; new connection still off at :25; retire/commit at :32; new on at :55 | Only `old:light`; new data waits before catching up |
| Entry during the gap | Old off at :00; retire at :20; new successful on report at :21; commit at :22 | Only `new:light` after commitment |
| Candidate-only entry before commit | Old off at :00; new on at :20 while held; commit with old off history at :22 | No action before commitment; exactly one `new:light` afterwards |
| Missing history | Source on in the held new build; predecessor fails, or no retirement reply arrives within one second | No initial action; the cause is logged. At timeout, successor entries remain held until the old worker terminates; a late reply cannot commit twice |
| New, renamed or changed read | Old off history, new on report; change the reaction's name or read, or add it | No initial action; a starting-fresh line for no matching reaction or changed read |
| Stale cached source | Old on at :30; new off at :25; commit at :32, then on at :55 | Waiting-on-push notice, no repeated `light` when on catches up |
| Equal observation time | Old off point at :20; new on observation also at :20 | No action at commit; pending until a strictly later tracked observation. A new on report at :21 permits one `new:light` |
| Reinstall | Held new build with on data commits without history | No action; on is a starting point |
| Admitted follow-on during retirement | A press requests a run with `whenWorked`; retire while the run is open; let it succeed inside the grace | The serial result and follow-on both appear after the requested action; a later automatic entry does not |
| Timeout with a queued old data callback | Hold the old retirement/stop handling beyond the reply deadline. Resume an on event only when the new build can react | Termination precedes the new reaction commitment; only `new:light`, never a new old-build automatic entry |
| Unconfirmed termination and input | Withhold retirement, hold the native termination result beyond its ten-second bound, press during the wait, then press after failure. Confirm termination and push again | Each waiting press has a refusal log; later presses are refused immediately. No candidate reaction commits, and no refused input reaches either that candidate or the later build. New input after the later hand-over works normally |
| Lost dismissal | Old enters meeting, then Done makes its item absent; new UI initializes undismissed, with the same on data and a later observation | One new `light` and the UI/page restart notice: a documented repeat |
| Each source-boundary limit | Arrange repeated feed content, an older digest match, early third preparation, a multi-event backlog, a short branch during the hold or a poll straddling the old entry | The repeated or missing entries and exact notice listed in the push-limit table |

`packages/core/test/runtime/reactions.test.ts`, `reaction-catch-up.test.ts`,
`reaction-empty-feed.test.ts`, `reaction-floor-boundaries.test.ts`,
`reaction-push-limits.test.ts`, `reaction-poll-receipt-limit.test.ts`, `reaction-ui-reset-limit.test.ts` and
`reaction-handover-contract.test.ts` cover these
boundaries directly. `packages/plugin/test/live/reactions.test.ts` and
`shell.test.ts` cover shell forwarding, push and commitment. The shell must also prove retirement/timeout ordering, including late history,
through its worker boundary; in-process comparisons alone do not establish
that ordering.

## 7. The name

The thing is something the deck does by itself when what it reads changes. In
prose, "the deck reacts when meeting mode comes on" reads plainly.

**Proposed: `reaction({ name, read, enter })`, making a `Reaction`, listed
in `DeckSpec.reactions`.**

- It keeps the existing vocabulary. `read` is a control's word for what it
  takes from the view. `enter` is named for when it happens, as a key's
  `tap`, `hold`, `down` and `up` are, and has a press's type. "Item" is the
  container's word for a value compared by value, whose change shows the
  container afresh.
- It matches prior art an agent may know. MobX's `reaction` tracks an
  expression and runs its effect when the value changes, not for the first
  value: the same rule as the starting point here.

| Name weighed | Why it lost |
| --- | --- |
| `effect` | A press already returns effects: every `Do` is one, and `Effects` is a public type. React's `useEffect` would also mislead, since a reaction is no hook. |
| `trigger`, `when`, `on` | `on` is UI state's map of handlers. `when` and `trigger` name the condition, not the whole: the action is still needed. Owed work set aside the three as event words for a moment; here the event reading is right, but the words still collide or say too little. |
| `watch`, `watcher` | Says it looks, not that it acts. Also reads as the clock's word. |
| `automation` | The word in Home Assistant and Shortcuts, but long, and the whole deck is automation. It suggests a separate rule engine. |
| `rule` | The BRIEF's "the rule between them", and `PlaceRule` in testing. |
| `hook` | React hooks, which the drawing has none of, and the plugin's own hook wording. |
| `follow`, `follow-on` | A follow-on is what a run resolves to. Following a changing level does not identify the entry itself. |
| `transition`, `edge` | State-machine words for the mechanism, not what a deck author means. |
| `onEnter`, `entering` as the definer | Names the member, not the thing. `enter` stays as the member. |
| `subscribe`, `listener` | Suggest a stream of events, which is a feed. |

The member names weighed:

| Member | Proposed | Others weighed |
| --- | --- | --- |
| What it reads | `read`, as a key | `shows` (a reaction shows nothing); `item`, `state` (UI state's word) |
| What it performs | `enter`, a press | `perform` (due work's member, which names what, beside `at`, which names when); `then` (an object with `then` is a promise to JavaScript); `on` (UI state's) |
| Its cross-push identity and log label | `name`, optional with a file/line default | required names would burden simple standalone reactions without proving that two reads have the same meaning; explicit names remain the teaching default for continuity |

`reaction` lost one way: "React" is a library the BRIEF keeps out, and an
agent may reach for hooks. The shape answers it: a reaction is a value made at
module scope and listed on the deck, with no hook and no component.

The host names use the existing lifecycle vocabulary:

| Public name | Naming argument |
| --- | --- |
| `Handover` | Groups commitment and retirement of reactions, scheduled due work and protected undo with the host's work to drain and hand over kept files |
| `committed` and `commit` | Name the authority boundary for reaction entries, scheduled due work and protected undo on the build the plugin accepts |
| `retire()` | Ends new reaction entries and due admissions, refuses new protected undo commands, and cancels their retries. Reversals waiting for their slot still count as open. Requested ordinary runs and issued saves can settle during the drain |
| `MountOptions.now` | Uses the existing `HostOptions.now` wall-clock name; “readingTime” collides with source `Reading` and obscures that this is a clock provider |
| `commitWithoutHistory` | Names the exceptional absence of an expected token; the cause is required, unlike a first mount's ordinary `commit()` |
| `ReactionHistory` | Names transient previous-item evidence. [Chosen small A](push-hand-over.md#4-comparison-memory-lifecycle-and-the-clock) retains source floors as hand-over evidence, not owned UI state, and makes no BRIEF change |
| `ReactionHistoryUnavailableCause` | Restricts why a host lacks that evidence, rather than naming a new runtime mode |
| `World.canRetryLoad` and `KeptStore.canRetryRead` | Each follows its owner's operation: a world loads source data, a store reads text. Both query permission without performing I/O or retrying entry effects |

`commitAfterFailedHandOver` was also weighed for the exceptional path. A
missing reply does not establish that a transfer completed and failed; it only
makes its history unavailable. `commitWithoutHistory` states that narrower fact
and requires the cause, while ordinary `commit()` needs no predecessor at all.

`name` remains optional because a location is enough to distinguish a reaction
within a standalone deck. For continuity it is identity, not merely a label:
editing the source above a default name moves that identity, and duplicated
names make both reactions start fresh. An explicit stable name avoids those
accidental changes; it does not replace the read's meaning check.

## 8. Checking the use cases

These examples distinguish entry work from work that must survive time away.
They describe expected behavior, not recovered checklist items or observed
results from run 032.

| Requirement | Fit and consequence |
| --- | --- |
| Set the key lights on entering meeting mode | A reaction reads the mode; the press changes it without duplicating the entry effects |
| Leave the lights unchanged when meeting mode ends | Return `undefined` for off; no leave effect is needed |
| Leave the lights alone when starting mid-meeting | The first successful polled report establishes a starting point |
| Adjust a sun mode every ten minutes from 16:00 to 22:00 | A reaction can return the current ten-minute mark while enabled. A restart learns the current mark and waits for the next; use this only if missing that interval is acceptable |
| Turn Do Not Disturb off at a focus timer's end, even after a restart | Owed work, not a reaction: the obligation must remain in world data |
| Keep the Mac awake for an hour with a process that owns its own expiry | The world holds that end; the deck need not remember an undo |
| Close or redraw UI as data or time changes | Use derivations and expiries; drawing alone needs no world action |

A requirement may combine these cases, but an entry that may be forgotten and
an obligation that must survive a restart need different starting rules.
Push continuity still has the limits in §4. Deck-kit teaches how to register
kept sources with `due` in the deck's `dueSources` for obligations that must
survive a restart. [Due work in deck-kit](../../deck-kit/skills/the-model/SKILL.md).

## 9. Proposed public API

The reaction and history behavior is selected for #301; names and wording remain
subject to API review. This is the surface the implementation exposes, without
aliases. The runtime owns transfer records; hosts carry them without inspecting
or persisting them.

### One hand-over object

Before #530, `MountedDeck` and `HostedDeck` each declared the same seven
members for commitment, retirement, kept receipts and open runs.
`hostInspectableDeck` and `hostDeck` each forwarded all seven. The shell and
worker also spelled out the calls and their arguments at the message boundary.

- **Keep the separate members.** Existing host calls would carry on as they
  were. Each change to the hand-over contract would still have to go through
  the two host wrappers.
- **Have `HostedDeck` extend a shared `Pick<MountedDeck, ...>`.** This shares
  the TypeScript signatures and keeps existing host calls. Each wrapper still
  has to forward the methods and live property reads.
- **Pass through one `Handover`.** The mounted and hosted decks expose the same
  object, including its live retirement and open-run reads. Hosts move their
  calls under `handover`.

The single object gives hosts one place to learn the order of commitment,
retirement and file release. Removing both copies of the forwarding code is
worth a one-time change to host calls. Removing the old members keeps the
contract in one place. Both host entry points are tested for object
identity. [Hosted reaction tests](../../packages/stream-deck-app/test/reactions.test.ts#L20).

The installed protocol is a separate decision. Protocol 12 already delivers
the history, missing-history cause, retirement and file evidence in order.
Grouping those messages would change the installed shell's contract and
force a reinstall for an API change used by hosts. The shell keeps sending
the same messages and the worker calls the shared object behind them.
New calls that cross the wire still require explicit message kinds and
worker dispatch. [Wire and lifecycle evidence at `d8b1c05`](https://github.com/mike-north/liquideck/blob/d8b1c05/docs/research/live-reload.md#hand-over-on-protocol-12).

### `@liquideck/core`

| Symbol | Responsibility |
| --- | --- |
| `reaction({ name?, read, enter })`, `ReactionSpec`, `Reaction` | Define a tracked item and its entry effects; a reaction has no picture or placement |
| `DeckSpec.reactions` | List deck-wide reactions once, in evaluation order |
| `MountOptions.committed` | Default true; false draws and accepts ordinary explicit work while reaction entries, scheduled due work and protected undo wait for commitment |
| `MountOptions.now` | A host observation clock shared by successive mounts. It orders reports across builds, independently of simulated deck-clock walks |
| `MountedDeck.handover` | The deck's `Handover` for commitment, retirement, open runs and kept-data evidence |
| `Handover.commit(history?)` | Enable reaction entries and check scheduled due work and protected undo. Without history the reactions start fresh. Valid retired history continues matching items subject to report and kept-data checks |
| `Handover.commitWithoutHistory(cause)` | Check scheduled due work and protected undo as in `commit`. Establish fresh reaction starting points when the outgoing deck failed before replying or the host stopped waiting, and name that cause in the log |
| `Handover.retire()` | End new reaction entries and due admissions permanently, refuse new protected undo commands, cancel retries, and return cloneable reaction history. A reversal waiting for its slot still counts as open. Requested ordinary runs, their results and follow-ons, admitted presses, and issued saves can settle during the drain |
| `ReactionHistory` | Opaque transient history for a push; received from retire, passed unchanged to commit, safe to structured-clone between workers |
| `ReactionHistoryUnavailableCause` | `failed` or `timeout` for the host's unavailable-history report |
| `World.canRetryLoad()` | Optional permission for another failed kept-source load; omission permits it. It performs no load and grants no storage revision evidence |
| `KeptStore.canRetryRead()` | The live world's storage-owner permission query, forwarded to the world's load boundary |

The lifecycle methods are public because custom surfaces also prepare and retire
mounts. Core cannot assume that every host is the plugin shell. The clock is
injected so those hosts can order observations across their workers; it is not
another clock for authoring time-dependent items. The retry queries keep a
retired file owner from reopening reads, while distinguishing ownership refusal
from an ordinary I/O failure. A distinguished rejection from `load` would tell
the runtime only after it had started that load. Ownership can be withdrawn
after an ordinary load failure, before the next allowed input/report asks to
try again. The synchronous query answers that live permission before any I/O,
without adding an ownership-error taxonomy to arbitrary load failures. It
supplies no evidence that a particular revision has been loaded. The World
port contract includes this question alongside its side-effecting operations.

A reaction's `read(view)` returns a string, number or `undefined`; `enter` has
`Press<Item>`'s effect shape. A source's first successful report is a starting
point, including a first success mid-state after failures. Feed connections
begin empty and later events can enter. Reads leave all source objects unchanged.
A failed entry is logged and is not retried. Work required after the deck was
down is due work; the reaction API introduces no due-work member.

Both commit calls leave reaction commitment alone on committed, retired or
stopped decks. An already committed deck that is neither retired nor stopped
still checks for new due work at once. A retired deck may reconcile due work
that already began. Retire keeps returning the same token, including after
stop. During commitment an unknown cause is logged and treated as failure, and
a malformed history token is treated as unavailable. See §4 for source and
storage ordering and the seven push limits.

`MountOptions.log` describes refusals, fresh starts, wait conditions and the
notices in §4. `nextDue` includes the next beat when a reaction reads time, and
`advanceTo` reads reactions at the walk's end. Refused reaction effects log
rather than throwing to a missing input caller.

### `@liquideck/testing`

There is no new test-deck member. `fired` records reaction actions in order;
`startDeck` takes starting points from served data; `advance` performs one
clock walk; `replug` keeps item history. A new `startDeck` represents a restart,
not a push. `checkPlaces` permits reactions in `src/keys/` and their list in
`src/deck.ts`.

### `@liquideck/stream-deck-app`

`HostOptions.committed` passes the held-mount choice to core. `HostOptions.now`
also supplies the observation clock. `HostedDeck.handover` is the hosted
deck's own `Handover` object. Both hosts must share the clock and honor core's
kept-save ordering while the surface routes slots, pages and timers.

### `@liquideck/plugin` and `@liquideck/simulator`

The protocol 12 shell sends commitment, retirement, open-run queries and
receipt invalidation in their existing messages. The worker delegates to
`HostedDeck.handover`. The shell serializes activations. Retirement ends new
reaction entries, due admissions and protected undo commands. The shell
allows accepted work and covering saves to settle within one second of the
first retire request. The outgoing deck stops before releasing its files. When
replacing an outgoing deck, the shell delivers a release receipt or `"unknown"`
before allowing kept reads. The shell holds protected reads for writers tracked
during release hand-over. An active worker that fails outside that hand-over
stays owned for cleanup. If its termination times out and the shell has no
tracked writers, the next deck can open protected reads. The host contract
requires confirmed release or termination of every earlier writer before
opening those reads. Available reactions and ordinary successor input do not
wait for kept-file access. The public kept-file store supplies the retry query
through `KeptStore`. Reactions add no simulator command or authoring member:
the simulator mounts committed, and a page reload starts fresh.

### Teaching and placement

BRIEF.md and deck-kit describe entry effects, their difference from a UI
picture, and the requirement that time away cannot satisfy. A reaction normally
gets its own `src/keys/` file; it may stay in a key file to read a constant
owned there. The designer imports source/action definitions and asks the
curator for missing world operations. The reader follows listed reactions and
their entry order as well as presses.

## 10. Open questions

1. **Is reacting a framework concept?** A fetch breaks the model, due work
   cannot see the state, a watching run needs a press, handlers that act break
   UI state's rule, and a container's showing misses other pages.
   *Recommendation:* yes, as one definer and one `DeckSpec` member (option H).
   A reaction reads the model's three parts and returns what a press returns.
   [The #369 decision](push-hand-over.md#4-comparison-memory-lifecycle-and-the-clock)
   keeps small A's floor as transient hand-over evidence and leaves BRIEF unchanged.
2. **One concept with due work, or two?** *Recommendation:* two (§5). Their
   start rules are opposite, because one's memory is kept data and the other's
   is the deck's. Build the shared parts once: the press path, the walk rule,
   `nextDue` and the commitment signal.
3. **What is a reaction's starting point?** Taking the state found at mount as
   an entry would set the lights at every push during a meeting. Waiting until
   every source a reaction read has answered would leave a reaction silent
   forever in a test that does not serve one of its sources, since the test
   deck never answers an unserved fetch (`startDeck`'s recording world in `packages/testing/src/index.ts`), and
   would swallow a tap made before the first report. *Recommendation:* a
   polled or kept source's first report is a starting point for the reactions
   that read it. A feed begins empty and its first event can enter; every
   other change can enter too. The cost is in [Limits](#limits).
4. **A clock walk.** React at each step, as a container resolves today, or at
   the walk's end? *Recommendation:* at the end, as owed work recommends for
   due work. In a surviving worker, crossing a whole meeting does nothing;
   ending inside it enters. Sleep itself may restart the worker, which uses
   startup rules instead; the device question remains open in Limits.
5. **A `leave` member?** The meeting scenario leaves the lights unchanged on exit.
   No separate leave requirement is specified here. *Recommendation:* no. A deck that needs it returns a
   defined item for the off state and enters that. A change on leaving that
   undoes the entry is owed, and a reaction is the wrong tool for it (§2).
6. **Where a reaction is made.** In `src/keys/`, beside the control that shows
   the state, or in a place of its own, such as `src/reactions/`?
   *Recommendation:* `src/keys/`. A reaction is the designer's, it shares
   constants with the key that shows its state, and a new place adds a
   `PlacePath` and another place for agents to learn for the meeting case.
   Revisit if decks grow many.
7. **Should `fired` say what performed an action?** *Recommendation:* no. A
   test knows by the step it took: a tap, an `advance` or a serve. A reaction
   and the tap it replaced fire the same actions, which is what the tap test
   relies on.
8. **What a reaction may perform.** Actions only, or anything a press may
   return? *Recommendation:* anything a press may: actions, messages and a
   page. One `Effects` type is simpler than a narrower one, and a reaction that remembers an
   entry can need a message. Deck-kit teaches that UI which
   follows data is derived in `read`, not latched by a reaction, unless the
   ask is about an entry, as the meeting startup requirement is.
9. **Retrying a failed reaction.** *Recommendation:* no. A reaction is done
   once its effects are performed, whatever their runs do, as a tap is. The
   failure is logged, and the deck shows the light's real data.

10. **How should a push obtain its starting point?** *Recommendation:* carry
    matching reaction items and wait for comparable reports. Starting from the
    first post-commit report is cheaper but loses transitions after the last
    old report even when no other dependency is behind. The cost is TypeScript
    read analysis, a protocol reply and host APIs, plus the seven documented
    limits, including repeated lights after a local Done dismissal resets.
    This is a preference for retaining observed transitions while editing, not
    proof of a net improvement in use. The :00/:20/:21/:22 comparison in §4
    names the entry it recovers; the dismissal case names a repeat it accepts.
    Revisit if avoiding those repeats and the deployment cost matters more.

11. **Should a dismissed UI item survive a push?** [Chosen small A](push-hand-over.md#4-comparison-memory-lifecycle-and-the-clock)
    changes no UI lifetime or BRIEF rule. A [kept dismissal](push-hand-over.md#does-a-kept-dismissal-already-solve-done)
    covers Done when persistence through restart/reinstall is intended; a local
    transient dismissal has a different lifetime. The page case remains open.
    General UI transfer belongs to [deferred B](push-hand-over.md#3-concrete-option-b-candidate-deferred),
    and any BRIEF sentence about comparison memory requires explicit approval
    if those contracts are pursued.

The push contract uses item/time plus kept revisions, with the bounded recovery
and named fresh fallbacks described in §4. The built retirement drain allows
already-dispatched bodies and their covering saves to settle before file
release, within the shared one-second deadline. The release receipt then binds
loaded kept values to saved revisions; these are part of the hand-over rather
than additional open questions about the reaction API.

## Limits

- **Source and UI boundaries still matter.** The first successful polled or
  kept report cannot distinguish learning from change. If a calendar first
  succeeds at 11:35 after failing since startup, its meeting is a starting
  point and performs no light action. A feed reconnect can also re-deliver
  content; authors should identify an event by its domain ID rather than its
  local receipt timestamp.
- **A push is bounded continuity.** The seven cases in
  [Known limits at a push](#known-limits-at-a-push) can repeat or miss entries.
  In particular, Done and page choices are local UI; item history does not
  restore them. Equal-time observations also enter nothing until a later
  tracked read permits comparison.
- **Retirement requires evidence.** An answered retirement preserves admitted
  work and prevents new automatic entries. Timeout alone proves neither; the
  plugin must join termination before another build reacts. Tests must cover
  held-candidate silence, entries observed by either build, open-run follow-ons,
  late history, storage ordering and every stated push limit through workers.
- **The hand-over deadlines depend on responsiveness.** The maintainer running
  installed-plugin verification records retirement-request to history-reply,
  stop-request to confirmed native termination, and acknowledgement to delivery
  or refusal for a press during hand-over. Record the revision, samples and
  ordinary/loaded conditions in the published verification results, linked
  from this note, before retaining the one-second reply and ten-second join
  bounds. Include repeated pushes with open runs and polling sources. This
  gates the carried-history choice as well as its bounds: routine fresh starts
  erase the benefit, and routine long press waits undermine interaction.
  Emulated-app tests establish ordering and failure behavior, not that latency.
- **Sleep may end the session.** Device sleep/wake has not been observed. The
  maintainer must install a meeting deck, sleep across its meeting start and
  wake while it is still on, then record worker lifetime/restart logs and the
  number and timing of light actions. A surviving worker with one endpoint
  entry supports the clock-jump case; a restart log supports startup behavior
  instead. Record the app version, revision and result with that device receipt.
  Until then the endpoint rule is conditional on a surviving worker.
- **Historical evidence is unavailable here.** Run 032 evidence is not published
  at this revision. The meeting requirements and expected outcomes are stated
  in this note, with executable repository examples and runtime tests named in
  §6. Those tests establish only their asserted boundaries; they do not verify
  that historical run or every authored deck and real event.
- **Due work has its own authoring API.** Decks register kept obligations
  through `dueSources`. Reactions and due work share the commitment boundary
  and clock-walk rules described in §5.
