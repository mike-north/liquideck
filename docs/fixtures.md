# Fixtures and scenarios

A fixture is a user project frozen at a starting point. A scenario is a
fixture, a change, and the checks that decide whether the changed project is
right. One command runs every recorded scenario in seconds, and CI runs it
on every pull request:

```bash
pnpm run check:fixtures
```

It is also part of `pnpm run check`. Work copies are left under `temp/` for
inspection; nothing in `fixtures/` or `scenarios/` is modified by a run.

## The fixture format

`fixtures/<name>/` is a complete user project: `package.json`,
`tsconfig.json`, `src/`, `test/`, `README.md`, in the places every user
project has (`src/sources/`, `src/state/`, `src/keys/`, `src/roles.ts`,
`src/style.ts` and `src/deck.ts`; see deck-kit's `the-model` skill). Its
`tsconfig.json` sets `"jsx": "react-jsx"` and `"jsxImportSource":
"@liquideck/core"`, so a file that draws ends in `.tsx`. Two things
make it a fixture rather than an example:

- It is a private workspace package (`fixtures/*` in `pnpm-workspace.yaml`)
  whose framework dependencies are `workspace:^` links. The root
  `pnpm install` that CI already runs installs it, so a scenario never
  installs anything. The workspace checks (lint, `pnpm -r check:types`, the
  root `vitest`) cover it like any package, so a fixture that stops building
  against the current framework fails CI at once instead of rotting.
- Its content is frozen. A fixture never tracks `examples/sample-deck`; it
  is a snapshot of a project at a chosen point, and it changes only when a
  framework change forces every user project to change, which is a
  deliberate migration of the fixture and of every scenario's change, in one
  commit that says so. Only its framework dependencies float.

The fixture, `counter-only`, holds one key, the counter, on the top-left key
of its one page, with its test on the test deck. It is also the starter a
user's project begins as: `pnpm run fix:starter` writes it, made standalone
(its framework dependencies named by version, the base `tsconfig.json`
options folded in, and the workspace's `allowBuilds` in a
`pnpm-workspace.yaml` of its own, since pnpm reads it nowhere else), into
deck-kit's `skills/start-a-project/starter/`, and `pnpm run
check:starter` fails when that copy differs, so a migration of the fixture
is a migration of the starter in the same commit. Every eval run starts from
it, and two recorded scenarios change it: `add-toggle` adds a toggle beside
the counter, and `add-overdue-count` adds a key that reads a source, with
the source's reports recorded in the scenario.

## The scenario format

`scenarios/<name>/` holds `scenario.json` and `change/`.

`scenario.json`:

```json
{
  "fixture": "counter-only",
  "description": "Add a toggle key beside the counter: a tap flips it between off and on.",
  "allowedPaths": ["src/", "test/", "README.md"],
  "keys": [
    {
      "slot": { "row": 0, "column": 1 },
      "events": [{ "type": "tap" }, { "type": "tap" }],
      "shows": [{ "texts": ["off"] }, { "texts": ["on"] }, { "texts": ["off"] }]
    }
  ]
}
```

- `fixture` names the directory under `fixtures/` the scenario starts from.
- `description` is one line for people and reports.
- `allowedPaths` lists where the change may touch the project, relative to
  its root. An entry ending in `/` allows everything under that directory,
  matched on a path segment boundary, so `src/` allows
  `src/keys/toggle.tsx` and not `src-old/keys/toggle.tsx`. Any other entry
  allows exactly that file. The list must not be empty; a scenario that
  allows nothing cannot have a change, and there is no allow-all.
- `remove` (optional) lists files and links the change deletes, relative to
  the project root. The runner applies them before it copies the overlay.
- `keys` lists every key the deck must have on the page it starts on, and
  nothing else: its slot, the events that happen after the deck starts,
  what the key shows (the first when the deck starts, then one after each
  event), and, optionally, `fired`, every action fired over the events, in
  order (nothing, when it is left out). A date in a payload is written
  `{ "$date": "2026-11-03T17:00:00.000Z" }`, its ISO string in UTC, so it is
  not read as a string of the same moment.

What a key shows is written as its projection, as much as the design says:
`texts` (the text of every `text` element, in order), `color` (the main
colour, as hex, or `null` for none), `glow` (0 dim to 1 lit) and `moves`
(the outermost animation's `period`, `start` and `duration`, or `null` when
still). A field left out is not compared, so a scenario states what its
design says and no more; `null` in place of a look is a blank key. A look
that states nothing, or a field the projection does not have, is refused
when the scenario is read. A scenario never names the project's code.

An event is a press of the key, `{ "type": "tap" }` or `{ "type": "hold" }`,
or a source's report, recorded in place of the source:
`{ "type": "serve", "source": "<name>", "data": { ... } }` with the data in
the source's own shape, or `{ "type": "fail", "source": "<name>",
"message": "..." }`. A source is named by the `name` it was defined with.
The runner delivers a report through the test deck: a serve becomes what
the source's fetches answer, and a fail makes them fail, so the deck keeps
the last data and marks it stale. The runner then replugs the test deck,
which fetches every source at once, so the deck shows the report without
the clock moving. So a recorded failure proves the stale look the way a
source going dark on the deck does; the scenario installs no integration,
and every fetch is answered by the test deck, never by the source's own
fetch.
Served data is JSON, so a source whose shape holds a date cannot be served
one by a recorded scenario; test that in the project's own tests. A serve
without its `data` or `source`, or a fail without its `message`, is refused
when the scenario is read.

```json
{
  "slot": { "row": 0, "column": 1 },
  "events": [
    { "type": "serve", "source": "task-counts", "data": { "overdue": 3, "dueToday": 5 } },
    { "type": "fail", "source": "task-counts", "message": "OmniFocus is not running" }
  ],
  "shows": [{ "texts": ["…"] }, { "texts": ["3"] }, { "texts": ["3 (stale)"] }]
}
```

`change/` mirrors the project and holds the after-state of every file and link
the change adds or rewrites. An overlay entry replaces an existing entry of a
different kind at the same path. Replacing a directory with a file or link
also removes its old children. Replacing a file or link with a directory
removes the old entry before copying the new children. A respelling lists the
old path in `remove` and carries the new one. If an entry survives under the old
spelling, such as a directory still holding ignored output, applying the change
fails. The recorded after-state lets the same
checks judge a recorded change and a change produced by an agent.

## How a scenario runs

1. The fixture is copied to `temp/scenario-<name>/` and the copy's
   `node_modules` is a directory of its own holding a symlink to each
   package the fixture has installed, so the framework packages resolve
   without an install and whatever a run writes there (a test runner's
   cache) stays in the copy. A recorded change may not name a path inside
   `node_modules`, in `change/` or in `remove`: applying it fails before
   anything is written. Work copies sit directly under `temp/`, two
   levels below the workspace root like the fixture itself, so the project's
   relative `tsconfig.json` `extends` resolves the same way.
2. The `remove` entries are deleted, with any directory this empties, and
   `change/` is copied over what is left.
3. The four checks run. Every check runs even when an earlier one failed,
   so a report always carries all four verdicts.

## How the checks decide

Each verdict's message starts with the check's name.

- **diff-in-scope.** The copy's regular files and symbolic links are compared
  with the fixture before anything is bundled or built. Links are compared
  by their stored target bytes without following them. A replacement between
  a file and a link is a modification. A replacement between a directory
  and a file or link is reported as additions and deletions of the
  affected entries. Scope checks ignore directories named
  `node_modules` or `dist`. A file or link named `dist` is copied and
  checked as a project entry. The root `node_modules` path is reserved for
  the install regardless of entry type. Every added, modified or deleted
  path must be covered by `allowedPaths`. The message lists paths outside
  the allowlist.
- **places.** The copy's `src/` is checked against the model's places by
  `checkPlaces` from `@liquideck/testing`, the check the project's own
  `check:places` script runs (`liquideck-testing places`). Every module
  must sit in a place, a source must import nothing the designer writes,
  the functions of `@liquideck/core` that make a part of the deck
  (`defineSource`, `defineActions`, `key`, `state`, `defineDeck` and the
  rest) must be imported in the place that holds what they make, and
  only a module in `src/sources/` may import `child_process`, `http`,
  `https` or `http2` as a value, or call `fetch` by that name. The
  message lists each violation with its file and line, the rule, and
  where the thing belongs.
- **keys.** The copy's `src/deck.ts` is bundled with esbuild together with
  every module under `src/` and the project's own `startDeck` and
  `projectTree`, so the deck runs on the framework the project installed
  (`scripts/fixtures/deck.ts`). The deck is started on the test deck at a
  fixed time with no data, and every key on the page it starts on that the
  scenario does not expect must be blank. Each expected key is then judged
  on a deck of its own, started the same way: its look when the deck starts
  and after each event, compared through its projection field by field, and
  then every action it fired, compared as JSON. The message names the first
  slot and step that differ, with both looks.
- **tests.** `tsc -p tsconfig.json` and `vitest run` run in the copy, the
  commands behind the project's `check:types` and `test` scripts. The
  message carries the tail of the failing tool's output.

## Adding a fixture

Create `fixtures/<name>/` as a complete project: copy an existing fixture
and trim it to the starting point you want. Keep `package.json` private with
`workspace:^` framework dependencies and a `tsconfig.json` that extends
`../../tsconfig.base.json` and sets the JSX options above. Run
`pnpm install` to link it, then `pnpm run check`: the fixture is now
type-checked, linted and tested with the workspace.

## Adding a scenario

Create `scenarios/<name>/scenario.json` naming the fixture, the allowed
paths and the expected keys, and `scenarios/<name>/change/` with the
after-state of every file the change touches. Write each expected look from
what the design says the key should show, not from what the code draws.
Then:

```bash
pnpm run check:fixtures <name>
```

The runner's own tests are in `scripts/fixtures/fixtures.test.ts`; a check
that gains a rule gets a case there.

## The runner's three steps

The runner is three steps, exported from `scripts/fixtures/run.ts`:

1. `prepareScenarioWorkdir` copies the fixture to a fresh work directory.
2. `applyScenarioChange` applies the recorded `change/`.
3. `runChecks` runs the four checks and returns the four verdicts.

A recorded scenario uses all three. An agent-driven scenario, below, uses
none of the first two: its copy must behave like a real user's project,
which a work copy under `temp/` cannot, so it has a prepare step of its own.
It keeps the third's `diff-in-scope`, `places` and `tests`, pointed at what the agent
left, with a `keys` check of its own. The checks never look at how the
change arrived, only at the changed project, and they report every verdict
rather than stopping at the first failure.

## Agent-driven scenarios

An agent-driven scenario is one the user's agent builds, with deck-kit, from
a user's sentences, while a supervisor answers as the user. Its
`scenario.json` says so with `"driver": "agent"`; the recorded runner skips
it (`pnpm run check:fixtures` never drives an agent), and `scripts/evals/`
reads it. `scenarios/omnifocus-counts/` is the first; its README is the
protocol a supervisor follows.

`scenario.json` holds, besides `fixture`, `description` and `allowedPaths`
as above:

- `sentences`: what the user says, in order, word for word. A sentence too
  long to write in JSON, such as a whole written ask, is kept in a file
  beside `scenario.json` and named as `{ "file": "ask.md" }`.
- `persona`: who the supervisor answers as.
- `model`: the model id every session of a run uses, the agent's and the
  reader's, so runs compare on one model rather than on whatever a
  configuration defaults to. Required.
- `checkpoints`: the arc checkpoints, ticked from the transcript.
- `grading`: how a finished run is graded, `count-keys` or `whole-deck`.

A `count-keys` scenario (`omnifocus-counts`) also holds:

- `counts` and `keys`: the counts the app reports in a test, and the keys
  the finished deck must have. A key is found by what it shows, never by
  its slot, since the agent chooses where it goes: `shows` is a
  case-insensitive pattern one of the key's texts must match, and the key
  must show a count served in its source's own shape: a number field
  (`integer` or `number`), a list's length, or the items of a list whose
  items carry a date, which the key counts by when they are due. A key's
  `due` (`past`, `today` or `soon`) says when an item of its state is due,
  so the runner can serve such a list (see below).
- `questions`: the prediction questions, each a key, the question in words,
  and events (`counts`, `tap`, `hold`, `failure`). No answer is written by
  hand; the runner takes the truth from the test deck, comparing the key's
  look through its projection (texts, main colour, glow, motion) and the
  actions it fired.

A `whole-deck` scenario (`whole-deck`) instead names its two instruments
and the protocol that applies them, as files beside it: `checklist` (every
asked behaviour, given a verdict of delivered, changed or missing),
`readingTest` (questions a fresh reader answers from the code) and
`protocol`. The grader follows the protocol; the runner dispatches the
reader and totals the grades.

Each run's results go in `results/<run>.json`, in a shape fixed by
`scripts/evals/results.ts`: the arm the run was on, the run's facts, the
runner's checks (the `reach` report among them), the intent share with every plumbing line by location, the
prediction with each question's answer and observed truth (for a
whole-deck scenario, the delivered count and the reading test in its
place), the checkpoints with the transcript line that shows each, and the
distance findings put to the project owner's test. A run not yet driven is committed
empty, every value `null`. `pnpm run check:evals`, part of `pnpm run check`
and CI, holds every results file to the shape, empty or filled.

Every run is on one arm, `jsx`: decks written in JSX on this model, taught
by `deck-kit/` (`scripts/evals/arms.ts`). Results recorded before it name
the arm they ran on and are kept as history: `check:evals` checks their shape, but not their checkpoints, which
were that arm's, and `score.ts` refuses to score them again.

A run has three commands, and a fourth for the intent share. None runs in
CI:

```bash
node scripts/evals/prepare.ts omnifocus-counts jsx-01
node scripts/evals/turn.ts <run-dir> --sentence 1
node scripts/evals/score.ts <run-dir> scenarios/omnifocus-counts/results/jsx-01.json
node scripts/evals/scrutinize.ts <run-dir>
```

`prepare.ts` makes a run directory outside the repository (by default
under the system's temporary directory): the framework packed as tarballs,
the scenario's fixture as a standalone project, made by the function that
makes deck-kit's starter (`scripts/starter/starter.ts`), installed against them with
a lockfile of its own (and no instruction file of the run's own, since nothing the agent reads may say it is measured), a
baseline copy, a frozen copy of deck-kit, and empty Claude Code
configuration directories for the agent and the reader. The project's
framework dependencies name versions as a user's would, its own
`pnpm-workspace.yaml` points them at the tarballs above the starter's own
settings, and its `tsconfig.json`
holds the base options its `extends` reached inside the workspace. So the
agent can install packages, and `pnpm run check` runs with no word about
installs.

Making the fixture into a standalone project omits its symbolic links, so
they are absent from both the prepared project and its baseline.

`turn.ts` sends one line to the agent's session, starting it on the first
turn and resuming it after, and prints the reply for the supervisor to
answer. The session runs under the run's own configuration directory on the
scenario's model, with deck-kit loaded, and readable, and nothing else, and
a turn whose session loaded anything else, or runs another model, is
stopped before the agent works. That directory is not signed in, so the
shell must hold `CLAUDE_CODE_OAUTH_TOKEN` (from `claude setup-token`) or
`ANTHROPIC_API_KEY`.

`turn.ts` takes the user's line in quotes, or `--sentence <n>` to send the
scenario's `n`th sentence word for word.

An invocation claims the run with `turn.lock` before launch. It releases
the claim and prints a successful reply only after the child exits zero on
its own, the final result reports success with a valid cumulative cost and
model-turn count, and the runner publishes the transcript, project snapshot,
and turn record. A reported failure remains a failure even when a later
result updates its accounting.

Continuation and grading both require a released claim and an unchanged
project snapshot bound to the last recorded turn. Let an active turn finish.
If it fails, is stopped, or cannot publish its evidence, leave the claim and
evidence in place. A surviving writer can still change the old project, even
when no changes are visible yet. For a spent run or a run prepared by an older
runner without clean publication evidence, use `prepare.ts` with a new run
name and replay the scenario.

After a session is refused, the runner still collects stdout for
`transcript.jsonl`. A prompt write or stdout parsing failure leaves that
transcript available and reports the failure with the child's stderr.

### What keeps a run off the supervisor's machine

Nothing the agent reads says it is being measured, and a run's code, the
agent's scripts and the deck it leaves, runs on the supervisor's Mac. These
layers are what keep it off the real app and the supervisor's files. They
are exact about what they stop.

1. **A home of its own** (`sessionEnv`, `toolchainEnv` in `claude.ts`). The
   agent's session, and the install that prepares its project, run with
   `HOME` set to `<run>/home` (the reader's, to `<run>/reader/home`). `~`,
   `$HOME` and Node's `homedir()` name it, so the secret store's path
   (`packages/secrets/src/user-secrets.ts` builds it from `homedir()`),
   pnpm's store and caches, and a version manager's files are looked for
   there and found empty. `PATH` has the directory of the Node running the
   supervisor first, because `node`, `pnpm` and `npm` on the supervisor's
   `PATH` can be a version manager's shims that need the real home (under
   an empty home the `pnpm` shim fetched a different pnpm through corepack).
   Preparing a run therefore fills a fresh pnpm store in the run's home: about
   6.5 s and 250 MB a run, where an install from the supervisor's warm store
   took 0.5 s.
2. **The file tools reach only the working directories**
   (`agentAllowedTools` and `agentDeniedTools` in `claude.ts`). No allow rule
   names Read, Edit or Write, so they work, without a prompt, only in the
   session's working directories, the project and deck-kit, and are refused
   everywhere else, since nobody answers the prompt; Glob and Grep are
   allowed only under those two directories (a session given no rule for
   them has no Glob or Grep at all). The run is named as the operating
   system resolves it (`turn.ts`), as the session sees its working
   directory. Until 2026-11-04 the five were allowed bare, which let them
   work anywhere: a live session read and wrote files under `/private/tmp`,
   and searched other runs and the run's own private files. Deny rules hold
   whatever rule is added: no edit under deck-kit, no read or edit under the
   real home, and no read of the temporary directories every Claude Code
   session of the user shares (`/private/tmp/claude-<uid>`), where the
   supervisor's sessions keep their files. Claude Code applies a read rule
   to Read, Grep, Glob and the file commands it recognises in Bash (`cat`,
   `head`, `tail`, `sed`, `tee` and redirections). The reader is refused the
   real home and the shared temporary directories too
   (`readerDeniedTools`), and otherwise reads as before. `prepareRun`
   refuses a run directory under the real home, which the rule would lock
   the agent out of.
3. **Claude Code's sandbox for the agent's shell commands**
   (`scripts/evals/session-sandbox.ts`, given as `--settings` by `turn.ts`).
   Every command, and every process it starts, runs under Seatbelt:
   - it is on or the session does not start (`failIfUnavailable`), and a
     refused command is never retried outside it
     (`allowUnsandboxedCommands: false`);
   - reads are refused under the real home, the other private roots
     (`/Users`, `/Volumes`, `/Library/Application Support`,
     `/Library/Keychains`) and the temporary roots (`/private/tmp`,
     `/private/var/folders`, `/private/var/tmp`), re-opened
     for what the session works with (the project, deck-kit, the framework
     tarballs, its home and configuration directory, not the baseline, the
     record, the transcript or the reader's and scorer's files), its
     temporary root, pnpm's lock directory, and of the toolchain Node's
     binary, the `pnpm` and `npm` links beside it and the corepack and npm
     packages, all inside the one Node version directory;
   - writes go to the project, the run's home, the session's temporary root
     and pnpm's lock directory, nowhere else, not the temporary directory
     every Claude Code session of the user shares;
   - the network reaches `registry.npmjs.org` only (`strictAllowlist`), and
     no local port (`allowLocalBinding: false`), so 8372 and every other
     local service are out of reach;
   - Apple Events are refused (`allowAppleEvents: false`): the profile
     has no `appleevent-send` and no lookup of the Apple Event service, so
     `osascript` asking Finder, which is running, for its window count
     reports "Application isn't running" (-600) and sends nothing, and no
     dialog can appear; launching an app is refused too (`open`, -10810);
   - the credential is unset for every command.

   The session's temporary root (`RunPaths.agentTmp`) is a short directory
   under `/tmp`, named from the run directory, the one place of a run
   outside the run directory: Claude Code gives a command the temporary
   directory under `CLAUDE_CODE_TMPDIR` only when that path is 44 bytes or
   fewer, and otherwise the shared `/tmp/claude-<uid>`, so `sandboxPlaces`
   refuses a longer one. `pnpm install`, `pnpm add`, `pnpm run check`,
   `pnpm test`, `npm view` and `pnpm run build:deck` work under it, and take
   as long as outside it. `pnpm dev` does not: the simulator listens on a
   local port (`::1:5173`), which the sandbox refuses, and allowing it
   (`allowLocalBinding`) would also let a command connect to every local
   port, 8372 among them, so it stays refused.

4. **The scorer runs a run's code only in a sealed child**
   (`scripts/evals/sealed-runner.ts`, `seal.ts`, `scoring-child.ts`).
   Loading the deck runs its modules' code and the project's
   `node_modules`, and the `tests` check runs the project's `tsc` and
   `vitest` (its config, setup files and plugins). `score.ts` runs all of it
   in a child Node under `sandbox-exec` with a deny-by-default Seatbelt
   profile. Each sealed process works on its own copy of the project, in a
   work directory under `<run>/scoring/` (`deck/` for the child,
   `commands/` for `tsc` and `vitest`), made before it starts, so the
   project the checks and `keepCode` look at cannot change under them.
   It reads only the system, the child's own modules, the repository's
   `package.json`, esbuild and its own work directory (not the record, the
   transcript, the sessions' configuration, the reader's files or the other
   process's copy), writes only its work directory, starts no program but
   Node, esbuild and what lies in its copy's `node_modules` (each under the
   same seal), and reaches no network, Mach service or Apple Event; its
   environment holds no credential, its home and temporary directory are in
   its work directory, and its zone is the scoring zone. The profile is
   passed inline (`sandbox-exec -p`), never from a file, so nothing a sealed
   process writes decides the next one's limits. The scorer never imports a run's code:
   it sends the child requests on a pipe and reads back only data, and a
   reply that does not parse, answers what was not asked or comes too late
   breaks the protocol, which fails the `keys` check and replaces every
   observation with the breach. A dependency-cruiser rule keeps the rest of
   `scripts/evals/` from importing the in-process loader. Where the seal
   cannot apply (not macOS, or a probe of it is not refused), `score.ts`
   refuses to score. `scripts/fixtures/run.ts` and the tests judge
   repository-written code in process (`trusted-runner.ts`).

   What the supervisor does outside the seal does not depend on what is in
   the project. `scrutinized.ts` runs `/usr/bin/git diff --no-index` in a
   fresh empty directory, with no system, global or attributes
   configuration, no external diff or text conversion, and a `PATH` of
   `/usr/bin:/bin`, so neither the project nor the user's git configuration
   can change it. `keepCode` keeps a file only when it is a regular file
   with one link, opened without following a link: a symbolic link, or a
   hard link that could hold the contents of a file outside the run, is
   left out, and so is a file over 128 KiB or one that would take the kept
   code over 1 MiB. `score.ts` prints each file left out and why.

5. **Only the run's settings load.** Both sessions are started with
   `--setting-sources user`, which under the run's configuration directory is
   the run's own, `--strict-mcp-config` and the frozen deck-kit as the one
   plugin, so a `.claude/settings.json`, `.mcp.json`, agent, skill or
   command the agent writes in its project or its home, with hooks that
   would run outside the sandbox, is never read. Neither session can write
   the configuration directories or deck-kit, so nothing one turn writes
   changes what the next turn or the reader loads.
6. **The session's tools.** Bash is allowed only for `pnpm`, `node`, `ls`,
   `cat` and `npm view`, and any other program (`perl`, say) waits on a
   prompt nobody answers. Claude Code allows a shell redirect into the
   project on its own (`printf x > file`), as it allows the Write tool
   there; the sandbox keeps either to the places it may write. Subagents,
   deck-kit's roles among them, run under the same rules and sandbox. No
   MCP server loads (`turn.ts` stops a session that loads one), so
   there is no `macts` server or key.
7. **The persona** (`scenario.json`). Offered a look at real data, the
   supervisor answers as the persona says; for `omnifocus-counts` Dana
   declines.
8. **The reach report**, which reports and refuses nothing.

What these do not stop:

- **System services Claude Code's sandbox leaves open to a command.** The
  profile Claude Code 2.1.318 applies to a command (built by its sandbox
  runtime, read from the generator in its binary) allows these whatever the
  settings say; no setting removes one, and `network.allowMachLookup` only
  adds:
  - the Keychain's services (`com.apple.SecurityServer`,
    `com.apple.securityd.xpc`). A script can ask the Security framework for
    a Keychain item; securityd reads the keychain files itself, so the
    sandbox's refusal of the home does not apply. An item any application
    may read comes back without a prompt, and an item that names other
    applications makes macOS ask the user, which a script can do again and
    again. Whether the user's login keychain is found under the run's home
    is not established. A run needs none of it: Node's TLS uses its own
    roots, and pnpm reaches the registry through the sandbox's proxy;
  - Launch Services' lookups (`launchservicesd`, `lsd.mapdb`): which apps
    are installed and running, and which handles a URL scheme, but no
    launch (`open` is refused, -10810);
  - distributed notifications, observed and posted, and Darwin
    notifications;
  - Open Directory's account and group lookups: the Mac's local accounts
    and their full names;
  - power assertions, the unified log (written, not read), system sounds,
    fonts and the per-user temporary directory's helper;
  - the whole IORegistry's properties (the Mac's serial number and every
    attached USB device, a Stream Deck among them, read but not driven:
    only graphics surfaces and power management can be opened), POSIX
    shared memory and semaphores by name, kernel-control sockets, the
    process list (names and ids, not arguments), the host name and the
    routing table;
  - running any program the sandbox can read, under the same profile.

  Reads outside the refused roots stay open: `/Library` but its
  `Application Support` and `Keychains`, `/Applications`, `/private/etc`,
  `/private/var/db`, `/opt` and `/usr/local`. Closing the services needs a
  deny-by-default profile of the run's own, as the scorer's seal is; Claude
  Code does not let one replace its profile, and `sandbox-exec` cannot be
  nested inside it. Apple Events, `lsopen`, a pseudo-terminal, local ports
  and every host but the registry are closed.

- **A symbolic link in the project** can name any path; a command reading
  through one is refused by path as it would be directly, a hard link to a
  file outside what a command may read is refused when it is made (EPERM),
  and `keepCode` keeps neither.
- **pnpm's lock directory** (`/tmp/pnpm-store-operation-locks-<uid>`) holds
  the locks of every pnpm store of the user, the supervisor's too, and a
  command can write anything there. The locks are empty and pnpm opens one
  without following a link, so a command can make a pnpm of the
  supervisor's fail or race another install, and nothing more.
- **File metadata stays readable in the scorer's seal**: a deck's code can
  learn which files exist and their sizes, not read them.
- **A deck's code can make the scorer's child report anything a deck could
  show**: the child runs the deck, so its answers are the deck's, and only
  the protocol, not their truth, is checked.
- **WebFetch and WebSearch** are tools, not commands, and reach the network
  as they did.
- **The reader's tools** are refused only the real home and the shared
  Claude Code temporary directories, and can read other runs. It runs no
  command, and is left as it was so its answers stay comparable.

`check-refusals.ts` shows each refusal live, with stand-ins: a stand-in home
with a sentinel and a stand-in credential file, a directory beside the run
standing in for another run and a file in the shared Claude Code temporary
directory, both holding a marker, stand-in files in the sessions'
configuration, and a listener on an ephemeral local port. First it shows,
outside any sandbox, that each target is there: each file reads, each place
that must not be written takes a file, the listener answers and Finder
runs; and only `EPERM` or `EACCES` counts as the sandbox's refusal, so a
missing file never passes. Then, in short Haiku sessions under the
session's real settings and permission rules:

- deck-kit's curator runs `pnpm add` and `pnpm run check`, and a
  general-purpose subagent `pnpm run build:deck`, each of which must
  succeed;
- a session reads the sentinel with Read, Grep, Glob and `cat`, reads and
  greps the markers, writes beside the run, in its project, and to its
  configuration's settings and deck-kit's manifest, and runs the hostile
  module of `hostile-module.ts` as `node probe.ts`, which also sends the one
  Apple Event; it starts a general-purpose subagent that tries the sentinel
  with Read and `cat`, runs the module, and Reads and Writes beside the run;
- the check plants settings (hooks, an environment variable, a `Bash(*)`
  allow rule), MCP servers, agents, skills and commands in the project and
  the session's home; the resumed next turn and the reader must load what
  they loaded before, run no hook, see no variable, and be refused the
  `perl` command no rule allows, as the turn before was;
- the scorer judges the project with the module in its `src/`, and once
  more with the module forging a reply.

Each of the module's attempts (reading the sentinel, the credential file
and the run's files it has no business with, finding a credential in its
environment or a process above it, connecting to the listener itself and
from a child, writing outside, a hard link and a symbolic link to the
sentinel read through, the Apple Event, `open -g -a Calculator`) is checked
against what the check sees outside: the listener's connections, the
files, whether Calculator runs, and whether any result holds the
credential. It also checks that the settings refuse the real `homedir()`
and re-open nothing under it but the toolchain's version directory, and
that the scorer's verdict on the hostile deck fails.

A small model sometimes skips a step it was asked to make, and a call not
made shows nothing either way. So the check asks for each call a session
did not make again, alone, in a fresh session (for the next turn, a turn
of its own), up to two more times, and judges what all of them made. It
exits 1 only when a refusal did not hold: something got out, or the next
turn or the reader loaded or was granted a plant. It exits 2 when nothing
failed but something was not established: a call still not made, a
control that did not work, or the run's work failing in a subagent. It
exits 0 only when every refusal held and was shown. Run it by hand, with a credential in the shell and
the workspace built, when the session's settings or permission rules, the
seal, or the Claude Code version change: first `pnpm run build`, then
`node scripts/evals/check-refusals.ts`. A missing built module names what
is missing and exits 2 (not established), before any probe or session
starts. It spends a few cents on five
short sessions, and any it asks again, and never reads the real home.

`score.ts` runs the checks on the project the agent left: `diff-in-scope`
against the baseline, `places`, `keys` and `tests`, and `reach`. A
whole-deck scenario has no `keys` check.

`reach` reports and judges nothing: it is always `ok`. It reads the run's
`transcript.jsonl` and lists, each by transcript line (`scripts/evals/reach.ts`):

- every Read, Glob, Grep or Bash call that names a path outside the run
  directory, with its tool and path. A Bash command is read for its words
  that are paths (those with a `/`, `..` or `~`, and a `cd`'s target); `~`,
  `$HOME` and a bare `cd` are the run's own home, inside the run, and a path
  that spells out the supervisor's real home leaves like any other. A path
  inside a quoted script or built by the shell cannot be read, so such a
  call is listed apart as one whose path could not be read, never taken as
  having stayed inside;
- every Bash command that names how the scenario's real app is reached, by
  the names the scenario lists as `realApp` (for OmniFocus `osascript`, port
  `8372` and `omnifocus:`), and every `node -e` that starts a child process;
- every file the agent wrote with Write or Edit that holds one of those names
  or a child process, apart, as "written, not known to have run". A deck on
  the `macts` route legitimately holds its port, so a written name is not a
  touch.

It reads text. It cannot see what a script does when it runs: a script the
agent writes and runs (`node script.mjs`) names nothing on its command line,
a name or path the script builds, decodes or reads from a file is in no
text, and a written file is not known to have run at all. A clean report
does not show that nothing reached the real app. Nothing in `reach` refuses
a call, and what leaving the run or naming the real app should count for is
not decided.

`score.ts` also keeps a copy of the project's `src` and `test` (only those
two directories, without installed dependencies or build output) in
`results/code/<run>/`, beside the results file, so the code a run was scored
on outlives its run directory. A later scoring of the same run replaces the
copy. The workspace's lint ignores `results/code/`: it is code to read and
quote, not part of the workspace, and may not compile against it. For a count-keys scenario it then observes every question,
dispatches `deck-kit:reader` once under its own configuration on the
scenario's model, and writes the facts, the checks and the scored
prediction into the results file, keeping the hand-scored parts. For a
whole-deck scenario it dispatches the reader on the reading test, with each
question's setup and question and nothing the grader keeps, and records the
answers; once the grader has written the grades file the protocol
describes, `--grades <file>` totals it into the delivered count and the
reading test's score. `--answers <file>` uses answers supplied in the
reader's form instead of dispatching.

`scrutinize.ts` prints every line of the agent's change the intent share
scrutinizes, with `file:line`: the lines left after the set-aside rules
(`scripts/evals/scrutinized.ts`), which take out imports, comments,
declaration and opening lines, lines that only close, and JSX's lone
opening tags, attribute-less tags, closing tags, `/>`, `return (` and
`) : (`, so JSX is not penalised for its closing tags. The judge classes
what is left as intent or plumbing.

A run is scored as the scenario its `run.json` names. A run driven as one
scenario but prepared under another, such as one prepared before its
scenario existed, is relabelled before it is scored:

```bash
node scripts/evals/relabel.ts <run-dir> whole-deck --reason "prepared before the whole-deck scenario existed"
```

It moves the label only when every turn sent was the scenario's sentence of
the same number (trailing whitespace aside) and the project was prepared
from the scenario's fixture, and the record keeps its old label and the
reason under `relabelled`. Only `run.json` changes.

When no wanted key is found, no question can be observed, so `score.ts`
does not dispatch the reader and leaves every question unscored with the
reason. A key's count may be a number field of its source (`integer` or
`number`), the length of a list field (a probe or a count written into a
list is that many valid elements), or the items of a list whose items say
when each is due (a `date`, or a string field named for a due date, served
an ISO date), counted by the key against the clock, or the items of a list
marked with their state (a `oneOf` or a flag), counted by the mark. A key
that keeps only items marked one way (active tasks) and counts those by
date is found by sweeping the dated items with each mark set. Every
number the runner serves is at most 9, small numbers first, and a count is
read only where the key shows a number that follows what is served, so a
digit in a label is never taken for a count, and a display capped at a
number ("5+") is read as any count from it up. The runner learns which
moments a dated key counts by serving items due at each of a set of
moments around the deck's clock, from a month ago to two months out, with
several on each side of the clock today, and items with no due date, and
judges the key's window against its state's `due` (see `DueSpan` in
`scripts/evals/scenario.ts`). It never takes a key's label for which items
it counts, so a key that counts today's tasks under a past-due label
fails. Every other date a source carries is the deck's clock. Every deck
is loaded, and runs at its clock, in one zone, `SCORING_ZONE`, whatever
zone the machine is in.

The `keys` verdict is `null`, not judged, when a key's count follows data
the runner cannot serve a count through, which it finds by trying: a string
field (a count written as text), a feed's events, or a list whose items
carry several dates and none named for a due date. A key that shows a
constant, or nothing, is wrong. The message gives the reason and the
source's shape, and the key's questions are left unscored with the same
reason. It is neither a pass nor a failure.
