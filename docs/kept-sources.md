# Kept sources: where the deck keeps its own data

Some data only the deck knows: when a focus timer ends, when the lights
go off. A kept source holds it. The deck's actions write it, and the deck
keeps it across a restart. It is a source like any other, so a key reads
it with `view.data(...)` and sees `value`, `stale` and `expected`.

```ts
import { defineKeptSource } from "@liquideck/core";

export const focus = defineKeptSource({
  name: "focus",
  shape: { "endsAt?": "date", "pausedLeftMs?": "integer" },
  initial: { endsAt: undefined, pausedLeftMs: undefined },
});
```

An action writes it through its expected change, `focus.patch(...)`, which
applies at the press and is taken back if the run fails. A run can also
`read` and `write` it. The TSDoc on `defineKeptSource` and `KeptSource`
in `@liquideck/core` has the full contract.

## Where it lives

The plugin keeps each kept source in one file:

```
~/.local/state/liquideck/<profile name>/<file name>.json
```

- `~` is the home folder the plugin's environment names in `HOME`. The
  path is fixed: it does not follow `$XDG_STATE_HOME`, because the plugin
  runs with the Stream Deck app's environment, not the user's shell. When
  `HOME` is not set, is empty or is a relative path, there is no folder:
  the deck's kept sources read as unavailable (no value, stale), and the
  deck logs, for example,
  `count: could not be read: The user's home folder cannot be found: HOME is empty. Set HOME to the absolute path of the home folder the deck should use, in the environment the deck runs in.`
  Nothing is written anywhere. The secret store and the `PATH` a deck's code runs with follow the same rule.
- `<profile name>` is the deck's profile name, the one the Stream Deck app
  lists (the project's `package.json` name by default). It is reduced to a
  file name as the packer reduces it: each run of characters other than
  letters, digits, `.`, `_`, `(`, `)`, space and `-` becomes `-`, so
  `@me/deck` keeps its data in `-me-deck`.
- `<kept source name>` is the kept source's `name`: 1 to 64 letters and
  digits, starting with a letter, with each capital letter written as `_`
  and the letter in lower case, so `focus` keeps its data in `focus.json`,
  `Focus` in `_focus.json` and `lightsTimer` in `lights_timer.json`. Names
  are case-sensitive, and a Mac's disk ignores case by default, so this
  keeps two kept sources whose names differ only by case in two files.

The folder is outside the project and its `dist/`, so a clean build, a
push and a reinstall all leave it alone.

**The folder is keyed by the profile name.** A renamed profile is a new
folder: every kept source starts from its `initial` there, and the old
folder is left on disk. Moving the project folder changes nothing.

## What the file holds

The file holds the data, and only the data, as the shape describes it:

```json
{ "endsAt": "2026-11-02T11:05:00.000Z" }
```

The file is written compactly, as `JSON.stringify` writes it:
`{"endsAt":"2026-11-02T11:05:00.000Z"}`. A date is an ISO 8601 string in
UTC, and an optional field that is `undefined` is left out. Each save
replaces the whole file through a rename in the same folder, so a reader
never sees a partial file. No file exists until the deck first writes.

## Reading it from other tools

Other tools may read the file. A shell prompt can show the focus timer:

```sh
jq -r .endsAt ~/.local/state/liquideck/my-deck/focus.json
```

Other tools must not write it. The deck reads the file when the kept source
is first read after the plugin starts or a push is accepted, and again only
while it could not be read. It never watches the file. Once the data has
loaded, an outside write is ignored until the next restart or push, and the
deck's next save overwrites it.

## What survives what

| Event                                             | Kept data                                                     |
| ------------------------------------------------- | ------------------------------------------------------------- |
| Replug                                            | Held in memory; the file is not read again                    |
| Plugin restart (app quit, crash, login, reboot)   | Loaded from the file as the plugin starts                     |
| Push                                              | Handed from the old build to the new one (below)              |
| Reinstall (`pack`, then open `.streamDeckPlugin`) | Loaded from the file                                          |
| `dist/` deleted or rebuilt clean                  | Kept                                                          |
| Profile renamed                                   | Starts from `initial` in a new folder; the old one is left    |
| Plugin uninstalled                                | Left on disk                                                  |
| Simulator page                                    | In memory for the page's life; a reload starts from `initial` |
| Test deck                                         | In memory for the test                                        |

A feed's `keep` is different: it holds the feed's latest events in memory,
so they survive a replug but not a push, a restart or a reinstall.

Runs do not survive a restart, but kept data does. A focus timer started
before a restart still counts down and shows its end. The run that started
it is gone, so whatever that run would have done at the end does not happen.

## A push

During a push, the old build keeps running until the new one is accepted.
Kept data has one holder at a time: the accepted build. Once the new build is
accepted, the old build's writes are refused and logged as
`<name>: could not be kept: another build of the deck holds its kept data now`.
The new build loads the files only after the old build's saves already under
way have finished, so it shows the last value the old build kept. So a push
shows loading briefly: until the files load, which takes moments, keys
reading a kept source show their loading state. A press made meanwhile that
changes a kept source waits, its reading `expected`, and applies once the
data has loaded, never to `initial`. The old build's one-second grace after
the push waits for it to let go, so a save it had under way finishes before
it is stopped. The grace is still the limit: an old build that cannot
answer, or whose save takes longer than the grace, is stopped when it ends,
and the plugin logs
`The replaced deck did not confirm it let go of its kept data: <why>`. One
that is blocked in a call that stopping cannot cut short gives up the data
two seconds after the push is accepted, though it has not yet exited; it
runs no more deck code. A save cut short that way is lost: the new build loads the value kept before
it, and removes the save's leftover temporary file before it loads. A
refused push changes nothing: the old build keeps the data, and its writes
still save.

## When the shape changes

The shape check is strict, so data kept by an older version fits a new shape
only if the change added an optional field. Data that does not fit, or a file
that is not JSON, is not used. The kept source starts from its `initial`,
and the deck logs why:

```
focus: what was kept does not fit its shape ($.endsAt: expected a date, got "soon"); starting from its initial value
```

At the first write, the old text is moved to `<file name>.set-aside.json`
(the kept file's name, as above, with `.set-aside` before `.json`),
replacing an earlier one, so a hand edit or the last value is not lost.
Nothing on disk changes until that write, so a push that is refused, or a
version that is never used, leaves the file as it was. There are no
migrations: to carry a value over, add an optional field, write it, and
drop the old field in a later push.

## When the file cannot be used

- **The file cannot be read** (permissions, I/O): the kept source has no
  value and is stale, never its `initial`, since showing a value the deck
  does not know would be wrong. The deck logs
  `<name>: could not be read: <why>` once per reason. A press whose expected
  change needs it is not performed and is logged. The deck tries again at
  each replug and before each write, so a passing problem heals itself.
- **A save fails** (disk full, permissions): the deck holds the new value
  and shows it, stale, because a restart would lose it. The action is not
  failed. The deck logs `<name>: could not be kept: <why>` once per reason
  and saves again at the next write and at each replug, logging
  `<name>: recovered` when a save succeeds.

## In the simulator and in tests

The simulator's page keeps kept data in memory for the page's life and never
touches the plugin's files, so a preview and the plugin cannot overwrite each
other. Each reload starts from `initial`.

The test deck from `@liquideck/testing` also holds kept data in memory, one
test deck at a time. `serving(source, data)` starts it as if `data` were
kept, as after a restart. `serve` stands in for a write mid-run, through
the deck's own `write`. `fail` makes saving fail from then on, seen at the
next save, until the next `serve`; before the deck first reads the kept
source, it makes it unreadable. `read` sees what is kept.
