# Phase 1 findings: synthesis

Five throwaway experiments ran on 2026-10-30 against a Stream Deck + XL with
`@elgato/streamdeck` 3.0.4 inside Stream Deck app 7.6.0.23012. Each note below
follows `TEMPLATE.md`; evidence lives on each experiment's branch.

| # | Note | Verdict | Branch with code and evidence |
|---|------|---------|-------------------------------|
| 1 | [Animation stress](01-animation-stress.md) | partly | `claude/silly-lovelace-5a53de` |
| 2 | [Slot and device discovery](02-slot-and-device-discovery.md) | confirmed | `claude/adoring-babbage-a2d7fc` |
| 3 | [Dials and touch strip](03-dials-and-touch-strip.md) | confirmed | `claude/jolly-euler-ae0ffc` |
| 4 | [Install path](04-install-path.md) | partly | `claude/admiring-maxwell-40cd1d` |
| 5 | [Generated profile](05-generated-profile.md) | confirmed | `claude/youthful-booth-bf0a24` |
| 6 | [UI state spike](06-ui-state-spike.md) | partly | `claude/ticket-12-ui-state-spike-05a83c` |
| 7 | [Deck-kit dry run](07-deck-kit-dry-run.md) | pending the supervisor's run | `claude/ticket-18-deck-kit-e24a02` |
| 8 | [Device checks](08-device-checks.md) | partly | `worktree-device-checks` |

Row 6 is from the legibility phase (2026-10-31), on the simulator rather than
the hardware: the mode-switching dial and the task cascade built against the
design's candidate reducer shape, with the account of what the shape got
right and wrong. Row 7 is the deck-kit dry run: the persona and the
protocol are written with the plugin, and the supervisor fills the results
before the branch merges.

Desk research that fed the briefs: [docs/research/elgato-hardware-and-prior-art.md](../docs/research/elgato-hardware-and-prior-art.md).

## What the plugin can rely on

- **The agent's map comes from the SDK alone.** Every slot reports row, column,
  controller and a stable context id; the device reports type 13 and a 9x4 key
  grid with an id that survives restart and replug. Dial count, strip geometry
  and the profile model string (`20GBX9901` for the + XL) are a lookup table
  keyed on device type.
- **Images are a FIFO, about 1.2 to 1.5 ms per key image, never dropped.**
  One key or one row animates at any rate we could measure. All 36 keys hold
  about 15 fps; faster than that the app queues silently and every later command,
  including "stop", waits behind the backlog. The plugin cannot feel
  backpressure; `setImage` resolves when the message is sent. Keys paint one by
  one, so cross-key panels tear at high rates.
- **The strip is six independent 200 x 100 slices.** PNG or base64 SVG pixmaps,
  text, bar and gbar render; inline SVG does not; any rect past the slice edge
  silently drops the whole layout. Layout switches reset all items.
- **Input arrives on a 50 ms grid.** Rotation (with ticks batched, up to 7 per
  event), press and release, rotation while pressed, and taps with position, a
  hold flag and the undocumented `item` under the finger. Nothing arrives during
  a dial hold. Swipes never reach the plugin: nothing on one page, a page flip on
  two or more.
- **Install is one click, two with a bundled profile, and the profile prompt
  comes after the plugin is already running.** Importing a generated profile is
  one click and activates it immediately. The plugin runs under the app's own
  Node 24 with the bare system PATH.
- **Lifecycle quirks:** unplug and replug is silent at the slot level and the
  app repaints cached images itself; dials get no disappear on app quit; slots
  appear about five seconds before the device reports connected on launch;
  plugin-set images do not survive an app quit; uninstalling a plugin orphans
  its bundled profile.

## Implications for Phase 2

1. **Render through a paced queue, not a timer.** The plugin should own a
   single scheduler that knows the per-image cost model, coalesces frames per
   slot, and never exceeds roughly 800 key images per second in total. Any
   simulator should model the same FIFO rather than a per-key frame rate.
2. **Treat "owning the deck" as profile ownership.** A generated profile with
   LiquiDeck's slot action on every key and dial, imported with one click, gives
   the agent the whole surface immediately. Discovery then tells the agent
   exactly what it owns, so the user can still hand keys back to other actions.
3. **The plugin is the only runtime path.** Nothing in the SDK is blocked for
   the use case, and the swipe gesture is the one input we must design around
   (use pages deliberately, or stay on one page).
4. **Onboarding can be agent-driven end to end**: `open` the packaged plugin,
   one or two clicks, then deep links for messaging. Shell-outs from the plugin
   need absolute paths or a constructed PATH.
5. **Automating the Elgato app's GUI is fragile** (pop-up menus and a wedging
   accessibility tree). Design so that agents never need the GUI after install.

## Open items that need the tester

- A 120 fps recording from a stable mount with a millisecond clock in frame, to
  measure absolute send-to-display latency and anything above 30 fps
  (experiment 1's `scripts/analyze.mjs` decodes it).
- Whether a profile imports with another device's UUID or model, and what the
  app does when `RequiredPlugins` are missing (experiment 5).
- Whether a quarantined `.streamDeckPlugin` adds a macOS prompt (experiment 4).

## Ground-rule note

Experiment 4 reported that, before reading `LAB.md`, it listed the top-level
folders of `~/Library/Application Support/com.elgato.StreamDeck` and ran
`defaults read` on the app, and later tailed its own plugin's log inside that
folder. It states nothing from either was used; its findings rest on the
packaged install, the runtime logs it wrote itself, and screenshots.
