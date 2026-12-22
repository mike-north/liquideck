# counter-only

A LiquiDeck user project: the folder a user's agent owns. It holds one key,
the counter, written against `@liquideck/core` with its pictures in
JSX, and proven on the test deck from `@liquideck/testing`.

`tsconfig.json` sets `"jsx": "react-jsx"` and `"jsxImportSource":
"@liquideck/core"`, so a file that draws ends in `.tsx`.

`src/` has one place for each part of a deck:

- `src/sources/`: sources, feeds and the actions that change what
  they read (none yet: the counter reads nothing from the world).
- `src/state/`: UI state the whole deck owns, read by more than one control
  (none yet: the counter owns its count).
- `src/keys/`: keys, dials, the strip layer and containers.
  `src/keys/counter.tsx` is the counter: `counter()` makes a key with a
  count of its own, and a tap adds one.
- `src/roles.ts` and `src/style.ts`: the roles controls name, and the
  deck's style by role (none yet).
- `src/deck.ts`: the pages and what is placed where. Its default export is
  the deck; the counter is on the top-left key of its one page. It is the
  only module that places controls.

`test/world.ts` is the world every test starts in: a fixture made with
Vitest's `test.extend` that starts the deck headless and hands each test
`{ live }`. `test/counter.test.tsx` takes `live`, taps the counter and
asserts on what it shows.

`pnpm run check` type-checks the project, checks that every module is in
its place and no import crosses a rule between places (`pnpm run
check:places`, which runs `liquideck-testing places`), and runs its tests.

`pnpm run dev` opens the deck in the simulator, in the browser, with its
sources live and reading their secrets from `~/.config/liquideck/secrets/`.
`pnpm run build:deck` packs the deck, with its pages as a profile, into one
`.streamDeckPlugin` file in `dist/`, and prints the `open` command that
installs it. It installs nothing itself.

Before the first install, the agent hands that command to the user, who
opens it and confirms the install. Once this project's deck is installed,
the agent finishes each change after green checks and tests with
`pnpm run push:deck`. Exit 0 confirms the change is running; exit 1 keeps the
old deck running and prints the reason. If it says to uninstall LiquiDeck and
pack again, the user reinstalls with the `open` command `pnpm run build:deck`
prints; otherwise the deck has an error to fix. Exit 2 means no shell answered; exit 3 means another push holds
the folder or a claim was left behind. None of 1–3 confirms the change is
running. The designer hands back the exit 3 message at once. The orchestrating
agent follows [tell-the-user](https://github.com/mike-north/liquideck/blob/main/deck-kit/skills/tell-the-user/SKILL.md)
for the next step. Never remove `.push-claim` yourself.
The agent never installs, retries in a loop or starts the app itself.
