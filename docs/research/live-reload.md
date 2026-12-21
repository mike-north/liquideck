# Live reload: a deck change reaches the device without a reinstall

Design for issue #31, written 2026-11-03 against `main` at 14e1fca. The original design below used documentary evidence; the dated owner observation
in §5 supersedes its U1–U7 unknowns where explicitly stated. The repair was
made without hardware or app access. Evidence comes from
`docs/process.md`, `docs/research/elgato-hardware-and-prior-art.md`, `findings/02`
and `findings/04`, finding 08 (`findings/08-device-checks.md`, which lives on the
`worktree-device-checks` branch and is not yet on `main`), the plugin package, the
`streamdeck` CLI 1.10.4 help text and the `@elgato/streamdeck` 3.0.4 typings.
**Unknown** marks anything those sources don't settle.

## Recommendation

Install the plugin once. After that, the installed plugin runs whatever deck the
project last built.

- **Split the plugin in two.** The installed _shell_ owns the Elgato SDK. The
  _deck build_ (core, the surface and the user's deck, bundled together) goes
  into a new folder under the project's `dist/live/` on every build.
- **One worker thread per deck build.** The shell starts a new build in a fresh
  `worker_threads` worker and replays the visible slots to it. The successful
  acknowledgement commits the replacement; bounded retirement of the detached
  old worker starts immediately afterward, allowing its open action executions
  up to one second to settle before stop and termination. Lifecycle/shutdown
  retain ownership of cleanup.
  The app sees no event: no restart, dialog or focus change.
- **`liquideck-plugin push <deck-module>`** writes the build and waits for the
  shell to say it took it. It exits 0 only when the new deck is on the device.
- **Use accepted route C. Refuse a build whose profile no longer matches**
  (a page added or removed, a different device or profile name, or an
  incompatible shell protocol). Same-count page renames/reorders and adding
  the first or removing the last dial/strip layer reload. The shell keeps the
  old deck and flashes the SDK's alert on its keys. `push` exits 1 with the
  shell's diagnostic and one next step.

Only the official SDK and Node built-ins; no new package, no developer mode. The
project folder becomes the deck's home: the installed plugin carries no deck of
its own. Rejected: `streamdeck link` plus `restart` (§2, route A), which covers
the same changes at more cost.

## 1. What a user does today

| #   | Step                                                                                                                                                                                                                                                                                                                                                                      | Cost                                                    |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| 1   | The agent finishes the change and checks it in the simulator (`pnpm run dev`) and the tests.                                                                                                                                                                                                                                                                              | No hardware.                                            |
| 2   | The agent runs `pnpm run build:deck`, which is `liquideck-plugin pack src/deck.ts`. It bundles the plugin and the deck with esbuild, generates the profile, writes the manifest with a build number based on the pack time, and zips `dist/com.liquideck.plugin.streamDeckPlugin`.                                                                                        | 0.85 s wall-clock for the sample deck on this machine.  |
| 3   | `docs/process.md` says to install only when the user asks to put the deck on hardware. So the agent either asks or runs the printed `open "<…>.streamDeckPlugin"`.                                                                                                                                                                                                        | One round trip with the user, if the agent asks.        |
| 4   | The Stream Deck app comes to the front and shows a sheet. On a first install the sheet is "Are you sure you want to install "LiquiDeck" plugin?" (finding 08, after #170). Over an installed copy, commit 9b1f56c says the higher build number makes the app "offer Update". The wording of that sheet and its click count were never recorded in a finding: **unknown**. | **1 click by a person**, at least. The app takes focus. |
| 5   | The app stops the old plugin, installs the new one and starts it. On a fresh install the device was reported connected about 0.2 s after start, and the app moved the device to profile page 0 about 4.9 s after that (finding 08). For an update, **unknown**.                                                                                                           | About 5 s on a fresh install.                           |
| 6   | **Whether the app replaces the installed profile on an update is unknown.** If it keeps the old one, a page added by this change never reaches the device. The runtime then logs "no page has that name" once per slot and stays where it is (finding 08). That is a silent stale deck.                                                                                   | Possibly a broken deck with no sign on the device.      |
| 7   | UI state is lost, because the process is new. Any run in flight is killed with its process. The device may land on page 0 instead of the page the user was on: **unknown** for updates.                                                                                                                                                                                   | Every change resets the deck.                           |

Every change costs a person's click, a focus steal, seconds and the deck's
state; for a page change nobody can yet say whether it works at all.

## 2. The candidate routes

### What the profile depends on

The following describes the ticket 1 profile contract used to compare routes
A and B. Accepted route C below replaces its name and dial-use dependencies
with physical page count; only count, device and profile name remain in the
profile key, with protocol identity checked separately.

A route avoids a reinstall only for changes that leave the installed profile
correct. Before route C, `profileLayout` (`packages/stream-deck-app/src/profile-layout.ts`) puts
the plugin's one action on **every key of every page**, and on every dial when
the deck uses any dial or a strip layer, and writes each page's **name** into the
action's settings. So the profile depends on four things only: the device type,
the page names in order, whether any dial or strip layer is used, and the
profile name. Call those four the **profile key**. Decks with the same profile
key run on the same installed profile; everything else about a deck is code.

| Change                                                                                                                                                                           | Profile key changes? |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| A key's drawing, its style, its motion                                                                                                                                           | No                   |
| An action's code, or a new action. The plugin has one Stream Deck action; a deck's actions are its own code, run through the world, so a deck never needs a new manifest action. | No                   |
| A source, or a new source. A new secret goes into the store with `liquideck-secrets` and is read at fetch time.                                                                  | No                   |
| The layout of a page: moving, adding or removing a key, or adding a cascade                                                                                                      | No                   |
| A dial's flow or picture, while some dial or strip layer is already used                                                                                                         | No                   |
| The first dial or strip layer, or removing the last                                                                                                                              | **Yes**              |
| A page added, removed, renamed or reordered                                                                                                                                      | **Yes**              |
| A new device, or a new profile name (`--name`, or the `package.json` name)                                                                                                       | **Yes**              |

### Route A: `streamdeck link` once, then `streamdeck restart` after each build

`link` points the app at the staged `dist/com.liquideck.plugin.sdPlugin` folder.
After each `pack`, `restart` stops the plugin and starts it again from that
folder.

- **What it handles.** Every "No" row in the table. A restart reloads the code,
  and finding 02 saw all 42 slots appear again within 9 ms, with the same ids and
  the device's page in their settings, so the deck stays on its page.
- **What it can't handle.** Every "Yes" row. The app reads a plugin's declared
  profiles only on link or install, not on restart (finding 08; `docs/process.md`
  line 101). A profile change needs `unlink` plus `link`. After a relink, the app
  showed its "contains preconfigured profile(s)" prompt on the next switch
  (finding 08, with `AutoInstall: false`). With `AutoInstall: true` after a
  relink: **unknown**.
- **What it needs.** `@elgato/cli` in every user project (a new package, needing
  the project owner's approval). Removing the installed copy first with `streamdeck unlink
-d`, which orphans its profile with "?" keys (finding 04); whether a relink then
  adds a second "copy" is **unknown**, as is whether `link` needs developer mode.
  Linked plugins start with `--inspect` (finding 04), so end users would run with
  a debugger port open. And `stagePlugin` deletes and rewrites the linked folder,
  the SDK's `logs/` included, on every pack while the plugin runs from it.
- **UI state and runs.** UI state is lost, because a restart is a new process.
  Runs in flight die with the process and get no abort signal. Images stay on
  the keys until the new process draws.

### Route B: the running plugin picks up a rebuilt deck itself

**Constraint found in the code.** `pack-deck.ts` bundles the runtime and the deck
with code splitting, so they share one copy of `@liquideck/core`. That matters
because a deck is a marker that core reads by identity. If the plugin re-imported
only a rebuilt `deck.js`, the new file would pull in a new core chunk, and the
plugin's own core could not read the deck. **So the reloadable unit has to be core,
the surface (`hostDeck`) and the deck together.** The stable part is just the SDK
adapter and the `StreamDeckApp` seam, which already carries plain data only.

**Second constraint.** An installed plugin runs from the app's copy under
Application Support, not from the project. A rebuild in `dist/` never reaches
that copy, and nothing of ours may write into it. So either the plugin is linked
(route A's costs again), or the installed shell loads its deck build from the
project by absolute path. That second option is the one issue #31 lists last.

There are two ways for the shell to load a new build:

- **B1, in-process import** of each build's entry from a fresh folder. Simple,
  but ESM can't unload, so each reload leaks a module graph (about 90 KB of core
  and deck for the sample deck), and anything the user's code left running (a
  timer, a socket not tied to its `AbortSignal`) outlives the reload and keeps
  fetching and acting with no deck to show it.
- **B2, a worker per build (recommended).** The shell carries the seam over a
  `MessagePort`: slot events in, image commands and page requests out, each with
  a reply. `terminate()` frees everything the old deck held, leaks included, and
  a crash inside the deck takes down only its worker.

For both B1 and B2:

- **What it handles.** Every "No" row. The app never notices: the slots, their ids
  and the device's page stay exactly as they were. The shell replays the visible
  slots to the new deck, which takes the device's page from their settings and
  redraws each slot once. That is 42 images on the + XL, well inside the budget.
  The keys keep their last image until then.
- **What it can't handle.** The "Yes" rows. The installed profile is fixed at
  install. A build with a different profile key is refused, never swapped (§3).
- **What it needs.** No change to the manifest or the profile. The pack writes
  the absolute path of the project's live folder, and the profile key it packed,
  into the installed shell. The plugin process must be able to read and watch the
  project folder; under `~/Documents` or `~/Desktop` macOS privacy controls may
  stop it: **unknown** (U3).
- **UI state and runs.** After the successful mounted-and-replayed acknowledgement
  commits the replacement, the shell immediately starts bounded, owned retirement:
  allow its already-open action executions up to one second to settle, then stop
  the old deck, abort remaining runs with "The deck stopped.", close its feeds
  and terminate the worker. An idle predecessor stops without an artificial grace
  wait; source work, feeds, completed expectations and leaked timers are not open
  actions. The new deck stays usable while its predecessor settles. The
  new deck starts with initial UI state and fetches its sources again, as a
  reinstall does today. A run that already reached the world may still complete
  there, and the new deck shows it when the source reports; pending writes are
  never UI state, so nothing is owed.

### Route C: B2, plus a profile key that changes less

**Accepted for ticket 2 on 2026-11-05.** Place the action on every physical
dial whenever the device has dials, even with no dial or strip layer. Zero-dial
devices get no dial placements. Core omits slice frames when there are no strip
controls, so the surface clears those owned slices to blank on appearance and
replay; adding the first or removing the last strip control redraws the same slots.
These clears and key frames share the existing image budget. A delayed frame
uses the current page and slot bindings, discarding obsolete pending drawing.
Write the page's zero-based **index** into each action's `pageIndex` setting,
mapped to a logical name by the running deck. Renames and reorders at unchanged
page count reload. A reorder retains the physical page index, so the logical
page now at that position is drawn and receives input. Swipe navigation and
deck-side navigation use that same mapping in opposite directions.

Only a page added or removed, a new device, a new profile name or an incompatible
shell protocol needs a reinstall. Protocol identity includes the installed
settings contract: old name-based shells and profiles require a reinstall,
never aliases or translation. The new surface refuses missing, name-based,
fractional, negative and out-of-range indices, logs the reinstall requirement,
and routes no drawing or input to those slots. Invalid reappearances also revoke
any previous binding and pending slice clear for that id. The shell checks cached slot
indices through asynchronous mount, replay, SDK acknowledgements and status
preparation, so a new protocol identity cannot silently validate an old name-based
profile. It buffers prospective output and awaits a finite initial replay's SDK
acknowledgements. Continuing animation belongs to ordinary output and cannot
extend that initial barrier indefinitely. Valid cache changes require fresh
replay; pending navigation survives retries until the actual physical page
request is sent. The shell couples the last validity check with atomic
running-status publication. Until
that commit the old worker stays recoverable; refusal restores its state and
images when its replay succeeds. Worker failure or shutdown also releases actual
SDK replay waits; late SDK settlements remain owned without authority to acknowledge or replace a
later generation. A fresh pointer-change outcome answers its matching push
notification rather than attempting a failed candidate again. Retirement starts immediately after commit, with the one-second open-execution grace below, remains bounded and owned,
and cannot be mistaken for a rollback if a later slot fault arrives. Spare pages to
absorb the page count were rejected: swipes
wrap through every page of a profile (finding 08), onto blank pages.

Restoration is fallible compensation, not a prerequisite for the rejected
candidate's pointer and refusal bookkeeping. If the predecessor's SDK redraw
rejects or its existing replay deadline expires, the shell still selects the
predecessor build and publishes a fresh refusal for the candidate, preserving
both failure diagnostics. The worker with the failed or unconfirmed replay is
detached and reclaimed through bounded, owned cleanup, so late replay/SDK results
cannot acquire authority over a later generation. Pointer rollback alone does
not establish that old pixels or a healthy stateful worker returned; after SDK
recovery, a later valid push can start fresh. Successful acknowledgement remains
the irreversible commitment boundary.

Every predecessor detached for replacement is replayed on restoration, even
when the candidate released no SDK picture. Source and action progress continues
while detached; the predecessor can cache a changed frame whose dropped output
must be reconstructed before successful restoration is claimed. An empty or
unpositioned replay that schedules no draw completes after currently pending
SDK commands settle, without joining a future source poll. Replays that do
schedule drawing still require the actual completed draw and its finite SDK
acknowledgements, preserving image-budget delays and continuing animation.

Worker frame pacing alone does not bound actual SDK transmission after an
initial acknowledgement is delayed: a buffered frame could otherwise follow the
remaining initial images in a burst. The fixed shell therefore shares the
existing image budget across initial replay, buffered release and ordinary
worker output, charging capacity when each SDK image call is made. This stays
with the installed SDK relay; it does not load the full core runtime into the
fixed shell or change the authoring or wire shapes.

Unsent pictures coalesce by target while retaining their acknowledgement waiters
until the latest queued picture's actual SDK result. The relay rechecks the
current generation and exact visible slot appearance immediately before sending,
so hidden or superseded output is discarded. Navigation does not consume image
capacity or wait behind pictures its page request may invalidate. The finite
initial replay still awaits its actual SDK acknowledgements before commitment;
continuing animation need not become idle for push, later push or shutdown to
finish. Closing the queue cancels unsent work; already-issued SDK settlements
stay owned without authority over a later generation. These are software ordering
and transmission-budget guarantees, not new hardware observations.

A picture's exact slot appearance is captured when the shell receives the
command and remains attached through staging and queueing. Draining a buffer
cannot bind an older picture to replacement coordinates or a replacement page
that happens to reuse its slot id. The finite replay batch is captured once and
admitted to the shared paced queue independently of SDK acknowledgement latency;
commitment still joins its actual lifecycle-owned SDK results. Future animation
cannot extend that batch. Cache changes, SDK rejection, worker failure and
shutdown retain their validation, refusal and late-settlement ownership, without
raising the push deadline or image budget.

Failure, missing-project and shutdown paths retain cleanup ownership before
detaching their workers. Each native-termination join keeps its existing
ten-second bound, while a timeout leaves the same memoized termination result
owned for later shutdown joins. A later shutdown reports incomplete cleanup
while that result remains unsettled; thread exit alone is not evidence that
the owned join completed. Stop remains immediate, with the existing 250 ms
acknowledgement bound and no additional action-run grace.

### Other routes considered

- **The plugin exits and the app respawns it.** Restart without the CLI, but it
  doesn't solve the installed-copy problem, and whether the macOS app respawns an
  exited plugin is **unknown** (a Windows report says about 2 s, research §2).
- **A deep link as the trigger** (`streamdeck://plugins/message/com.liquideck.plugin/reload?streamdeck=hidden`).
  Arrives in under 1 s (finding 04), but goes through Launch Services, and whether
  it brings the app forward is **unknown**. Watching the folder needs neither;
  U4 passed in the owner's 2026-11-09 sitting, so the conditional deep-link
  fallback is unnecessary. This does not remove existing deep-link capability.

## 3. Changes that still need a reinstall, and how each side is told

Under route C a reinstall is needed when physical page count, device or profile
name changes, or when the deck build speaks another protocol than the shell
(a LiquiDeck upgrade that changed the shell's half of the seam, including
installed slot settings).

- **The CLI.** A known mismatch leaves `current` alone. After refusal, follow
  the printed step. For a confirmed incompatibility, uninstall LiquiDeck in
  Stream Deck Preferences → Plugins (this removes its profiles), then run
  `pack` for this deck and install the new package. Otherwise check the plugin log, fix
  the cause, then push again.
- **The deck.** The shell checks too, so a build that skipped `push` is caught.
  It keeps the old deck running, calls the SDK's `showAlert()` on every visible
  key, writes the refusal to the status file and logs it. A broken build gets the
  same: a module that throws, an export that isn't a deck, a deck `mountDeck`
  refuses.
- **No shell answers** (not installed, installed from another project or before
  this change, or not running). `push` times out saying so and exits 2. It never
  reports success without the shell saying the deck runs.
- **The live folder is claimed.** A live or apparently live owner makes `push`
  exit 3 and print its process id. An unrecognized or uncheckable claim also
  exits 3. Neither confirms the change is running; the message names the claim
  and says to remove it only if no push is running.
- **The project folder is gone** (moved or deleted). The shell draws a plain
  "LiquiDeck can't find its deck at <path>" picture on its keys, without core.

## 4. Ticket 1, ready to build

**Title:** Put a rebuilt deck on the running plugin without a reinstall

**Outcome:** After one install, `liquideck-plugin push src/deck.ts` puts a changed
deck on the device in seconds, with no dialog; a change that needs a reinstall is
refused out loud on both sides.

**The test that proves it** (integration, `packages/plugin/test/`, on the emulated
app from `@liquideck/stream-deck-app`): pack the sample deck into a temp folder;
start the shell's composition on an emulated app that installed that pack; change
one key's label in a copy of the deck; run `push`. Assert the emulated device's
image for that slot shows the new label, the emulated app recorded no install,
restart or page request, and `push` exited 0. A second case adds a page: `push`
exits 1 with fresh-install advice, the emulated app recorded an alert on every
visible key, and the old deck's images are still on the device.

**Scope**

- **Live folder** (`packages/plugin/src/live/live-folder.ts`, shared by `pack`,
  `push` and the shell). `<out>/live/<id>/` holds one deck build, `id` being its
  content hash, with `build.json` `{ protocol, profileKey }`. `current` names the
  running id, written to a temp name and renamed into place. `status.json`, written
  by the shell, is `{ id, state: "running" | "refused", reason?, protocol,
profileKey, at }` and describes the latest mount result. `request.json` is
  `{ id, requestId, select, at }`; the one private `response.json` preserves its
  first outcome as the status fields plus `requestId`. The build id and opaque
  request identity must both match. Automatic recovery may replace mounted status
  without revising that request's refusal. The next request's answer replaces
  this fixed record; it is not a journal. If reading or writing the reply file
  fails during a refusal, the shell atomically replaces `refusal.json` with
  `{ id, requestId, reason, protocol }`.
  This record survives mount recovery. Retain the accepted current/previous
  pair. Only earlier acknowledged builds with no producer or pending-selection ownership are
  cleanup candidates; a directory's mere presence proves no obsolescence. An
  unchanged deck gets the same id, so pushing it again is a no-op.
- **Deck build** (`packages/plugin/src/live/deck-worker.ts`, the worker entry):
  core, `hostDeck`, the live world, the user's secret store and the deck, in one
  esbuild build with one copy of core, as today. Over its port it hosts the deck
  on a port-carried `StreamDeckApp`, routes the deck's log and console to the
  shell, and answers `stop`.
- **Shell.** `packages/plugin/src/plugin.ts` becomes a thin entry over a testable
  `startShell(app, options)`. It reads `bin/live.json` (`{ folder, profileKey }`,
  written by `pack`), watches the folder, remembers each visible slot's
  appearance, starts the build `current` names in a new worker and replays the
  appearances to it. It validates the changing cache through mount/replay and
  real image acknowledgements, then atomically publishes the successful running
  acknowledgement as its commit point. Before commit, refusal restores the old
  worker's state and images; afterward, bounded retirement of that detached
  worker is immediately initiated and owned by the serialized lifecycle and
  shutdown. A later slot fault belongs to the accepted generation and cannot
  restore the predecessor. It writes `status.json` and refuses as §3 says. Bundle it
  without core: the SDK and the relay are all it holds.
- **Seam.** Add `alertSlot(slot)` to `StreamDeckApp`; `connectElgatoSdk` calls
  `showAlert()`, the emulated app records it. That changes stream-deck-app's
  public API: update the report, add a changeset, run the API review.
- **`pack`** writes the first deck build and `current` beside the installable,
  and `bin/live.json` into the shell. It stays the only command that writes an
  installable. No self-contained mode, no flag.
- **`push`**: `liquideck-plugin push <deck-module> [--out <dir>] [--timeout <s>]`,
  10 s by default. Builds the deck build, compares its key and protocol with
  `status.json`, publishes its exact request, and writes `current` when
  compatible. The exact response matches both build ID and request ID. Only a
  protocol 13 or later exact refusal can authorize fresh-install advice. While
  waiting, `push` remembers a protocol 13+ refusal from `status.json` or
  `refusal.json` only when both IDs match. If the deadline passes without an
  exact refusal reply, that record gives exit 1 and log-and-retry advice.
  Mounted crashes lack the request ID, and success requires an exact running reply.
  Exits 0 running, 1 refused, 2 no shell answered, 3 another push holds the
  folder or its claim needs attention.

  After building, one producer owns selection through acknowledgement in each
  live folder. It
  prepares a directory containing an `owner-<pid>-<token>` entry and renames
  it to `.push-claim`; the entry identifies the owning process and its unique
  claim. A later push replaces that exact entry only when checking the process
  returns `ESRCH` (no such process). It can also atomically replace an empty
  claim left between release's entry removal and directory removal. Release
  removes only its own entry, so it cannot release a replacement owner's claim.
  A reused process id appears alive, and `EPERM` when checking an owner is also
  treated as alive. While that id still appears alive or cannot be checked, the
  claim stays busy; clearing it without waiting for the id to disappear requires
  manual removal, only after confirming no push is running. A claim whose owner
  cannot be recognized likewise needs attention rather than an assumed recovery.

  The prepared `.push-claim.<token>.tmp` directory is removed on normal
  completion of acquisition. A crash before its rename can leave it behind;
  later pushes neither use nor automatically remove it, and it does not itself
  hold the claim.

  Request identity alone does not make overlapping selection safe: both pushes
  still use one response file. If the shell replaces the first push's successful
  response with the second's before the first producer reads it, the first cannot
  accept the different request id and can report no answer despite that success.
  [Issue #450](https://github.com/mike-north/liquideck/issues/450) records this
  lost acknowledgement. The second push also replaces `request.json`, so the
  shell may never answer the first request at all.
  An expiring lease could let a paused or slow owner be overtaken while it still
  needs its response. Waiting for the claim under the same timeout would spend
  the caller's wait budget behind another push; a separate wait would add its
  own delay. Exiting 3 makes contention explicit and leaves the caller to
  decide when to try again.

- **Docs.** Rewrite "On hardware" in `docs/process.md` (install once, `push` after
  each change, the exit codes); add a `push:deck` script and a README line to
  `examples/sample-deck`; changesets for `@liquideck/plugin` (the new command) and
  `@liquideck/stream-deck-app` (the seam).

**Out of scope:** route C's wider profile key, letting old runs drain, the
deep-link fallback (tickets 2 to 4).

**Acceptance**

- The two cases above pass.
- Unit tests for the live folder (atomic `current`, pruning, same-id no-ops) and
  for each refusal (profile key, protocol, a module that throws, an export that
  isn't a deck, a deck `mountDeck` refuses), each keeping the old deck.
- A test that terminating a worker stops a timer the old deck leaked.
- A command-level test running `push` as a subprocess with no shell: exit 2 and
  its message.
- `reports an overlapping push as busy while the first producer has not read its answer`: the second exits 3 and the first reports success.
- `reclaims the claim of a terminated producer`: a later push takes ownership after the original producer is killed.
- `treats a producer that cannot be signalled as alive`: `EPERM` retains the claim and reports busy.
- `reclaims an empty claim left after its owner exits`: an empty claim does not prevent a later push.
- `mounts the selected deck after a legacy refusal without watcher notifications`: after restart, the shell refuses the old request and rescans to mount the selected build without a watch event.
- A UAT running the worker under `node --no-global-search-paths
--enable-source-maps` with `PATH=/usr/bin:/bin:/usr/sbin:/sbin`, the app's flags
  and environment per finding 04.
- `pnpm run check` and `pnpm run build:docs` exit 0.

**Accepted on 2026-11-05:** the shell runs whatever JavaScript
appears in the project's `dist/live/`, with no click. It is the same user and the
same trust as the project's code, which already runs in the plugin, but it is a
deliberate change.

**`push` is the last step of an agent's change once the deck is installed.**
This was settled on 2026-11-05. Teaching it in deck-kit and the starter follows
ticket 1, because the command has to exist first.

**Later tickets:**

2. Make the profile key change less (accepted route C): every physical dial,
   pages by index, and compatibility by page count. The section 4 ticket 1
   names/order/dial-use refusals are superseded by this contract.
3. Let the old deck's open runs settle for up to one second before stopping it,
   using core's scalar open-run report and fresh worker queries as below.
4. The deep-link trigger, only if U4 fails: **unnecessary** after the owner's
   2026-11-09 U4 pass. Broader reload issue #31 stays open.

### Settling a detached predecessor

After a successful acknowledgement commits the mounted and replayed successor,
only that successor receives input or sends output to the device. The predecessor
gets a fixed one-second opportunity for its already-open action executions to
settle. That same second starts with the first retire request and includes
history waiting and the core's covering-save drain. Zero open executions is
insufficient while an accepted press, held write or queued/coalesced save
remains. A new report, commit or serial successor never restarts the deadline. Refusal before commitment restores the previous
deck's state and images without treating it as retired.

`handover.openRuns` reports unsettled action executions on both mounted and
hosted decks. The hosted deck shares the mounted deck's hand-over object. The count
includes overlapping and serial executions. An ordinary execution that ignores
abort remains counted until its outcome reaches the deck. An undo attempt
waiting for its service stops being counted once abort settles the deck's wait,
even if the service promise remains pending. The count excludes completed runs
held for source confirmation, fetches, feed connections and timers that outlive
a run.
No action, payload, secret or runtime object crosses the report boundary.

Every retirement sample is a query ordered after previously forwarded input on
the worker's port, with a correlation id echoed in the response. An earlier idle
reply cannot settle the current query. Core registers a serial successor before
the predecessor's settlement callback returns, so another message cannot observe
a false idle interval. The shell never substitutes zero for an absent, malformed
or stale report: the fixed grace still bounds an unresponsive worker.

When accepted work and covering saves settle, or at the retirement deadline,
the shell asks the old deck to release its files. Release stops core before
waiting for issued storage operations; stop refuses further core-queued saves.
The worker reports the final saved revisions and their JSON digests separately
from the frozen reaction frontier. When replacing an outgoing deck, the
successor receives a receipt or `"unknown"` before its kept reads proceed.
Save failure settles the drain without a retry. At
the deadline, unsettled accepted work, a pending save or an unanswered ordered
report emits:

```text
kept data: save drain reached the retirement deadline; some accepted changes may not have been saved
```

An unanswered release is bounded at two seconds from that request; an already
failed predecessor instead uses its native-join bound. Neither wait adds save
admission time. When the outgoing worker remains unconfirmed at this
release hand-over, the shell logs:

```text
kept data: previous worker did not confirm release; handing over with unconfirmed saves
```

The shell tracks that writer across later pushes and keeps ownership of the
outstanding native result. That writer can still replace a file, so pushes that
replace an outgoing deck receive `"unknown"`. The successor does not sweep
temporary saves while the writer is tracked. Late confirmation
invalidates possibly overwritten successor save evidence without resaving held
values. Only a successful later save restores source evidence; overwritten
newer values are not automatically repaired. Failure or shutdown cancels the grace immediately. The existing 250 ms
stop-acknowledgement bound and ten-second native-termination join remain bounded
and owned, including failed joins retained for shutdown. A leaked timer cannot
extend the grace and is reclaimed by native worker termination. The replacement
stays usable during this wait, and later pushes retain ownership of any unconfirmed native join.

#### Hand-over on protocol 12

The public `Handover` object sits behind the same protocol 12 messages.
The wire comparison covers the shell at `ab2a7b76` and this change at
`c957aa69`. Request kinds, named fields and reply payloads match. This
comparison and the emulated tests are the basis for keeping protocol 12 here.
A shell installed from `ab2a7b76` is
expected to accept a compatible push and keep its profile without reinstalling.
A push on that installed shell remains unverified, and earlier protocol 12
revisions are outside the comparison. The producer test uses an advertised
protocol 12 status and a matching reply after selection. The separate
emulated-app label test checks changed pictures, the same slot and profile,
and no added install, page request or error output. [Wire format at `ab2a7b76`](https://github.com/mike-north/liquideck/blob/ab2a7b767e244ff5fbcddcaf2f8de4d9b316e09e/packages/plugin/src/live/protocol.ts), [wire format at `c957aa69`](https://github.com/mike-north/liquideck/blob/c957aa6946d094ad20188169002cbad0b8437a69/packages/plugin/src/live/protocol.ts), [protocol 12 selection](https://github.com/mike-north/liquideck/blob/c957aa6946d094ad20188169002cbad0b8437a69/packages/plugin/test/live/request-outcome.test.ts#L144), [changed label push](https://github.com/mike-north/liquideck/blob/c957aa6946d094ad20188169002cbad0b8437a69/packages/plugin/test/live/shell.test.ts#L162).

**Replug.** At four seconds on the test clock, the successor shows and has
saved `pushed 2`. The outgoing worker's save of `1` is still held at its
rename, and release is unconfirmed. Replug redraws `pushed 2`, with no kept
read, save, receipt message or late-confirmation warning. It leaves the old
temporary save in place. Once the test lets the rename finish, disk reads
`1`, the picture stays `pushed 2`, and exactly one overwritten-save warning
appears. The test tracks file work and messages, with no assertion on the
number of open action executions at replug. [Replug during unconfirmed release](https://github.com/mike-north/liquideck/blob/c957aa6946d094ad20188169002cbad0b8437a69/packages/plugin/test/live/kept-sources.test.ts#L1056).

**Restart.** Three presses put `old 3` on screen while the save of `1` is
issued and held and the save of `3` remains queued. The push shows
`pushed loading`. Shutdown starts during that drain, before the test advances
the retirement clock. The issued save can finish. The queued save is refused
with `count: could not be kept: the deck stopped before its queued save`, and
the retirement deadline warning is absent. Starting a fresh shell from the
same installed bundle shows `pushed 1` and leaves `1` on disk. The test
checks the saves and warnings. It leaves action-run counts on restart
unmeasured. [Restart during the drain](https://github.com/mike-north/liquideck/blob/c957aa6946d094ad20188169002cbad0b8437a69/packages/plugin/test/live/kept-sources.test.ts#L1201).

**Push.** Three presses show `count 3` while covering saves are held. With
the retirement clock held, the successor shows `pushed loading`. It accepts
an independent press and logs `ORDINARY_INPUT` before the files are available.
Once the test releases the saves, the picture and disk reach `3` without a
save-failure warning. A separate controlled drain test supplies a zero-run
report with a pending covering save and verifies that zero alone cannot end
the drain. [Coalesced saves during push](https://github.com/mike-north/liquideck/blob/c957aa6946d094ad20188169002cbad0b8437a69/packages/plugin/test/live/kept-sources.test.ts#L841), [drain with zero executions](https://github.com/mike-north/liquideck/blob/c957aa6946d094ad20188169002cbad0b8437a69/packages/plugin/test/live/retirement.test.ts#L54).

The ordered-run test queues a press on the blocked outgoing worker before
activation. It expects a stale zero at 100 ms to leave the worker alive, then
a fresh reply to report one execution and no save. The expected log records
the old action's start and completion without an abort, while the successor
shows `NEW0`. The live ordering remains unverified. No design decision for
the protocol 12 hand-over waits on this observation. To verify it, observe a
push with old input queued ahead of retirement and capture the fresh reply,
the old action's settlement and the worker's exit in order.
[Ordered run report](../../packages/plugin/test/live/settling.test.ts#L620).

The protected-slot test starts with a saved undo and holds the outgoing deck's
completion save. After the one-second drain and two-second release wait, the
successor shows the ordinary count but its undo key still shows
`undo loading`. When the writer finishes and confirms release, the saved slot
clears and the key shows `undo ready`. The next press logs `LIGHT_STARTED`
and records a fresh undo. [Protected slot after release](https://github.com/mike-north/liquideck/blob/c957aa6946d094ad20188169002cbad0b8437a69/packages/plugin/test/live/kept-sources.test.ts#L867).

**Reinstall.** At four seconds on the test clock the successor has saved `2`
and the old save of `1` still has a temporary file. Shutdown cannot confirm
termination within its bounds and logs the incomplete worker join. The test
removes the installed bundle, packs again for the same profile and home, and
starts a fresh shell. It shows `reinstalled 2`, reads the saved file once,
sweeps the temporary file, and performs no repair save or invalidation. The
new shell emits neither an unconfirmed-save nor an overwritten-save warning.
When the old rename is released, it fails on the old worker and disk stays
at `2`. The test traces file operations and logs, with no action-run count
across the install. [Reinstall after unconfirmed shutdown](https://github.com/mike-north/liquideck/blob/c957aa6946d094ad20188169002cbad0b8437a69/packages/plugin/test/live/kept-sources.test.ts#L1127).

The reaction test starts with the input already on and checks that the action
output file is empty. It then observes one recorded entry after an off-to-on
transition and checks that the count stays at one after starting a fresh
emulated app and shell, and again after a same-data push. [Reaction continuity](https://github.com/mike-north/liquideck/blob/c957aa6946d094ad20188169002cbad0b8437a69/packages/plugin/test/live/reactions.test.ts#L255-L314).

The evidence is from emulated app tests and controlled shell replies. To
verify the installed case, run the same four events on Stream Deck with an
existing protocol 12 installation. Record slot identity and pictures, action
starts, completions and aborts, file contents before and after a held save,
and timestamped shell logs. On push, also check that the existing profile
survives without another install. Physical timing and full log parity across
these events remain unverified.

#### Protocol history

Protocol 13 adds structured install advice to exact replies and stamps refused
push status with the request ID for the fallback in §4. Protocol 12 introduced
the opaque request ID and selection intent. An installed protocol 12 shell
refuses even a code-only protocol 13 push because the build and shell protocols
must match. Its exact reply says a reinstall is needed, and the CLI prints
that diagnostic with generic log-and-retry advice. A protocol 11 or older
status-only refusal now times out with exit 2, where it previously gave exit 1.

Protocol 11 adds `pending` and `saving` flags to correlated `openRuns` replies,
a `receipt` to `released`, and required `receipt`, `inherited` and `confirmed`
metadata to `hold`.
`invalidateKeptReceipt` discards pre-confirmation file evidence, including
predecessor receipts delivered later, without changing held data. `"unknown"`
explicitly represents unconfirmed provenance. Untouched source receipts forward through unread or failed-read builds.
The open-run wire and lifecycle agreement began with protocol 3. Protocol 4
also requires the generated profile key returned in installed action settings.
Earlier index-based shells
as well as name-based shells require a reinstall; replacing a deck build cannot
teach a fixed installed shell how to query or settle open runs. Both shell and
push retain the established protocol-mismatch refusal, without compatibility
aliases or a new authoring option.

### Build cleanup while retirement is pending

The running acknowledgement can return before the predecessor's settling grace
ends. Another push may publish a complete immutable build during that interval,
before selecting its pointer/request, or while an older pruning operation awaits
I/O. The shell therefore supplies explicit deletion eligibility from its own
acknowledged-generation history. Unknown complete directories are not evidence
of garbage; the current/previous accepted pair remains retained independently
of worker health, including after the predecessor crashes.

A producer keeps private ownership from atomic publication through its remaining
selection, packing and acknowledgement work. Per-hash metadata claims coordinate
that ownership with cleanup and contain no retirement or recursive-removal wait.
Current/request references also protect pending activation after its producer
finishes. Cleanup atomically claims only unowned eligible storage under a unique
private name, then releases the metadata claim before removing it. Even an
identical-hash republication can complete and be selected while the old removal
I/O is held. No global publication pause, arbitrary age heuristic or retain-all
policy substitutes for proof that storage is obsolete.

Failed removal stays owned as that unique old storage for a later retry. It
cannot acquire authority over the canonical path of a fresh same-hash build.
Known obsolete accepted builds are eventually removed by successful cleanup;
unrelated files, staging directories, producer-owned publications and unknown
complete directories remain protected. These are private publication/storage
rules within the existing protocol-3 design, with no new public API or authoring
concept.

## 5. What can be proved without hardware, and what can't

**Provable in tests, and required.** A swap leaves the slots, their ids and the
device's page untouched, so everything ticket 1 adds sits behind the
`StreamDeckApp` seam, where the emulated app proves it: the replay keeps the
device's page, each visible slot is redrawn exactly once, the old worker's
commands are dropped once it is detached, each refusal keeps the old deck and
records the alerts, `push` exits as specified, `current` swaps atomically, and the
worker runs under the app's Node flags and bare `PATH`.

Settling adds software-only proof through deferred real action executions,
controlled port ordering, fake-clock deadline assertions and native worker-exit
evidence. Success and rejection before the deadline avoid early abort; hung work
hits the fixed grace bound; idle or completed-expectation predecessors add no
grace delay. Detached commands and input remain isolated, refusal preserves the
old deck, shutdown/crash owns disposal, and a later push still progresses. These
tests do not establish app-launched watching, physical latency or any new
hardware observation.

Publication/pruning regressions use a real unsettled predecessor, consumed CLI
pushes, native worker exit, and controlled publish-before-select/removal-I/O
barriers. They cover both new and previously accepted hashes, repeated valid
pushes during retirement, fresh pictures/input, and actual obsolete cleanup.
The I/O barrier permits a same-hash producer to publish/select before old removal
is released, rather than closing only one sampled current-pointer race.

The emulated app must grow a **profile cache** (the profile key it installed,
refreshed by neither a deck swap nor a restart, as finding 08 saw for restarts)
and record **alerts** like any other command. U1 is now settled by the owner's 2026-11-09 observation below: the SDK-double
regressions retain actual old generated profile settings across an update install.
The public emulator API is unchanged; its first-install and restart model alone
must not be used as evidence that an update replaces profiles.

**Ticket 2 hardware-dependency audit (2026-11-05).** The route C change is
software mapping and layout. `deck-profile.ts` writes existing JSON settings;
`elgato.ts` reads those settings and already sends `switchToProfile` a physical
index. Findings 05 and 08 establish profile settings being returned and index
switching; the installed SDK event path forwards `payload.settings`. No new SDK
operation, install/update behavior, watch trigger or alert behavior is required.
The installed SDK's `ActionEvent` constructor assigns `source.payload`
unchanged; its profile service sends the supplied numeric index as `page`.
Tests cover numeric settings decoding, emitted JSON, the cached installed
layout, index-to-current-name replay at a nonfirst page, navigation, blank-slice
redraw and refusal. These are software evidence, not new hardware observations.
No hardware-only dependency was identified by that ticket's software work.
U1–U7 were unverified by that work; the owner's 2026-11-09 record below now
settles the listed checks within that sitting's limits.

**Original hardware sitting plan (now completed as recorded below).** These
were the smallest checks, in order, on a ticket 1 build from a scratch project
under `~/Documents`:

| #   | Original unknown                                                                                                                                                                                                           | Smallest check                                                                                                                                                            |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| U3  | Can a plugin started by the app read a project under `~/Documents` (macOS privacy controls), and under `~/Development`?                                                                                                    | Install the pack. Does the deck draw, or does a privacy prompt or the "can't find its deck" picture appear? If it draws, repeat from `~/Development` only when it didn't. |
| U4  | Does watching the live folder fire inside the app-launched plugin?                                                                                                                                                         | `push` a label change. It exits 0 when it does.                                                                                                                           |
| U7  | How long does it take from `push` to the key changing on the device?                                                                                                                                                       | Time the same push on the camera.                                                                                                                                         |
| U6  | Does `showAlert()` show over a plugin-set image, and does the image come back afterwards?                                                                                                                                  | `push` a change that adds a page. Watch the keys, and check that they still work after the alert.                                                                         |
| U1  | When a higher-build `.streamDeckPlugin` is opened over an installed one whose profile pages changed: which sheets appear, how many clicks do they take, and is the profile **replaced**, added as a **copy**, or **kept**? | Pack the changed deck and open its installable. Count the sheets, then read the profile list and swipe through the pages.                                                 |
| U2  | After that update, which page does the device land on, and does the deck follow it?                                                                                                                                        | Same step: note the page shown and whether a press works.                                                                                                                 |

U1 matters even if ticket 1 never ships: if the app keeps the old profile on an
update, today's reinstall path is silently broken for page changes. Route A's
unknowns (whether `link` needs developer mode, how a relink treats an
`AutoInstall` profile) are worth a run only if route B fails on hardware.

### Owner observation, 2026-11-09; retained-profile repair

The observations below summarize the hardware sitting; its full record is
unpublished. Base: `9dfc307b6b2f2937430418755566027dbb9ffb45`.
App: Stream Deck 7.6.0 (23012); a spare Stream Deck + XL;
`~/Documents/liquideck-hw-sitting`, label/counter/toggle only. Observations used
the camera and `dist/live/status.json`; the repair involved no access to the
hardware, app or its state.

| Check | Owner's observation                                                                                                                                                                                                 |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| U3    | Passed: app-started shell read `~/Documents` and mounted six seconds after install, without a privacy prompt or missing-deck picture. The conditional `~/Development` repeat was unnecessary and was not performed. |
| U4    | Passed: app-launched folder watching worked; label push exited 0 in 0.43 s.                                                                                                                                         |
| U7    | New label in the first camera frame after push returned; under about three seconds end to end, bounded by the capture round trip. The acknowledgement alone was 0.43 s.                                             |
| U6    | Passed: page-adding push exited 1; all keys showed the app alert over their images. Images returned within about six seconds; counter presses worked afterward, reaching 2.                                         |
| U1    | One install sheet, one click and installed toast. The existing single profile and its one page were kept, neither replaced nor copied. The new shell incorrectly reported pageCount 2 as running.                   |
| U2    | Device stayed on page 1; presses worked and the deck followed it.                                                                                                                                                   |

A renamed build also kept the old profile, added no renamed profile and did not
switch. Selecting the old profile failed index validation; repacking under its
old name then failed profile-name validation. Only **Preferences → Plugins →
uninstall LiquiDeck** (which removed its profiles), followed by fresh installation,
recovered. Fresh install auto-switched. After recovery the device drew while an
earlier `refused` status remained until a push; current successful mount status
must supersede that earlier outcome.

The repair keeps the app API unchanged. Every generated slot saves the existing
profile key; the private SDK adapter checks the settings actually returned by
that slot's appearance. Missing legacy evidence and mismatched layouts cannot
borrow compatibility from the new shell's configuration. Startup cannot claim
running from an empty cache. A compatible active page attests to the generated
layout without requiring hidden pages to appear. The shell reconsiders actual
appearances and serializes refusal/recovery with current mount acknowledgement.
A refused push preserves its previous working deck.

This is evidence of generated settings, not a query of all actual installed
pages. Manual edits that leave settings unchanged are not detectable through
this SDK seam. Hardware latency, privacy behavior elsewhere, focus effects of
deep links, pinned/app-specific install behavior, quarantine prompts and the
other unrelated historical unknowns remain bounded by their original evidence.
U4 makes later research Ticket 4's conditional fallback unnecessary; broader
issue #31 remains open. No hardware check is a merge gate for this repair.
