# A small deck, as an example

The `src/` and `test/` of a user project on `@liquideck/core`, which the
skills quote. Every file type-checks against the API. It is an example to
read, not a project to copy: a user's deck is built from the user's design.

Its pictures are JSX. A project like it sets `"jsx": "react-jsx"` and `"jsxImportSource": "@liquideck/core"` in `tsconfig.json`, and a file that draws ends in `.tsx`.

What it shows, and which skill explains it:

| File                                       | What it shows                                                                             | Skill                      |
| ------------------------------------------ | ----------------------------------------------------------------------------------------- | -------------------------- |
| `src/sources/omnifocus.ts`                 | a polled source, its logic, and actions that say what they expect                         | `the-model`, `build-a-key` |
| `src/sources/focus.ts`                     | a timer kept as data: a kept source, its end as due work, an exclusive group, a chain     | `the-model`                |
| `src/sources/notifications.ts`             | a feed                                                                                    | `the-model`                |
| `src/state/night.ts`                       | deck UI state that expires                                                                | `the-model`                |
| `src/state/cascade.ts`                     | deck UI state with a derived revert after idle                                            | `the-model`                |
| `src/state/focus-length.ts`                | the one part of the timer that is UI state                                                | `the-model`                |
| `src/keys/rings.tsx`                       | a key factory with a look table, reading data that is stale or carries an expected change | `the-model`, `draw-a-key`  |
| `src/keys/cascade.tsx`                     | a container keyed by its item, owning its state                                           | `the-model`                |
| `src/keys/ops.tsx`, `src/keys/grid.ts`     | coupling decided by where state is made                                                   | `the-model`                |
| `src/keys/focus.tsx`, `src/keys/meter.tsx` | a key and a dial reading the same data; a component of SVG                                | `draw-a-key`               |
| `test/focus.test.ts`                       | a picture of the deck's own, asserted through its projection; kept data and its due end     | `build-a-key`, `the-model` |
| `src/keys/toast.tsx`                       | a strip layer with declared motion                                                        | `draw-a-key`               |
| `src/keys/night.tsx`, `src/keys/pages.tsx` | a key sending a message; a key placed on two pages                                        | `build-a-key`              |
| `src/keys/mic.tsx`, `src/sources/mic.ts`   | a key whose `down` changes its own data, deciding on release from what it showed at down  | `build-a-key`              |
| `src/roles.ts`, `src/style.ts`             | the deck style, a table by look and role                                                  | `draw-a-key`               |
| `src/deck.ts`                              | pages, placements, a dial, the strip and the style                                        | `build-a-key`              |
| `test/omnifocus.test.ts`                   | a source's fetch logic, on a stand-in for the client's call                               | `build-a-key`              |
| `test/sources.test.ts`                     | a source read, and an action performed, through the test deck with no key                 | `build-a-key`              |
| `test/style.test.tsx`                      | warming a key's white text while its shapes keep their white                              | `draw-a-key`               |
| `test/data.ts`                             | test data typed by the source it is served to                                             | `the-model`                |
| `test/`                                    | the rest: the test deck, with data served, presses, the clock, failed runs, the style     | `build-a-key`              |

The sources import `@ofocus/sdk` and Node's own modules, as a real deck's would.
