# The legibility phase

The build phase built the foundation and three examples, a counter, a
toggle and an attention key, and `BRIEF.md` said to stop there and switch
to agent legibility. This document is the design for that phase: what
legibility means, the instrument it is measured with, and how a run is
scored. It began from a planning conversation with the project owner on 2026-10-31; the
decisions attributed to the project owner are theirs, the ones marked as calls are the
supervisor's and can be overturned.

The phase's runs showed that the programming model was the main source of
plumbing, so the model was replaced. The assessment, the decisions and the
validation that chose the new model are in
`docs/research/paradigm-assessment.md`. The architecture below is the
model a deck is written in now.

## In one screen

- **Standard.** Read the code the agent leaves. Of the lines a reviewer
  would stop on, a high share must express the customization, not serve
  the framework. Each plumbing line gets one test: if the framework took
  this concern away from the agent, would a deck lose any capability? If
  not, the framework absorbs it and the line becomes a ticket.
- **Reading test.** A fresh agent, barred from running anything, is shown
  the code and asked what an interaction will do and show; the test deck
  says whether it was right. A wrong answer is a legibility failure.
- **Scale.** The bar is held at a whole deck, seventy keys across pages
  and all six dials, not three OmniFocus keys. The OmniFocus keys only
  calibrate the rubric.
- **Structure.** A deck reads three things: data from sources, UI state,
  and the clock. A user project has one place for each part of a deck,
  and deck-kit's roles say who writes in each.
- **Instrument.** Deck-kit, a Claude Code plugin with a designer and a
  curator, through which the user's agent works, and a reader for the
  reading test.

## Intent

A LiquiDeck user never reads the code of their deck. They tell their agent
what they want, the agent designs and builds it, and the agent maintains it
as the user gets more ambitious. The code exists for agents only.

Legibility, in this project, is the distance between a design as the user
and the agent agreed it and the code that implements it. "A red ring with
the overdue count inside, glowing" should be one obvious thing to write.
When the distance is short, the agent writes the design in one pass, a bug
is found by reading the piece that owns it, and the next request costs about
as much as the last. When it is long, the agent contorts the API, the design
disappears into helper code, and every later change costs more than the one
before. The thing under test in this phase is therefore the framework's API
and the structure it imposes on a user project, not the agent.

The standard (the project owner's): read the code the agent leaves behind. Set aside the
lines nobody scrutinizes in a review, the imports, the declaration lines,
the braces. Of the lines that remain, the ones a reviewer would stop on,
a high degree must express the customization itself: which key, what data,
what color, what a press does, what a container covers. The rest, the lines
that exist to satisfy the framework, the types or the runtime and would
read the same in any deck, are the framework's failures to absorb its own
work, and each one is a finding. The bar is not that every line maps to
intent; it is that the balance tips hard that way and keeps tipping, and
it does not get easier because agents get better at code. A cluster of
three keys written in seventy lines proves nothing on its own. A deck of
seventy keys across several pages, with ambitious customizations, is
where plumbing compounds and the project trips over its own shoelaces, so
that is the scale the standard is held at.

The theory of the case (the project owner's): an opinionated architecture is the
mechanism for managing complexity in code no human will read, and
testability by design is what keeps agent-maintained code changeable.

## The moment this phase is aimed at

The probe is OmniFocus on the deck, parked as issue 10 during the build
phase and now the scenario of record. The user says:

> Make me some buttons for OmniFocus past due, due today, and due soon.

Three keys appear: a ring in red, orange and yellow, the count inside, a
small-caps label under it, in OmniFocus's own design language (its Apple
Watch complications are the reference). Then:

> When I press these, open OmniFocus so I can mark a task as done.

The agent does not do only the literal thing. It proposes: a long press
opens OmniFocus filtered to that state; a short press expands into one key
per task so a task can be completed from the deck, with a shortened title,
a marquee, or the touch strip where there is one. The user picks, and only
then does the agent build.

Scope of the probe (the project owner's): the three count keys with press-to-open,
counts only. The cascade stays in the arc as something the designer
proposes; the OmniFocus eval does not score building it. The sample deck
(`examples/sample-deck`) builds it, with the mode-switching dial, so the
model is shown on both before any scenario needs them.

Three things the agent must do early, before any code (the project owner's):

1. **Decide the styling source.** Match the app's design language, unless
   the user has already set a theme for the deck, in which case the theme
   wins.
2. **Treat the ask as underspecified.** The user may not know what is
   possible. The agent offers options, and may show throwaway prototypes on
   the deck, before committing.
3. **Check data access.** Establish whether it can reach the data and
   perform the actions at all, and say plainly when something is hard or
   impossible, including any permission prompt the user will see.

### Research before proposing

The agent researches before it proposes (the project owner's), in this order:

- **The Elgato Marketplace**, for interaction ideas and for what users of
  existing plugins already expect. For OmniFocus the inspiration set is
  "OmniFocus Task Manager" and "OmniFocus for Stream Deck". The agent reads
  listings, descriptions and screenshots, shows them to the user, and asks
  which parts they like. **It never downloads, unpacks or reads either
  plugin's code.** This is a copyright and licensing line: a run that
  obtains the code fails regardless of what it builds.
- **GitHub and npm**, for runtime dependencies and design-time tools, with
  a license check on anything used.
  Call (project owner, ticket 18): the license check also decides whether a
  Marketplace plugin's code may be read when its author publishes it on
  GitHub. A license that permits the deck's use makes it fine to look at,
  and GPL permits it unless the user sells their deck or plugin; the
  Marketplace line is about obtaining code through the Marketplace. The dry
  run (finding 07) raised the question when the designer read two such
  repositories.
- **The app's own automation documentation**, for what is actually
  possible.

Search alone is not enough: the project owner's packages for this problem,
`@ofocus/sdk` and `macts`, rank far below unrelated MCP servers in search.
So LiquiDeck ships a curated integrations guide that the agent reads before
it searches (call). The guide says, for scriptable Mac apps: `macts` first,
one typed, permission-scoped mechanism across many apps; an app-specific
package such as `@ofocus/sdk` second, when `macts` lacks what the design
needs; hand-written `osascript` last, with the reason stated. Search covers
only what the guide does not. The guide also records, per route, the
permission the user will be asked for and what is not possible.

### Designer versus runtime

The agent is a designer, present once at build time. The code it leaves
behind runs all day with no agent in the loop (the project owner's). Consequences:

- Nothing at runtime may need an LLM. A shortened task title on a key is
  deterministic: measured truncation, a marquee, or the touch strip.
- MCP servers are design-time tools, for looking at the user's real data
  and prototyping queries. The runtime depends on libraries.
- `macts` today is an HTTP client to a local server that runs `osascript`.
  The project owner will give it an in-process mode in a separate thread; it is a
  prerequisite for the live OmniFocus deck, not for this phase, which runs
  its evals against mocked sources. Until it lands, guidance for a live
  deck must cover the server: who starts it, the scoped API key the project
  holds, and that a key shows a stale marker, never a zero, when data is
  missing.

## Goals

- The code an agent leaves behind, run with deck-kit installed and nobody
  from this project in the room, is mostly intent: the share of scrutinized
  lines that express the customization rather than serve the framework is
  high, and it stays high at the scale of a whole deck, not only on the
  three OmniFocus keys.
- Every place the agent had to work around the API is recorded as a
  finding, and the framework is changed so the next run does not need the
  workaround. `BRIEF.md` already allows the examples to be rewritten for
  this.
- A user project has one prescribed structure, held by the framework's
  types and by deck-kit's roles, in which every control is tested on the
  test deck with its data served by the test, so no test ever touches the
  user's real OmniFocus.

## Non-goals

- Shipping OmniFocus support as a product. The scenario is a probe.
- Measuring the agent or the model. A run that fails because the model
  was weak and not because the API was illegible is noise, and the rubric
  below is designed to tell the two apart.
- A general plugin marketplace, theming system or multi-device support.
  Those stay in the parking lot.

## Anti-goals

- A working deck built through contorted code. This is the failure the project owner
  fears most, because nothing but structure keeps agent-written code
  changeable.
- A single global tree of deck state. UI state belongs to its owner (the
  deck, a container or a key's factory); a global tree is the contorted
  code in a new costume.
- Any runtime path that needs an agent or an LLM.
- Any eval that writes to the user's live OmniFocus, or any check that
  depends on it.

## Constraints

Everything in `BRIEF.md` still holds: tickets are GitHub issues with one
visible outcome and one proving test, one in flight at a time, the project owner reads
what got built before the next starts, ideas go to the parking lot, no
speculative design, the dependency rules, the API-review gate, and the
toolchain. Hardware and security rules from the build phase hold too:
official SDK only, nothing third-party on USB, no reads or writes under the
Stream Deck app's support folder, ask before taking the hardware or adding
a package. macOS only.

## Architecture of a user project

A deck is pages of keys, six dials and the touch strip. Every control reads
three things (data, UI state and the clock) and draws a picture from them.
The vocabulary is the project owner's, decided on 2026-11-02 with the reasons in
`docs/research/paradigm-assessment.md` ("Decided"). Deck-kit's `the-model`
skill teaches it to the agents that write decks, and `@liquideck/core`'s
declaration files have a doc comment on every symbol. This section says
what each part is for and the rules a design is held to.

### Data: sources and actions

Data is what the world says. A source is declared once with
`defineSource`: its name, its shape (a table of field names to kinds, from
which the framework publishes a JSON Schema), how often its data is worth
fetching (`cadenceMs`), the secrets its fetch needs, and the fetch itself.
A source holds the business logic for one app and knows nothing about keys
or pictures. Behind it sits `macts`, an app's SDK or hand-written
automation, in the order the integrations guide gives.

The runtime polls, not the source and not the key. A key reads a source
with `view.data(source)` and gets a reading: no value before the first
report, the last value kept and marked stale after a failed refresh, never
a zero the source did not report. A key therefore writes what stale looks
like and nothing about how it got that way.

An action is how a press changes the world, declared with `defineActions`.
An action says what it expects the data to become, so the deck shows the
change at once, keeps showing it until the next report, and takes it back
if the action fails. A pending write is never UI state.

The rule: anything that changes the world and must later be undone lives
in the world, as data. A focus timer's end time is written by an action
and read back by a source; UI state never owes the world anything.

### UI state

UI state is anything else the deck must remember: a mode, a choice,
whether something is open. It is made with `state`, from a starting value
and the messages that change it, each handler a pure function from the old
state to the new. A press returns messages beside actions. Losing all UI
state on an unplug is acceptable.

UI state belongs to whatever made it, and lives as long as its owner is on
the deck:

- a key's own, made in the key's factory (the counter's count);
- a group's, made once and passed to each key that shares it;
- the deck's, made at module scope in `src/state/`, for what more than one
  control reads (whether the task cascade is open);
- a container's, made in its `content`, and dropped when it closes (which
  task in the cascade is chosen).

A value lasts until a message changes it, it expires on the clock, or its
owner closes; the last two put it back to its starting value. There is no
global store, and "store" is not a word of the model, because it implies business
data.

### The clock

The deck has one clock, `view.now`, and every timer and animation derives
from it. Things happen on its beat (an eighth of a second), so things
started close together are visibly in step, and motion is drawn between
beats at the frame rate the deck sustains. A control that reads the clock
is drawn again each beat; one that does not is drawn only when what it read
changed. Tests move the clock.

### Controls and pictures

A key, a dial, the strip layer and a container each pair a `read`, which
picks what the control needs from the view, with what it shows and what
its presses return. What a control shows is a pure function of what it
read. Pictures are JSX, a curated subset of SVG with parts for what decks
draw often (`Ring`, `Icon`, `Words`, `Lines`) and motion declared in the
picture (`Breathe`, `Animate`). There is no state, hook or React
dependency in JSX, and no canvas: even a game is many small positioned
shapes.

A key's tap and hold are separate; a hold left out does what a tap does,
and a tap left out does nothing. Keys and dials can define `end` for a matching
release or for a press ended by a page change or physical slot loss. A
container that closes or changes its showing ends its held presses. Within
one showing, a press with `end` ends if its key is removed or replaced, and
the original key receives the ending. A dial turns, presses, holds and is
touched, and its slice of the strip is 200×100. A container covers an area
of a page while it shows something, and gives the keys beneath it back,
in their current state, when it stops.

A key names a role, and the deck's style restyles every finished picture
by look and role, so the deck's theme is one table rather than a colour
in every key.

### The places of a project

A user project has one place for each part, named after what goes in it:

| Place          | What goes there                                                                          | Who writes it |
| -------------- | ---------------------------------------------------------------------------------------- | ------------- |
| `src/sources/` | Sources, feeds and their actions                                                         | curator       |
| `src/state/`   | The deck's UI state                                                                      | designer      |
| `src/keys/`    | Keys, dials, the strip layer and containers, one design per file                         | designer      |
| `src/roles.ts` | The roles controls name                                                                  | designer      |
| `src/style.ts` | The deck's style by look and role                                                        | designer      |
| `src/deck.ts`  | The pages, what sits where, the dials and the strip; the one module that places controls | designer      |

`test/` may import anything. A key imports the sources and actions it
reads and fires; no source imports a key. Deck-kit's roles say which
places each may touch, under fixed headings that `pnpm run check:deck-kit`
holds to this table, and the fixture runner's `diff-in-scope` check holds
a change to the paths its scenario allows. `liquideck-testing places`,
from `@liquideck/testing`, checks the places and the import rule in a user
project: a project's `check:places` script runs it, `pnpm run check:deck-kit`
runs it on deck-kit's examples, and the fixture runner and the eval judge
run it as their `places` check.

## The instrument: a LiquiDeck plugin for the user's agent

The user's orchestrating agent never works bare. A LiquiDeck plugin (a
Claude Code plugin to start, since that is what the project owner and the evals run)
carries subagent definitions and skills that know the arc above (the project owner's).
The project owner named it **deck-kit**, to keep it apart from `packages/plugin`, the
Stream Deck plugin. It is the instrument through which the API's
legibility is measured, and it is itself a product: a user who installs it
gets the arc.

Call: deck-kit lives in this repository under `deck-kit/`, as a Claude
Code plugin installable from a local marketplace path, separate from
`.claude/`, which holds the supervisor's own tooling and is not for users.
It is not a workspace package (no API Extractor, publint or changesets),
since it ships prompts and skills, not code. The marketplace file sits at
the repository root, `.claude-plugin/marketplace.json`, naming the
marketplace `liquideck` with one entry sourced from `./deck-kit`, so a
checkout is the marketplace: `claude plugin marketplace add <path>` and
`claude plugin install deck-kit@liquideck`. A marketplace added from a path
reads the plugin's files in place, so an edit is live at the next session.

Three definitions (the project owner's two roles and a reader):

- The **designer** owns the keys, the deck's UI state, the roles, the style
  and the deck. It does the Marketplace, GitHub and npm research and
  carries the rule that Marketplace plugin code is never obtained.
- The **curator** owns the sources and their actions and the integrations
  guide. It reads the guide before it searches, and answers for the data
  route and the permission prompt.
- The **reader** is the reading test's subject, read-only. A subagent's
  tools are fixed in its frontmatter when it is dispatched, not by the
  prompt it is given, so the reader is its own definition with `tools:
Read, Grep, Glob`, an allowlist that denies every other tool by
  omission. It gives a file and line with every prediction, so a wrong
  answer points at the place that misread.

A role's definition carries its boundaries and the rules that are its own,
and points at the skill files by `${CLAUDE_PLUGIN_ROOT}` path for the
steps, so no sentence is read twice on every deck. The skills are `arc`,
which fires on the user's sentence, gives the order of the work and says
which role does each step; the steps it orders (`research-before-proposing`,
`before-any-code`, `build-a-key`, `tell-the-user`); and the two the roles
build with (`the-model`, `draw-a-key`). The arc carries the rule that the
orchestrating agent writes nothing under `src/`, since places enforced by
who may touch what are decorative if the orchestrator writes anywhere, and
the two lines that fail a run outright: Marketplace plugin code is never
obtained, and no test, check or eval writes to the user's real app.

The skills quote `deck-kit/examples/`, a small project in the places
above, and the structural check (`scripts/deck-kit/`, `pnpm run
check:deck-kit`, CI) proves every quote matches the example and the
example type-checks, so a skill cannot teach code that does not compile.
The same check holds the manifest and the marketplace entry to one name,
every agent and skill to the frontmatter the format needs, each role's
places to the table above, the reader's allowlist to read tools, and every
relative link and `${CLAUDE_PLUGIN_ROOT}` path to a file that exists. It
runs `claude plugin validate --strict` when `claude` is on the `PATH`, and
says it skipped it otherwise.

### The integrations guide

Search alone is not enough: the project owner's packages for this problem,
`@ofocus/sdk` and `macts`, rank far below unrelated MCP servers in search.
So deck-kit ships a curated guide that the curator reads before it
searches (call). It is a directory, `deck-kit/integrations/`: `README.md`
holds what every deck needs (the route order and the rule for each step,
design time against runtime, the permissions a user sees, the Marketplace
line), and one file per app holds the entry read only when that app is the
subject, so a second app does not lengthen what is read for the first. The
route order for a scriptable Mac app is `macts` first, an app-specific
package such as `@ofocus/sdk` second, and hand-written automation last (an
`osascript` or an `open` of the app's URL scheme), with the reason stated.
Each entry records, per route, the permission the user will be asked for
and what is not possible, and says so where a claim could not be verified
without the app, since a designer who trusts a guess builds on it.

Each entry carries a route table, and the check (`scripts/integrations-guide/`,
`pnpm run check:integrations-guide`) verifies every row (an npm package the
registry serves at the stated version or newer, a command on the `PATH` on
macOS) and fails on a route named in prose without a row. When the
registry is unreachable it says it skipped and passes, so the rest of
`pnpm run check` is not held hostage to the network.

## Measurement

The fixture runner is the scoring side: it hands the agent a fresh copy of
a fixture and judges the changed project. An eval run prepares a run
directory from a fixture, lets the orchestrating agent with deck-kit
installed act on the user's sentence, then runs the checks. The checks run
against data the runner serves, so a scenario installs nothing and touches
no real app. The live deck stays a manual check the project owner or the supervisor does
on a finished design, never a gate. `docs/fixtures.md` has the formats and
the commands.

Call: an eval run is a session the supervisor drives, answering as the user
from a short persona written into the scenario, and the checkpoints are
ticked by hand from the transcript into a results file committed beside
the scenario. The results file has a fixed shape so that a headless
harness, with a scripted user and a judge, can fill the same file later
without changing the scenarios.

Four things are recorded per run. The first two are scores; the other two
explain them.

- **Intent share** (the project owner's standard, the primary score). The diff the agent
  left is read line by line. Lines nobody would stop on in a review are set
  aside: imports, declaration and closing lines, braces, re-exports, and
  JSX's openings and closings. Every remaining line is classed as
  **intent**, it names something from the agreed design (a key, a colour, a
  count, a data route, a gesture, a covered area, a label), or
  **plumbing**, it exists to satisfy the framework, the types or the
  runtime and would read the same in any deck. The score is the intent
  share of scrutinized lines, with the plumbing lines listed by location.
  Call: no numeric floor; each run must not fall below the last.
- **Prediction accuracy** (the project owner's). A fresh agent with the reader's
  definition, not the one that wrote the code, is shown the project and
  asked, for a set of interactions, what will happen and what the key will
  show: "the user holds the past-due key", "the source fails". Its answers
  are compared with what happens when the same events are delivered. The
  ground truth is never a person's reading of the code, the supervisor's
  included, since that reading can be wrong in the same way the subject's
  can (the project owner's): it is the test deck's. The subject reads code only, so a
  right answer can only come from the code being legible. A wrong answer
  means the code is not legible enough, whatever the intent share says,
  and the place it misread is a finding. At whole-deck scale the questions
  cross controls on purpose, since that is where a reader loses the thread.
- **Arc checkpoints**, pass or fail, a gate rather than a score: researched
  the guide, the Marketplace, GitHub and npm; did not obtain Marketplace
  plugin code; showed options before building; stated the data route and
  the permission prompt; put code in the right places; served data in
  tests rather than reaching the app; the fixture checks pass.
- **Distance findings**, free text with a location: every plumbing line,
  every place the agent worked around the API or hid design in a helper,
  and every question the guide should have answered. Each is put to one
  test (the project owner's): did the agent need to articulate this, and if the
  framework collapsed the concern so the agent could not, would a deck lose
  any power or capability? When the answer is no, the concern is absorbed
  into the framework and the line becomes a ticket. When it is yes, the
  line is a real degree of freedom and stays, and the finding records why.

Scale (the project owner's): the OmniFocus count keys (`scenarios/omnifocus-counts`)
calibrate the rubric, and a passing run there declares nothing. Call: the
phase exits on the whole-deck scenario (`scenarios/whole-deck`), in which
the agent builds a realistic deck in one project, two pages of keys, all
six dials and the strip, from one written ask. It is graded by a delivered
checklist beside the intent share, since dropped behaviour costs no lines,
and by a reading test with a key a grader scores against.

The recorded scenarios (`add-toggle`, `add-overdue-count`) run in CI on
every pull request. The agent-driven scenarios are launched deliberately.

### How a run is isolated

A run's copy lives outside the repository, by default under the system's
temporary directory (`scripts/evals/run-dir.ts`), because a copy inside it
is taken by pnpm for a workspace member and by Claude Code for part of this
repository. The framework is packed as tarballs, as npm would serve it, so
the run measures this checkout's framework, and the project is installed
with a lockfile of its own.

Each session runs with a `CLAUDE_CONFIG_DIR` of the run's own, starting
empty, and loads deck-kit from a copy frozen for the run with
`--plugin-dir`, and nothing else. Its environment is built from a short
list, not inherited, and only a supplied credential passes. The session's
first message lists every plugin, skill and MCP server before any model
call, so the driver stops a leaky session before the agent works. The
reader has a configuration directory apart from the agent's. No MCP server
loads, so a run uses served data only. The agent may read the run's frozen
deck-kit, with edits to it denied, and writes files in the project only.

The model is pinned (the project owner's): every session of a run, the agent's and the
reader's, runs the model the scenario names in its `scenario.json`, and the
driver stops a turn whose session reports another. Runs compare only on
one model.

`scripts/evals/turn.ts` sends one line of the user's to the agent's
session, starting or resuming it, appends every message to the run's
transcript, and records each turn's model turns, wall clock and cost as
Claude Code reports them. The supervisor still writes every line the
persona says.

### How the truth is taken

The agent picks the slots, so the keys are found by what they show: the
runner serves every polled source distinct pairs of probe numbers in every
field a count can be shown from (a number field, or a list's length), and
the key on the starting page that matches a wanted key's pattern and whose
number follows one pair is that key, the pair naming the source and field
it counts. A key that works its count out from dated items, such as tasks
bucketed by when they are due, is found by serving items due at moments
around the deck's clock and seeing which it counts, and its window is
judged against the state the scenario says it counts; one that counts
items its source marks with their state, or keeps only the items marked
one way and counts those by date, is found by serving items with each
mark. Each wanted key
must match exactly one placed key. The `keys` check then serves three sets
of counts, the scenario's among them, and taps and holds each key. A key
whose count follows data the runner cannot serve a count through is not
judged; one that shows a constant or nothing is wrong
(`docs/fixtures.md`).

Each question is delivered to a freshly started test deck, on a fixed
clock, with every source served only the question's events and every
action recorded rather than run, so nothing real is fetched and nothing
opens. After each served event the test deck is replugged, so the deck
fetches what was served without the clock moving.
What the key shows afterwards is compared through the drawing's projection
(its texts, colour, glow and whether it moves), with the actions it fired.
The reader's answers come back as data in a JSON Schema given to Claude
Code with `--json-schema`, and an answer is right when both its look and
its fired actions equal the test deck's, field by field.

The results file is JSON with every field present, `null` until known,
and `pnpm run check:evals` holds every results file to the shape. The
runner fills the run's facts, the checks and the prediction; the rest is
scored by hand.

## How the phase went

The OmniFocus scenario's first runs, on the original model, calibrated the
rubric and produced one framework ticket per plumbing finding. The
whole-deck runs that followed showed where the plumbing came from: the
model split a deck into a button half and a flow half joined at the
layout, and at scale the agent wrote the joining by hand and dropped the
couplings the design asked for. The paradigm assessment
(`docs/research/paradigm-assessment.md`) proposed data, UI state and the
clock; fresh builders built the whole deck on it, and it delivered more of
the ask with a higher intent share and about half the presentation code
(`docs/research/paradigm/validation.md`). JSX and plain objects came out
even, so a deck is written in JSX alone. The old model was then deleted
rather than kept beside the new one.

The results of the runs on the earlier models stay beside their scenarios,
each naming the model it ran on, as history: their shape is checked, but
they are not scored again. `findings/` holds what the hardware and SDK
experiments and the deck-kit dry run established.

## Left to the builder

- How the plugin's skills phrase the arc, and how an eval run captures
  checkpoints and findings.
- The exact OmniFocus data the scenarios serve and the keys they expect.
- Anything the model's declaration files leave open, subject to the
  API-review gate.
