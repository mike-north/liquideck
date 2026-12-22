---
name: liquideck
description: Orientation for working on LiquiDeck, the framework that lets an agent own a Stream Deck as code. Use for any change, review or question about the core runtime, plugin, simulator, test library, deck-kit or the repo's process.
---

# Working on LiquiDeck

LiquiDeck is a free, open Stream Deck plugin plus a small SDK, so a user's agent can write and maintain the deck as TypeScript. This skill is the map: it says what the project is built on, which rules are never bent, and which document to open for the task at hand. `BRIEF.md` holds the rules, `docs/process.md` the commands and merge mechanics, and `CLAUDE.md` the fast test paths. Read those rather than restating them here.

## The model in one paragraph

A deck is pages of keys, dials and a touch strip. Each control reads three things and draws a picture from them: **data** (what the world says, from a source on a cadence, or from a kept source the deck itself writes and keeps across restarts), **UI state** (anything else the deck remembers, owned by the deck, a container or a key's factory, with no global store) and **the clock** (the deck's one time; every timer and animation derives from it, and tests move it). A picture is a pure function of what the control read, written as JSX in a curated SVG subset, so tests assert on what a key shows, never on pixels. A press or a reaction returns actions (change the world) and messages (change UI state). Anything that changes the world and must later be undone lives in the world as data, and a pending write is never UI state. The deck-kit `the-model` skill teaches this to deck authors.

## Rules that do not bend

- Core owns all state and logic and never imports the Elgato SDK. Only the plugin package does. Plugin and simulator depend on `stream-deck-app`, never on each other, and the simulator never depends on the test library. Runtime code is test-free. dependency-cruiser enforces this in CI.
- One surface contract, three surfaces: the headless test deck, the browser simulator and the real deck. A change to the contract must work on all three.
- Frame budget: images go through one FIFO at roughly 800 key images per second across the deck, and overload builds a silent backlog. Core's single scheduler paces and coalesces frames. Never add a second path that sends images.
- A held push-to-talk key must never leave the microphone live once the key is gone, and an undoable change must stay undoable when its save is late or fails. Changes near either need an adversarial review that finishes, and a test that reproduces the failure first.
- Tests never touch the real machine: the test deck runs no action and fetches nothing. Tests are type-checked, not just stripped.
- Everything stays 0.x. A changeset that would bump any package to 1.0.0 fails CI. While pre-1.0, rename public API outright without aliases.
- Build only what the current ticket needs. One visible outcome and one test that proves it. Ideas go to a parking-lot issue, not into the change.

## Doing a change

1. Pick the fast path: `pnpm run test:focused:core` or `pnpm run test:focused:plugin` for edits confined to `src/` or `test/` of those packages; otherwise `pnpm run check` (the gate). `CLAUDE.md` lists what forces the full check.
2. A public API change on purpose: `pnpm --filter <package> fix:api-report`, commit the `etc/*.api.md` report, add a changeset, and expect the API reviewer (`/api-review <pr>`) to check naming against BRIEF.md's vocabulary and TSDoc on every exported symbol.
3. Deck-kit teaching or a `docs/research/` proposal: `/teaching-design-review <pr>`.
4. Merge only when CI is green, every applicable review is clean at the current head, and the `supervisor-sign-off` status is set (`docs/process.md`, "Merging: the supervisor sign-off"). A sign-off applies to one head commit and must be repeated after every push.

What needs the project owner rather than your own call: a change to the public API's shape or names, a change that alters a safety guarantee above, and a hard-to-reverse architectural choice (a new package, a new dependency, a new boundary). Wording, test layout, build speed and review-round mechanics are yours to decide; say what you decided in the pull request.

## Where to look

| Resource | Load when |
|---|---|
| [references/refactor-review-bar.md](references/refactor-review-bar.md) | Writing or reviewing a behaviour-preserving refactor |
| [references/where-things-are.md](references/where-things-are.md) | Finding the document, package or fixture for a topic |
| `findings/README.md` and the per-experiment notes | Designing anything that talks to the real Stream Deck app |
| `docs/research/` | A change touches scheduled actions, kept data, push hand-over, live reload or text fit, which each have a design note |
| `docs/fixtures.md` | Adding a fixture project or an agent-driven scenario |
| `deck-kit/README.md` | Changing what deck-writing agents are taught |
