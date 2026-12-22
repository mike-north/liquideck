# LiquiDeck

A free, open Stream Deck plugin where the user's agent owns the deck: the
user asks their agent for a key and it appears, and the code behind it is
read by agents only.

- `BRIEF.md`: how the project is run, and the model a deck is written in: data, UI state and the clock.
- `docs/legibility-phase.md`: the legibility phase's design: the standard a deck's code is held to, the architecture of a user project, deck-kit, and how an eval run is scored.
- `docs/fixtures.md`: fixtures, scenarios and eval runs, with their formats and commands.
- `docs/kept-sources.md`: where the deck keeps a kept source's data, in what form, how other tools may read it, and what survives a restart, a push and a reinstall.
- `docs/research/`: how the programming model was assessed and chosen, kept as history.
- `docs/process.md`: the commands behind a ticket, from branch to `main`.
- `packages/`: the framework. A deck depends on `@liquideck/core`, and its tests on `@liquideck/testing`. `examples/sample-deck` is a user project, written in JSX, and `examples/showcase-deck` a fuller one: coding agents and the day's meetings on one page.
- `deck-kit/`: the Claude Code plugin the user's agent works through: the
  designer and curator roles, the reader for the prediction check, the
  skills that order the work, and the
  [integrations guide](deck-kit/integrations/README.md), which says, for a
  Mac app, which route to take to its data and actions, in what order, and
  what the user will be asked to allow. This repository is its marketplace:
  `claude plugin marketplace add <path to this checkout>`, then
  `claude plugin install deck-kit@liquideck`. A new deck starts from the
  starter project deck-kit carries (`deck-kit/skills/start-a-project/`):
  the user asks their agent for a key in an empty folder, and the agent
  copies the starter in before it builds anything.
- `findings/`: what the hardware and SDK experiments established.

macOS only.
