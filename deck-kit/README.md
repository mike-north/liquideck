# deck-kit

The Claude Code plugin a LiquiDeck user's agent works through. A LiquiDeck
user never reads the code of their deck: they tell their agent what they
want, and the agent designs it, builds it and maintains it. Deck-kit is what
that agent carries: two roles that write the deck's code, one that only
reads it, the skills that know the order of the work and the model the deck
is written in, the integrations guide that says how a deck reaches a Mac
app, and a small example project.

It is a plugin of prompts and skills, not a package: nothing here runs on
the deck.

Deck-kit teaches LiquiDeck's model: a deck reads data, UI state and the
clock, and draws SVG, written as JSX. The authoring API is
`@liquideck/core`, and the test deck is `@liquideck/testing`.

## What is here

- `agents/designer.md`: the **designer** owns the keys (`src/keys/`), the
  deck's UI state (`src/state/`), the style and its roles (`src/style.ts`,
  `src/roles.ts`, only when the deck has a reason for a style) and the deck
  (`src/deck.ts`), researches the Elgato
  Marketplace for interaction ideas, shows options before building, and never
  obtains a Marketplace plugin's code.
- `agents/curator.md`: the **curator** owns the sources and actions
  (`src/sources/`) and the project's `notes/integrations.md`,
  records corrections to the read-only [integrations guide](integrations/README.md),
  reads the guide before searching, researches what the software offers,
  and answers for the data route and the
  permission prompt the user will see.
- `agents/reader.md`: the **reader** is the prediction subject. After a
  build, a fresh agent with this definition is shown the code and asked what
  an interaction will do and draw; it has the three read tools and runs
  nothing, so a right answer can only come from the code being legible.
- `skills/`: `start-a-project` (the starter a new project is copied from),
  `arc` (the order of the work and who does what),
  `research-before-proposing`, `before-any-code`, `the-model` (data, UI
  state and the clock, and the rules that follow from them), `build-a-key`,
  `draw-a-key` and `tell-the-user`, one purpose each.
- `integrations/`: the guide. `README.md` holds the rules every role reads;
  one file per app holds that app's routes, permissions and limits.
- `examples/`: a small deck written in the model, every file of which
  type-checks against the API. The skills quote it.

## Starting a project

A deck lives in a user project. When the user's folder holds none, the
orchestrating agent copies in the starter that `skills/start-a-project/`
carries, runs `pnpm install`, and proves it with `pnpm run check` and
`pnpm test` before the arc begins. The starter is one key, the counter, with
its tests, and every line of plumbing a project needs: the scripts, the
framework's dependencies, the `pnpm-workspace.yaml` and the `tsconfig.json`. So the user's agent writes
none of it by hand. It is written from the repository's
`fixtures/counter-only` and checked against it, so the starter and the
framework stay in step.

## The arc

A user's sentence ("make me some buttons for OmniFocus past due, due today
and due soon") becomes keys in four steps, each with its skill:

1. **Research before proposing.** The integrations guide first, so the route
   is the right one before anything is searched. Then what the software
   offers, which the curator explores in five required areas (user guides,
   automation frameworks, SDKs and CLIs, plugins and extensions, GitHub
   projects) whether or not the guide has an entry. Then the Marketplace,
   by listings and screenshots only, for what users of the app's plugins
   already expect; the plugin code is never downloaded, unpacked or read.
   Then packages from GitHub and npm where the guide has no answer, with a
   license check on anything used.
2. **Three things before any code.** The styling source: the app's design
   language unless the deck has a style. A deck with no style gets none for a key. The ask is underspecified, so the
   designer offers options, with a throwaway prototype when a picture
   decides it. The data route and the permission prompt, stated plainly by
   the curator, with what is hard and what is impossible.
3. **Build a key.** The curator writes the source, the actions with what
   each expects the data to become, and the test of their logic. The
   designer writes the key, any UI state it needs where its owner is, the
   placement in the deck (removing the starter counter when the first real
   key lands), and a test that starts the whole deck with the
   data each source serves. `pnpm run check` and `pnpm test` in the project, green.
4. **Tell the user.** What was built, what it will ask them to allow, what is
   not possible. For an installed deck, the designer finishes the tested
   change with `pnpm run push:deck` and the orchestrating agent reports its
   exit code and message with what was built. Only exit 0 confirms the change
   is on the device. Exit 1 means the push was refused. Follow the advice
   that push prints. Exit 2 leaves it unconfirmed, and exit 3 means another pack
   or push holds the folder or its claim needs attention. The other push delivers
   only its own build; the designer hands back the message at once, and the
   orchestrating agent follows [tell-the-user](skills/tell-the-user/SKILL.md) for the next step.
   Never remove `.push-claim` yourself. `tell-the-user` gives the installation
   evidence to look for and when to ask. Before the first install, the
   user still gets the install step; an agent never installs the deck.

The orchestrating agent, the one the user talks to, dispatches the roles and
writes nothing under `src/` itself. Two lines fail a run whatever it builds:
a Marketplace plugin's code obtained through the Marketplace, and a test or
check that writes to the user's real app.

## How it is checked

From LiquiDeck's repository, `pnpm run check:deck-kit`
(`node scripts/deck-kit/check.ts`). It checks four things:

- it is structurally a plugin: the manifest, the marketplace entry, every
  agent's and skill's frontmatter, each writing role's tools (what the arc asks
  of it, no more) and the reader's read-only tools, and every
  relative link and `${CLAUDE_PLUGIN_ROOT}` path;
- each role names the places it owns and the ones it never touches;
- every code block in the prose is quoted, verbatim, from the example file
  it links to, so no skill shows code the examples do not hold;
- the examples type-check against the API.

`pnpm run check:starter` checks that the starter is what
`fixtures/counter-only` makes, with the framework's versions as this checkout
declares them; `pnpm run fix:starter` writes it, and the release runs that
after it bumps the versions, so the starter names the versions released.

### Profile recovery clarification — 2026-11-09

Push prints **Install recovery** when an exact reply from protocol 13 or
later calls for an install and push writes the archive. Follow the steps in
that section. Older replies get a note and a prompt to check the plugin log,
fix the cause, and push again. Quoted text describes the failure. The owner
observed update install retaining profiles and page counts; a renamed build did
not add or switch profiles. A simple reinstall does not promise either outcome.
A refusal leaves the new build unconfirmed. If redrawing the previously running
deck also fails, the shell leaves that deck down.
