# @liquideck/testing

## 0.1.0

### Minor Changes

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

- fb7323f: The test deck holds kept sources in memory, one test deck at a time.
  `serving(source, data)` starts a kept source as if `data` were kept, as
  after a restart; `serve` stands in for a write mid-run, through the deck's
  own `write`, then settles as worked the open runs that expect it, and heals
  a `fail`, even when the data is then refused; `fail` makes saving fail from then on, seen at the next save, or
  makes the kept source unreadable before it is first read; `read` sees what is kept; and `emit` and `disconnect` refuse a kept
  source. The `made-in-its-place` rule places `defineKeptSource` in
  `src/sources/`.
- 052f85c: A user project can check that it keeps to the model's places. `checkPlaces`
  reads a project's `src/` and reports each module that sits in no place; each
  source that imports what the designer writes; each of the functions of
  `@liquideck/core` that make a part of the deck imported outside its place
  (`defineSource`, `defineFeed`, `defineActions` and `action` outside
  `src/sources/`, `key`, `dial`, `stripLayer` and `container` outside
  `src/keys/`, `state` outside `src/state/` and `src/keys/`, and `defineRoles`,
  `defineStyle`, `defineDeck` and `page` outside their own files); and each
  value import of `child_process`, `http`, `https` or `http2`, or call of
  `fetch`, outside `src/sources/`. Each violation names its file and line and
  its rule, with a remedy to read. The new `liquideck-testing places` command
  runs that check in the current directory and exits 1 on any violation, so a
  project's `check:places` script is the command alone. `PLACES` lists the
  places.

  The check parses with the project's own TypeScript, now a peer dependency.

- b34931d: Replace headless buttons, flows and stand-ins with startDeck and serving at the
  root import. The test deck drives the same surface contract as the device on a
  fixed clock, records actions, and answers the deck's fetches and feed
  connections with what the test serves and emits, without reaching the world.
- 438254d: Add `workRun(action)` to the test deck: the oldest open run of the action works, and its follow-on is performed. Like `failRun`, it passes over a run the deck has aborted. A run that expects no change of data, such as `openUrl`, can now work in a test. `fired` lists a follow-on's actions after the action they waited on, and a follow-on the deck refuses is logged rather than rejecting `workRun`.

### Patch Changes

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

- 86f5821: `projectTree` reports `textOpacity`: the opacity a picture's first words are
  drawn at, under every element above them, from 0 (invisible) to 1 (full
  strength), rounded to hundredths. So `dim(tree, 0.35)` and a group at 0.35
  around the words both read 0.35. A picture with no words, and a blank
  control, report `undefined`. A test asserts a picture the parts do not draw
  through `projectTree(live.key(row, column).shows)`: its words, main colour,
  glow, the opacity of its first words, and motion, without searching the tree
  as a string. A test that compares a whole projection of a picture with words
  using `toEqual` now states `textOpacity` too (1 for words at full strength).
- f7662b2: Describe work owed by kept data with a pure `due` callback and register its source in `DeckSpec.dueSources`. The deck loads every registered source, selects effects at a fresh admission check and can perform a loaded obligation late. Waiting work reserves no input order; exclusive actions retain ordinary supersession, including within one selected set.

  Attempt memory is local to a mount. Empty selections log once, and unchanged owed records may be selected again after restart. Processed detach disables due admissions and continuations. Due action bodies currently refuse kept writes. The test deck validates registration when serving data and records selected actions without running their bodies.

  Unavailable required data leaves the moment eligible after read recovery. Expected changes to another listed due source are refused before the set runs. Retirement and stop report reached work and waiting continuations with their respective reasons; future obligations remain for the next mount without a missed-work diagnostic. The registration helper is available from the core root, with no additional published subpath.

- a8ee753: Published JavaScript source maps embed their original source, so debuggers can
  show it directly from an installed package.
- f8a263f: Preserve unrelated kept-source writes when an action fails. Restore each changed top-level field only while it still equals the value the failed press wrote, comparing nested values whole. Kept data rejects class instances, sparse lists, Array and Date subclasses, accessors and symbol keys before storage can change them. Numeric zero is normalized to positive zero when admitted, so reads agree with saved data. Data that throws during inspection is refused without interrupting a kept read or press. Test-deck starting data uses the same checks. Ordinary valid Dates, dense lists, frozen data fields and null-prototype records remain supported, and taking back a field preserves a null prototype. Group actions that replace the same field in an exclusive group; keep unrelated actions outside it. An earlier failure can otherwise undo an equal later write that worked.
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

- 4adcd91: `StartDeckOptions.missingSecrets` now says what a source with a missing secret
  does to the data a test served for it: the data never reaches a key. The
  reading has no `value` and is stale.
- a98e78f: Restrict `@liquideck/core`'s `openUrl` to `src/sources/` in the places check,
  including named imports, aliases, named re-exports and namespace members.
  Keys import a named helper from the app's source to fire its URL action.
  Arbitrary URL strings and their construction are not judged.

  Namespace member checks distinguish the imported namespace from same-named
  parameters and local bindings, avoiding false violations for their properties.

  Default parameter initializers keep their separate JavaScript environment:
  function-body declarations cannot hide a namespace member read there,
  including existing restricted members such as `defineSource`.

- 8bbd400: The `made-in-its-place` remedy for `state` now says where UI state that only
  one control reads belongs: in `src/keys/` beside that control, in its factory,
  a container's content or its file's module scope, not in `src/state/`. The
  rule itself is unchanged: `state(...)` is allowed in `src/state/` and
  `src/keys/`, and the check does not count readers.
- 49e3284: Wait for served data to reach the deck before returning from `startDeck`, and report when the deck cannot settle.
- Updated dependencies [a348f75]
- Updated dependencies [1002d9d]
- Updated dependencies [55148c9]
- Updated dependencies [617277e]
- Updated dependencies [087798f]
- Updated dependencies [1bbe6d3]
- Updated dependencies [c3e0727]
- Updated dependencies [c324507]
- Updated dependencies [7599fad]
- Updated dependencies [bc0a04e]
- Updated dependencies [9d60d87]
- Updated dependencies [ad9a8ba]
- Updated dependencies [cc0afce]
- Updated dependencies [860168b]
- Updated dependencies [a472b35]
- Updated dependencies [8b8cfa7]
- Updated dependencies [5c7480d]
- Updated dependencies [733e786]
- Updated dependencies [5336583]
- Updated dependencies [05e52c5]
- Updated dependencies [b1cf7bb]
- Updated dependencies [86f5821]
- Updated dependencies [4112467]
- Updated dependencies [3055b91]
- Updated dependencies [e25b2d3]
- Updated dependencies [b34931d]
- Updated dependencies [aab02f5]
- Updated dependencies [90b1779]
- Updated dependencies [438254d]
- Updated dependencies [6240f43]
- Updated dependencies [174a6b9]
- Updated dependencies [a764350]
- Updated dependencies [4abe26d]
- Updated dependencies [d02d062]
- Updated dependencies [f7662b2]
- Updated dependencies [d3dfbfb]
- Updated dependencies [962d18e]
- Updated dependencies [f1309cd]
- Updated dependencies [fbfad4d]
- Updated dependencies [55fbb4b]
- Updated dependencies [bd2c422]
- Updated dependencies [41e0b2a]
- Updated dependencies [a8ee753]
- Updated dependencies [b7e1e9c]
- Updated dependencies [f13ea27]
- Updated dependencies [f8a263f]
- Updated dependencies [8b071e2]
- Updated dependencies [c97518c]
- Updated dependencies [70dde55]
- Updated dependencies [675b1c7]
- Updated dependencies [025c8a5]
- Updated dependencies [dc1a62a]
- Updated dependencies [e8600a0]
- Updated dependencies [7676302]
- Updated dependencies [da931c0]
- Updated dependencies [8403360]
- Updated dependencies [f32422f]
- Updated dependencies [fc4f121]
  - @liquideck/core@0.1.0
