# counter-only

A LiquiDeck user project: the folder a user's agent owns. It holds two keys
and one source, written against `@liquideck/core` with the pictures in
JSX, and proven on the test deck from `@liquideck/testing`.

`tsconfig.json` sets `"jsx": "react-jsx"` and `"jsxImportSource":
"@liquideck/core"`, so a file that draws ends in `.tsx`.

`src/` has one place for each part of a deck:

- `src/sources/`: sources, feeds and the actions that change what
  they read. `src/sources/task-counts.ts` is the task counts: its name, the
  shape of its data (`overdue` and `dueToday` counts), its cadence and a
  fetch, which for now answers with fixed counts.
- `src/state/`: UI state the whole deck owns, read by more than one control
  (none yet: the counter owns its count).
- `src/keys/`: keys, dials, the strip layer and containers.
  `src/keys/counter.tsx` is the counter: `counter()` makes a key with a
  count of its own, and a tap adds one. `src/keys/overdue-count.tsx` is the
  overdue key: it reads the task counts with `view.data` and shows the
  overdue one, `…` before the first, and `3 (stale)` while the deck marks
  that count stale because the source has stopped answering.
- `src/roles.ts` and `src/style.ts`: the roles controls name, and the
  deck's style by role (none yet).
- `src/deck.ts`: the pages and what is placed where. Its default export is
  the deck; the counter is on the top-left key of its one page and the
  overdue key beside it. It is the only module that places controls.

`test/counter.test.tsx` starts the deck on the test deck, taps the counter
and asserts on what it shows. `test/overdue-count.test.tsx` serves the task
counts, fails them and serves them again, and asserts on what the overdue
key shows each time.

`pnpm run check` type-checks the project, checks that every module is in
its place and no import crosses a rule between places (`pnpm run
check:places`, which runs `liquideck-testing places`), and runs its tests.

`pnpm run dev` opens the deck in the simulator, in the browser, with its
sources live and reading their secrets from `~/.config/liquideck/secrets/`.
`pnpm run build:deck` packs the deck, with its pages as a profile, into one
`.streamDeckPlugin` file in `dist/`, and prints the `open` command that
installs it. It installs nothing itself.
