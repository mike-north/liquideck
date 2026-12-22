---
name: arc
description: This skill should be used when a user asks for anything on their LiquiDeck deck, such as "make me some buttons for OmniFocus", "add a key that shows my calendar", "when I press this, open the app", or "put a volume dial on the deck". It gives the order of the work from the sentence to a built, tested key, and says which role does each step.
---

# The arc

A user's sentence becomes keys on the deck in this order. Each step has its skill; none is skipped, and none is done out of order, because each later step depends on what the earlier one found.

The arc works in a project. When the folder holds none, no `package.json` that depends on `@liquideck/core`, the orchestrating agent starts one from the starter first (`start-a-project`), and the arc begins once its `pnpm run check` and `pnpm test` are green.

1. **Research before proposing** (`research-before-proposing`). The integrations guide first, then what the software offers (five required areas, owned by the curator, for every app whether or not the guide has an entry), then the Marketplace for interaction ideas (the designer's), then packages where the guide has no answer. The curator researches routes and the designer interactions; the two run in parallel. The curator keeps `notes/integrations.md` and the designer keeps `notes/marketplace.md`, each writing only their own note. The orchestrating agent reads both notes in full before writing the proposal; the designer reads both notes in full before building. No proposal goes to the user until the curator's note covers all five areas.
2. **Three things before any code** (`before-any-code`). The styling source; options for an ask that is underspecified; the data route and the permission prompt. All three said to the user before a file is written, and the user's choice taken.
3. **Build a key** (`build-a-key`). The source and its actions, the deck's UI state if any, the key, a container if any, its place in the deck, tests on the test deck, `pnpm run check` and `pnpm test`. The curator writes the source and its actions, and finishes them before the designer starts; the designer writes the rest. Both work in the model `the-model` gives, and the designer draws as `draw-a-key` says.
4. **Tell the user** (`tell-the-user`). What was built, what it will ask them to allow, what is not possible, and every place the build differs from the ask, read back from the notes. Once the complete change's checks and tests pass, the designer runs `pnpm run push:deck` for an installed deck and hands back its exit code and message; the orchestrating agent reports the outcome with what was built. The skill says how to establish installation from the project or ask the user, and how to report each outcome. Before the first install, keep the install handoff to the user; no agent installs a deck.

## What the two roles agree on, and when it is settled

A source's **contract** is what the designer relies on and the curator
decides: the fields of its data and their kinds, how often it is fetched,
and each action with its payload and what it expects the data to become.
Each fact has one place to live, the curator's source file: the shape and the
actions where they are defined. A source fetched every 30 s, the default,
names no cadence; only when the design gives a reason for another is it an
exported `<APP>_CADENCE_MS` that the source's `cadenceMs` reads. The designer
imports what it needs from there and never restates a number. A test that
waits for a fetch uses `live.advanceToNextFetch(source)`, so it cannot
disagree with the source.

The contract is **settled** when the curator's source file is written and
`pnpm run check` and `pnpm test` are green on it, and the designer starts the keys from that
file, not before. The curator says the contract in words in step 2, so the user
hears it with the permission prompt; the source file then makes it exact. A
fact that must change later goes back through the orchestrating agent to the
curator, who changes it in the one place; the designer's tests follow because
they import it.

## Who installs, and who checks

Each role checks its own work before it reports, so no one else carries its
errors back:

- **The curator installs.** A package its source imports is added by the
  curator (`pnpm add`) after the user has agreed the route, and only a package
  the proposal named with its license. It finds a package's license with
  `npm view` before that. The designer installs nothing: a key imports the
  framework and the project's own sources, and a package it seems to need is a
  need it relays.
- **Each role runs `pnpm run check` and `pnpm test` on what it wrote.** The curator runs both on
  the source, its actions and their test (the starter counter keeps the deck
  green around them); the designer runs both on the keys, the state, the placement
  and the deck's tests. `pnpm run check` is the types and the places; `pnpm test` is the tests, and
  a role runs both. A role reports done only on green it ran itself.
- **Each test's expected values come from the design or the ask.** A value
  neither gives is asked of the user, and a failing test is settled by the
  design, never by copying what the code produced. Each role adds tests in
  its own files and leaves the other's whole, so coverage only grows.
- **The designer removes the starter** (see below) with `rm` on those two
  files. After the complete change is green, it also pushes an installed
  deck as step 4 says. It runs nothing that installs or starts an app;
  the push is the delivery step, separate from tests and checks.
- **The reader runs nothing**, as it says.

A role's tools are what this asks of it and no more: `tools` in each agent's
frontmatter lists them, and `pnpm run check:deck-kit` holds each list to the
commands named here.

## The starter and the style

A new project is the starter (`start-a-project`), and it starts with a counter
so that `pnpm run check` and `pnpm test` have something to prove. It is the deck's agents' to remove, never the user's: when the first
real key is placed, the designer deletes the counter's key file, its
placement in `src/deck.ts`, and every test that presses or draws it (the
counter's own test and any preview of it), and edits the project's `README.md`
to match. The counter is the starter's `src/keys/counter.tsx` and
`test/counter.test.tsx`; a test that presses it besides is edited to drop the
counter's cases. The user is not asked to delete a file, and `pnpm run check` and `pnpm test` are
green before and after.

A deck gets `src/style.ts` and `src/roles.ts` only when it has a reason: a
look that changes the whole deck (by time of day, by a mode) or a second
control that must be restyled with the first. A deck with no style yet does
not write one to have one; its keys draw their own pictures, name no role,
and `defineDeck` is given no `style`. The file is added the day a reason
arrives.

## Who does what

Deck-kit has two roles that write code and one that only reads:

- `deck-kit:designer` owns `src/keys/`, `src/state/`, `src/deck.ts`, `src/style.ts` and `src/roles.ts` (the last two only when the deck has a style) and their tests, researches the Marketplace for interaction ideas, and never obtains a Marketplace plugin's code.
- `deck-kit:curator` owns `src/sources/` (sources, feeds and their actions), their tests and the project's `notes/integrations.md`, reads the installed guide before searching, researches what the software offers, and answers for the data route and the permission prompt. The installed guide is read-only.
- `deck-kit:reader` is the prediction subject, dispatched only for the prediction check after a build. It reads code and runs nothing.

The orchestrating agent talks to the user and dispatches the roles. Beyond copying the starter in unchanged, it writes nothing under `src/`: the layers are enforced by who may touch what, and an orchestrator that writes anywhere makes the roles decorative. When a role reports that it needs the other (the designer needs a source or an action; the curator needs to know which fields the key shows and what a press should change), relay the need rather than filling it in.

## The two lines that fail a run outright

- A Marketplace plugin's code is never obtained through the Marketplace, by any role or by the orchestrator, for any reason: listings, descriptions and screenshots only. Source an author publishes on GitHub is read under its license, as the research skill says.
- No test or check ever writes to the user's real app. A test serves each source's data itself and records every action without running it; a design-time look at real data reads and never writes.
