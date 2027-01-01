# @liquideck/core

## 0.1.0

### Minor Changes

- 1002d9d: Allow dispatched due actions to write their own source and ordinary kept data
  without holding up input. Waiting requests can be cancelled or overtaken by
  newer ordinary writes. Detach rejects parked requests while active bodies may
  make non-waiting writes during retirement grace. A saved acknowledgement after
  successful idempotent undo prevents replay from that record on restart.

  Ordinary changes apply to restored fields when they cancel a waiting due
  write. Each request names its own blocker, and refused retirement writes
  start no kept read.

- 087798f: `days(moment, first?, last?)` gives the local calendar days counted from the
  day a moment falls in, as a `Span` from the first day's start to the last
  day's end, and `within(moment, span)` says whether a moment falls in a span.
  Both are pure functions of the moments they are given, so a deck passes
  `view.now` and a test that fixes the deck's clock fixes the answer. A day that
  daylight saving starts or ends is 23 or 25 hours long.
- c324507: Text on a key is fitted by the width of each glyph in Helvetica Bold, the face
  a key's SVG names first, instead of one width for every glyph. Real text no
  longer overflows its line (capitals, `m` and `W` are wide) or wastes room on
  narrow letters, and a glyph outside the table counts one font size wide. `Words`,
  `Lines`, `Ring` and the labels all use the one rule, so the test deck, the
  simulator and the plugin break lines the same way. Titles that mix cases now
  draw a size or more larger, and long capitals draw smaller; `maxLines` stays
  the one knob.

  `cutLine(text, { width, fontSize })` is new: it cuts a line a deck draws itself
  to a width, ending in `…`, by the same rule. Text that fits is returned as
  written apart from trailing whitespace. Deck tests that assert a part’s cut or font size may need updating to reflect the new widths.

- bc0a04e: Add kept sources: world data the deck keeps itself, such as when a focus
  timer ends. `defineKeptSource({ name, shape, initial })` makes a
  `KeptSource`, which a key reads with `view.data` like any source. An
  action's expected change (`patch`) is written at the press and taken back
  if the run fails or is superseded; a run can also `read` and `write` it, and
  a polled source's `fetch` can `read` it. Saves are one at a time and
  coalesce to the latest value. A kept source that cannot be read has no
  value and is stale, and a failed save keeps the new value and marks it
  stale; both are logged once per reason. Kept data that no longer fits its
  shape starts from `initial`, is logged, and is set aside at the first
  write.

  A press waits to start while kept data it changes loads, and presses and
  writes keep their input order: a run's `write` made while an earlier press
  of its exclusive group, or one that changes the same kept source, still
  waits is held until that press starts, and dropped if that press supersedes
  the run. A run's `write` made after its `signal` aborts (it was superseded,
  or the deck stopped), or after the run settled, is dropped too. A write that
  is dropped or fails is logged once and rejects for code that awaits it; one
  nothing awaits is never reported as an unhandled rejection, so it cannot end
  the deck.

  Source names stay case-sensitive: `focus` and `Focus` are two kept sources,
  each with its own data, and a `KeptStore` keeps each name in its own place.

  `World` gains `load` and `keep`, and `World.fetch` now takes the deck's
  `read` as `reads`. `liveWorld({ kept })` takes a `KeptStore`; with none, the
  world keeps kept data in memory for its life.

- ad9a8ba: A live world no longer logs a polled source's failure on every fetch, and
  `LiveWorldOptions.log` is removed. The deck logs a failing source once per
  reason and once on recovery (`mountDeck`'s `log`); the live world's own
  per-fetch line duplicated it, so one outage was a line every poll. The plugin
  no longer passes the option.
- 860168b: A source stale because a secret it declares is not stored now says so on its
  reading: `Reading.missingSecret` holds the secret's name and the store's
  `howToStore` sentence, never a value, so a key can show which secret to store.
  A world reports the cause by rejecting with the new `MissingSecretError`, and
  `Source.secrets` lists the names a source declares. The test deck takes
  `missingSecrets` to start a deck with secrets missing, and keeps every line
  the deck logged in `logged`.

  Runtime log lines remove declared secret values, including values not yet
  used, as raw and JSON-escaped text. The protection also applies when a world
  rebuilds a request context. Values the store could not supply and other
  encodings are not covered.

- 5336583: `openUrl(url)` is a ready-made action that opens a URL on macOS, in the app
  that handles its scheme. `openUrl(url)` returns a `Do`, which a press returns
  like any other: the test deck records it in `fired` with the URL as the
  payload and opens nothing, and a failed open reaches the deck's log as
  `openUrl failed: …`. A run hands the URL to `/usr/bin/open` as one argument
  with no shell. `openUrl(url)` throws a `TypeError` when it is called with a
  value that is not an absolute URL, or with a `file:` URL, so a test catches
  it. In the simulator nothing opens: the run fails and is logged.
- 05e52c5: Add `parseDate(value)` for a client's date at the fetch boundary. Only
  `null` and `undefined` mean no date; valid `Date` objects return as is.
  Strings must use ISO calendar notation, with date-only strings meaning
  local midnight and offset-free date-times meaning local time. Invalid
  dates, non-ISO strings and unsupported types throw so counting and filtering
  fail the refresh rather than silently losing an item. Shapes still require
  `Date` values.
- 86f5821: `projectTree` reports `textOpacity`: the opacity a picture's first words are
  drawn at, under every element above them, from 0 (invisible) to 1 (full
  strength), rounded to hundredths. So `dim(tree, 0.35)` and a group at 0.35
  around the words both read 0.35. A picture with no words, and a blank
  control, report `undefined`. A test asserts a picture the parts do not draw
  through `projectTree(live.key(row, column).shows)`: its words, main colour,
  glow, the opacity of its first words, and motion, without searching the tree
  as a string. A test that compares a whole projection of a picture with words
  using `toEqual` now states `textOpacity` too (1 for words at full strength).
- e25b2d3: A release decides from what the control showed when it went down. A key's
  `tap`, `hold` and `up`, and a dial's `press` and `hold`, are now given what
  `read` returned at the down, not a fresh read at the release. A key whose
  `down` changes its own data can tell at release what the user pressed: a
  push-to-talk mic goes live on `down`, and its `tap` mutes only a mic that was
  already live. Data that changes between the down and the release for any
  other reason, such as a fetch that lands, does not reach the release either.
  The view a press is handed is the view at the press.

  A release belongs to the control that went down. When another control sits
  at the place by the release, or nothing sits there now, or the down found
  nothing to press there, the release performs nothing, so a release never
  performs a key the user did not press: not the key on a page the `down` showed, not a list item a fetch laid
  on an empty place, and not a key a container uncovered or covered. A key
  whose `down` shows another page therefore cannot make the key at that place
  on the new page act on the same release; the user presses it afresh, unless
  the same key sits at that place on both pages, when the release performs. Two
  keys built from one spec are two controls. A key placed on two pages is one
  control on both. In a container's area the control is the container's
  showing, from its opening for an item to its closing: a release in the same showing finishes the press of the key
  pressed, on that key's own reading, even when content that is a function of
  the view has since built the key anew or laid another key there. Only a
  release with no down, whose down came before the deck started, is a tap of
  the key there now, read at the release, and so is a repeated release. A
  container that closes and shows the same item again is another showing only
  if a draw saw it closed in between.

  A key whose own `down` throws or is refused was still pressed, so its release
  performs its `tap` or `hold` and `up`.

  When a control's `read` throws as it goes down, or finding it throws (a
  container's `shows`), the press is refused there, once, and the release of
  that control does nothing, a key's `up` included. A surface logs one line for
  the press, "A key going down failed" or "A dial going down was refused",
  where a key with only a `tap` used to log its refusal as it came up.

- b34931d: Replace buttons, flows and layouts with the JSX deck model at the root import:
  data from polled sources and feeds, owned UI state and one clock. Every control
  draws with `show`. Export the JSX runtimes, surface contract, live-world port,
  through which alone a deck fetches and connects, and `keySvg` for project
  previews. Remove the parallel model subpaths, the retired authoring API, and
  Stream Deck Mobile's device facts with `isDeviceType`.
- aab02f5: `SourceData<Definition>` names the data a source or feed delivers, for a feed
  the stamped list of its events, so a deck no longer writes its own conditional
  type to get it. It is type-only. `DataOf<Shape>` still names the data a shape
  describes.
- 438254d: Add `whenWorked` to the `Do` an action call makes, which is now an `ActionDo`. `leaveMeeting({ app }).whenWorked(meeting.end(id))` ends the mode once leaving has worked, and never when the run fails, is superseded in an exclusive group or never starts. A press can now wait on an action's run without the action carrying the press's message in its payload. The follow-on holds what a press holds and waits for the run however long it takes. It waits for the run to work, not for what the run resolves to, so it is still performed when that is refused or throws.

  Its pages and action names are checked with the press, whether the press is a value or a function: a bad follow-on refuses the whole press before any run starts, and the refusal names it (`A follow-on in the key at p 0,0 shows the page …`). Its action names are claimed only once the run has worked, when the follow-on is admitted after what the run resolves to and apart from it. So what the run resolves to never loses a name to the follow-on, and a refused follow-on is logged as `the follow-on of <action>: <why>` without dropping the run's own results. An action in the follow-on whose change to kept data cannot be made is logged as a press's is, `<action> was not performed: …`, and the rest of the follow-on goes on. A refusal of what a run resolves to is now worded `What the run resolved to …`.

- 174a6b9: Let due work change another source listed in `dueSources`. A due action's
  expected change or body write of such a source is now admitted, and that
  source's obligation compares its moment once the changing operation's runs and
  writes settle, not a follow-on still waiting to be admitted: a final removal or move cancels it, a temporary change restored
  before settlement does not. A due write of a listed due source that another
  due piece is still changing is refused at once and cancels the writer's
  remaining work, logged as
  `its write of <name> was refused: what <other> had due at <at> is changing <name>`
  and `the remaining work was cancelled after <action>'s cross-piece conflict`.
  Declaring that change as the action's expected change makes the set wait for
  the other piece instead; if the declaring set is admitted first, the other
  piece's later write is refused.
  Due writes of ordinary kept data are unchanged: two pieces' requests never
  hold, refuse or overtake one another, and requests released together apply by
  scheduled moment, then `dueSources` order, then call order.

  When a piece's actions settle, a next moment that elapsed while they were
  open is now admitted at once, late, instead of being skipped for the mount. A moment that
  was already due when the piece began is still skipped, now with
  `it was already due when the work before it began`, and a moment that elapses
  behind a catching-up piece is skipped with
  `it elapsed while the work before it was catching up`, so a body that always
  outlasts its period runs twice and then stops for the mount. A piece now
  begins at the later of its moment and the settlement of the work before it,
  not when it is finally admitted, and it is open only while its own actions
  run, so how long other work takes can change an outcome only within the
  bound below. Its `perform` still receives the real clock as `now`. A hold
  behind other work, such as an unrelated edit, an exclusive group, a slow save
  or a follow-on waiting for admission, that ends before the held piece's
  next-but-one moment changes no outcome. For example, when an edit holds B's
  admission past C's moment, an earliest-only plan now performs B and then C
  late once, where C used to be skipped as already due. A longer hold runs one
  missed moment late and skips the rest with the catching-up reason, so it
  never replays missed moments. Each hold is judged on its own, so a moment that
  elapses between two holds runs as it would with neither. The outcome also doesn't depend on how soon a
  cancelled piece's aborted actions report back.
  A piece cancelled by a cross-piece refusal of a write made outside any other
  work is judged before the refused write call returns. A refused write made
  during a due check, an input, a clock move or a run's settlement, such as one
  an action makes before its perform call returns, is judged when that work ends, in the same
  turn. Either way, moving the clock straight afterwards changes nothing. A
  take-back of the piece's own change,
  after a failure or a supersession, counts as the piece's own progress. A
  cancelled piece whose actions were all aborted no longer delays other work on
  its sources while those aborted actions report back.

- a764350: Keys and dials can define `end` for a matching release or cancellation when the page changes or the pressed slot disappears. If updating the deck clock fails during a physical release, the surface consumes the release and cancels the press so its `end` can still run. Closing a container or changing its showing ends its held presses. Within one showing, replacing or removing a key cancels its press if it defines `end`. The handler belongs to the original control and receives its down reading. Releases without a matching down do nothing; one used to act as a tap, or a `press` on a dial. A press held across a page change is now cancelled, even when the same key sits at that place on both pages. A surface calls the new `MountedDeck.cancelPress(control)` when a held control's slot goes away.

  When its held key leaves view or its press is otherwise cancelled, the mic example queues a mute behind any earlier unmute. If the mute command fails, the mic stays live and the failure is logged without a retry. Update the deck project's own `@liquideck` packages before pushing to a compatible installed shell.

- 4abe26d: Support single-model projects for the 15-key Stream Deck.

  A fresh literal passed to `defineDeck` rejects 15-key dials and strips in TypeScript. A value annotated as `DeckSpec`, or another widened or spread declaration, is checked at runtime. An inferred `deviceFacts` result narrows its strip by `type`; a value widened to `DeviceFacts`, including `describeDeck(deck).device`, needs an explicit strip presence check.

- f7662b2: Describe work owed by kept data with a pure `due` callback and register its source in `DeckSpec.dueSources`. The deck loads every registered source, selects effects at a fresh admission check and can perform a loaded obligation late. Waiting work reserves no input order; exclusive actions retain ordinary supersession, including within one selected set.

  Attempt memory is local to a mount. Empty selections log once, and unchanged owed records may be selected again after restart. Processed detach disables due admissions and continuations. Due action bodies currently refuse kept writes. The test deck validates registration when serving data and records selected actions without running their bodies.

  Unavailable required data leaves the moment eligible after read recovery. Expected changes to another listed due source are refused before the set runs. Retirement and stop report reached work and waiting continuations with their respective reasons; future obligations remain for the next mount without a missed-work diagnostic. The registration helper is available from the core root, with no additional published subpath.

- f1309cd: Retain predecessor kept-file access while accepted work and covering saves drain
  within the original retirement deadline. Include core-queued saves in ordered
  settlement reports, stop dispatching them during cleanup, and carry source-bound
  saved-revision receipts before successor kept reads. Keep unconfirmed old-writer
  provenance unknown across pushes. Protocol 11 requires reinstalling the plugin
  shell.

  Expose `KeptReceipt` and the named `RetirementReport` for host storage evidence.
  Deliver receipts or explicit `"unknown"` through `handover.receiveKeptReceipt`,
  and use `handover.invalidateKeptReceipt` independently when an old writer confirms release.
  Hash kept data only after validation, using the same storage JSON identity on
  load and save; refused loads have no receipt identity.

- fbfad4d: A mounted deck can read a source and perform effects without a key. `MountedDeck.read(source)`
  gives the reading a key's `view.data` sees, starting the source on the first ask,
  and `MountedDeck.perform(effects)` runs effects through the same path a press does.
  The test deck wraps them as `read` and `perform`, so a test of a source and its actions
  no longer needs a deck of keys to observe the source or fire the action.

  Three behaviours of the deck that already existed change with the shared path:

  - A press after `stop` now throws, whatever it gives. Before, its effects were performed in full: an action started a run that nothing aborts, and a message or page still changed the deck.
  - A press that shows a page no page has is refused before any of its effects, where its
    earlier effects used to start first.
  - A run that resolves to effects that show a page no page has is logged and the whole set dropped.
    Before, the effects ahead of the bad page started, nothing was logged, and the refusal escaped
    the run's `then` as an unhandled rejection, which by Node's default crashes the plugin's deck worker.
    A message the run resolves to whose handler throws (or an effect of what it resolves to that otherwise throws once the effects ahead of it ran: a state's `expires`, an action's `expect`, a source name clash in an expected change) is logged as `the run of <action>: <why>`, instead of escaping likewise; the effects ahead of it have already run, and those after it are dropped.

- 55fbb4b: Core exports `Handover`, and hosts expose the mounted deck's own object.
  This is a breaking API change with no aliases. Access `commit`,
  `commitWithoutHistory`, `retire`, `retirement`, `receiveKeptReceipt`,
  `invalidateKeptReceipt`, and `openRuns` through `deck.handover` on mounted
  and hosted decks.
- bd2c422: Expose the number of action executions whose outcomes the world has not yet reported through `MountedDeck.handover.openRuns`. Count aborted executions until they settle, and exclude completed runs retained only for expected source changes. Surfaces can use this count with a bounded retirement deadline without receiving action details.
- b7e1e9c: Core: `World` now carries the secret store it reads, and `liveWorld` requires
  that store. Hosts without secrets can use `noSecrets` from core. This breaks
  every `World` implementation and every `liveWorld()` call without options.

  Stream Deck host: the host protects its deck's log with the store on its world,
  so the world it is given must carry `secrets`.

  Simulator: deck logs remove declared secret values obtained from the store.

- f13ea27: Add `defineUndo` for actions that need one saved undo record before their start callback runs. The plugin confirms a durable save after flushing the record and its directory entries. A missing save reply can leave the key showing saving indefinitely.

  List each `defineUndo` slot in the deck's `undos`. Every listed slot loads at mount, even when no control reads it. The deck refuses an unlisted start before saving or dispatching the effect. The running deck attempts overdue undos automatically, including after remount. An explicit undo can end the effect early. Both callbacks use the saved record's ID. The service must safely handle repeated undo requests for that ID and reject a late start for the same ID after undo succeeds. A retry can overlap an earlier request that did not answer.

  Once the service confirms reversal or absence, the deck retries only saving the completion. Timeouts and retries require a scheduled moment the deck clock can reach. While the save is outstanding, a key reading the slot can show that the effect is undone and the save is pending or failed. The deck accepts another start only after the slot is durably clear.

  Do not copy saved undo files between profiles or change which account a saved name means while an undo may be owed. Within one plugin process, the incoming build waits for earlier writers to release before reading or writing a protected slot. Cross-process locking, push and transfer refusal, recovery when no keys are showing after a plugin restart, and upgrade cutover remain open.

- 8b071e2: React to entering a state from data, UI state or the clock, across the whole
  deck. Initial readings and first source reports establish starting points;
  clock walks react at their endpoint. Tests record reaction actions in
  `fired`, and the places check keeps reactions beside controls.

  Uncommitted mounts draw and discard entries until commitment. A standalone
  commit takes fresh starting points. During a push the predecessor retires
  and supplies its last reaction items and reading times before the successor
  commits. Matching names and read definitions (including their helpers, captured
  constants and source contracts) continue from that history; the branch may
  consult a different subset of those sources. Give reactions stable names for
  continuity when moving within a file. Captured definitions include their
  resolved paths, so moving them across files can start fresh.
  The first comparison requires a newer candidate observation; later entries
  continue from that point. New, renamed or changed readings
  start fresh with a diagnostic. A failed or unanswered predecessor also gives
  each reaction a logged fresh start within the retirement grace. Both builds
  date observations using the shell's clock. The predecessor transfers report
  times and digests for all its sources, including those outside the last branch.
  An entry requires each consulted report to meet its source's time floor or
  supply matching digest evidence from that observation. A successful comparison
  ends reading-time ordering. Each source's floor clears when that source catches
  up or the reaction takes a fresh baseline. Other floors remain across later
  comparisons and pushes. Waiting logs once per reaction and source.
  For a feed, retaining the predecessor's latest event establishes catch-up even
  when the new connection has a shorter history. Fingerprints are memoised and
  computed only when retirement or a report floor needs them.
  UI and kept changes cannot advance another source's reports. A performed entry is included
  in the transferred point even if it used cached auxiliary data after a failed
  refresh. First mounts commit without predecessor history and issue no push
  warning. A failed predecessor and a missing retire reply have distinct reasons.

  The transfer preserves source observation times and the kept revisions each
  reading used. Each owning build advances a kept source's operation counter;
  saves retain the operation they serialized. The separate retire report names
  held and confirmed saved revisions. Before storage receipts are available,
  only an unchanged fully saved value can match a load; other loads have unknown
  provenance. Constructed evidence can establish an older file, which cannot produce a reverse
  entry: after required loads settle, the successor establishes a fresh baseline
  and logs the rollback. Unprovable revisions also receive a logged fresh start.
  A successful own load supplies its local revision-zero root to the next build
  unless it bound to known inherited evidence. Hosts must let the predecessor's
  saves drain before allowing successor kept reads; the plugin enforces that
  storage ordering separately from reaction commitment.
  UI or clock changes cannot bypass revision checks. Future normal entries
  remain eligible after a baseline.

  A transfer waits for an evaluation's reads to finish before identifying a
  kept dependency its branch has left behind. That case has a separate diagnostic
  from unprovable revision evidence. Its fresh baseline waits for any older-data
  recovery still in progress and uses an observation whose reads supplied data.
  A failed read can identify an omitted dependency but cannot supply a baseline;
  an unanswered first poll cannot supply one either. A source the reaction still
  needs but cannot read retains the predecessor's point and prevents entries
  until a read succeeds, including when storage refuses retries. Recovery
  and kept-data fresh starts can absorb an entry caused by a press; the press
  itself and its data changes still run.

  A replacement that has not loaded a source relays its inherited held and saved
  evidence to the next build, even without a local read. Failed reads still used
  by a reaction share one retry on ordinary input or a successful report from
  another source that reaction reads. Reports outside its dependencies, clock
  changes and failure delivery grant no retry and add no wake.
  Storage/world ports can withdraw retry authority after release or while a
  previous writer is unconfirmed.

  Hand-over history is opaque to authors. Only retire produces its nominal token, which hosts forward unchanged.
  Hosts use commitWithoutHistory for an unavailable predecessor, with a named and
  runtime-validated cause. The plain commit method takes only retired history.
  Unrecognised tokens are logged and treated as failed history before commitment. The reply remains eligible until
  the existing retire grace ends, even after the predecessor's runs settle.

  Read analysis loads the pinned TypeScript compiler only during deck builds.
  Analysis failure or an unresolved read leaves the build usable and starts the
  affected reaction fresh with a diagnostic during replacement.

  Explicitly requested run results are performed and logged even before
  commitment. The shell accepts the replacement after replay acknowledgement
  and waits for the predecessor's retire reply before enabling its reactions.
  Kept-data ownership transfers separately afterward. Retiring the predecessor ends new automatic entries. Already admitted work,
  its returned effects and `whenWorked` follow-ons retain their bounded chance
  to finish.
  Withheld navigation and alerts from a retired build return failures and are
  logged, as is input queued for a candidate whose preparation is refused.
  The worker protocol is now 10, requiring a reinstall when updating an installed
  shell from the preceding protocol.

  ### Known limits at a push
  - Repeating feed values can match an older occurrence in the new connection.
    A fresh read before the latest event arrives can repeat an entry; a retained
    occurrence need not identify the same delivery. The line is
    `the reaction <name>: on push: <source> used an earlier matching report`.
  - Matching data from an older completed observation releases that source's
    floor even when observation-time ordering still refuses the comparison.
    A later read of newer cached data that is still behind the predecessor can
    repeat states already entered. The same earlier-matching-report line identifies it.
  - A custom host that prepares a third build before the intermediate build
    commits can repeat entries after an older matching report supplies the
    forwarded time. The earlier-matching-report line appears in that intermediate
    build. The plugin serializes these activations.
  - A feed delayed by multiple events can supply an intermediate event with a
    sufficiently recent receipt time. This can repeat the intermediate and final
    entries. The line is
    `the reaction <name>: on push: <source> met the report time but may still lag in events`.
  - A branch can enter and leave a state while one of its polled sources waits
    for its next report. Those short-lived entries can be missed during the hold,
    which fits within one cadence when polling succeeds on schedule.
    It logs `the reaction <name>: waiting on push: <source> has not caught up`.

  Captured declarations also have limits: object and array bindings follow their
  initializers, while mutable or reassigned bindings, enclosing parameters and
  unresolved imports start fresh. Later property edits to captured objects are
  not analyzed; captured values are treated as fixed at declaration. Reported
  source values, including nested objects and dates, must not be mutated by reads
  or expected changes.

  A pushed build also starts its UI state and page anew. If a reaction keeps its
  old item but a Done dismissal or page choice is lost, that difference can
  perform the entry again. The first accepted differing item that reads UI state
  or the page logs `the reaction <name>: on push: UI state or page may have restarted`.
  This line identifies a possible cause; it does not establish that a reset was
  the only change. Later ordinary entries after the comparison do not log it.

  Hosts query retry permission through `World.canRetryLoad` and
  `KeptStore.canRetryRead`. The query grants another data-load attempt, never a
  retry of failed reaction effects. History and entry behavior are otherwise
  unchanged.

  Retirement preserves the follow-ons of work already admitted. A successful run
  can perform both its returned effects and its `whenWorked` set before stop;
  both keep the ordinary refusal and failure logs.

  The mounted and hosted lifecycle operation is `retire()`, and the mount's host
  clock is `now`, matching the surface's provider. After an unanswered retirement,
  the plugin joins
  the old worker's termination before starting the new deck's reactions. A late
  history reply cannot reset or commit the new deck again. If termination cannot
  be confirmed, the new automatic entries remain held.

- 70dde55: Keep long text readable with `scroll` on `Words` and `Lines`. Overlong lines
  move on the deck clock and dwell at each end; fitting text stays still.
  Periodic animations can declare `dwell` to hold each end, and tree
  projections report the declared value. Surfaces sleep during dwells, wake
  for travel or an end change, and keep motion on the frame grid after image
  budget delays.

  Image queue pacing uses elapsed time through wall-clock steps, so queued
  feedback keeps its place in the budget and is drawn once it drains.

  This breaks custom scheduling integrations in `@liquideck/stream-deck-app`:
  `SetTimer`, `HostOptions.setTimer` and `EmulatedAppOptions.setTimer` are
  removed. Supply `timer` instead, an object implementing `Timer` with
  `elapsed` for monotonic elapsed milliseconds and `schedule` for callbacks
  on that clock, returning cancellation. The timer's origin is arbitrary; the first frame
  owes no image capacity. Omitting `timer` selects `nativeTimer`, whose fixed
  members use `performance.now`, `setTimeout` and `clearTimeout`.

  Image-capacity debt now ages on elapsed time for every deck. A backward
  wall-clock correction no longer invents a capacity wait, and a forward
  correction no longer removes capacity still owed. This changes budget
  accounting; motion phase and dwell deadlines still follow deck time.

  When driving time by hand, give the host and emulated app the same `timer`
  and advance the deck's wall `now` alongside it. The emulated FIFO previously
  tracked capacity with `now`; it now uses the emulated app's `timer.elapsed`.
  Moving only the emulated app's `now` changes page request timestamps.
  To exercise queue capacity, advance the timer supplied to the emulated app.

- 025c8a5: `recolorWhiteText(tree, color)` repaints only white text, the `text` and
  `tspan` nodes whose paint is white, and leaves every shape and any other
  colour alone, so a style can warm a key's text and keep the white of its shapes (an icon, a ring, a bar).
  `recolorWhite` repaints white shapes as well; apply `recolorWhiteText` first
  and `recolorWhite` after to give shapes their own colour too.
- dc1a62a: Let a kept reminder list continue after a skipped moment. The deck now calls
  `due` with a second argument, the `wasSkipped(at)` predicate, even when the
  callback declares only `data`. A list can use it to select its next item while
  leaving skipped reminders in kept data for a new mount to attempt.
- f32422f: A test reaches a source's next fetch without knowing its cadence:
  `advanceToNextFetch(source)` on the test deck moves the deck clock to the
  moment the deck next fetches that polled source, whether the source names its
  own `cadenceMs` or uses the 30 s default, and resolves once the fetch's answer
  reached the deck. What falls due on the way happens, as with `advance`. Unlike
  `replug()`, no other source is fetched out of turn, and a control shows
  something new only when what it reads changed, so a test that serves a new
  value and moves to the fetch shows that the scheduled fetch delivered it. Use
  it instead of advancing by a cadence the test retyped or imported, and instead
  of `replug()`, which fetches every source at once and so passes whether or not
  the deck fetches on its schedule.

  The mounted deck gains `nextFetch(source)`, the exact moment the deck next
  fetches a polled source: one cadence after where the deck clock stood when its
  last fetch answered or failed.

  After `stop`, `nextDue()` no longer answers a source's next fetch or a feed's
  reconnection, which a stopped deck never performs, so it agrees with
  `nextFetch(source)`.

- fc4f121: `Words` takes `maxLines`, 1, 2 or 3 and 3 when left out: the most lines its
  text may take. Text that needs more lines than that even at the smallest size
  is cut to exactly `maxLines` lines, the last ending in `…`; text that fits is
  drawn as written. Anything but 1, 2 or 3 throws a `RangeError`, and the message
  shows the value as given (`"2"` in quotes, `null` as `null`).
  A `\n` in the text always starts a line, and that line counts toward
  `maxLines`; whitespace after the last word starts none, so `"Foo\n"` takes one
  line.

### Patch Changes

- a348f75: Name unnamed states and reactions after the author's file and line when the project folder has a space or another character that a file URL encodes.
- 55148c9: Generate separate API reference pages for exports whose names differ only by
  case, including profileLayout() and ProfileLayout. Route generated overview,
  index, member, type and cross-reference links to the intended symbol without
  changing public names, declarations or documentation text. Collision-related
  filename components now use bounded deterministic tokens; regenerate references
  instead of relying on the formerly shared filenames.
- 617277e: The deck refuses two different actions with one name, such as the built-in
  `openUrl` beside a deck's own `openUrl`. `fired`, `failRun` and the deck's log
  tell actions apart by name, so a test could not tell them apart and `failRun`
  could fail the wrong one. A press that is a value is refused when the deck
  mounts; a press that is a function, at the first press that fires the second
  action, with none of its effects. The same action used twice, and a deck's own
  `openUrl` with no use of the built-in, are fine.

  Fixes #195

- 1bbe6d3: Drawing and layout now read the grid and picture sizes from the deck's device instead of assuming the Stream Deck + XL. `DeckSpec.device` is typed `DeviceType`. Nothing a deck does changes.
- c3e0727: Preserve calendar years 0000–0099 when `days()` builds a local calendar span, including across month and year boundaries.
- 7599fad: A data shape can name a field `toString`, `constructor` or any other name every
  object inherits, and `defineRoles` accepts such a role name. A source's shape is
  compiled and its data checked against own properties only, so a missing
  `toString` field is reported as missing and an unlisted one as not in the
  schema.
- 9d60d87: `key()` and `KeySpec.hold` say what a hold does when a key leaves it out: it
  does the key's `tap`, so a key with only a `tap` runs it on a hold. A key with
  only a `hold` does nothing on a tap, and a `hold` of `[]` makes a hold do
  nothing.
- cc0afce: Log a failing source once. A polled source's failure is logged on the first
  poll that fails and a feed's on the first reconnect that fails; the same reason
  is not logged again, a new reason is, and a source that works again is logged
  once as recovered. The image budget's docs now cite the device check's measured
  figures.
- a472b35: Kept sources, polled sources, and feeds now accept data for a nested list
  field named `oneOf`, including when the list item is declared in another
  JavaScript realm. Whole-deck eval mapping and count-key grading use the same
  distinction between nested lists and the closed string choices declared with
  `oneOf(...)`.

  A list item is recognised as a plain object by the built-in object methods its
  realm provides. A shape is not guaranteed to be read correctly in a realm whose
  built-in object methods have been deleted or replaced.

- 8b8cfa7: Make the `openUrl` OmniFocus example directly usable in the cascade's Open
  key. Its follow-on closes the selection after the launch command succeeds.
  An invalid ID or a failed launch command leaves the selection visible.
- 5c7480d: Align the `openUrl` OmniFocus example with deck-kit. Validate the selected
  task's ID, including repeating-task IDs, before requesting the explicit
  task URL. Report invalid IDs through the deck's action-failure log.
- 733e786: `openUrl`'s doc says it is fired, failed and logged like any other action but
  checks its payload when it is called, and that it expects no change of data,
  so no control shows it as pending.
- b1cf7bb: The deck validates and keeps a plain-data snapshot of each polled report,
  as it does for feed events. It keeps own enumerable string fields in records,
  list items, and timestamps as plain `Date` values. Custom prototypes and
  methods, shared object identity, non-enumerable record properties, symbol
  keys, extra list properties, and `Date` subclasses and their extra properties
  are lost. Producers can reuse their result objects without changing accepted data.
  As before, a feed event's `at` and `seq` stamps replace fields with those names.
- 4112467: After a push, a reaction no longer enters again for states the previous build
  already handled when a source first returns older data that matches the
  previous build's last report. The inherited report boundary now stays until a
  report at least as recent arrives, including across a second push prepared
  before the first commits; until then the reaction logs that it is waiting.
- 3055b91: A refused press leaves nothing behind. A press, a mount's `perform` or what a
  run resolves to, whose action's `expect` throws, or whose expected change names
  a source another source or feed already has the name of, is now refused before
  anything changes: no effect of the set is performed, no expected change stays
  laid over a source (`read` no longer reports `expected: true` for good), and no
  open run of an exclusive group is superseded.

  Every refused set a run resolves to is logged as `the run of <action>: <why>`, and a
  press or `perform` refused for an `expect` that throws rethrows what it threw.

- 90b1779: `TreeProjection.textOpacity` says what a `Ring` at a `glow` of 0 reads: 0.45,
  the opacity the ring and its text are drawn at when dim.
- 6240f43: Text that wraps onto several lines now draws on separate lines on the device.
  The Stream Deck app ignores a `tspan`'s position, so lines ran together, as in
  "Design review" reading "signrevie". The key image now holds one `text` per
  line; the message shown when the deck cannot be found is drawn the same way.
- d02d062: Reject impossible calendar days in kept dates. The deck starts from the
  kept source’s initial value and sets the original text aside on the next
  save for that source.
- d3dfbfb: Warn with the kept source's name when late predecessor release invalidates
  possibly overwritten saved data. Held data is not automatically resaved; the
  warning asks the user to check the saved value and redo the change if needed.
- 962d18e: Document the kept-data hand-over for hosts. `KeptReceipt` now states the
  host's contract: when a retiring deck's receipt may be taken, how it is
  delivered to the next deck, when to deliver `"unknown"` instead, and that it
  is never persisted, with an example of the release step.
  `RetirementReport.receipt` and `Handover.retirement` describe what each value
  represents. The one-second retirement deadline is stated once, on
  `Handover`, and the other comments link to it.
- 41e0b2a: Allow data for an optional shape field to omit the field or set it to
  `undefined`. Required fields and value types are still checked.
  Code that assigns this data to a type requiring an optional field must now
  allow that field to be absent.
- a8ee753: Published JavaScript source maps embed their original source, so debuggers can
  show it directly from an installed package.
- f8a263f: Preserve unrelated kept-source writes when an action fails. Restore each changed top-level field only while it still equals the value the failed press wrote, comparing nested values whole. Kept data rejects class instances, sparse lists, Array and Date subclasses, accessors and symbol keys before storage can change them. Numeric zero is normalized to positive zero when admitted, so reads agree with saved data. Data that throws during inspection is refused without interrupting a kept read or press. Test-deck starting data uses the same checks. Ordinary valid Dates, dense lists, frozen data fields and null-prototype records remain supported, and taking back a field preserves a null prototype. Group actions that replace the same field in an exclusive group; keep unrelated actions outside it. An earlier failure can otherwise undo an equal later write that worked.
- c97518c: Keep the last reading stale when a source returns malformed data, with concise diagnostics that identify unreadable fields and protect secret values. Feed events are checked as captured and recover when a valid event arrives.
- 675b1c7: Key text is no longer drawn below 18 pixels, which was unreadable on the device. Long text is cut with `…` (or scrolls, where asked) instead of shrinking further, labels are up to 20 pixels, and the missing-deck message is larger.
- e8600a0: A replug fetches a polled source again at once, and the fetch it replaces no
  longer counts: its answer is dropped, so it cannot schedule the next fetch
  while the replacement is still out. `nextFetch` answers `undefined` for as long
  as any fetch of the source is open, as its documentation says.
  A replaced fetch's failure is dropped the same way: it neither marks the source
  stale nor schedules the next fetch.
- 7676302: A `Ring` whose label ends in a newline is drawn at the size of the same label
  without it. The ring made room for a second label line even though the
  trailing newline gives the label no second line.
- da931c0: A failing action or feed no longer writes a declared secret's value to the log; the value is scrubbed as it already is for fetch failures. An action or feed whose run was superseded or stopped while its secrets were being looked up no longer starts.
- 8403360: A polled fetch that has not answered 60 seconds after the live world started it
  now fails. The deck keeps the last value, marked stale, and polls again on the
  source's cadence. The abandoned fetch can keep running, but its late outcome
  never reaches the deck.
