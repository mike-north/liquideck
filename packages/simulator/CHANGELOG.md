# @liquideck/simulator

## 0.1.0

### Minor Changes

- 4abe26d: Support single-model projects for the 15-key Stream Deck.

  A fresh literal passed to `defineDeck` rejects 15-key dials and strips in TypeScript. A value annotated as `DeckSpec`, or another widened or spread declaration, is checked at runtime. An inferred `deviceFacts` result narrows its strip by `type`; a value widened to `DeviceFacts`, including `describeDeck(deck).device`, needs an explicit strip presence check.

- b7e1e9c: Core: `World` now carries the secret store it reads, and `liveWorld` requires
  that store. Hosts without secrets can use `noSecrets` from core. This breaks
  every `World` implementation and every `liveWorld()` call without options.

  Stream Deck host: the host protects its deck's log with the store on its world,
  so the world it is given must carry `secrets`.

  Simulator: deck logs remove declared secret values obtained from the store.

- b34931d: Replace createSimulator with the `liquideck-simulator` command, whose page
  drives JSX decks through the same surface contract as the plugin, including
  pages, holds, dials and the deck clock. The package exports nothing: the
  command is its whole interface. Remove the old simulator FIFO.
- 0289611: Add `liquideck-simulator --no-secrets`, which runs the deck on an empty secret
  store so every secret reads as not stored and the user's own store is never
  opened, and `--help`. The deck viewer now scales the whole deck down to fit a
  window narrower than the device, keeping its proportions and hit targets.
- 1836bf4: Host the deck in the simulator on the emulated Stream Deck app, through the
  plugin's own surface, so the page shows what the device does. Pages change as
  on the device: by dragging across the strip past a slice's width, by the new
  `‹` `›` buttons or the ← → keys, all of which swipe and wrap, or by a key that
  shows a page, which now goes through the device's page request. The page
  buttons are gone, since the device cannot jump to a page; the page marked is
  the one the device shows. A banner shows anything the real app would get
  wrong silently, such as images sent faster than it draws them.

### Patch Changes

- 9e7ffbf: Show the deck on the first `liquideck-simulator` run in a new project. The page
  and the deck could load two copies of core, and the page then refused the deck
  as not made by `defineDeck` until the simulator was restarted.

  Report every `liquideck-plugin` failure. A deck that could not be built, a
  missing file and an unknown option printed nothing and exited 0, which for a
  push reads as "running". They now print the reason and exit 1, or 2 for a usage
  mistake. `--help` prints the usage. A missing deck file also stops
  `liquideck-simulator` with a message.

- a8ee753: Published JavaScript source maps embed their original source, so debuggers can
  show it directly from an installed package.
- 53e3dbc: Keep installed profiles reusable across same-count page renames and reorders and first/last dial or strip-layer changes. Profiles now place every physical dial and store physical page indices; the running deck maps those indices to current logical pages and clears unused slices. Page count, device, profile name and incompatible protocol still require reinstall. Name-based installed shells require reinstall under the new protocol identity.

  Replace `ProfilePage.name` with `index`, `SlotAppearance.page` with `pageIndex`, and expose physical indices through the emulated app's `pages` and `shownPage()`. The simulator maps indices to the current deck's labels.

  Validate changing cached appearances through mount, replay and acknowledgement publication. Pre-commit refusal restores the old deck; successful acknowledgement commits the replacement and immediately starts bounded, owned retirement. Later slot faults cannot roll back an accepted generation.

  Keep animated reloads progressing by acknowledging a finite initial SDK replay while later frames continue normally. Preserve pending physical page requests across replay and metadata retries.

  Pace blank physical slices and key frames through the same image budget, revoke prior bindings on invalid reappearance, and keep released SDK replay waits cancellable on worker failure or shell shutdown. Refusal restores the predecessor before answering; late SDK settlements cannot change a later generation. A fresh pointer-change outcome also answers its matching push notification.

  Apply one image budget at actual SDK transmission across initial replay, buffered release and direct worker output. Coalesce unsent pictures while retaining their acknowledgement waiters, and discard output whose generation or exact slot appearance has been superseded before transmission. SDK settlement remains independently owned so delayed acknowledgements cannot strand later output or shutdown.

  Complete predecessor pointer rollback and fresh candidate refusal even when restoration redraw rejects or reaches its bounded replay timeout. Preserve both failure diagnostics and reclaim the worker with the unconfirmed replay; pointer restoration does not claim that old pixels returned.

  Replay every predecessor detached for replacement, including when the rejected candidate exposed no SDK picture, so source or action progress cached while detached reaches the restored surface. A replay that schedules no draw awaits only currently pending SDK commands, without waiting for future source polling; a replay that schedules drawing still awaits its actual completed draw and finite SDK acknowledgements.

  Stamp pictures with their exact slot appearance on receipt, retaining that authority through staging and actual dispatch instead of rebinding old pictures to reused slot ids. Admit a captured finite replay batch to the shared paced queue before joining its lifecycle-owned SDK results, so acknowledgement latency does not serialize admission; later frames cannot extend the batch or bypass validation, cancellation or the actual image budget.

  Retain retirement ownership before clearing failed or missing-project worker references. A timed-out native-termination join remains owned for later shutdown joins of the same result; shutdown reports incomplete cleanup instead of silently succeeding while that result remains unsettled. Keep immediate cleanup and existing acknowledgement/join deadlines without another native termination invocation.

- ed8efa1: Preview decks copied from the deck-kit examples, with or without the Node-only `@ofocus/sdk` installed. The simulator always supplies a stand-in for that SDK. It uses the other stand-ins when Vite has no browser implementation, and sources or actions that need the Mac report their usual failures.

  One limit: a project that checks whether one of those native features exists and uses its own fallback may now find a stand-in that fails when called, or fail to load in the preview.

- fbc0c66: Decks load as static dependencies of the simulator page. The deck area shows a readable message if the module graph fails to load, link, or evaluate, or if the deck fails to mount.
- d1a2136: Protect the simulator's secret store from other local accounts and previously
  used browser origins. Previews with stored secrets open in an isolated Google
  Chrome window and keep access across reloads when session storage is available.
  The printed address works as a manual preview, and `--no-secrets` uses the
  default browser with an empty store.
- 7364d5a: Keep the simulator's current images and diagnostics bounded as a deck runs.
  The emulated app keeps the latest image of each visible slot separately from
  its optional command, request, alert and plugin operation histories. History
  is recorded by default for tests that inspect those sequences. Violation
  handlers receive a typed kind identifying what the app would get wrong.
- Updated dependencies [a348f75]
- Updated dependencies [1002d9d]
- Updated dependencies [55148c9]
- Updated dependencies [617277e]
- Updated dependencies [087798f]
- Updated dependencies [1bbe6d3]
- Updated dependencies [c3e0727]
- Updated dependencies [c324507]
- Updated dependencies [7599fad]
- Updated dependencies [bc0a04e]
- Updated dependencies [9d60d87]
- Updated dependencies [ad9a8ba]
- Updated dependencies [cc0afce]
- Updated dependencies [860168b]
- Updated dependencies [a472b35]
- Updated dependencies [8b8cfa7]
- Updated dependencies [5c7480d]
- Updated dependencies [733e786]
- Updated dependencies [5336583]
- Updated dependencies [05e52c5]
- Updated dependencies [b1cf7bb]
- Updated dependencies [86f5821]
- Updated dependencies [4112467]
- Updated dependencies [3055b91]
- Updated dependencies [e25b2d3]
- Updated dependencies [b34931d]
- Updated dependencies [aab02f5]
- Updated dependencies [90b1779]
- Updated dependencies [438254d]
- Updated dependencies [6240f43]
- Updated dependencies [174a6b9]
- Updated dependencies [a764350]
- Updated dependencies [e4f5a41]
- Updated dependencies [4abe26d]
- Updated dependencies [d02d062]
- Updated dependencies [f7662b2]
- Updated dependencies [d3dfbfb]
- Updated dependencies [962d18e]
- Updated dependencies [f1309cd]
- Updated dependencies [6bb5a64]
- Updated dependencies [fbfad4d]
- Updated dependencies [55fbb4b]
- Updated dependencies [bd2c422]
- Updated dependencies [41e0b2a]
- Updated dependencies [a8ee753]
- Updated dependencies [53e3dbc]
- Updated dependencies [017f4cf]
- Updated dependencies [b7e1e9c]
- Updated dependencies [f13ea27]
- Updated dependencies [f8a263f]
- Updated dependencies [8b071e2]
- Updated dependencies [00265ac]
- Updated dependencies [c97518c]
- Updated dependencies [70dde55]
- Updated dependencies [675b1c7]
- Updated dependencies [025c8a5]
- Updated dependencies [dc1a62a]
- Updated dependencies [e8600a0]
- Updated dependencies [52fb037]
- Updated dependencies [7676302]
- Updated dependencies [da931c0]
- Updated dependencies [e0b6cd7]
- Updated dependencies [e6c943e]
- Updated dependencies [c71bdce]
- Updated dependencies [53bbe3e]
- Updated dependencies [7364d5a]
- Updated dependencies [8403360]
- Updated dependencies [d80d737]
- Updated dependencies [3da0939]
- Updated dependencies [6730791]
- Updated dependencies [0be2440]
- Updated dependencies [f32422f]
- Updated dependencies [7f83ca0]
- Updated dependencies [a7f75fe]
- Updated dependencies [fc4f121]
  - @liquideck/core@0.1.0
  - @liquideck/stream-deck-app@0.1.0
  - @liquideck/secrets@0.0.1
