# sample-deck

A sample LiquiDeck user project: the folder a user's agent would own. It
holds a page of keys, a dial and a container, written against
`@liquideck/core` with their pictures in JSX, and proven on the test
deck from `@liquideck/testing`.

`tsconfig.json` sets `"jsx": "react-jsx"` and `"jsxImportSource":
"@liquideck/core"`, so a file that draws ends in `.tsx`.

## The shape of the project

A deck reads three things: data from sources, UI state, and the clock.
`src/` has one place for each part of a deck:

- `src/sources/`: sources and the actions that change what they read, the
  only code that reaches outside the project. A source knows nothing about
  keys or pictures.
- `src/state/`: UI state the whole deck owns, read by more than one
  control. State one control owns is made in that control's factory
  instead.
- `src/keys/`: keys, dials and containers, each reading what it needs and
  drawing it.
- `src/deck.ts`: the page and what is placed where. It is the only module
  that places controls.

`test/` may import anything.

## What is here

The sources and actions:

- `src/sources/task-counts.ts`: the task counts, `overdue` and `dueToday`,
  fetched every 30 s. The fetch is a stand-in that answers with fixed
  counts.
- `src/sources/omnifocus.ts`: how many OmniFocus tasks are past due, due
  today and due soon, and `openOmniFocus`, which opens OmniFocus on one of
  those states. Both are stand-ins: the fetch answers 3, 0 and 7, and the
  open logs the state it was asked for with `console.log`, which reaches
  the plugin's log on the device.
- `src/sources/tasks.ts`: the open tasks, each an id and a title, and
  `completeTask`, which expects the task gone from the list, so every key
  that reads the list drops it at once and brings it back if the completion
  fails. Both are stand-ins over a list kept in the file.
- `src/sources/audio.ts` and `src/sources/display.ts`: the volume (from 50)
  and the display's brightness (from 80), and `setVolume` and
  `setBrightness`, which expect the level they set. The levels are the
  world's, so they are data, not UI state. Both are stand-ins over a level
  kept in the file, and log what they set.

The deck's UI state:

- `src/state/cascade.ts`: whether the task cascade is open. It is the
  deck's because the cascade's home key opens and closes it and the
  cascade's own keys close it.

The controls:

- `src/keys/counter.tsx`: the counter. `counter()` makes a key with a count
  of its own, and a tap adds one.
- `src/keys/toggle.tsx`: the toggle. `toggle()` makes a key with a switch of
  its own, off at first, and a tap flips it.
- `src/keys/attention.tsx`: a red bell that breathes until a tap
  acknowledges it, then a grey bell at rest; the next tap makes it breathe
  again. `attention()` makes a key with a bell of its own.
- `src/keys/overdue-count.tsx`: the overdue count, read from the task
  counts: `…` before the first count, then the count, and `3 (stale)` while
  the source has stopped answering.
- `src/keys/rings.tsx`: the three OmniFocus rings, in the style of
  OmniFocus's Apple Watch complications: a ring in red, orange or yellow
  with the count inside and a label beneath. The look by state is a table
  and the key is written once. Zero sits dim and still; a count lights the
  ring; past due with a count breathes. When OmniFocus stops answering, the
  last count stays and the label reads `past due (stale)`. A hold opens
  OmniFocus on the ring's state; a tap does nothing.
- `src/keys/cascade.tsx`: the task cascade. Its home key reads `4 tasks`
  (`4 tasks (stale)` when the list stops answering), and a tap on it lays
  one key per task over the five keys to its right, covering what is
  placed there. A tap on a task shows that task alone with `done` beside
  it, and another tap goes back to the list. `done` completes the task and
  closes the row. Which task is chosen is the container's own state, so it
  is dropped when the row closes.
- `src/keys/av-dial.tsx`: the AV dial. A turn sets the volume one step a
  tick from the level it reads, which already holds the last turn's
  expected change, so quick turns add up. A press switches the turn to the
  display's brightness, and back. Its strip slice names what a turn sets
  and shows the level as words and a bar. `avDial()` makes a dial with a
  mode of its own, starting on volume.

The placement, `src/deck.ts`: on row 0 the counter, the toggle, the
attention key and the overdue key; on row 1 the cascade's home key at
column 3, with its row over columns 4 to 8 and a counter and a toggle of
their own beneath it; on row 2 the three OmniFocus rings. The AV dial is
dial 1.

The tests, one file per control, start the whole deck on the test deck at
a fixed time, serve each source the data the test names, press the
controls, and assert on what they show and the actions they fire. Every
expected picture is written from the design. The test deck runs no action
and fetches nothing, so no test touches anything real.

Run the tests from the workspace root with `pnpm run check`, which builds
the framework packages first, or with `pnpm test` here after a build.
`pnpm run check` here type-checks the project and checks that every module
is in its place and no import crosses a rule between places (`pnpm run
check:places`, which runs `liquideck-testing places`).

After installing the packed plugin once, run `pnpm run push:deck` to put a
changed deck on it without reinstalling; a profile change prints the
installable to open instead.
