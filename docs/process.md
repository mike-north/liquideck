# Build process

How a ticket moves from branch to `main`, and the commands behind it. The rules
themselves are in `BRIEF.md`; this page is the mechanics.

## One command checks everything

```bash
pnpm run check
```

builds every package once and writes the test build completion record. It holds
the checkout's test build lock from the build through the concurrent package
checks, workspace checks and tests. The gate compares the build input inventories
from before and after compilation. If they differ, it exits before writing the
completion record or starting any parallel checks. Vitest uses the recorded build.
API Extractor checks the committed reports and emits the declaration rollups during
the build.
The parallel package branch runs framework lint and type checks alongside the
sample and fixture projects' own checks, including their layout checks.
The build and checks run in the gate's foreground process group, so Ctrl-C
reaches them directly. The gate replaces pnpm's script shell so it can
receive and forward SIGTERM to the active launcher. It reports an interrupted
exit for either signal. If the gate is killed, the active launcher keeps the
checkout lock until it exits. A waiting run then reclaims the lock.

Linux CI runs the named workspace checks alongside three Vitest jobs for core,
workspace scripts, and the remaining projects. Each test job builds its own
checkout through Vitest setup and checks for temporary files left behind.
The required `ci` check requires a success result from each of the four
individual jobs. A failed, cancelled, skipped, or missing result fails it.
The local gate also runs layout checks for the sample and acceptance decks
and `check:sdk-only`.
The local pieces:

| Script                              | What it checks                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `pnpm run build`                    | `tsc` emit for every package, then the API Extractor rollup. Fails if an API report has drifted.                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `pnpm run check:lint`               | ESLint, typescript-eslint strict type-checked, TSDoc syntax.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `pnpm -r check:types`               | `tsc --noEmit` per package over `src/` and `test/`. Tests are type-checked, not only stripped.                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `pnpm run check:types`              | `tsc --noEmit` over the workspace scripts and configs.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `pnpm run test`                     | Vitest, one project per package plus one for the workspace scripts. Needs no build first: it builds the packages itself when their output is missing or older than their source (see below).                                                                                                                                                                                                                                                                                                                                                           |
| `pnpm run check:api-report`         | API Extractor compares the public API with the committed `etc/*.api.md` report.                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `pnpm run check:declaration-rollup` | Packs each package and fails if the tarball carries any declaration file other than the rollup.                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `pnpm run check:depcruise`          | dependency-cruiser enforces the dependency rules from the brief.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `pnpm run check:syncpack`           | One version of every dependency across the workspace.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `pnpm run check:publint`            | publint, strict mode, on each package.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `pnpm run check:attw`               | Are The Types Wrong on each packed package, ESM-only profile.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `pnpm run check:no-major-changeset` | No changeset declares a `major` release.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `pnpm run check:fixtures`           | Every recorded scenario under `scenarios/`: a fixture user project, a recorded change, four checks. `docs/fixtures.md` has the formats.                                                                                                                                                                                                                                                                                                                                                                                                                |
| `pnpm run check:evals`              | Every agent-driven scenario under `scenarios/` reads, and every results file beside it has the fixed shape, empty or filled. Drives no agent. `docs/fixtures.md` has the formats and how a run is driven.                                                                                                                                                                                                                                                                                                                                              |
| `pnpm run check:integrations-guide` | Every route named in `deck-kit/integrations/` is installable: npm packages at the stated version or newer, `osascript` on the `PATH`; a route named in prose must be in a route table. Skips with a message when the registry is unreachable.                                                                                                                                                                                                                                                                                                          |
| `pnpm run check:deck-kit`           | The `deck-kit/` plugin is structurally sound: manifest and marketplace entry valid and agreeing on the name, every agent and skill carrying the frontmatter the format needs, each role naming the places of a user project it owns and never touches as the model assigns them, the reader holding read tools only, every link in the plugin resolving, every passage a skill quotes matching the example project, and the example project type-checking. Runs `claude plugin validate --strict` when `claude` is present and says so when it is not. |
| `pnpm run check:starter`            | deck-kit's starter (`deck-kit/skills/start-a-project/starter/`) is what `fixtures/counter-only` makes standalone, with every framework dependency at the version its package declares. `pnpm run fix:starter` writes it; the release's `version-packages` runs that after `changeset version`, so the starter names the versions released.                                                                                                                                                                                                             |
| `pnpm run build:docs`               | The docs wrapper runs API Documenter into `docs/api/` (generated, not committed), keeping case-only exports on distinct pages.                                                                                                                                                                                                                                                                                                                                                                                                                         |

The docs wrapper (`scripts/docs/build.ts`) discovers sibling names differing only
by case in Extractor's built models. It wraps the installed Documenter's shared
filename utility for that generation, replacing ambiguous name components with
compact reserved tokens assigned from the sorted exact spellings. Pages and all
generated links therefore use the same case-insensitive-safe paths, including
same-kind exports and descendants. The
utility has no container argument, so other occurrences of an ambiguous spelling
also use that component. Tokens use a tilde (which the installed sanitizer never
emits) and a base-36 ordinal, independent of identifier length and at most eight
ASCII bytes. Non-ambiguous spellings keep the installed naming rule. The hook
bounds replacement components, not the complete filename: the installed renderer
still combines package/hierarchy components, overload suffixes and `.md`, subject
to the filesystem's filename/path limits. Changing the collision spelling set
can reassign tokens; identical model inputs produce identical names.
Documenter still owns symbol resolution, content, overload suffixes and output
cleanup; there are no duplicate pages or old-name aliases. Regenerate links when
comparing docs across a collision change; filenames are not stable symbol IDs.

## Testing needs no build first

On a fresh checkout, `pnpm test` at the root, or `pnpm test` in a package
under `packages/`, passes straight after `pnpm install`. Some tests run a
package as a consumer does, from its `exports` and `bin` at `dist/`: the
command-line tools as subprocesses, the pack command, the simulator's page.
Vitest's global setup (`scripts/vitest/ensure-built.ts`) runs `pnpm run build`
before the tests when the completion record is missing, the build inputs
differ from the record, or a required output is missing. It also rebuilds once
for older records that may have been written without comparing the inventories
from before and after compilation. A package's `test` script passes
`--root ../.. --project <name>` so it runs the same root configuration.
Runs that start together, such as `pnpm -r --filter "./packages/*" test`, take a lock
through teardown, so one builds and the others wait. `pnpm run check` shares
this lock. Run standalone build and API report commands separately from readers
in the same worktree, since they also emit package output.

The sample deck and the fixtures are user projects that a run copies out of
the repository, so their own `test` script stays a plain `vitest run`; it
imports the packages through `dist/`, so run it after `pnpm test` or
`pnpm run build`, which also means a bare `pnpm -r test` is not a fresh-checkout
command. Type checks (`pnpm -r check:types`) likewise read the
packages' rolled-up declarations from `dist/` and need `pnpm run build`.

### Temporary directories

Tests remove the temporary directories they create, whether they pass or fail.
To keep a failed starter integration project for diagnosis, set
`LIQUIDECK_KEEP_FAILED_TEST_DIR=1` when running
`pnpm exec vitest run --project workspace scripts/starter/starter.test.ts`. The
failed test prints the path it kept. A passing test removes its directories
even when the variable is set.

### Focused tests for core and the plugin (Nx pilot)

While working on `@liquideck/core` or `@liquideck/plugin`, run only that
package's tests against a cached build:

```bash
pnpm run test:focused:core
pnpm run test:focused:plugin
pnpm run test:focused:plugin shell.test --maxWorkers=2
```

Each first runs `nx run-many --targets=build` for the package, which also
builds its workspace dependencies (the plugin's are core, `secrets` and
`stream-deck-app`). Each build target (`packages/<name>/project.json`)
deletes that package's `dist/`, `types/`, `temp/` and doc model in
`temp/api/`, then runs the package's own unchanged `build` script, so a file
left by a deleted source never reaches the cache. Nx keeps a cache on this
machine only (`nx.json` sets `neverConnectToCloud`; there is no remote cache):
Nx 24 puts it in `~/.nx/<repository id>/cache`, shared by every worktree of
this repository for that user, and its workspace data in `.nx/`, which git
ignores. It replays a build whose inputs it has seen before instead of running
`tsc` and API Extractor again. The inputs are the package's `src/`,
`package.json`, `tsconfig.build.json`, `api-extractor*.json` and
`etc/*.api.md`; the root `tsconfig.base.json`, `api-extractor.base.json`,
`pnpm-lock.yaml` (which pins every installed dependency) and
`pnpm-workspace.yaml`; the Node version; and its dependencies' declarations
and manifests. The outputs it caches and restores are `dist/`, `types/`, the
package's `temp/` and its doc model in `temp/api/`. The build writes no
tracked file. If a replayed build ever looks wrong, `pnpm exec nx reset`
empties the cache and the next run builds from scratch.

The build runs API Extractor as `pnpm run build` does, so a focused run fails
when a package's public API no longer matches its committed
`etc/<name>.api.md`. When you change a public API on purpose, run
`pnpm --filter <package> fix:api-report` and commit the report (see
[Changing a public API](#changing-a-public-api)).

The entry point digests those packages' build inputs before Nx runs and
again after it succeeds, and stops if they differ: a file changed during the
build. Otherwise it records the first digest and one of each `dist/` in
`temp/prebuilt/`, and runs `vitest run --project <package>` with
`LIQUIDECK_TEST_PREBUILT` set. With it set, Vitest's global setup builds
nothing: it fails the run if any selected project is not the named package,
or if the package or a dependency changed after the stamp was written.
Without it, the global setup uses the workspace completion record. A focused
build covers only its package and dependencies and invalidates that workspace
record, so the plain test path rebuilds the whole workspace. Other
arguments go to Vitest, except `--project`, `--root` and `--config`, which
would select other projects or configuration and are refused.

Nx hashes the files in the working tree, committed or not, but not the ones
`.gitignore` hides, and its unanchored patterns (`logs`, `out`, `dist`,
`coverage`, `*.local.*`, `*.log`) match inside `src/` too, where `tsc` still
compiles them. The entry point refuses to run while any such file sits under
the `src/` of a package it builds; rename it or use `pnpm run check`.

Use the focused path while iterating on a change confined to one of these
packages:

| You changed                                             | Run                                                                                |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `packages/core/src/` or `packages/core/test/` only      | `pnpm run test:focused:core`, then `pnpm run test:focused:plugin`, which uses core |
| `packages/plugin/src/` or `packages/plugin/test/` only  | `pnpm run test:focused:plugin`                                                     |
| Anything else, or more than you can map with confidence | `pnpm run check`                                                                   |

The focused path is not the gate. Before a pull request, and whenever a change
touches anything shared, run the full `pnpm run check`: the root or a package's
`tsconfig*.json`, `api-extractor*.json`, `vitest.config.ts`, `eslint.config.ts`,
`.dependency-cruiser.js`, `nx.json` or a `project.json`, `package.json`
(dependencies, `exports`, `bin`, scripts), `pnpm-lock.yaml` or
`pnpm-workspace.yaml`, an `etc/*.api.md` report, `scripts/`, another package,
an example or fixture, `deck-kit/`, or docs. Core is used by every other
package, so a core change that reaches its public API or runtime behaviour
needs the full check too. New and uncommitted files count: they are part of
the build and the tests either way, and a new file outside `src/` or `test/`
is a reason for the full check. The focused run skips lint and the package
type checks (`check:types` covers `test/`); run `pnpm --filter <package> check`
for those.

A focused build and its test run each take `temp/test-build.lock`. A build
that acquires the lock in between can replace the focused output, causing
the focused run's stamp check to fail. Run focused commands separately from
other builds or tests in the same worktree.

## Running a deck

After `pnpm run build` (or a `pnpm test`), run the sample deck's tests,
preview it in the browser, or pack its plugin:

```bash
pnpm --filter sample-deck test
pnpm run dev
pnpm run build:deck
```

`dev` serves `examples/sample-deck/src/deck.ts` in the simulator with live
sources. The simulator hosts the deck on an emulation of the Stream Deck app,
so pages change only as they do on the device: drag across the strip past one
slice's width (right to left for the next page, left to right for the
previous), use the `‹` `›` buttons or the ← → keys, or press a key that shows
a page. Every swipe wraps. The page marked between the arrows is the one the
device shows. A banner above the device shows anything the real app would get
wrong silently, such as images sent faster than it draws them. `build:deck` packs that same module into `examples/sample-deck/dist/`,
producing one `.streamDeckPlugin` and the project's `dist/live/` deck build.
The plugin carries the deck's profile, with
one page per page of the deck, and its manifest declares it. Packing does not
install the plugin or contact the device.

`liquideck-simulator --no-secrets src/deck.ts` runs with an empty secret store:
the deck's sources read no secret, so it shows what it shows when one is
missing, and your own store (`~/.config/liquideck/secrets`) is never opened.
Use it to preview a deck without your own secrets, or to see its missing-secret
state.

The preview uses a stand-in for the Node-only `@ofocus/sdk` whether or not it
is installed. For the Node built-ins the deck-kit examples use
(`node:child_process`, `node:util`, `node:fs/promises`, `node:os` and
`node:path`), it supplies stand-ins where Vite has no browser implementation.
Operations that need the Mac fail. A project that checks for one of these
features and falls back may behave differently in the preview or fail to load
there.

The deck loads as a static dependency of the preview page. If its module graph
fails to load, link, or evaluate, or the deck fails to mount, the preview shows
the failure in the deck area.

A user project runs `liquideck-simulator src/deck.ts` for its browser preview
and `liquideck-plugin pack src/deck.ts` to pack it, as its `dev` and
`build:deck` scripts. Deck-kit's starter has both. For stored secrets, install
Google Chrome in `/Applications` and use the isolated window the simulator
opens. Reloading that tab keeps its access when browser session storage is
available. If storage is blocked, the page explains when access ends. Restart
the simulator to open a new window with access.

The address printed in the terminal opens a preview without access to the
store. With `--no-secrets`, the simulator opens it in your default browser.
Set `BROWSER=none` to open the printed address yourself.

Install the generated plugin in the Stream Deck app only when the user asks
to put it on hardware. The pack
command prints the plugin's path and the one `open` command that installs it.
The profile installs with the plugin; there is no separate profile to open.
The plugin can switch the device's pages only in the profile its manifest
declares, so a profile imported by hand would sit beside it as a second
profile the plugin cannot move.

Tests use `startDeck` from `@liquideck/testing`: a fixed clock, source reports
supplied by the test, and recorded actions that never run. For a still image,
pass a test key's finished `shows` tree to `keySvg` from `@liquideck/core` and
save the returned SVG. An optional fixed `Date` evaluates its animations.

### On hardware

Install once when the user asks to put the deck on hardware: run
`liquideck-plugin pack src/deck.ts` and the printed `open` command, then
confirm the install in the Stream Deck app. The installable contains the SDK
shell and the profile; the deck code lives in the project's `dist/live/`.
Keep that project folder in place. The shell runs JavaScript built there
without a click, with the same trust as the project's code.

After a change, run:

```bash
liquideck-plugin push src/deck.ts
```

`push` builds the deck and waits up to ten seconds for the installed shell
to acknowledge it. `--out <dir>` uses another output folder; `--timeout <s>`
changes the wait. The sample project's script is `pnpm run push:deck`.

- Exit **0**: the shell mounted the build and replayed its visible slots.
  Their ids and the device's page stay the same, and the app needs no
  restart or install. Pushing identical code leaves the running deck alone.
  Renaming or reordering pages at the same count, adding the first dial or
  strip layer, and removing the last all reload this way. Every physical
  dial carries the action even when the deck uses no strip controls; its
  slices redraw blank within the same image budget as the keys. A quick
  page flip coalesces pending drawing onto the current slots. Slot settings store the physical page index, which
  the running deck maps to its current logical page name. After a reorder,
  the device stays at that index and shows the page now at that position.
- Exit **1**: the build was refused. A different device, profile name,
  added or removed physical page, or incompatible shell/worker protocol
  needs a reinstall. The old deck keeps
  running, its visible keys alert, and the command names the refusal and
  prints the newly packed installable's `open` command. A broken module or
  refused mount also leaves the old deck running. Shells installed with
  the former name-based page settings use a different protocol identity
  and require a reinstall; there is no name-settings compatibility mode.
  A name-based or invalid slot setting is refused by the new surface,
  logged as needing reinstall, and receives no drawing or input routing.
  An invalid reappearance revokes that slot's previous binding and pending blank.
  Protocol 4 requires a fresh profile whose installed action settings attest
  to the generated device, profile name and page count. Earlier fixed shells
  cannot acquire these checks, open-run reporting or bounded settling by push.
  A deck that cannot be built also exits 1: the command prints the error and no
  `open` command, and asks nothing of the shell.
- Exit **2**: no shell answered. It may not be installed, may be running
  from another project, or may not be running. A stale status file never
  counts as an answer.

Each push retains its own outcome even when the shell has already recovered
its previous worker and the current mount status says running again. That
recovery does not turn the refused attempt into success.

Pushing a new worker leaves the installed shell in place. The updated worker
retries direct image sends when it receives the rejection. The updated shell
also retries SDK rejections for images it buffered and released after
activation. Older shells log a rejection for an image released after
activation. The key or slice can stay stale until another redraw sends an
image for that slot.

### Held controls

A deck-side page change or a swipe that withdraws a held slot ends the
press. Closing a container or changing its showing also ends its held
presses. Within one showing, replacing or removing a key ends its press
if it defines `end`. A key without `end` can finish its press across a
redraw of the same showing. The original `end` handler gets `cancelled`
and the reading from the original down. A matching release runs the
ordinary gesture and `end` with `released`. An up without a matching down
does nothing.

Update the deck project's own `@liquideck` packages to versions that include
this change before running `push`. The core and app surface are bundled into
the pushed worker and use the existing page and input events, so a compatible
installed shell can run the new worker without a reinstall. The mic example
queues volume writes in the worker so that a cancellation mute follows an
earlier unmute. If the mute command fails, the mic stays live. The failure
is logged and the example does not retry.

Known gaps are replacement of a running build by a push while a press is
held, device disconnects, unusual or displaced app slot reports, and a
control whose drawing throws while a press is held, which can stop the
deck's worker before the press ends.
Cleanup across those boundaries is outside the held-press guarantee.

### Worker replacement

A replacement starts with initial UI state and fetches its sources again.
The shell validates the actual slots through mount, replay, image acknowledgements
and status preparation. The acknowledgement covers a finite initial replay;
continuing animation and subsequent input flow as ordinary output, so an active
deck need not become idle to finish reloading. Pending navigation survives replay
retries until its physical page request is sent. Before a successful acknowledgement
commits the replacement, a refusal restores the previous worker with its state
and images when its replay succeeds. Worker failure or shutdown cancels an
outstanding replay image wait; the shell still owns and reports late SDK failures, which cannot acknowledge or
replace a later generation. A fresh outcome for a push's pointer change also
answers its matching request notification. The old surface
is detached from inputs and outputs once the new replay starts.

Restoration replays any predecessor detached for replacement, even if the
candidate released no SDK picture: a source or action can finish while detached
and update a cached frame whose output never reached the device. A replay that
schedules no draw waits only for its currently pending SDK commands, without
waiting for a future source poll. A replay that schedules drawing still waits
for that actual draw and its finite SDK acknowledgements, including budget delays.

An SDK redraw rejection or restoration timeout cannot skip refusal bookkeeping:
`current` still rolls back to the predecessor's build and a fresh refusal names
the rejected candidate. The diagnostic retains both the original failure and the
unconfirmed restoration. The worker whose replay failed loses input/output
authority and is reclaimed with bounded, owned cleanup. Selecting the old build
is not proof that its pixels returned or that its worker still runs. Once the SDK
recovers, a later valid push can start a fresh worker.

The fixed shell applies the existing image budget to actual SDK calls, across
initial replay, buffered release and ordinary worker output. Worker frame timing
alone cannot bound SDK bursts after a delayed acknowledgement. Unsent pictures
coalesce by target; their acknowledgement waiters follow the latest queued
picture's actual SDK result. Immediately before transmission the relay rechecks
the current generation and exact visible slot appearance, so hidden or superseded
output is discarded. Navigation does not consume image capacity or wait behind
pictures that its page request may invalidate.

Pictures keep the exact slot appearance they addressed when the shell received
them, through staging and queued transmission. Reusing a slot id for different
coordinates or a different page cannot authorize its older staged picture. The
finite initial replay enters the paced queue as one captured batch, then waits
for its lifecycle-owned SDK results together. Slow SDK acknowledgements do not
hold later batch pictures out of the queue; future animation stays outside that
commit barrier. Cache changes still require validation and fresh replay, and
failure or shutdown releases the wait while late SDK settlements remain owned.

The successful mounted-and-replayed acknowledgement is the commit point. The shell
immediately starts bounded retirement of the detached old worker. Its already-open
action executions get up to one second to settle naturally while the replacement
continues to receive input and draw. A fresh zero count stops the old deck without
waiting out that second. A completed action held only for an expected source
change is no longer open; source fetches, feed connections and leaked user timers
do not extend the grace. Aborting or superseding an execution does not itself
settle it.

The shell queries the count over the same ordered worker port as input, after
detachment. Each reply belongs to one fresh query, so queued presses and serial
continuations cannot hide behind a cached zero. Missing, malformed or stale
reports consume the remaining grace rather than pretending the old deck is idle.
At zero or the fixed grace deadline, the shell stops the deck, aborts remaining
runs, closes feeds and terminates the worker, including leaked timers. The grace
never restarts for later runs or reports. Shutdown or worker failure ends it
immediately; the serialized lifecycle and shutdown still own all cleanup.

The one-second grace precedes the existing cleanup bounds: a stop acknowledgement
has 250 ms, and the join of native termination has ten seconds. A failed native
termination join is reported and remains owned for shutdown. A refused candidate
never retires its predecessor: the old deck remains running, with its own action
executions, until a replacement actually commits.

Build cleanup uses accepted-generation history, not an inventory of every hash
directory. Only earlier acknowledged builds outside the current/previous retained
pair can become obsolete. The retained pair follows acceptance
history independently of worker health, so a crash does not erase the previous
accepted build. A complete publication may still belong to a producer before its
pointer or request is visible; it remains protected through selection and
acknowledgement, including reuse of an older accepted hash. Pending selections
remain protected after the producer finishes. Unselected or unknown complete
directories are not assumed to be garbage.

Cleanup claims unowned obsolete storage before awaiting its recursive removal.
A fresh publication of the same hash has separate storage and can be selected
while that older removal I/O is still pending. Producers do not wait for an old
deck's settling grace or removal I/O to publish. Removal failures retain ownership
of the claimed old storage for retry; they cannot authorize deletion of a newer
canonical build. Genuinely obsolete accepted builds are still removed, while
unrelated files and staging directories remain untouched.

Failure and missing-project cleanup retain ownership before clearing their
surface references. A bounded native-termination join can time out while its
result remains unsettled, independently of thread exit. Later shutdown joins
that same result and reports incomplete cleanup until it can confirm settlement;
a timeout never silently drops the worker or invokes native termination again.
A later invalid slot is a fault of the accepted generation and cannot resurrect
the retired deck. A write already sent to the world may still finish there;
it returns as source data.

Closing the transmission queue cancels its capacity timer and discards unsent
pictures. Already-issued SDK operations cannot be unsent; their settlements stay
owned and cannot acknowledge or replace a later generation.

Only `pack` writes an installable; a refused `push` uses that pack step.
Packing and pushing do not install anything or drive the Stream Deck app.
For profile, device or protocol changes, the owner-observed recovery is
**Stream Deck Preferences → Plugins → uninstall LiquiDeck** (removes its
profiles), then install the newly packed plugin fresh using the printed `open`
command. On 2026-11-09, Stream Deck 7.6.0 (23012) kept existing profiles and page
counts on an update install; a renamed build added no profile and did not switch.
A simple reinstall therefore does not promise replacement or activation of a
renamed profile. The older findings about CLI unlink leaving orphan profiles
remain historical observations of that different operation.

Startup waits for actual installed slot evidence before acknowledging running.
Each generated action saves its profile key alongside its page index; the SDK
adapter validates the settings the app returns, independently of the new shell's
configuration. A compatible visible page is enough; hidden pages need not appear.
Missing or incompatible settings are refused with the recovery above. These
settings describe the generated profile, not an inventory of pages manually
edited later in the app; the SDK offers no installed-page-count query here.
With no slots shown, select the LiquiDeck profile before expecting a running
acknowledgement. A successful current mount replaces the earlier startup refusal.

Software outcomes are tested through emulated app and SDK boundaries. The
2026-11-09 hardware sitting established project access under `~/Documents`, watching,
alerts and recovery, and bounded physical label latency at about three seconds
(the acknowledgement was 0.43 s). These are observations from that sitting;
the repair itself was not run on hardware. Remaining limits and the record are in
[the live-reload design, section 5](research/live-reload.md#5-what-can-be-proved-without-hardware-and-what-cant).

## Changing a public API

API Extractor keeps a report of each package's public API in
`packages/<name>/etc/<name>.api.md`. `pnpm run build` and
`pnpm run check:api-report` fail when the API changed and the report did not.
To accept the change:

```bash
pnpm run fix:api-report
```

then commit the updated report. Any change to a public API needs the project owner's
approval, or the API reviewer's. The supervisor runs it on the pull request
before signing off:

```bash
/api-review <n>
```

It leaves a pending review on the pull request for the project owner and never approves on
its own. `docs/api-review.md` has what it checks and why it runs where it
does.

## Changesets

Every user-visible change to a published package carries a changeset:

```bash
pnpm changeset
```

Pick `patch` or `minor`. Never `major`: every package stays in 0.x until the project owner
deliberately cuts 1.0, and the `no-1.0` workflow fails any pull request whose
changesets declare a `major` release.

## Teaching and design review

Before a pull request merges, any change under `deck-kit/` needs a teaching
review, and a new or changed `docs/research/` document that proposes an API or
concept needs a design review. A pull request that does both needs both:

```bash
/teaching-design-review <n>
```

The [teaching and design review instructions](../.claude/skills/teaching-design-review/SKILL.md)
select by path, then read research documents for proposal intent. They gather
committed diffs and leave findings and separate verdicts in one pending review
for the project owner; `--dry-run` saves Markdown without posting. Teaching is checked against
the framework at that head, while a design is checked for evidence, alternatives,
fit with data, UI state and the clock, power and lifecycle. These are separate
from the API review above: a proposal does not approve its future public API.

All applicable API, teaching and design findings use one shared work area,
`scratch/pr-review/pr-<n>/work`, initialized once per head. Their findings are
merged and posted once through the [shared posting procedure](review-posting.md).
A later head can replace the pipeline-marked earlier pending review. The normal
poster verifies the review and every inline comment; exit 6 stops posting,
saves the findings and informs the supervisor. No skill clears another reviewer's same-head findings. Code review is
unchanged.

Before every post, compare raw and merged counts and their finding-id sets.
If counts differ or a raw id is missing, include the full raw list in the body
so separate concerns on one line survive the plugin's merge. A clean verdict never
approves or merges; after a push, repeat each applicable review.

## Merging: the supervisor sign-off

Branch protection on `main` requires two status checks on a pull request's
head commit: `ci` and `supervisor-sign-off`. CI reports on its own. The
sign-off is a commit status that only the orchestrating agent sets, so nothing
merges before it has signed off.

Run `/api-review <n>` for changed `etc/*.api.md` reports and
`/teaching-design-review <n>` for deck-kit changes and research proposals as
specified above. Run the specialist skills sequentially: API capture first when
required, then teaching/design capture. Both use the same work area and one final posting step, as
[the shared procedure](review-posting.md) specifies. Each review keeps its own
scope and verdict. Code review and its existing requirements are unchanged.

Before posting, read the head and pending reviews:

```bash
gh pr view <n> --repo mike-north/liquideck --json headRefOid,reviews
```

Inspect pending review bodies for the pipeline marker, then use the normal
poster. Its ownership check requires the marker in the review and every inline
comment. An unmarked body or comment causes exit 6: preserve the complete
findings as a file and inform the supervisor without another post.

Before each specialist live post, stop for a pending code-review draft, which
shares the ownership marker but lacks the specialist posting note. For a
specialist draft, validate the saved receipt's review id and full lowercase
commit SHA, then compare the pending review's body with the saved body of the
last successful post, normalizing only line endings and the one trailing output
newline. Any difference stops the post: keep the findings as files and
tell the supervisor. Save the posted body per head after every successful post,
as the shared procedure describes.

An edit inside a pipeline inline comment that keeps the marker is not detected.
Within this specialist procedure, to keep a draft from being replaced,
change its summary in any way, or add a comment. Code review's own poster
replaces a marked specialist draft without the summary check when the body and
every inline comment retain its marker. GitHub allows only one pending review
per user on a pull request.

Sign off only when **every applicable reviewer's verdict is clean at the current
head and CI is green**. Check each raw verdict, not only the merged summary;
deduplication must not hide a request for changes. Missing or stale verdicts
prevent sign-off. A review may remain pending at merge: the project owner submits drafts after
reading them, independently of this gate. Draft submission and posting success
are not extra merge gates. Once these review and CI conditions hold, run:

```bash
gh workflow run supervisor-sign-off --repo mike-north/liquideck -f pr=<n> -f sha=<full-reviewed-sha>
```

The run checks that the supplied full lowercase SHA is still the pull request's
head, then sets the `supervisor-sign-off` status to success on that SHA. A
later push to the pull request creates a new head commit with no status, so the
sign-off must be repeated after every push.

To see whether a pull request is signed off:

```bash
gh pr checks <n> --repo mike-north/liquideck
```

## Release

Merging to `main` runs the `release` workflow, which opens or updates the
"Version packages" pull request from the pending changesets. Merging that pull
request publishes the bumped packages to npm. Publishing needs an `NPM_TOKEN`
repository secret, and the repository setting "Allow GitHub Actions to create
and approve pull requests" must be on.
