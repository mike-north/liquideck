# @liquideck/stream-deck-app

## 0.1.0

### Minor Changes

- 4abe26d: Support single-model projects for the 15-key Stream Deck.

  A fresh literal passed to `defineDeck` rejects 15-key dials and strips in TypeScript. A value annotated as `DeckSpec`, or another widened or spread declaration, is checked at runtime. An inferred `deviceFacts` result narrows its strip by `type`; a value widened to `DeviceFacts`, including `describeDeck(deck).device`, needs an explicit strip presence check.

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

- 55fbb4b: Core exports `Handover`, and hosts expose the mounted deck's own object.
  This is a breaking API change with no aliases. Access `commit`,
  `commitWithoutHistory`, `retire`, `retirement`, `receiveKeptReceipt`,
  `invalidateKeptReceipt`, and `openRuns` through `deck.handover` on mounted
  and hosted decks.
- 53e3dbc: Keep installed profiles reusable across same-count page renames and reorders and first/last dial or strip-layer changes. Profiles now place every physical dial and store physical page indices; the running deck maps those indices to current logical pages and clears unused slices. Page count, device, profile name and incompatible protocol still require reinstall. Name-based installed shells require reinstall under the new protocol identity.

  Replace `ProfilePage.name` with `index`, `SlotAppearance.page` with `pageIndex`, and expose physical indices through the emulated app's `pages` and `shownPage()`. The simulator maps indices to the current deck's labels.

  Validate changing cached appearances through mount, replay and acknowledgement publication. Pre-commit refusal restores the old deck; successful acknowledgement commits the replacement and immediately starts bounded, owned retirement. Later slot faults cannot roll back an accepted generation.

  Keep animated reloads progressing by acknowledging a finite initial SDK replay while later frames continue normally. Preserve pending physical page requests across replay and metadata retries.

  Pace blank physical slices and key frames through the same image budget, revoke prior bindings on invalid reappearance, and keep released SDK replay waits cancellable on worker failure or shell shutdown. Refusal restores the predecessor before answering; late SDK settlements cannot change a later generation. A fresh pointer-change outcome also answers its matching push notification.

  Apply one image budget at actual SDK transmission across initial replay, buffered release and direct worker output. Coalesce unsent pictures while retaining their acknowledgement waiters, and discard output whose generation or exact slot appearance has been superseded before transmission. SDK settlement remains independently owned so delayed acknowledgements cannot strand later output or shutdown.

  Complete predecessor pointer rollback and fresh candidate refusal even when restoration redraw rejects or reaches its bounded replay timeout. Preserve both failure diagnostics and reclaim the worker with the unconfirmed replay; pointer restoration does not claim that old pixels returned.

  Replay every predecessor detached for replacement, including when the rejected candidate exposed no SDK picture, so source or action progress cached while detached reaches the restored surface. A replay that schedules no draw awaits only currently pending SDK commands, without waiting for future source polling; a replay that schedules drawing still awaits its actual completed draw and finite SDK acknowledgements.

  Stamp pictures with their exact slot appearance on receipt, retaining that authority through staging and actual dispatch instead of rebinding old pictures to reused slot ids. Admit a captured finite replay batch to the shared paced queue before joining its lifecycle-owned SDK results, so acknowledgement latency does not serialize admission; later frames cannot extend the batch or bypass validation, cancellation or the actual image budget.

  Retain retirement ownership before clearing failed or missing-project worker references. A timed-out native-termination join remains owned for later shutdown joins of the same result; shutdown reports incomplete cleanup instead of silently succeeding while that result remains unsettled. Keep immediate cleanup and existing acknowledgement/join deadlines without another native termination invocation.

- b7e1e9c: Core: `World` now carries the secret store it reads, and `liveWorld` requires
  that store. Hosts without secrets can use `noSecrets` from core. This breaks
  every `World` implementation and every `liveWorld()` call without options.

  Stream Deck host: the host protects its deck's log with the store on its world,
  so the world it is given must carry `secrets`.

  Simulator: deck logs remove declared secret values obtained from the store.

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

- c71bdce: Let a committed replacement's detached predecessor finish its open action executions for up to one second before stopping its deck and terminating its worker. Idle predecessors stop immediately, and the replacement remains usable during settling. Shutdown and worker failure cancel the grace while preserving owned, bounded cleanup.

  Read core's scalar count through `HostedDeck.handover.openRuns`, and query fresh, correlated counts over the worker port so queued input, serial actions and stale reports cannot cause early retirement. Completed expectations, source operations and leaked timers do not prolong settling.

  Advance the fixed-shell protocol to 3. Shells using the previous index-based protocol also need a reinstall to provide run reporting and bounded settling; deck-code replacement alone cannot update an installed shell's lifecycle behavior.

  Preserve complete builds published while an acknowledged predecessor settles, including before pointer/request selection and while older storage is being removed. Only previously accepted obsolete builds are deletion candidates. Private producer ownership protects publication through selection and acknowledgement; uniquely claimed old storage can be removed without deleting or blocking a fresh publication of the same hash. Genuinely obsolete accepted builds still get cleaned up.

- 6730791: Add the package that holds LiquiDeck's model of the Stream Deck app: `hostDeck`,
  which hosts a deck on the slots the app reports and keeps the device's page in
  step with the deck's; the `StreamDeckApp` seam it drives; `profileLayout`, which
  decides which slots of each profile page carry the plugin's action; and
  `emulateStreamDeckApp`, the app played in process as hardware runs observed it,
  which reports what the real app would get wrong through a `violation` handler.
- a7f75fe: Add `StreamDeckApp.alertSlot(slot)` to request the app's temporary alert on a visible key; resolution acknowledges sending the command, not drawing an alert or restoring an image. The emulated app records alerts and `pluginOperations` (installs and restarts) and retains its installed profile layout across deck replacements.

### Patch Changes

- 55148c9: Generate separate API reference pages for exports whose names differ only by
  case, including profileLayout() and ProfileLayout. Route generated overview,
  index, member, type and cross-reference links to the intended symbol without
  changing public names, declarations or documentation text. Collision-related
  filename components now use bounded deterministic tokens; regenerate references
  instead of relying on the formerly shared filenames.
- a764350: Keys and dials can define `end` for a matching release or cancellation when the page changes or the pressed slot disappears. If updating the deck clock fails during a physical release, the surface consumes the release and cancels the press so its `end` can still run. Closing a container or changing its showing ends its held presses. Within one showing, replacing or removing a key cancels its press if it defines `end`. The handler belongs to the original control and receives its down reading. Releases without a matching down do nothing; one used to act as a tap, or a `press` on a dial. A press held across a page change is now cancelled, even when the same key sits at that place on both pages. A surface calls the new `MountedDeck.cancelPress(control)` when a held control's slot goes away.

  When its held key leaves view or its press is otherwise cancelled, the mic example queues a mute behind any earlier unmute. If the mute command fails, the mic stays live and the failure is logged without a retry. Update the deck project's own `@liquideck` packages before pushing to a compatible installed shell.

- 962d18e: Document the kept-data hand-over for hosts. `KeptReceipt` now states the
  host's contract: when a retiring deck's receipt may be taken, how it is
  delivered to the next deck, when to deliver `"unknown"` instead, and that it
  is never persisted, with an example of the release step.
  `RetirementReport.receipt` and `Handover.retirement` describe what each value
  represents. The one-second retirement deadline is stated once, on
  `Handover`, and the other comments link to it.
- 6bb5a64: Keep distant deck deadlines and long emulated key holds within the host timer's supported range while preserving their timing.
- a8ee753: Published JavaScript source maps embed their original source, so debuggers can
  show it directly from an installed package.
- 00265ac: Resolve device input on the page it shows, return to that page when a page request goes unanswered, and follow the device when the requested page appears.
- 52fb037: Retry rejected key and touch strip images so a still deck can recover without another press or state change. The updated worker retries direct sends when it receives the rejection. The shell also retries images it releases after activation. Retries share the image budget, respect the animation cadence, and stop when superseded or when their slot or deck goes away. A sustained failure is reported once per slot and reason while retries continue.
- 53bbe3e: Request the current deck page before stopping when a settled action changed it before the next frame.
- 7364d5a: Keep the simulator's current images and diagnostics bounded as a deck runs.
  The emulated app keeps the latest image of each visible slot separately from
  its optional command, request, alert and plugin operation histories. History
  is recorded by default for tests that inspect those sequences. Violation
  handlers receive a typed kind identifying what the app would get wrong.
- d80d737: A key going down that throws is logged as "A key going down failed" rather
  than "A key going down was refused". The key is still pressed when its own
  `down` throws, so it gets its `tap` and `up`; "refused" stays for a press
  whose release performs nothing.
- 3da0939: Qualify the four same-package overview references so API Documenter resolves
  them without false unresolved-reference warnings, preserving their existing
  destination links and descriptions.
- 0be2440: Return the deck to the device's last observed page when its current page request fails, including pages observed while the request was pending.
- 7f83ca0: Reject invalid emulated key hold durations before pressing the key.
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
