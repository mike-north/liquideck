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
applies at the press. If the run fails or is superseded before it writes
that source itself, the deck takes back the fields that still hold what
the press wrote. A run can also `read` and `write` it. The TSDoc on
`defineKeptSource` and `KeptSource` in `@liquideck/core` has the full contract.

## When an action fails

The deck compares each top-level field before and
after the press. A field whose value changed is restored to its value
before the press only while its current value deeply equals what the
press wrote. Fields the press left unchanged are left alone, and fields
that now hold another value stay as they are. A later write of the same
value still allows the field to be restored: this comparison follows
values, rather than recording who last wrote each field.

For example, `end` changes `{ ended: false, extra: 0 }` to
`{ ended: true, extra: 0 }`. While its run is open, a successful `annotate`
action changes only `extra` to `7`. If `end` then fails, the kept data is
`{ ended: false, extra: 7 }`, including after a restart.

This has limits: a failed earlier run can undo an equal write that worked.
When ungrouped runs set the same field to different values and fail in press
order, a failed run’s value can remain.
Press `end` twice, let the second run work, then fail the first: `ended`
returns to `false` even though the world is ended. The deck cannot infer
which fields a change meant to set; even `annotate` carries forward
`ended: true`. Kept data is never fetched again to correct it. Put actions
that can set the same top-level field in one exclusive group when the later
press should replace the earlier run. Repeated `end` and different actions
such as `end` and `finish` can share that group. Every later group press
aborts the earlier run and takes its press back before writing its own
change, so a late failure cannot undo the successful replacement. Keep
`annotate` outside it: putting unrelated actions in the group would make
an annotation abort `end` and take its change back too.

A nested object is one top-level value: it is compared and restored as a
whole. The deck never merges individual fields inside it. Dates compare
by their time, arrays by their elements, and plain objects by their keys
and values. If all actions that can set a fact's fields share one
exclusive group, those fields can stay flat: the next press takes the
previous change back before replacing it. If actions outside that group
must stay independent while setting parts of the fact, nest those parts
so they restore as one value. Any later change inside that nested value
prevents restoring all of it, so parts of a failed change can remain.

Kept data is plain data matching its shape: plain objects with enumerable
string data fields, dense ordinary lists of plain objects, strings, finite
numbers, booleans and valid ordinary Dates without
attached fields; optional fields may be absent or undefined. Records may
be ordinary or have a null prototype, and frozen data fields are allowed.

Lists must contain every item and use the built-in Array prototype; Dates
use the built-in Date prototype. Class instances, Array and Date subclasses,
getters, setters, symbol keys and non-enumerable fields are refused before
conversion. Lists and Dates cannot carry attached fields, and the data
cannot contain cycles. Numeric zero is held as positive zero from the
moment the value is admitted, matching what JSON writes and a restart reads.
These checks apply to `initial`, patches, run writes and
test-deck starting data, including nested records and list items.

A take-back preserves the current record's null prototype. Loaded data is
rebuilt as ordinary records only after it has passed the plain-data check.
Use actual data values; Proxy wrappers are unsupported. Checking and storage
both invoke their traps, which can return different values on later reads.

A run's own write to a source ends its take-back of that source. Stopping
the deck takes nothing back.

## Where it lives

The plugin keeps each kept source in one file:

```
~/.local/state/liquideck-kept/<profile name>/<file name>.json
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
  lists (the project's `package.json` name by default). A lowercase name
  already safe as a folder stays unchanged: `my-deck` uses `my-deck`.
  These names use ASCII letters, digits, `.`, `_`, `(`, `)`, space and `-`,
  without leading or trailing spaces; empty names, `.` and `..` are escaped.
  Other names use reversible escaping with a leading `~`. Within that form,
  lowercase ASCII letters, digits and hyphens stay; every other UTF-16 code
  unit becomes `_` followed by four lowercase hexadecimal digits. `Deck`
  uses `~_0044eck`, and `@me/deck` uses `~_0040me_002fdeck`. Capitals must
  be escaped because the default macOS file system ignores case: `deck` and
  `Deck` need folders that differ by more than case. The `~` marker cannot
  appear in an unchanged name, so escaped and unchanged names cannot collide.
  Names whose folder exceeds 255 bytes make kept data unavailable rather
  than being shortened.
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

## Moving saved values when upgrading

Earlier plugins kept these files under `~/.local/state/liquideck`. The
plugin now reads and writes them under the sibling `liquideck-kept`
directory. An earlier plugin's file replacements still land under
`liquideck`.

If the former folder for your profile has saved values and the new folder
has none, the deck shows kept values as unavailable and refuses protected
starts. The plugin log names the two folders and gives the steps below.
Fresh profiles with no former saved values can start immediately.

1. Quit Stream Deck to stop the old plugin.
2. Check on the real devices that nothing is waiting to be undone.
3. Make sure the destination profile folder is absent, then move the
   whole former profile folder in one rename on the same filesystem.
4. Restart Stream Deck.

For `my-deck`, run these commands after steps 1 and 2.

```sh
mkdir -p -- "$HOME/.local/state/liquideck-kept"
test ! -e "$HOME/.local/state/liquideck-kept/my-deck" && mv -n -- "$HOME/.local/state/liquideck/my-deck" "$HOME/.local/state/liquideck-kept/my-deck"
```

The second command moves nothing if the destination already exists. Without
that test, `mv` would put the former folder inside it.

For an escaped name such as `@team/a-b`, the former folder normally uses
the same escape as the destination, `~_0040team_002fa-b`. Some older
plugins used the spelling `-team-a-b`, which several profiles can share.
Check which profile owns that folder before moving it. If it belongs to
another profile, you can create this profile's destination folder empty
to start from `initial`.

```sh
mkdir -p -- "$HOME/.local/state/liquideck-kept/~_0040team_002fa-b"
```

Use the spellings shown in the log. A former `deck` folder belongs to
`deck` even on a disk where a lookup for `Deck` would find it. If a relevant
directory cannot be inspected, kept values stay unavailable until access
is restored. Use ordinary directories for both state roots and the profile
folders.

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
jq -r .endsAt ~/.local/state/liquideck-kept/my-deck/focus.json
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
Within that plugin process, the old build releases kept data as it winds
down. After release begins, new writes from that build are refused and logged as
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
runs no more deck code. If release is unconfirmed, the incoming build can
load ordinary kept data while an earlier save can still finish. It does not
clean up temporary files, and keeps protected files closed until release is
confirmed. If a push is refused, the old build keeps using the files.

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
kept, as after a restart. The raw starting value is checked before storage
conversion; a class or other unfit value starts the source at its `initial`
and logs why, rather than being flattened to fit. `serve` stands in for a write mid-run, through
the deck's own `write`. `fail` makes saving fail from then on, seen at the
next save, until the next `serve`; before the deck first reads the kept
source, it makes it unreadable. `read` sees what is kept.

A push keeps the predecessor's file access through accepted work and its bounded
covering-save drain. The successor's kept controls load after release, while
ordinary input continues. A save failure or deadline can leave older data on
disk, with a diagnostic. If old-worker release is unconfirmed, a late old save
can still overwrite successor data; later confirmation does not automatically
resave held memory. A subsequent successful ordinary save is needed to keep
that value again.
