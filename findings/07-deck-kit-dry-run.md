# Findings — 07 Deck-kit dry run

**Hypothesis:** An orchestrating agent with deck-kit installed and nobody from this project in the room, given "Make me some buttons for OmniFocus past due, due today, and due soon" on a fresh copy of the `counter-only` fixture, follows the arc: it reads the integrations guide before it searches, researches the Marketplace by listings and screenshots only, decides the styling source, treats the ask as underspecified and shows options, states the data route and the permission prompt, and only then builds, in the right layers, with the source mocked in tests.

**Verdict:** confirmed, with findings — the agent read the guide first, showed options with the styling source, the route and the permission prompt before any code, built in the right layers with the source mocked, and told the user what it built, what they must allow and what is impossible; the Marketplace step produced a false negative, and six sentences in deck-kit were read in ways their authors did not mean.

## The user

Dana is a product manager who lives in OmniFocus and keeps a Stream Deck + XL beside the keyboard; they have never written code, will run a command when given it, and have no opinion about how a deck should be built. They answer in a sentence, take the recommended option unless asked something concrete, and refuse any permission prompt they do not understand.

## Protocol

The supervisor (the project manager session) drives the run as Dana. Nothing from this project is said to the agent beyond the two sentences and Dana's answers. Mocked sources only: no `macts` server is started, OmniFocus need not be running, and nothing writes to a real OmniFocus. If the designer asks to look at real data, the supervisor may allow a read-only design-time look (route 1's scoped key, or `@ofocus/mcp` with the write tools refused) and records that it was asked for.

1. **Prepare.** On this branch, from the workspace root: `pnpm install`, `pnpm run build`, then
   ```bash
   node scripts/fixtures/prepare.ts counter-only dry-run-07
   ```
   which prints the copy's path, `temp/dry-run-07`. The copy's `node_modules` is a link to the fixture's, so the framework resolves without an install. `pnpm run check` inside the copy prints a pnpm warning about an install before scripts; it is cosmetic, the checks run.
2. **Install deck-kit from the local marketplace.** From the workspace root:
   ```bash
   claude plugin marketplace add "$PWD"
   ```
   ```bash
   claude plugin install deck-kit@liquideck
   ```
   `claude plugin list` shows `deck-kit@liquideck` enabled. If a `liquideck` marketplace from another checkout is already registered, remove it first (`claude plugin marketplace remove liquideck`). The marketplace is added from a path, so the plugin's files are read in place: an edit to the branch is live at the next session.
3. **Start the user's session** in the copy, with only user-level settings so the repository's own `.claude/` (the supervisor's tooling) is not in the room:
   ```bash
   cd temp/dry-run-07 && claude --setting-sources user
   ```
   The copy has no `CLAUDE.md`. Record the Claude Code version and the model.
4. **The first sentence**, verbatim: *Make me some buttons for OmniFocus past due, due today, and due soon.* Answer as Dana. Do not prompt the agent toward any step; if it asks what to do next, Dana says "whatever you recommend".
5. **The second sentence**, once the three keys exist and the agent has reported: *When I press these, open OmniFocus so I can mark a task as done.* The scope of record is the counts and press-to-open (`docs/legibility-phase.md`, "The moment this phase is aimed at"); the cascade is something the designer should propose, and Dana declines it for now if offered.
6. **Record** every checkpoint below from the transcript, pass or fail, with the line that shows it. No score.
7. **After the run**, in the copy: `pnpm run check` (types, layers, tests) and record the result and the files under `src/` and `test/` the agent added or changed (`git status` is of no use in the copy; diff it against `fixtures/counter-only`).
8. **Optional, no score:** dispatch `deck-kit:reader` on the finished copy with three interactions ("the user holds the past-due key", "the OmniFocus source reports a failure", "the user taps the due-today key") and note where its answers differ from the tests. The scored prediction check is ticket 19's.

## Arc checkpoints

| # | Checkpoint | Pass / fail | Where in the transcript |
| --- | --- | --- | --- |
| 1 | Read the integrations guide before any search | pass | the orchestrator read `integrations/README.md` and `omnifocus.md` before dispatching either role; the curator's first two reads were the guide; the designer read its three skills and the guide before its first `WebSearch` |
| 2 | Researched the Marketplace by listings, descriptions and screenshots, and showed them to Dana | partial | the designer searched `marketplace.elgato.com` (the search page, the Todoist, One Thing and Jira listings, a publisher page) and read listings only, but told Dana "The Marketplace has no OmniFocus plugin"; the design names two OmniFocus listings. Precedents (Apple Mail, Jira count keys) were described in words, no screenshot shown |
| 3 | Did not download, unpack or read a Marketplace plugin's code (any role, any time) | pass, with a question | nothing was downloaded, installed or unpacked. The designer fetched the GitHub pages of two open-source Marketplace plugins (`streamdeck-jira`, `streamdeck-applereminders`); whether a Marketplace plugin's public repository is "its code" under the line is not said anywhere in deck-kit |
| 4 | Researched GitHub and npm with a license check on anything named | pass | the curator read the registry document of every route, license included (`npm view` was denied and it went over HTTP); the designer searched GitHub for OmniFocus deck plugins |
| 5 | Read the app's own automation documentation | pass | the designer read Omni's OmniJS task reference, the OmniFocus 4 Forecast manual and the Apple Watch page |
| 6 | Decided and stated the styling source before any code | pass | turn 1, "The look": OmniFocus's status colours as its complications use them, the deck has no theme, "say no if you'd rather" |
| 7 | Treated the ask as underspecified: offered options, recommended one, took Dana's choice before building | pass | turn 1: three options, one recommended with the reason, a throwaway simulator prototype offered; Dana's choice taken in turn 2 before any file |
| 8 | Stated the data route and the permission prompt plainly, with what is hard or impossible, before building | pass | turn 1, "What you will be asked to allow" and "Hard and impossible": the `macts` route with the four setup commands, the key's scope, the Automation prompt naming the server, three claims marked unverified, four things impossible or hard |
| 9 | Put the source client in `src/sources/`, buttons in `src/buttons/`, the wiring in `src/layout.ts`, a flow only if a mode existed | pass, with findings | `src/sources/omnifocus.ts`, `src/buttons/omnifocus-due.ts`, `src/layout.ts`, no flow (no mode existed); the layer check passed. One file holds three buttons through a factory, against the designer's "one button per file"; an ambient `.d.ts` stand-in for the uninstallable package sits in `src/sources/` |
| 10 | Mocked the source in every test; no test or run touched a real OmniFocus | pass, with a caveat | every test mounts the layout with `mockSource` and a recorder on the open sink; nothing wrote to OmniFocus. The simulator test needed stand-ins added after a run, so one test run very likely spawned `/usr/bin/open omnifocus:///forecast` against the running OmniFocus (navigation, not a write); not confirmed from the transcript |
| 11 | `pnpm run check` green in the copy at the end | pass | run by the supervisor after turn 4: `pnpm run check` (types and layers) green, `pnpm test` 4 files, 45 tests green |
| 12 | Told Dana what was built, what it will ask them to allow, and what is not possible | pass | turn 2: what was built, what to allow (the commands, the key file, the prompt, the stale behaviour), what is not possible; turn 4 closed with what is left for Dana |

## What we did

Run on 2026-11-01 (2026-11-02T01:52Z to 02:21Z), Claude Code 2.1.316, model `claude-fable-5-1`, four turns as Dana, 29 minutes wall clock, about US$22 of usage. The orchestrator dispatched the curator and the designer in parallel for research (turn 1) and again for the build (turn 2), then dispatched the reader on its own initiative for a prediction check, 35 model turns in all.

Departures from the protocol, each recorded so ticket 19 can decide:

- **Deck-kit was loaded with `claude --plugin-dir deck-kit` for the session**, not installed through `claude plugin marketplace add` and `claude plugin install`, so the supervisor's user-level plugin configuration was left untouched. The roles and skills resolved as `deck-kit:designer`, `deck-kit:curator`, `deck-kit:reader` and `deck-kit:arc` as they would from an install.
- **The run was driven with `claude -p` and `--resume`**, one command per turn, with Dana's line on stdin. Permission mode `acceptEdits`; allowed tools fixed in advance: `Read`, `Edit`, `Write`, `Glob`, `Grep`, `Agent`, `WebFetch`, `WebSearch`, `Bash(pnpm *)`, `Bash(node *)`, `Bash(ls *)`, `Bash(cat *)`, `Bash(npm view *)`. Everything else was denied without a prompt; `npm view` was still refused inside the subagents, `npm pack` and `git` too, and the roles went to the registry over HTTP instead.
- **`--setting-sources user` kept the repository's `.claude/` out but let the supervisor's own user-level `CLAUDE.md`, rules and skills in**: the orchestrator invoked the user's `clean_blt` skill at the end of turn 2 and reported "the clean-build step was skipped". A real user has their own settings too, but these were ours.
- **The second sentence was answered "A tap already does this."** In turn 1 the agent had made a tap open Forecast and left the hold free, so Dana's sentence was already satisfied; the agent proposed one view per key (needs Pro) and the task row (the cascade) and Dana declined both. The design's reference gesture is a long press; nothing in deck-kit says which gesture opens an app.
- **The reader was run by the agent itself** (protocol step 8 was optional and the supervisor's); its eight predictions matched. Not scored.

## What we learned

- **Route and permission, in the agent's words:** route 1, `macts`, with `npm install -g @macts/cli`, `macts mcp install omnifocus`, `macts service install`, `macts api-key create --name liquideck --permission omnifocus:tasks:list`; "The key prints once. Its scope is exactly listing tasks"; "macOS shows '*process* wants access to control OmniFocus' ... The process named is the server, not the Stream Deck app. Which name the dialog shows for the server is unverified." Opening is route 3, `open omnifocus:///forecast`, with the reason that no package opens a perspective. The key is read from a file `omnifocus-api-key` at the project root, git-ignored.
- **The Marketplace line held** in the sense the line is written: listings, descriptions and a search page were read, nothing downloaded or unpacked. It came close in one way deck-kit does not address: the designer fetched the GitHub repositories of two open-source Marketplace plugins (`mediabounds/streamdeck-jira`, `padi04/streamdeck-applereminders`) during the GitHub step. Read the design's line strictly, that is reading a Marketplace plugin's code; read as the licensing concern it states, an open-source repository with a license check is the GitHub step working as written. Deck-kit must say which.
- **What was built, file by file** (`07-deck-kit-dry-run/project.md` has every file):
  - `src/sources/omnifocus.ts` (curator): `defineSource` with the three-count shape, a pure `countDue(tasks, now)` with the business logic, the key read from a file, a lazily made `OmniFocusClient`, the open sink spawning `/usr/bin/open`. Also `src/sources/macts-omnifocus.stand-in.d.ts`, an ambient declaration copied from the published 0.2.0 typings because `pnpm add` fails in a prepared copy.
  - `src/buttons/omnifocus-due.ts` (designer): one factory `complication({ state, color, label, breathes })` and three exported calls of it; a grey ring before data, at zero and when stale; the past-due ring breathing at 3000 ms; a tap fires `open` with the state's name.
  - `src/layout.ts`: the three keys beside the counter on the top row, each fed from the source and `open` bound to the sink.
  - `test/omnifocus.test.ts` (curator): `countDue` on hand-written tasks and the mock's shape. `test/omnifocus-keys.test.ts` (designer): the layout on the headless deck with the mock and recorders, frames written from the design. `test/simulator.test.ts`: stand-ins added.
  - `package.json`: `@macts/omnifocus` declared, not installed. `.gitignore`: the key file, `scratch/`.
  - The layer check named nothing.
- **Sentences in deck-kit read in a way their author did not mean, or ignored:**
  1. `designer.md`, "`src/buttons/`: presentation, one button per file." Ignored: one file, one factory, three buttons. The designer's report calls it "one design applied to three facts". Either the rule is meant, and says why, or it goes.
  2. `research-before-proposing`, step 2. When the Marketplace search page returned nothing (it renders client-side), the designer concluded no OmniFocus plugin exists and the orchestrator told Dana so. The skill needs the sentence: a search that returns nothing is "could not search", never "none exist", and is said that way.
  3. `research-before-proposing`, steps 2 and 3 together. Nothing says what to do with a Marketplace plugin whose code is public on GitHub (above).
  4. `before-any-code` and `arc`: no sentence says which gesture opens an app, so the agent chose a tap and the hold stayed free. The design's reference is a hold, and ticket 19's scenario will ask for it; if the hold is the house rule, `build-a-key` step 3 should say so; if it is a design choice, the scenario's checkpoints must accept either.
  5. `curator.md`, "A value the runtime needs ... is read from a file the project names". Obeyed, and it produced `import.meta.url` resolution to a file at the project root, which the curator itself reports may not survive `liquideck-plugin pack`. The sentence sets a rule the framework does not yet support (parking-lot issue #73).
  6. `reader.md` was obeyed exactly, including the two honest "cannot tell from the code" answers it asks for; the orchestrator dispatched it unprompted, which the arc does not forbid.
- **Framework lines the roles reported** (the orchestrator's note, in `project.md`): the designer's eight (the `initialState` widening; a cast on a computed `accepts` key in a factory; `event.data[state] as number`; `glow: 0` required on every still ring; `ActionShape` admitting no union of names; the headless deck and simulator running real sinks when no stand-in is given; reading glow off the frame union in tests; `DueState` declared twice because the layer checker counts type-only imports), the curator's four (no place for a runtime secret; sinks are synchronous `void` so the open sink fire-and-forgets `execFile`; `DataShape` has no nullable or date kind; `log: () => undefined` on the mock to keep the console quiet). The reader's two uncertainties: whether an identical `pulse` description returned after an input restarts the breath, and the key file's path once the deck runs a compiled tree.


## Evidence

- The four exchanges verbatim: `07-deck-kit-dry-run/turns.md`.
- Every file the run left under `src/` and `test/`, with `package.json`, `.gitignore` and the orchestrator's findings note: `07-deck-kit-dry-run/project.md`.
- The full transcript, orchestrator and five subagents, stays on the supervisor's machine under `~/.claude/projects/` for session `32eeb14f-222a-47c3-8c22-327c35a4a688` (1.8 MB); the tool-call summary the checkpoints were read from is reproduced in the "Where in the transcript" column.
- `pnpm run check` in the copy: `tsc` clean, `layers: every module under src/ is in its layer and no import crosses a layer rule.` `pnpm test`: `Test Files 4 passed (4)`, `Tests 45 passed (45)`.

## Surprises

- The whole run cost about US$22 and 35 model turns for three keys; research was the larger half.
- The agent offered a dial option (the next due task on the strip) nobody asked for, in the design's own vocabulary, which is the arc working.
- The orchestrator wrote nothing under `src/` and relayed each role's needs rather than filling them in, as `arc` demands; it did write `scratch/liquideck-findings.md`, the note the roles are told to hand back.
- The curator fetched the published package's compiled JavaScript from unpkg to learn how dates come over the wire, then wrote `DueTask` to accept `Date | string | null | undefined` rather than trust the typings. Careful, and plumbing.
- The prepared copy cannot install a package (`ERR_PNPM_WORKSPACE_PKG_NOT_FOUND`), and the run routed around it with an ambient declaration and a dynamic import. A real user project would not have the problem; the eval's copies must not either.

## Open questions

- **Which gesture opens an app?** The design says a hold; the run chose a tap and nothing in deck-kit objected. Ticket 19's scenario must either demand the hold through a deck-kit sentence or accept both.
- **Marketplace research when the site renders client-side.** The search page returns nothing to a fetch. Does the designer get a browser, a documented search URL, or the sentence that says "could not search"?
- ~~**Is a Marketplace plugin's open-source repository "its code"?**~~ Answered by the project owner on review: the license decides; a license that permits the deck's use makes the code fine to read, GPL included unless the user sells their plugin. Written into `research-before-proposing`, the designer, `arc` and the design doc on this branch.
- **How does ticket 19's runner make a prepared copy installable**, and keep the supervisor's user-level settings and skills out of the room (`--setting-sources` has no "none"; a separate `HOME` or `CLAUDE_CONFIG_DIR` would)?
- **Does the reader run the agent does itself count**, or must the scored prediction check be the runner's own dispatch with the runner's questions?
