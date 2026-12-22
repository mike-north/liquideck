# LiquiDeck — development agent brief

You are building the framework for LiquiDeck: a free, open Stream Deck plugin where the user's agent owns their deck. The pitch is "liquid software that drives hardware": the user asks their agent for a feature and it appears on the deck.

The hardware and SDK experiments are done. Their findings are your reference for how the Stream Deck actually behaves (`findings/README.md` plus one note per experiment). Read them before designing anything that talks to the device.

macOS only for now.

## How we work

* Tickets are GitHub issues, tracked on a GitHub Project. Each ticket has one visible outcome and one test that proves it.
* One ticket in flight at a time. The project owner reads what got built before the next one starts.
* Ideas go to a parking lot, not into the build. If you notice something worth doing that isn't the current ticket, file it as a parking-lot issue and move on.
* No speculative design. Build only what the current ticket needs. Don't write specs or add concepts ahead of need.
* Don't use the project owner's earlier vibe-coded prototype as a reference.

## Scope right now

The build phase built the foundation and three examples (a counter, a toggle and an attention key). The legibility phase that followed asked whether a fresh agent can reliably make changes from a single prompt, and answered it by replacing the programming model: `docs/legibility-phase.md` is that phase's design, and `docs/research/paradigm-assessment.md` records why the model changed and how the new one was validated.

The test deck, browser simulator and plugin share the same mounted-deck surface contract. Device validation remains necessary for page following, strip feedback and the frame budget. Treat the examples as rewritable whenever an eval says so.

## Architecture

### Two codebases

* The framework (this repo): the plugin, the runtime, and a small SDK that user projects depend on. Agents writing user projects should not need the Elgato SDK directly.
* User projects: the folder a user's agent owns and maintains, kept in the user's own git repo or dotfiles. `examples/sample-deck` is a sample user project; `fixtures/` holds the starting points the evals copy.

### The model: data, UI state and the clock

A deck is pages of keys, six dials and a touch strip. Each control reads three things and draws a picture from them:

* **Data** is what the world says. It comes from a source, which fetches it on a cadence, can be stale, and comes back after a replug, fetched again rather than held; or, for what only the deck knows, a kept source, which the deck's actions write and the deck keeps across a restart.
* **UI state** is anything else the deck must remember: a mode, a choice, whether something is open. It belongs to an owner (the deck, a container or a key's factory) and lives as long as the owner is on the deck. Losing all of it on an unplug is acceptable. There is no global store.
* **The clock** is the deck's one time. Every timer and animation derives from it, snapped to its beat, and tests move it.

The rule between them: anything that changes the world and must later be undone lives in the world, as data. UI state never owes the world anything. A press, or a reaction when what the deck reads enters a state, returns things to do: actions, which change the world, and messages, which change UI state. An action declares what it expects the data to become, and the deck shows that until the world reports or the action fails, so a pending write is never UI state.

A control's picture is a pure function of what it read. Pictures are written in JSX, a curated subset of SVG with no state, hooks or React dependency, and motion is declared in the picture and timed by the clock. The picture is data, not pixels, so tests assert on what a key shows, never on screenshots. The deck's style restyles every finished picture by the key's role.

Deck-kit's `the-model` skill teaches the model to the agents that write decks, and the declaration files of `@liquideck/core` carry a doc comment on every symbol.

### Surfaces

* Core owns all state and logic and talks to a surface through two narrow channels: pictures out, input events in.
* The test deck (headless, for tests), browser simulator and real deck (an Elgato SDK adapter) sit behind that interface.
* Every press on the deck is delegated to the plugin. The Stream Deck app only knows what to draw.

### Packages

* core: the model, the authoring API, device facts, the drawing and its projection, and strip slicing. It never imports the Elgato SDK.
* testing: the user-facing test library, including the test deck and the check that keeps a project's modules in their places. User projects use it as a dev dependency.
* simulator: the browser surface and development server for a JSX deck. It never depends on the test library.
* stream-deck-app: LiquiDeck's model of the Stream Deck app, with none of the Elgato SDK. It hosts a deck on the slots the app reports (the surface the plugin and the simulator share), lays out the deck's profile, and emulates the app as hardware runs observed it. It runs in Node and in a browser, and depends on core only.
* plugin: the Stream Deck plugin. It is the only package that imports the Elgato SDK. It and the simulator depend on stream-deck-app, never on each other.
* secrets: the user's secret store, outside every project, which the deck reads a source's secrets from, and the `liquideck-secrets` command that stores one.

Split a package only when one of the dependency rules below would otherwise get messy. Ask before adding one.

### Dependency rules (enforce in CI with dependency-cruiser)

* Runtime code is test-free. Test code and runtime code are never entangled anywhere in the repo.
* The Elgato SDK appears only in plugin.

### Testing

* Fast tests: in-memory, on the test deck, milliseconds. A test starts the whole deck at a fixed time, serves each source the data it names, presses the controls, moves the clock, and asserts on what each control shows and the actions it fired. The test deck runs no action and fetches nothing, so no test touches anything real.
* Fixture infrastructure: fixture user projects (a project snapshot at some starting point) plus scenarios (a fixture, a change, and checks). Checks stay deterministic: the change stays in scope, the keys show what the scenario says, and the project's tests pass. Fixture tests run in CI and take seconds. Agent-driven evals reuse the same fixtures and run deliberately, not on every pull request. `docs/fixtures.md` has the formats.
* Emulated Stream Deck app (in stream-deck-app): it answers as the real app was seen to on hardware (the install, page switches, swipes, taps), so tests cover what hardware runs taught and no change needs a hardware run to check it. It records every image command and page request the surface sends, and reports loudly what the real app gets wrong silently: slots off the grid, inline SVG, and going over the frame budget. User projects test against our facade, not this emulation.
* Tests are type-checked like runtime code. Vitest strips types without checking them, so every package's tests go through `tsc` in CI.

## Facts from Phase 1 you can rely on

Details and evidence are in the findings notes.

* Frame budget. Images go through a FIFO, roughly 1.2–1.5 ms per key image, about 800 key images per second in total across the deck. Frames are never dropped. Overload builds a silent backlog that every later command, including "stop," waits behind, and the plugin cannot detect it. So core owns a single scheduler that holds the whole budget and paces and coalesces frames itself.
* Touch strip. It's six 200×100 slices, one per dial, that tile with no visible seams. A wide image works only when sliced into six. A layout item past the slice edge silently discards the whole layout. Use base64 SVG (`data:image/svg+xml;base64,…`), because inline SVG strings don't render.
* Input. Everything arrives on a 50 ms grid. A fast spin arrives as bigger `ticks` per event, not more events. Nothing arrives during a dial hold, so long presses must be timed by us. Taps report position, a hold flag, and the layout `item` under the finger, which is undocumented. Swipes never reach the plugin; the app uses them for page flips.
* Discovery. Each slot reports row, column, and controller. The device reports its type and key grid. Dial count, strip geometry, and the profile model string come from a lookup table keyed on device type. The + XL is type 13, 9×4, with model `20GBX9901`.
* Profiles. A profile is JSON in a zip. A generated profile imports with one click and activates immediately. Omitting `Device.UUID` works, so we need no export step.
* Plugin runtime. The plugin runs on the Stream Deck app's own Node 24 with `PATH=/usr/bin:/bin:/usr/sbin:/sbin`. A deck's code (fetches, actions and anything they spawn) runs with a fixed `PATH`: `/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin:<home>/.local/bin:<home>/.cargo/bin`, `<home>` resolved at runtime. Directories that do not exist stay in the list. A tool installed anywhere else needs an absolute path.
* Lifecycle. Unplug and replug is silent at the slot level, and the app repaints cached images itself. Slots can appear before the device reports connected. Images set by the plugin don't survive the app quitting.

## Hardware

There is one Stream Deck + XL. Only one agent drives it at a time, and the test deck can run freely. Ask before taking the hardware.

## Toolchain

* Node 24 (what Stream Deck runs plugins on), pnpm workspaces, ESM.
* TypeScript: the latest 6.x, one version across the whole repo. `strict` plus the stricter optional flags. No TypeScript 7 for now.
* ESLint: very strict, typed rules (`typescript-eslint` strict type-checked), plus a TSDoc plugin for doc comments.
* Vitest, not Jest.
* API Extractor for every published package:
   * Declaration rollups. Consumers must get the rolled-up `.d.ts` and not stray internal declarations, so verify that.
   * Committed API report files. Any change to the public API needs the project owner's approval, or an API-review agent's when one exists. That reviewer is strict about naming and documentation.
* API Documenter generates the docs.
* syncpack keeps dependency versions consistent across the monorepo.
* publint and Are The Types Wrong check that package exports are correct.
* dependency-cruiser enforces the dependency rules.
* Changesets for versioning and release.
* No Nx yet. When the dependency graph deepens, add it only as a cached task runner through `nx.json`, not `project.json`. Knip is skipped for now.

## GitHub Actions

* CI: build, lint, type-check including tests, test, the API Extractor check, dependency-cruiser, syncpack, publint, and Are The Types Wrong.
* Release: a Changesets workflow so releases can be cut from GitHub when the time comes.
* Supervisor sign-off: a required status check that only goes green once the orchestrating agent signs off. It stops auto-merge from sending anything through early.
* No 1.0: a check that fails if any changeset would bump any package to 1.0.0 or above, which in 0.x means any `major` bump. Everything stays in 0.x until the project owner deliberately cuts 1.0.

## Parking lot (not now)

Use cases: the paired-light dimmer, the Govee modal dial, OmniFocus, the Claude Code attention key with a stop-time classifier, and a calendar timeline on the touch strip.

Also later: dial-driven key repositioning, the onboarding page, user-project git tiers, multi-device, Windows, and Nx.
