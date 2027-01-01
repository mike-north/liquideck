# @liquideck/plugin

## 0.1.0

### Minor Changes

- 27c465e: Install the SDK shell once, then use `liquideck-plugin push <deck-module>` to replace the running deck from the project's live folder without a reinstall. Profile and protocol changes are refused on the keys and in the command, with an installable to open. Each replacement gets a fresh worker; stopping and terminating the old one aborts runs, closes feeds and reclaims leaked timers.
- 4abe26d: Support single-model projects for the 15-key Stream Deck.

  A fresh literal passed to `defineDeck` rejects 15-key dials and strips in TypeScript. A value annotated as `DeckSpec`, or another widened or spread declaration, is checked at runtime. An inferred `deviceFacts` result narrows its strip by `type`; a value widened to `DeviceFacts`, including `describeDeck(deck).device`, needs an explicit strip presence check.

- 660371a: The plugin saves kept values under `~/.local/state/liquideck-kept`.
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

- b34931d: Pack JSX deck modules and host them through the core surface contract. Generate
  profiles from the deck's pages and controls, and remove the layout packer and
  model dispatch. Runtime and deck share one bundled copy of core.
- 1199c50: Ship the deck's profile inside the plugin and declare it in the manifest, so it
  installs with the plugin and `liquideck-plugin pack` writes one file to open.
  When the deck shows a page for any reason but a swipe on the device, the plugin
  now moves the device to that page too, so the device and the deck no longer
  drift apart after a key that shows a page.
- 3cc9393: The plugin keeps each kept source in
  `~/.local/state/liquideck-kept/<profile name>/<file name>.json`, so its data
  survives a plugin restart, a push, a reinstall and a clean build. In
  `<file name>`, each capital letter of the kept source's name is written as
  `_` and the letter in lower case (`Focus` in `_focus.json`, `micLevel` in
  `mic_level.json`), so two kept sources whose names differ only by case keep
  separate files even on a disk that ignores case. The folder is keyed by the
  profile name, so a renamed profile starts from `initial`. During a
  push, kept data passes from the old build to the new one when the new one is
  accepted: the old build's later writes are refused and logged, and the new
  build loads the last value the old one kept, so a push shows loading
  briefly. An old build that is stopped mid-save leaves no temporary file
  behind: the new build removes it before it loads. When the deck's
  environment has a missing, empty or relative `HOME`, kept sources read as
  unavailable and the deck logs which it saw and what to set; nothing is
  written anywhere, as the secret store also refuses such a `HOME`.

  Reinstall the plugin once after updating (`pack`, then open the
  `.streamDeckPlugin`): its shell now hands kept data over during a push, so a
  push to an installed plugin from before this release is refused with "This
  build uses another protocol; the deck needs a reinstall".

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

- a5a8eaa: Validate the profile key returned in installed slot settings before acknowledging
  running, recover current mount status after compatible appearances arrive,
  preserve each push's own outcome across automatic recovery, and explain the
  observed uninstall/fresh-install recovery for retained profiles. Protocol 4
  requires a fresh profile and shell; code pushes alone cannot upgrade old shells.

### Patch Changes

- ad9a8ba: A live world no longer logs a polled source's failure on every fetch, and
  `LiveWorldOptions.log` is removed. The deck logs a failing source once per
  reason and once on recovery (`mountDeck`'s `log`); the live world's own
  per-fetch line duplicated it, so one outage was a line every poll. The plugin
  no longer passes the option.
- 6240f43: Text that wraps onto several lines now draws on separate lines on the device.
  The Stream Deck app ignores a `tspan`'s position, so lines ran together, as in
  "Design review" reading "signrevie". The key image now holds one `text` per
  line; the message shown when the deck cannot be found is drawn the same way.
- 8dcc5b2: A deck that crashes while another is taking over is now logged, reported and retired even when its successor is refused. If the successor is accepted and then crashes while the push is still being answered, the status reports the successor's crash, not the deck it replaced. A first deck that fails to load waits for a push instead of being loaded again on the next slot change.
- 9e7ffbf: Show the deck on the first `liquideck-simulator` run in a new project. The page
  and the deck could load two copies of core, and the page then refused the deck
  as not made by `defineDeck` until the simulator was restarted.

  Report every `liquideck-plugin` failure. A deck that could not be built, a
  missing file and an unknown option printed nothing and exited 0, which for a
  push reads as "running". They now print the reason and exit 1, or 2 for a usage
  mistake. `--help` prints the usage. A missing deck file also stops
  `liquideck-simulator` with a message.

- 83af01a: Keep live push results tied to their requests, report overlapping pushes separately, and recover claims left by stopped push processes. A valid selected build can start after an incompatible request. The updated live protocol requires a fresh plugin install.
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

- a8ee753: Published JavaScript source maps embed their original source, so debuggers can
  show it directly from an installed package.
- 7896e72: A packed deck's CommonJS dependencies (`.cjs`, `.js` in a `"type": "commonjs"`
  package, and `.js` in a package with no `"type"` whose syntax Node 24 loads as
  CommonJS) that locate their own files through `__dirname` or `__filename` now
  work: each gets the absolute directory and path it was read from on the
  packing machine, as it does unbundled, so a native helper beside its wrapper is
  found with no workaround in the deck. ES modules are unchanged, including
  paths derived from `import.meta.url`, which resolve against the bundle.
- 229431a: What a deck's code writes to the console (an action's `console.log`, say) now
  reaches the plugin's log beside the deck's own lines, at the console method's
  level. Before, it went nowhere on the device.
- 05fe984: A deck's code can now run the command-line tools you installed by name. Its
  `PATH` is the system directories followed by `/opt/homebrew/bin`,
  `/usr/local/bin`, `~/.local/bin` and `~/.cargo/bin`, where before it held the
  four system directories only. A tool installed anywhere else is still run by
  its absolute path. The change is in the plugin's shell, so an installed
  plugin keeps the old `PATH` until it is packed and installed again.
- 017f4cf: A deck's `PATH` no longer falls back to the operating system's home folder.
  When the environment a deck runs in has no `HOME`, an empty one or a relative
  one, the directories under the home folder (`~/.local/bin` and `~/.cargo/bin`)
  are left out of its `PATH` and the plugin logs why, once. The kept-data store
  and the secret store follow the same rule, now with the same message when
  `HOME` is missing, empty or relative: `The user's home folder cannot be found`,
  saying which of the three was seen and what to set.
- 75f9264: Host the deck through `@liquideck/stream-deck-app`, and generate the profile from
  its profile layout. The plugin behaves as before.
- 95319d5: Draw the deck's page on slots that show a page the deck does not have, such as
  a profile left from an older pack. Before, such a slot never counted as
  appeared, so the device kept the app's default image on it.
- 9520753: Packing or pushing a deck with no pages now fails at the command line with a message saying a deck needs at least one page, instead of producing a plugin that cannot start. An installed plugin whose `bin/live.json` is malformed now refuses to start with a message naming that file and telling you to pack and install the deck again.
- d8b1c05: Print the installed shell's diagnostic and one next step when a push is refused. The shell's exact reply can recommend packing and installing fresh. Other refusals direct the author to the plugin log. Push leaves installable creation to the explicit pack command.
- 122e3d0: Keep distinct profile names in separate data folders on case-insensitive disks. Safe lowercase names use their exact spelling. Other names use reversible escaping, including capitals.
- b681931: Keep bundled licence notices in the installed shell and live deck builds.
- 675b1c7: Key text is no longer drawn below 18 pixels, which was unreadable on the device. Long text is cut with `…` (or scrolls, where asked) instead of shrinking further, labels are up to 20 pixels, and the missing-deck message is larger.
- 52fb037: Retry rejected key and touch strip images so a still deck can recover without another press or state change. The updated worker retries direct sends when it receives the rejection. The shell also retries images it releases after activation. Retries share the image budget, respect the animation cadence, and stop when superseded or when their slot or deck goes away. A sustained failure is reported once per slot and reason while retries continue.
- 4229546: A deck that was waiting for the Stream Deck's slots now loads when they
  arrive, even if a push of a different build was refused in the meantime.
  Before, that refusal made the deck wait for the next push instead, so it stayed
  dark although its slots had appeared.

  Likewise, a deck that failed and waits for its next push is no longer reloaded
  by slot changes after a push of a different build was read.

- c71bdce: Let a committed replacement's detached predecessor finish its open action executions for up to one second before stopping its deck and terminating its worker. Idle predecessors stop immediately, and the replacement remains usable during settling. Shutdown and worker failure cancel the grace while preserving owned, bounded cleanup.

  Read core's scalar count through `HostedDeck.handover.openRuns`, and query fresh, correlated counts over the worker port so queued input, serial actions and stale reports cannot cause early retirement. Completed expectations, source operations and leaked timers do not prolong settling.

  Advance the fixed-shell protocol to 3. Shells using the previous index-based protocol also need a reinstall to provide run reporting and bounded settling; deck-code replacement alone cannot update an installed shell's lifecycle behavior.

  Preserve complete builds published while an acknowledged predecessor settles, including before pointer/request selection and while older storage is being removed. Only previously accepted obsolete builds are deletion candidates. Private producer ownership protects publication through selection and acknowledgement; uniquely claimed old storage can be removed without deleting or blocking a fresh publication of the same hash. Genuinely obsolete accepted builds still get cleaned up.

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
- Updated dependencies [e4f5a41]
- Updated dependencies [4abe26d]
- Updated dependencies [d02d062]
- Updated dependencies [f7662b2]
- Updated dependencies [d3dfbfb]
- Updated dependencies [962d18e]
- Updated dependencies [f1309cd]
- Updated dependencies [6bb5a64]
- Updated dependencies [fbfad4d]
- Updated dependencies [55fbb4b]
- Updated dependencies [bd2c422]
- Updated dependencies [41e0b2a]
- Updated dependencies [a8ee753]
- Updated dependencies [53e3dbc]
- Updated dependencies [017f4cf]
- Updated dependencies [b7e1e9c]
- Updated dependencies [f13ea27]
- Updated dependencies [f8a263f]
- Updated dependencies [8b071e2]
- Updated dependencies [00265ac]
- Updated dependencies [c97518c]
- Updated dependencies [70dde55]
- Updated dependencies [675b1c7]
- Updated dependencies [025c8a5]
- Updated dependencies [dc1a62a]
- Updated dependencies [e8600a0]
- Updated dependencies [52fb037]
- Updated dependencies [7676302]
- Updated dependencies [da931c0]
- Updated dependencies [e0b6cd7]
- Updated dependencies [e6c943e]
- Updated dependencies [c71bdce]
- Updated dependencies [53bbe3e]
- Updated dependencies [7364d5a]
- Updated dependencies [8403360]
- Updated dependencies [d80d737]
- Updated dependencies [3da0939]
- Updated dependencies [6730791]
- Updated dependencies [0be2440]
- Updated dependencies [f32422f]
- Updated dependencies [7f83ca0]
- Updated dependencies [a7f75fe]
- Updated dependencies [fc4f121]
  - @liquideck/core@0.1.0
  - @liquideck/stream-deck-app@0.1.0
  - @liquideck/secrets@0.0.1
