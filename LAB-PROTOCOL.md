# Lab protocol: hardware, camera, and findings handoff

This file is the lab manager's operating rules for the Phase 1 experiments in
`experiments/`. The manager session (not an experiment) owns it.

## Verified lab state (2026-10-30)

- Device: **Stream Deck + XL**, USB vendor `0x0fd9`, product `0x00c6`,
  attached and visible to macOS. The maintainer's other decks are off-limits.
- Elgato Stream Deck app is installed at `/Applications/Elgato Stream Deck.app`
  and running.
- Camera: the **"iPhone Camera"** (Continuity Camera; macOS may list it under a
  longer name such as "Mnorth iPhone Camera") is physically pointed at the Stream Deck + XL and shows the
  real keys, dials and touch strip. View it through computer use in Photo Booth
  or OBS Studio (both are running) with that camera selected as the source. Do
  not trust the LG display camera, the built-in MacBook camera or OBS Virtual
  Camera; they do not point at the deck. Before trusting any observation, light
  only the top-left key and confirm it appears top-left in the feed.
- Node v24 is installed. `pnpm` is declared via `devEngines` in the root
  `package.json` and downloads itself. The Elgato `streamdeck` CLI is not
  installed globally; install it per experiment (`npm i -g @elgato/cli` or
  `npx @elgato/cli`).

## One writer on the hardware

Exactly one experiment may touch deck state at a time. "Touching deck state"
means: placing or removing actions on keys or dials, drawing to keys or the
touch strip, switching or importing profiles, unplugging or replugging the
deck. Linking a dev plugin into the Stream Deck app (`streamdeck link`) and
building code do NOT count and may happen any time.

The manager hands out the hardware token in this order and takes it back when
the experiment reports it is done with the deck:

1. `01-animation-stress` (the maintainer's top priority)
2. `02-slot-and-device-discovery`
3. `03-dials-and-touch-strip`
4. `05-generated-profile`
5. `04-install-path` (last: it installs and removes plugins and profiles)

Until an experiment holds the token it prepares everything else: hypothesis
written, plugin scaffolded and built, scripts ready, test plan written. When it
is ready it ends its turn and says so. When it finishes with the deck it leaves
the deck in a clean state (its actions removed from keys, original profile
restored) and ends its turn saying "hardware released".

## Findings

Each experiment writes `findings/0N-<name>.md` following
`findings/TEMPLATE.md`, commits it on its own branch, and reports the branch.
The manager merges findings into this branch so the maintainer has one place to read.
Experiment code stays under `experiments/0N-<name>/` and is disposable.

## Known automation limits (learned in the lab)

- The Stream Deck app answers no accessibility queries while one of its pop-up
  menus is open (the profile dropdown, the Preferences "+" button, the ≡ menu
  next to a profile). Computer-use clicks are refused until a human picks an
  item or presses Escape. Plan GUI steps so that pop-up menus are the human's
  job: open the menu, then message the lab manager with the exact item to
  click. Plain buttons and drag-and-drop work normally.
- Photo Booth mirrors the camera feed. OBS Studio's preview does not; use it.
- The Elgato CLI `create` wizard is interactive-only, and `npx`/`npm` fail
  under this repo because the root `package.json` `devEngines` pins pnpm.
  Install the CLI globally from outside the repo.
