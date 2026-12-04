# Kept sources: world data the deck keeps itself

**Design rationale and implementation notes, begun 2026-11-10.**
[The source-plumbing research](source-plumbing.md#r-deck-owned-records-44-source-lines-80-with-what-they-bring)
identified world data that only the deck can keep. A kept source gives that
data a name, a shape and an initial value, reads it through `view.data`,
and saves action changes across a restart.

Sections 1–2 explain the implemented concept and its naming rationale.
Sections 3–7 cover storage, writes, failure, shape checks and the test deck;
they retain original sketches where paragraphs marked **As built** explain
the implementation's different behaviour. The field take-back in §4 is
built; the alternative change record weighed there is not. Section 8 is a
proposed rewrite of the example deck's records, not a delivered deck.
Section 9 retains the original API sketch, with the current `patch` comment
identified separately; installed declarations describe the current API.
Section 10 retains product choices and the original owed-work question.
The scheduling API is implemented and documented in [due work](due-work.md).
Implemented behaviour is evidence for review, not approval of every design
alternative or remaining proposal in this document.

The short answer:

- **Name: a kept source** (`defineKeptSource`, `KeptSource<Data>`). "Record"
  collides with TypeScript's `Record` and with the test deck's recording
  world. "Store" contradicts the model's "there is no global store".
  [The names weighed](#1-the-name) are listed below.
- **It is a kind of source, not a fourth concept.** A key reads it exactly as
  it reads a fetched source, so the curator can swap one for the other without
  touching a key. It differs only in where its truth comes from: the deck's
  own writes, not a fetch.
- **It lives in `~/.local/state/liquideck/<profile>/<name>.json`**, one JSON
  file per kept source, outside the plugin, the project and `dist/`. The
  location and format are documented for other tools, which only read. It
  survives a replug, a plugin restart, a push and a reinstall. Runs do not.
- **The expected change is the write.** An action's `expect` on a kept source
  is written when the deck performs the action, at the press. It is taken
  back if the run fails or is superseded before writing the kept source
  itself. A run writes mid-run, with values only it knows, through its
  context's `write`, and reads through `read`.
- **All six of 032's records fit**, with an equal-write limitation for Do Not Disturb (§8). What stays in deck
  code is checking the world: is the `caffeinate` pid alive, has the sun loop
  ticked lately, did Do Not Disturb really turn on.

## Evidence

| Evidence | Location |
| --- | --- |
| The model and its vocabulary | `BRIEF.md`, "The model"; `docs/legibility-phase.md`, "Data: sources and actions"; `docs/research/paradigm-simplification.md` §4–5 |
| Why a kept source is wanted, and what it would remove | `docs/research/source-plumbing.md`, cause R and proposed concept 1 |
| The current surface | `packages/core/etc/core.api.md` (`Source`, `Feed`, `Reading`, `ActionOptions.expect`, `RunContext`, `FetchContext`, `World`), `packages/testing/etc/testing.api.md` (`TestDeck`, `serving`) |
| How expected changes behave today | `packages/core/src/runtime.ts` (module comment; `supersede`, `failRunWith`, `dropOverlays`) |
| Where the plugin keeps things today | `packages/plugin/src/live/live-folder.ts`, `build-deck.ts`, `shell.ts`, `pack/pack-deck.ts`; `packages/secrets/src/user-secrets.ts` |
| The example deck's six records | Run 032 source and test archive is not published in this revision; the §8 sketches and runtime tests can be inspected here |

## 1. The name

The thing is world data that no app holds, so the deck holds it. A key reads
it like any data. What sets it apart is that the deck keeps it rather than
fetching it. The BRIEF already draws that line in the opposite direction: data
"comes back after a replug, fetched again rather than held". So the name should
say *source* (what a key reads) and *kept* (how it differs).

**Public name: kept source.** `defineKeptSource({ name, shape, initial })` makes
a `KeptSource<Data>`, which is a `Source<Data>`. In prose: "the focus timer is
a kept source", "what is kept for `focus`".

| Name weighed | Why it lost |
| --- | --- |
| record (`defineRecord`, `Record<Data>`) | It shadows TypeScript's global `Record`, which every deck uses (`Readonly<Record<Secret, string>>` is in core's own surface), so `import { Record }` would break code. It also collides with the test deck's *recording* world and the prose "records each run". |
| store | The model says "there is no global store", and "store" was kept out of the model because it suggests one place for all business data. Here each concern gets its own shape. It also collides with `SecretStore` and with the verb on keys ("store goveeApiKey"). Its Redux meaning also invites putting UI state in it. |
| state, persistent state | It is data, not UI state. Calling it state blurs the line the model is built on: UI state never owes the world anything, and this data is exactly what the deck owes the world. |
| memory, remembered | The BRIEF uses "remember" for UI state ("anything else the deck must remember"). "In memory" is how the test deck holds it, which is the opposite of durable. |
| note | Apple Notes (032 has a `newNote` action), deck projects' `notes/` folder, and "note that" in prose. |
| ledger, journal, log | All suggest a history of entries. A kept source holds one current value. |
| register | Collides with "registration" (cause D of the plumbing audit), and its everyday meaning is obscure. |
| owned source | "Owner" is UI state's word. An owner's state ends when the owner leaves the deck, and this data has to outlive the deck. |
| saved, persisted, local source | These name how or where it is kept, not what it is. |
| held source | "Hold" is a press (`hold`, `HOLD_MS`). |

The chosen name's cost: a feed's `keep` ("how many of the latest events the
deck keeps") also uses *keep*, and those events are lost at a restart. The two
TSDoc comments must say which one survives.

## 2. What it is: a kind of source

A deck reader needs three answers: what does a key read, who writes it, and
does it last? For a kept source:

- **A key reads it with `view.data(focus)` and gets a `Reading`**: `value`,
  `stale`, `expected`, plus `missingSecret`, which is always `undefined` here.
  That is the same as any source, so nothing changes for the designer, the
  style, a container's `shows` or the reader of a key file. This decides the
  question. Whether data is fetched or kept is the curator's choice, and it can
  change without touching a key. If Govee gains a cloud timer, the lights-off
  timer becomes a polled source. If night mode moves into a macOS Focus, as
  paradigm-simplification §5 describes, it becomes a polled source. Keys see
  no difference either way.
- **Only actions write it**, through the expected change or the run's
  `write`. A UI state message cannot write it, so UI state still owes the
  world nothing. A press cannot return a write directly either, so an
  exclusive group keeps working as a cancellation domain: pausing still
  aborts the start's wait.
- **It lasts**: past a replug, a restart and a push, which is the reason it
  exists.

It is not a fourth part of the model. The BRIEF's three things stay three:
data, UI state and the clock. A kept source is data whose world is the deck.
It is not a feed either: a feed's data is a list of stamped events, while a
kept source holds one value.

It needs its own definer and type, as feeds do. Its spec has no `fetch`,
`cadenceMs` or `secrets` and does have `initial`, and only a kept source may
be passed to `write`. Adding an `initial`-instead-of-`fetch` mode to
`defineSource` would be a mode inside one definer, and the shape-follows-
what-it-is rule already gave feeds their own definer for the same reason.

It lives in `src/sources/` beside the actions that write it, and the curator
writes it, like every other source.

## 3. Where it lives

**One JSON file per kept source:**

```
~/.local/state/liquideck/<profile name>/<kept source name>.json
```

- **`~/.local/state`** is the XDG *state* directory, defined as data that
  should persist between restarts but is not configuration. That matches.
  The path is fixed and does not follow `$XDG_STATE_HOME`. The plugin runs
  with the Stream Deck app's environment, not the user's shell, so honouring
  the variable would put the plugin and a shell prompt in different places.
  The secret store makes the same choice for `~/.config/liquideck/secrets`.
- **Not the project's `dist/live/`.** That is build output: a clean build
  removes it, and its builds are content-addressed and pruned. A clean build
  must not stop the user's focus timer.
- **Not the project folder.** It is the user's git repository or dotfiles,
  and a dotfiles manager would sync or commit a timer's end time.
- **Not `~/Library/Application Support`.** Agents working on decks are barred
  from that tree, and a shell prompt should not need a path with a space in it.
- **`<profile name>`** is the deck's profile name, the one the Stream Deck
  app lists (the project's `package.json` name by default). A lowercase name
  left unchanged by the former folder reduction keeps its folder. Other
  names start with `~`; within that form, lowercase ASCII letters, digits
  and hyphens stay, and every other UTF-16 code unit becomes `_` plus four
  lowercase hex digits. The marker cannot occur in an unchanged name, so
  the two sets of folder names are disjoint. The default macOS file system
  ignores case: at most one of `deck` and `Deck` can keep its spelling, so
  capital letters are escaped. This preserves distinct identities even when
  comparing folders without case. Over 255 bytes, the folder is refused
  rather than shortened. While the new folder is absent, an entry spelled
  exactly like an altered name's former reduction is left in place and
  reported with both paths for manual recovery. Creating the new folder
  empty starts from initial values without taking another profile's data;
  an existing new folder always takes precedence. Nothing moves automatically
  because collisions leave ownership of the former folder ambiguous.
  See [the guide](../kept-sources.md).
- **`<kept source name>`** is the kept source's `name`. So the name follows
  the secret-name rule: 1 to 64 letters and digits, starting with a letter. It
  is then a safe file name and one another tool can type. All six of 032's
  names already fit: `focus`, `sun`, `lightsTimer`, `awake`, `dnd`, `mic`. As
  built, each capital letter in it is written as `_` and the letter in lower
  case (`lights_timer.json`), so names that differ only by case keep two
  files on a disk that ignores case.

**The file holds the data, and only the data**, as the shape describes it:
`{"endsAt":"2026-11-02T11:05:00.000Z"}`. Dates are ISO 8601 strings in UTC,
and an optional field left `undefined` is omitted. Each save replaces the
whole file with a same-directory rename, as `writeJson` already does, so a
reader never sees a partial file.

**Documented for other tools, read-only.** The deck-kit curator teaching and
the plugin's README name the path and format, so a shell prompt can show the
focus timer with
`jq -r .endsAt ~/.local/state/liquideck/my-deck/focus.json`. Other tools only
read it. The deck reads the file when it mounts and never watches it, so an
outside write is ignored until the next restart, and the deck's next save
overwrites it. See [question 4](#10-open-questions).

**What survives what:**

| Event | Runs | Kept data |
| --- | --- | --- |
| Replug | Keep running in the same worker | Held in memory and not read again |
| Plugin restart (app quit, crash, login, reboot) | Gone | Loaded from the file at mount |
| Push | The predecessor's runs are aborted after the existing one-second grace | Handed over (below) |
| Reinstall (`pack`, then open the `.streamDeckPlugin`) | Gone | Loaded, because the file is outside the plugin and `dist/` |
| `dist/` deleted or rebuilt clean | No change | Kept |
| Profile renamed | Gone | Starts fresh in a new folder; the old one is left on disk |
| Plugin uninstalled | Gone | Left on disk |
| Simulator page | Run by the page | In memory for the page's life ([question 3](#10-open-questions)) |
| Test deck | Recorded, never run | In memory for the test |

**Push hand-over.** The candidate mounts and replays without file access.
Kept-dependent controls show loading; presses that change kept data wait,
`expected`, until it loads. The shell commits the candidate's visible surface
on its running acknowledgement and stops forwarding input to its predecessor.
The predecessor's retirement reply freezes reaction history immediately;
commitment, available reactions and ordinary successor input do not wait for
kept files.

The predecessor retains file access while its accepted presses, runs and
covering saves settle. One second from the shell's first retire request covers
history waiting, accepted queues, issued saves and saves still queued or
coalesced in core. A zero open-run count alone cannot finish this drain. It
finishes early when all accepted work and saves settle, including failures;
a failed save is reported normally and is not automatically retried.

The deadline diagnostic also covers unsettled accepted work and unanswered
ordered reports, even when the last report had no save pending. An accepted run
or queued press can still create its covering save before stop; an earlier
save-free sample cannot certify quiescence.

After draining, or at that same deadline, release stops core before refusing
new storage writes and waiting for issued operations. No new queued save or
body write starts during cleanup. A confirmed release supplies a separate
source-bound receipt naming the revision and digest actually saved; it can
identify an older file after a failed save. Reaction history is separate.
When replacing an outgoing deck, deliver its receipt or `"unknown"` before
the successor's first kept read. A mount without an outgoing deck skips
delivery. An untouched source forwards inherited evidence unchanged, even through an
unread or failed-read intermediate build. File ownership alone supplies no
revision evidence. The data files still contain only authored JSON.

The existing cleanup bounds remain separate: 250 ms for stop, two seconds from
an unanswered release request, and ten seconds for a native termination join.
A failed predecessor uses the native join bound before hand-over. A timed-out
join stays owned for later cleanup; it does not certify revocation or a saved
revision. An old save can overwrite successor data while release is
unconfirmed. When the shell detects this during release hand-over, it logs
the exposure and tracks the writer across pushes until release or termination.
The host must confirm revocation before sweeping a cut-short save's temporary
file, leaving the temporary files available to an unconfirmed writer.

Late confirmation does not rewrite successor memory to disk. It invalidates
save evidence that an old writer could have overwritten; a successful save
after confirmation can establish trustworthy source evidence again. There is
no automatic repair: an overwritten newer value stays lost on restart unless
ordinary work saves it again. This choice avoids silently overwriting another
accepted value with held memory. A narrower alternative would resave only a
source whose saved evidence was invalidated and whose held revision is newer
than its last observed file revision. In the isolated case where old E replaces
successor F, that restores F and preserves a future end stored in F across a
restart. The chosen rule leaves E on disk, so that end can be lost permanently
if nothing saves F again.

That guard still compares with the last observation, not necessarily the final
file. Consider a source with `endsAt` and an independent `note`: the successor
holds `{ endsAt: 40, note: 0 }`, while an already accepted predecessor body
eventually saves `{ endsAt: 20, note: 7 }`. Resaving the successor's whole source
recovers its end at 40 but discards the accepted annotation. The same replay
could restore an obligation that a late predecessor result had marked consumed.
Plain JSON files contain no revision or field ownership to decide that merge.
Restricting repair to invalidated sources reduces its reach but cannot resolve
which fields should win. The added save can fail too, and no replay can recover
held memory already lost with the process before confirmation.

The deciding difference is an announced loss versus a silent replacement.
The narrower resave needs a merge contract that plain JSON cannot supply;
without it, replay could silently replace another accepted value. In this E/F
hand-over, no-resave loses at most F, the one owed value at stake. Late
confirmation now names the affected source at warning level in the normal
deck log:

```text
focus: a previous build may have overwritten this source's saved data; held data was not resaved; check the saved value and redo the change if needed
```

The user can inspect that source's saved value and redo the intended change.
Confirmation still changes only evidence and emits the warning; it does not
write held data back. This visible, recoverable loss is preferred to silently
choosing a replacement without a merge contract. Writers tracked during
release hand-over remain tracked across pushes in the same shell. A fresh
shell loses that bookkeeping; it cannot prove that an older writer stopped
merely by loading the file.

**Which sources the warning names.** It names every ordinary kept source the deck
holds, whether or not this deck has saved it, and that scope is kept on
purpose. A deck holds a kept source once it has begun loading it, which it
does as soon as anything in the deck first uses it: a key, an action, or a
listed due source at mount. A confirmation that arrives while that load is
still under way names the source too. An old writer's late save replaces
the file whether or not the successor ever saved, so a source the successor
only loaded can still end up with a held value that differs from its file, and
the successor's next save of it replaces what the old writer wrote. Limiting
the warning to sources the successor saved would hide that case. Nor can the
shell narrow the list to the files the old writer was saving. A retirement
sample does carry a per-source `saving` flag, but it is the old worker's own
account. An issued save stops counting as in flight when the host's write
call settles, whether it succeeds or fails. A queued save still sets the
flag. A cleared flag shows that the call settled, so it cannot rule out a
file operation that is still in progress. [Save settlement](https://github.com/mike-north/liquideck/blob/c957aa6946d094ad20188169002cbad0b8437a69/packages/core/src/runtime.ts#L3677-L3722), [per-source storage report](https://github.com/mike-north/liquideck/blob/c957aa6946d094ad20188169002cbad0b8437a69/packages/core/src/runtime.ts#L1843-L1865).

For a healthy outgoing worker, the shell can finish the release wait on a
reply, confirmed native termination, or the release deadline. An already
unhealthy worker goes straight to bounded stop and native termination,
without a release request. When replacing an outgoing deck, the shell passes
`"unknown"` if an earlier writer is still tracked or no release receipt
is available. Without a confirmed receipt there is nothing per source to narrow
by. A source the deck never used has no held value
and reads the file as it then stands, so it is not named.
[Release wait](https://github.com/mike-north/liquideck/blob/c957aa6946d094ad20188169002cbad0b8437a69/packages/plugin/src/live/shell.ts#L262-L288), [receipt and writer tracking](https://github.com/mike-north/liquideck/blob/c957aa6946d094ad20188169002cbad0b8437a69/packages/plugin/src/live/shell.ts#L860-L895), [successor hand-over](https://github.com/mike-north/liquideck/blob/c957aa6946d094ad20188169002cbad0b8437a69/packages/plugin/src/live/shell.ts#L1281-L1289).

**Known limit: loss without confirmation is never announced.** The warning
fires only when the same shell later confirms the unconfirmed predecessor's
release. If confirmation never arrives, or the shell restarts or is
reinstalled first, a value the old writer overwrote is lost with no
announcement: a fresh shell keeps no record of the unconfirmed writer, so it
has nothing to confirm later and cannot warn. The fresh shell simply loads
what the file holds. The user sees an apparently normal older value, with no
warning to prompt inspection or repair. A change may disappear permanently,
and the user may not remember or discover what to redo. Retaining uncertainty
across the shell would add persistence and recovery complexity, but the absence
of that persistence today does not by itself make the loss acceptable.

The earlier acceptance for kept values should wait on the same device
observation as the owed-record question below. If the old rename cannot land
after that boundary, the post-restart overwrite is excluded; if it can, the
silent loss needs a decision weighed against the cost and limitations of
retaining and reporting uncertainty. An overwrite before restart can still be
lost without announcement, so the observation does not settle every case.

The limit covers more than lost values. A late save by an unconfirmed old
build can also restore a due record from before an end that already ran. After
a restart, the deck loads the record and derives its due work from the loaded
value with a fresh set of attempted moments. A past moment can be admitted
and logged as having begun late, so the end replays. The emulated-app test
restores the old file and asserts both the repeated end and the late log
line. Survival of a physical writer across a restart remains unverified.
[Due-source registration](https://github.com/mike-north/liquideck/blob/c957aa6946d094ad20188169002cbad0b8437a69/packages/core/src/runtime.ts#L2304-L2311), [kept load](https://github.com/mike-north/liquideck/blob/c957aa6946d094ad20188169002cbad0b8437a69/packages/core/src/runtime.ts#L3044-L3124), [due admission](https://github.com/mike-north/liquideck/blob/c957aa6946d094ad20188169002cbad0b8437a69/packages/core/src/runtime.ts#L2740-L2785), [late log](https://github.com/mike-north/liquideck/blob/c957aa6946d094ad20188169002cbad0b8437a69/packages/core/src/runtime.ts#L2978-L2980), [owed-record replay test](https://github.com/mike-north/liquideck/blob/c957aa6946d094ad20188169002cbad0b8437a69/packages/plugin/test/live/kept-sources.test.ts#L414), [due-work §10 question 3](due-work.md#10-open-questions-and-limits).

Whether to accept this for owed records is open, as
[due-work §10 question 9](due-work.md#10-open-questions-and-limits) records.
The earlier acceptance for lost kept values did not cover owed records; both
should await the device observation, listed with
the device observations still owed in §4: whether an
old worker blocked in a rename can survive a real restart or reinstall and land
its rename after its release was reported but before the fresh shell's sweep
removes its temporary file. A rename that lands after that sweep cannot cause
this. On a confirmed hold, the store sweeps stray temporary files before its
first read, and the late rename then fails, as the reinstall test shows.
[Read waits for hold](https://github.com/mike-north/liquideck/blob/c957aa6946d094ad20188169002cbad0b8437a69/packages/plugin/src/live/kept-files.ts#L257-L269), [hold and sweep](https://github.com/mike-north/liquideck/blob/c957aa6946d094ad20188169002cbad0b8437a69/packages/plugin/src/live/kept-files.ts#L299-L333), [reinstall test](https://github.com/mike-north/liquideck/blob/c957aa6946d094ad20188169002cbad0b8437a69/packages/plugin/test/live/kept-sources.test.ts#L1127).

A candidate refused during replay leaves the running deck's kept data alone.
The shell stops the candidate and attempts native termination. The worker's
stop handler leaves the store open, so a gated protected read can remain
pending if termination stalls. [Refused candidate cleanup](https://github.com/mike-north/liquideck/blob/bf42a0f2d6aa3db21a4be9df8b318502fcc995db/packages/plugin/src/live/shell.ts#L1197-L1207), [stop and release handlers](https://github.com/mike-north/liquideck/blob/bf42a0f2d6aa3db21a4be9df8b318502fcc995db/packages/plugin/src/live/deck-worker.ts#L94-L104).

The holder and receipt agreement requires protocol 11 and a shell reinstall;
changing the deck build cannot update an installed shell.

**Retirement across lifetimes.** These cases concern the storage underlying
an owed record, not execution of a due end. The restart tests use ordinary
kept counts, actual temporary JSON files and real workers on the emulated app.
Native termination is deliberately held to keep an issued rename observable;
that does not establish that a real process restart leaves a writer alive.

| Event                                  | Storage state                                                                                                 | Evidence                                                                                                                                           |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Replug while ownership is unconfirmed  | The same shell and worker keep held values, unknown provenance and pending invalidation; no reload or resave. | The replug test below; replug alone neither loads, saves nor warns, and the later confirmed release warns once.                                    |
| Restart while ownership is unconfirmed | A fresh shell has no prior uncertainty record or inherited receipt and permits sweeping old temporary saves.  | The conditional fresh-shell test below preserves a real old rename across failed shutdown; physical writer survival is unproven.                   |
| Restart mid-drain                      | Explicit stop refuses core-queued saves. Issued saves may finish; restart loads only what reached disk.       | The controlled restart test below proves the issued save survives while the queued save is refused. Abrupt process loss is not covered.            |
| Shell reinstall                        | Kept JSON outlives the bundle, but uncertainty records and pending invalidation do not.                       | The reinstall test below, after failed bounded cleanup; physical writer fencing is unproven.                                                       |

[Plugin kept-source tests](../../packages/plugin/test/live/kept-sources.test.ts)
include `starts a fresh shell without the old ownership record after an
unconfirmed shutdown`. Count starts at 0; old save 1 is held at rename. One
second ends retirement, then the two-second release bound admits the successor
with explicit unknown evidence. It loads 0 and saves 2. Both the first native
join and the shutdown retry fail while the old temporary file remains live.
A fresh shell shows `pushed 2` with a first-holder message that has no inherited
receipt and permits sweeping that temporary file. Opening the old rename gate
then fails with `ENOENT`; disk stays 2. Unknown provenance is not persisted
across shell instances, and this sweep does not prove that the old writer died.

The same file's `restarts during the retirement drain with only the issued
save, refusing the core-queued save` starts with issued save 1 held at rename
and count 3 core-queued. The pushed build shows loading while the one-second
host budget is frozen at retirement. `shell.stop()` cancels that drain without
spending another grace, stops core and logs the queued-save refusal. The test
lets issued save 1 finish before joining the worker; restart shows `pushed 1`
from disk, while 3 was refused. This is an explicit software stop: abrupt
process loss before the issued save finishes promises no final save or log.
Physical restart and reinstall callback order and completion of
operating-system writes remain unobserved. If reinstall actually reclaims every
old worker, the new shell loads stored JSON as a new local history and may sweep
stranded temporary files. No durable fence records an unconfirmed join for it.

**Replug with unconfirmed ownership.** The same test file's `keeps held
data, unknown provenance and the old save across a replug while an old build's
release is unconfirmed, and warns only once that release is confirmed` starts
with stored count 0. The predecessor's issued save 1 is held at rename and its
native join stays unconfirmed. After the one-second retirement and two-second
release bounds, the successor is handed the files with explicit unknown
evidence, loads 0, accepts two increments and saves 2. At four seconds the
emulated app is replugged without replacing its shell or either worker. The
picture stays `pushed 2`. The successor build records each kept file it reads
or saves, and replug adds no entry. The kept file keeps the same identity and
modification time, and the old temporary save is still beside it. The shell
sends no new hand-over or evidence message, so provenance stays unknown, and
no late-confirmation warning is logged. Permitting the old rename then confirms
release: disk becomes 1 while the picture remains `pushed 2`, and the normal
deck log has the warning above for `count` exactly once. The successor
neither loads nor saves again.

**Reinstall with unconfirmed ownership.** The test `starts a reinstalled
shell from the stored value, with no inherited uncertainty, pending
invalidation or repair, after shutdown could not confirm an old build's
release` reaches the same state: stored count 0, old rename of 1 held, the
native join unconfirmed and the successor's save of 2 on disk. At four seconds
shutdown begins. It lets the push's own bounded join fail first, ten seconds
after it began, then retries with a bound of its own, which fails too; the
old temporary save remains. The installed bundle is removed, a build labelled
`reinstalled` is packed under the same profile and temporary home, and a fresh
shell starts. It shows `reinstalled 2` from the stored JSON. Its build is a
first holder with no inherited receipt, confirmed to sweep, and the sweep
removes the old temporary save. The fresh shell logs no unconfirmed hand-over,
sends no invalidation and logs no warning, and its build only reads the kept
file: reinstall causes no action or repair save. The emulated case
deliberately keeps the old worker alive; opening the old rename gate then
logs `count: could not be kept:` with `ENOENT` and leaves disk at 2. The real
app's reinstall callbacks and whether that old operating-system write
survives are still unproven, and the test does not claim safe physical writer
fencing.

**Runs do not survive a restart, and kept data does.** A focus timer started
before a restart still counts down, shows `done` at its end, then shows
stopped. But the start's run is gone, so Do Not Disturb is not turned off and
the flash and chime do not play. Paradigm-simplification §5 already called the
same outcome for the lights-off timer "the honest state". Resuming owed work
after a restart is a separate concept. It is listed under
[open questions](#10-open-questions), not designed here.

## 4. Writes

There are two ways to write, because 032 needs both. Some changes are known at
the press, such as pausing with 17:42 left. Others are known only mid-run: the
`caffeinate` pid, the mic level read from the system, each sun tick.

### The expected change is the write

An action's `expect` returns `focus.patch(change)` exactly as for any source.
For a kept source the deck does more than lay the change over the data:

1. **At the press**, when the deck performs the action, it applies `change` to
   what is kept, holds the result and saves it, before handing the run to the
   world. Every reader sees it at once, and it is durable from that moment.
2. **If the run works**, nothing more happens. The change is already kept.
3. **If the run fails, or is superseded in an exclusive group, before it has
   written this kept source itself**, the deck takes back each changed
   top-level field whose current value still deeply equals what the press
   wrote. Each is restored to its value before the press; other fields stay
   as they are. Nested objects are compared and restored whole, and another
   write of an equal value still allows restoration. All admitted kept
   records follow this field rule. The
   [kept-source contract](../kept-sources.md#when-an-action-fails) specifies
   these comparisons for every take-back described below.
4. **If the deck stops** (a push, a quit), nothing is taken back. The runtime
   already ignores the outcome of runs once it has stopped
   (`if (this.stopped) return` in `runtime.ts`). The press's change stays kept.

From a key's point of view this matches the overlay rule for fetched sources:
shown from the press, gone if the action fails. The difference is that the
change is real and lasting from the start, so a long run (a 25-minute focus
wait) does not leave the timer existing only in memory.

`Reading.expected` is `true` while a take-back is still possible: from the
press until the run works, fails, is superseded or writes the kept source
itself. A run writing the kept source *is* its report. A fetched source must
wait for a report fetched after the run finished, because a report already in
flight could predate the write. A kept source has no such report in flight.

This is how 032's double statements become one. `pauseFocus` and
`cancelLightsTimer` wrote in their runs and stated the same value again in
`expect` (the run 032 archive is unpublished in this revision). The in-repo
§8 sketch shows the proposed replacement. Now the
`expect` is the write, and the run does nothing else.

### Why fields are independent, and where that stops

Four rules offer different protection when another action overlaps a
failed press:

- **Compare top-level values (implemented and retained here).** Restore a
  field the press changed while its current value still equals what the
  press set. An independent annotation neither prevents restoring `ended`
  nor gets erased by that restoration.
- **Record each field's value changes.** Give a field a new runtime marker
  only when a write changes its value. Restore it only while the marker
  still belongs to the failed press. An annotation that leaves `ended`
  unchanged would not advance that field's marker, so this also preserves
  independent fields. It additionally protects a later end that followed
  a reopen, as the trace below shows.
- **Protect a later press by action identity.** A second `end` could block
  the first one's take-back. Two different actions that set the same value
  would still need a rule, and restoration would depend on action names
  as well as the source's data.
- **Keep whole-source restoration and split independent facts.** Giving
  `ended` and `extra` separate kept sources lets a failed end restore
  `ended: false` without erasing a later annotation. It also preserves a
  later successful end. A combined key then needs two `view.data` calls,
  and the plugin keeps two files.

The difference between values and a change record is visible when `ended`
leaves a value and later returns to it: the A-B-A case. Start at `false`,
press `end` once and leave that run open, then let `reopen` and a second
`end` both work. Marker numbers below label writes that actually changed
`ended`; unchanged fields do not get a new marker.

| Step | Value comparison: `ended` | Change record: `ended`, latest marker |
| --- | --- | --- |
| Initial | `false` | `false`, 0 |
| First `end` sets it | `true` | `true`, 1 |
| `reopen` sets it and works | `false` | `false`, 2 |
| Second `end` sets it and works | `true` | `true`, 3 |
| First `end` fails | Restored to `false`: current `true` equals its written value | Stays `true`: marker 3 differs from the first end's marker 1 |

The value result is pinned by the case with an intervening reopen in
[`take-back-fields.test.ts`](../../packages/core/test/runtime/take-back-fields.test.ts).
It loses the later successful end even though two real changes intervened.
A change record prevents that loss. Neither rule distinguishes two
successive `end` presses with no reopen: the second leaves `ended: true`
unchanged, so the first failure can still restore `false`. Both the A-B-A
loss and this repeated-press loss matter because kept data has no fetch
that will reconcile it with the world.

A change record must also handle undoing overlapping failures. Starting
at count 0, A sets 1 and B sets 2. If B fails first, restoring 1 must expose
A's earlier marker again, so A can then restore 0. Counting B's take-back
as a new change instead would leave 1 behind. This needs each pending
field restoration to retain the prior marker as well as the prior value,
and needs planned and actual take-backs to restore the same markers. It
is feasible; a monotonically increasing count alone is insufficient.

This design keeps value comparison. It describes restoration entirely in
terms of the values a source holds, and reverse-order failures need no
additional per-field history. The change record's A-B-A protection is a
real advantage, but does not remove the need to group replacement actions:
the repeated-end case still requires cancellation. For the timer examples,
those actions already form one exclusive group, which prevents both cases.
That makes the extra markers and their restoration rules unnecessary for
these uses. Revisit the change record if a deck needs successful A-B-A
changes preserved while the corresponding runs remain independent.

Splitting the source under the old rule avoids both the suppressed retry and
the equal-value loss in the `ended`/`extra` example: it costs another
`view.data` call and file. The field rule instead keeps independent facts
in one source, but asks authors to manage same-field overlap. That cost is
real for §8’s Do Not Disturb belief too. Under whole-source restoration,
`dndSet` is already a separate source, so an independent `setDnd` success
prevents a failed start from restoring it. The field rule can instead undo
that equal success. The choice favors modeling related data
together and restoring independent fields without requiring a source per
field, while accepting the equal-value risk. Whole-source restoration plus
splitting remains a plausible alternative when that risk outweighs the extra
storage and reads. It does not remove the author's need to anticipate overlap.
Splitting requires choosing independent storage concerns; value comparison
requires identifying actions that can set the same field and should
replace each other's runs. Put those actions, including repeated `end` or
`end` and `finish`, in one exclusive group. Leave `annotate`, which only
sets `extra` and carries `ended` forward, outside it. Otherwise an annotation
would abort `end` and take its expected change back. Field independence
applies between runs outside a shared cancellation group.

For a [registered due source](due-work.md), restoring `ended: false` can
leave the end owed for the next mount. The deck attempts the same moment
at most once per mount. The equal-value losses can therefore repeat an end that
already happened. The whole-source rule has the opposite failure: an
annotation can leave a failed end marked `ended: true`, so it is not owed
and would not be retried. The old rule also protected a successful second
ungrouped `end`: even its equal-value write blocked the earlier take-back.
That deck now can restore `ended: false`. This is a behaviour change for
ungrouped actions that set the same field, not just a gain for independent
fields. An exclusive group avoids that loss by superseding the earlier run.
The field rule accepts the risk of repeating completed work rather than
suppressing a failed end's retry. For a registered due source, the next
mount can admit that end when its saved record still says it is owed.

A field restore can combine values that no single press produced. For
independent facts that is useful. For one fact whose parts must stay
together, there are two choices. If all actions that can set those parts
are replacements for one another, use one exclusive group and keep the
fields flat. This is why §8's `endsAt` and `pausedLeftMs` need no nesting:
`startFocus`, `pauseFocus` and `resetFocus` share that group. If actions
outside the group must remain independent while setting parts of the
fact, nest those values so restoration treats them as a unit. A change to
any nested part then prevents taking back the whole nested value, so the
failed press's change to it remains. Nesting trades that
partial persistence for avoiding a mixture produced by separate restores.

That grouping protects `focus`, but not `dndSet.on`: §8's `startFocus`
and independent `setDnd` both write it. If it starts false, start writes
true, a separate `setDnd(true)` succeeds, and start then fails, the equal
value is restored to false even though Do Not Disturb is on. The `mac`
fallback can therefore report the wrong belief. Grouping the actions would
also cancel the focus run, and nesting this single field changes nothing.
One alternative is for both actions to write `dndSet` after their Shortcut
succeeds, leaving `mac` optimistic at the press. A run’s own write ends its
take-back, so a failed start cannot erase the independent success. But a
stop after the Shortcut succeeds and before its write loses that belief.
The sketch retains the press-time kept expectation and accepts the equal-value
loss; the alternative deserves a decision for a deck that prefers the
post-success gap.

A list is also one top-level value. If one `logCoffee` press appends A and
another appends B successfully, `rows` now holds both entries. It differs
from the list the first press set, so failing that press leaves A as well
as B. There is no per-entry restoration. Whole-source take-back had the
same limitation. Grouping would instead cancel the earlier press, and
splitting other fixed fields does not make entries of one growing list
independent.

### Plain kept records

Every record position in kept data must be an ordinary or null-prototype
object with enumerable string data fields, including nested records and
list items. Lists have no missing indices, use the built-in Array prototype
and carry no attached fields. Dates use the built-in Date prototype with
no attached fields. `initial`, expected patches, a run's `write` and raw
test-deck starting data are checked before any storage conversion.
A key can observe a class through `instanceof` or a method, so silently
flattening an instance would change the data it reads. Files load as plain
records; preserving a class only until the next restart would also make
take-back depend on when the deck last loaded.

Accessors are refused because serialization would call them and freeze
their result. Symbol keys, non-enumerable fields and fields attached to
lists or Dates are refused because storage would omit them. Numeric zeros
are normalized to positive zero when admitted: `JSON.stringify` writes
either sign as `0`, so keys and take-back compare the value that survives
a restart. Cycles cannot be encoded. Frozen data fields
remain valid: their values are still ordinary data, and readonly ownership
does not depend on storing property flags. Proxy wrappers are unsupported:
reflection invokes their traps, and a check cannot guarantee what a later
read will return.

The test deck passes starting values to the core decoder before conversion.
It uses the same plain-data check as writes, then revives Dates and uses
the storage form for admitted values. A class in `serving`, or `serve`
before the first read, therefore starts the source at `initial` and logs
the violation; no class identity is silently discarded to make it fit.

Field-level restoration is the only take-back rule. The runtime regression
tries to seed an `Entry` class with `{ ended: true, extra: 5 }`, checks that
the refusal is logged and nothing is saved, then performs `end` and `annotate(7)` and
fails `end`. With or without a restart after the refused seed, the data is
`{ ended: false, extra: 7 }` and no seed run was started. This also checks
that a plain later annotation cannot make a class press result admissible.
Date fields remain Dates and lists retain their elements. A take-back
preserves the current record's null prototype, so it does not introduce
inherited fields while restoring its own data.

### Writing mid-run

`RunContext` gains `read` and `write`, both properties like `after`, so a run
can destructure them:

```ts
setFollowSun: action(async (on: boolean, { secrets, now, after, write }) => {
  if (on) await followSun({ now, after, write }, clientOf(secrets.goveeApiKey));
}, { expect: (on) => sun.patch(() => ({ on, tickedAt: undefined })) }),

// in followSun, after each tick that reached a light:
await write(sun, () => ({ on: true, tickedAt: at }));
```

- **`write(kept, change)`** applies `change` to what is kept at that moment,
  holds the result and saves it. It resolves once the save has settled. It
  rejects when `change` throws or the result is outside the shape, and then
  nothing is written. A failed save does not reject it (see §5).
- **`read(kept)`** resolves to what is kept now, including changes already
  written by presses. That includes the press of this very run: by step 1 its
  expected change is already kept. A run that needs the value from before its
  own press must not also `expect` a change to it, and writes mid-run instead
  (`stopAwake` in §8).
- **`FetchContext` gains the same `read`**, so a polled source can depend on
  kept data. `mac` falls back to the believed Do Not Disturb, and `awake`
  checks the kept pid against `ps`. A fetch cannot write.

### Order

- Writes to one kept source apply in the order the deck makes them. Presses
  apply in input order. A run's writes apply in the order it awaits them, each
  change against what is kept at that moment, so read-modify-write needs no
  lock.
- As built, a press that changes kept data still loading waits for it, and
  so does a run's write made while an earlier press of its exclusive group,
  or one that changes the same kept source, still waits. The write lands
  after that press and before any later one, so presses and writes together
  keep input order; if that press supersedes the write's run, the write is
  dropped.
- Saves of one kept source go one at a time, each replacing the whole file.
  When writes come faster than saves, the deck saves the latest value and
  skips the ones in between. The file is always one complete value, but
  another tool may never see some intermediate values.
- No order holds between different kept sources, or between a kept write and a
  world call in the same run. A run that needs "write, then call" awaits the
  write.
- A take-back is a write: it is ordered and saved like any other.

The ordering edge concerns non-exclusive runs that change the same field.
Starting at count 0, A writes 1 and B writes 2. If B fails first, it restores
1, then A's failure restores 0: reverse-order failure takes both back. In
forward order A finds 2 rather than the 1 it wrote and leaves it. B then
restores 1, so a failed action's value remains. Runs changing different
top-level fields do not interfere this way: both failures restore their
own fields in either order. Exclusive groups, which every 032 timer already
uses, take the earlier run back before the next press writes and avoid
this ordering edge.

### Take-back across lifetimes

Each check starts at `{ ended: false, extra: 0 }`, presses `end` to set
`ended: true`, then successfully annotates `extra: 7` while `end` stays open.

| Event | Expected reading and evidence |
| --- | --- |
| Replug before failure | The run stays open and kept data is not reloaded. Failing `end` afterwards leaves `{ ended: false, extra: 7 }`. The core runtime test checks the reading and the unchanged load count. |
| Push with `end` open | Stopping the predecessor takes nothing back. The successor reads `{ ended: true, extra: 7 }` from the plugin's file. The plugin test pushes a newly labelled build through the shell and waits for that build's picture and the saved file. |
| Restart with `end` open | Stop after the annotation is saved, then mount over the same stored data. It reads `{ ended: true, extra: 7 }` with `expected: false`; stopping writes no take-back, and a late failure of the former run logs nothing. The core test checks the new load, saves and log. |
| Restart after failure | After `end` fails, stop and mount a fresh deck over the saved data. It reads `{ ended: false, extra: 7 }`, with no expected change. The core runtime test checks a new load as well as what was kept. |
| Reinstall after failure | Fail `end`, wait for the real plugin file to contain `{ ended: false, extra: 7 }`, stop the shell, remove its packed output and pack again under the same profile and temporary home. The fresh installation reads and shows those restored fields. |

[Core runtime tests](../../packages/core/test/runtime/take-back-fields.test.ts)
cover replug and restart, and
[plugin lifecycle tests](../../packages/plugin/test/live/take-back-lifecycle.test.ts)
cover push and reinstall through an emulated app and the real kept-file
store. These checks exercise plugin storage and worker lifetimes; they do
not establish physical replug or Stream Deck app installation behaviour.
The push check does not establish that the predecessor's open run was
aborted. A separate check presses `end` again in its exclusive group while
the worker stays alive, waits for a notice from the aborted run’s abort
branch on the next turn, and checks that `ended` stays true with no failure
log. It establishes that the branch ran and the replacement stayed kept;
it does not identify the rejection reason.

**Device observations still owed.** A physical replug with `end` still
open and `extra: 7` saved should leave the kept-file load count unchanged.
Use an instrumented device test deck that logs `work loaded` on each kept-file
load and whose controlled `end` run waits until a separate test key makes it
fail. Compare the log count before and after replug, then press that key;
the display should show `false 7`. This checks the replug row in
§3. An installation through the Stream Deck app should load the restored
`work.json` and draw the same data, checking the reinstall row. A third observation decides the owed-record limit above: with a worker
deliberately blocked in a rename, restart the plugin and, separately,
reinstall the bundle, then check whether that worker survives and lands its
rename after its release was reported but before the fresh shell's sweep
removes its temporary file. A later rename finds its file gone and fails. These are open lifecycle facts, separate from the software
checks and from choosing the field restoration rule.

## 5. Staleness and failure

A kept source is never stale merely because time passed. Nothing about it
goes out of date by itself. It is stale only when what the deck shows may not
be what is kept.

| Situation | `value` | `stale` | What else happens |
| --- | --- | --- | --- |
| Loading, the first milliseconds after mount | `undefined` | `false` | A `read` waits; a press's change applies once loaded |
| Never kept (no file) | `initial` | `false` | No file is written until the first write |
| Loaded | what is kept | `false` | |
| The file is not JSON, or its data is outside the shape | `initial` | `false` | Set aside and logged once (§6) |
| The file cannot be read (permissions, I/O) | `undefined` | `true` | Logged once per reason; read again at each replug and before each write |
| The last save failed (disk full, permissions) | what the deck holds | `true` | Logged once per reason; saved again at the next write and at each replug |
| A press's change awaiting its run | the change applied | as above | `expected: true` |

`missingSecret` is always `undefined`, since a kept source declares no
secrets.

Two decisions sit inside that table:

- **An unreadable file never shows `initial`.** Showing "stopped" when the
  truth is unknown would be the zero the source did not report, which the
  model forbids. While the file is unreadable, a write cannot be applied: the
  change function needs data, and writing anyway would overwrite what could
  not be read. So a press whose expected change targets an unreadable kept
  source is refused before its run starts, and logged as
  `startFocus was not performed: focus could not be read: …`. A mid-run
  `write` rejects. Both try the load again first, so a passing problem heals
  itself.
- **A failed save does not fail the action.** The deck holds the new value and
  shows it, marked stale, because a restart would lose it. Failing the action
  instead would mean a full disk stops the focus timer from starting. Staleness
  says "do not fully trust this", which is the existing meaning.

## 6. Shape changes between deck versions

A push can change a kept source's shape. The shape check is strict
(`additionalProperties: false`, `packages/core/src/schema.ts`). So kept data
from the old version fits the new shape only when the change was adding an
optional field. Removing a field, adding a required one or narrowing a
`oneOf` all make the old data unfit.

**As built, kept data outside the current shape is set aside, and the
kept source starts at `initial`.** The deck logs it once
(`focus: what was kept does not fit its shape; starting from its initial
value`). It renames the file to `<name>.set-aside.json`, replacing an earlier
one, so a hand edit or the last value is not lost silently. The renaming
happens at the first write, not at load, so a refused push changes nothing on
disk.

There are no migrations, no version field and no `migrate` hook. A changed
shape means a changed meaning, and the pre-1.0 rule is to replace rather than
keep compatibility paths. When a deck truly needs a value carried over, the
author can still do it: give the new shape an optional field, write it, and
drop the old field in a later push. A kept source that is renamed or removed
leaves its old file on disk. The framework does not sweep files it no longer
declares, because another tool may still read them.

## 7. The test deck

The test deck holds kept sources in memory, starts each at its `initial`, and
applies their writes. Applying writes is a deck job, not a world job, so it
does not break "the test deck runs no action and fetches nothing".

| A test wants to | It writes |
| --- | --- |
| Start with what was kept | Nothing: each kept source starts at `initial`. 032's `serving(focus, FOCUS_STOPPED)`, `serving(sun, SUN_OFF)` and `serving(lightsTimer, LIGHTS_TIMER_OFF)` go |
| Start with something else kept, as after a restart mid-timer | `startDeck(deck, { at, data: [serving(focus, { endsAt, pausedLeftMs: undefined })] })`: serving a kept source sets what is kept at start |
| See a press's write | Nothing new. The deck applies the expected change at the press, so `key.shows` reflects it, and the run stays open and recorded in `fired` |
| See what is kept directly | Concept 2's reading member (`live.reading(focus)` in the source-plumbing proposal). It covers kept sources, so no separate member is needed |
| Fail the run | `failRun(pauseFocus, "…")`: the change is taken back, as live |
| Stand in for a mid-run write (a sun tick) | `serve(sun, { on: true, tickedAt })`: like any source, it settles as worked the open runs that expect `sun`, then sets what is kept |
| See a stale kept source | `fail(focus, "disk full")`: stale, with the last value held, until the next `serve` |
| See that kept data survives a replug | `replug()`: kept data is untouched; only fetched sources are fetched again |

`emit` and `disconnect` refuse a kept source with a `TypeError`, as they refuse
a polled source today.

**As built, two rows read differently:**

- **`serve` on a kept source is a write through the deck's own `write`.** The
  test deck performs a stand-in action, never recorded in `fired`, whose run
  writes the data. So ordering, the end of a take-back and coalesced saves go
  exactly as for a live mid-run write. The data is kept first, and only then
  are the open runs that expect the kept source settled as worked; data
  outside the shape is refused as the deck's `write` refuses it, with nothing
  settled. Before the deck has read the kept source, the test deck cannot
  tell it is one, so the data is what the deck reads first, as `serving` sets
  it at the start.
- **`fail` on a kept source takes effect at the deck's next save or read**,
  not at once. A full disk or an unreadable file is found only when the deck
  touches it, so a test of `fail(focus, "disk full")` sees the key go stale at
  the next press, take-back or replug that saves. Until then the held value
  shows as it was.

**As built, names are case-sensitive, and two kept sources whose names
differ only by case keep separate data** in the test deck, the simulator and
the device alike. `focus` and `Focus` are two kept sources, as two polled
sources named `CPU` and `cpu` are two sources.

_Note, 2026-11-12._ An earlier build of this design refused a pair of
source names that differ only by case, because on macOS's default volume,
which ignores case, `focus.json` and `Focus.json` are one file. The deck can
only refuse a name when it first reads that source, and a kept source changed
only by actions is first read at a press, so which of the two was refused,
and which one's data the file then held, depended on the order of presses in
each session. The check is gone: names stay case-sensitive everywhere, and a
`KeptStore` keeps each name in its own place whatever its own case rules.

**Run logic that reads or writes kept data** (the mic level, the sun loop's
ticks) is tested as 032 tests it now: the logic takes its world as parameters,
and the run passes `read` and `write` from its context. The stand-in shrinks
from a hand-written in-memory `Records` store (about ten lines per test file)
to whatever the test needs:

```ts
let kept = { level: 60 };
const write = (_: unknown, change: (data: typeof kept) => typeof kept) => { kept = change(kept); return Promise.resolve(); };
```

A testing-library helper for this would go against
[the decision to leave the seam](source-plumbing.md#s-and-t1-test-seams-and-client-stand-ins-37-source-257-test).

**Direct reads and effects, as built.** The reading-member sketch in the
table is implemented as `await live.read(focus)`. A test can deliver
`await live.perform(pauseFocus(42_000))` without a key, then check the
returned reading. These are the same `read` and `perform` members used
for other sources; kept sources need no separate testing member.

## 8. Power check against 032

For each record, this section gives what the deck writes with the proposal,
and what stays deck code.

| 032 record | Kept source (shape, `initial`) | Writes | Stays in deck code | Power lost |
| --- | --- | --- | --- | --- |
| Focus timer (`focus.json`) | `focus` `{ "endsAt?": "date", "pausedLeftMs?": "integer" }`, both `undefined` | `startFocus`, `pauseFocus` and `resetFocus` by `expect`, in one exclusive group | `focusStatus` and `leftMs`, now pure on `view.now` | None |
| Follow-the-sun (`sun.json`) | `sun` `{ on: "boolean", "tickedAt?": "date" }`, off | `setFollowSun` by `expect`; each tick by `write` | Whether the loop is alive: `on && (expected \|\| ticked within 15 min)`, pure on the reading and `view.now` | None |
| Lights-off timer (`lights-timer.json`) | `lightsTimer` `{ "offAt?": "date" }`, `undefined` | `setLightsTimer` and `cancelLightsTimer` by `expect` | Whether it is still set: `offAt > now`, pure | None |
| Which `caffeinate` is the deck's (`awake.json`) | `awakeProcess` `{ "pid?": "integer", "endsAt?": "date" }`, both `undefined` | `keepAwake` and `stopAwake` by `write`, since the pid exists only after the spawn | The `awake` polled source: its fetch reads `awakeProcess` and asks `ps` whether the pid is a live `caffeinate` | None |
| Believed Do Not Disturb (`dnd.json`) | `dndSet` `{ "on?": "boolean" }`, `undefined` | `setDnd` and `startFocus` by `expect` | `mac`'s fetch: the Assertions file first, then `read(dndSet)` | A failed start can undo a successful equal independent `setDnd` write; the fallback can be wrong (§4) |
| Mic level to restore (`mic.json`) | `micLevel` `{ "level?": "integer" }`, `undefined` | Mute, by `write` of the level the run just read from the system | Mute reads the system level; unmute reads `read(micLevel)` with the 75 default; `micTurn` keeps runs in order | None |

What each needs, in turn:

**Focus timer.** This is the case the design is shaped around:

```ts
export const focus = defineKeptSource({
  name: "focus",
  shape: { "endsAt?": "date", "pausedLeftMs?": "integer" },
  initial: { endsAt: undefined, pausedLeftMs: undefined },
});

export const { startFocus, pauseFocus, resetFocus } = defineActions(
  { exclusive: true },
  {
    startFocus: action(
      async ({ endsAt }: { readonly endsAt: Date }, { now, after }) => {
        await turnDndOn(exec); // a failure takes the timer back: it never started
        await after(endsAt.getTime() - now.getTime());
        return [setDnd(false), flashDesk(), playSound("Glass")];
      },
      {
        expect: ({ endsAt }) => [
          focus.patch(() => ({ endsAt, pausedLeftMs: undefined })),
          dndSet.patch(() => ({ on: true })),
          mac.patch((data) => ({ ...data, dnd: true })),
        ],
      },
    ),
    pauseFocus: action((_left: number) => undefined, {
      expect: (left) => focus.patch(() => ({ endsAt: undefined, pausedLeftMs: Math.round(left) })),
    }),
    resetFocus: action(() => undefined, {
      expect: () => focus.patch(() => ({ endsAt: undefined, pausedLeftMs: undefined })),
    }),
  },
);
```

These go: the `Records` store and its file I/O, `focusNow` and its decoding,
the `FocusRecord` type that restated the shape, the 5 s `FOCUS_CADENCE_MS`
and the tests that wait for it, `expectRecord`, the `store` seam field, and
the double writes. One behaviour changes. 032 wrote the record only after Do
Not Disturb turned on. Now the change is kept from the press and taken back if
turning Do Not Disturb on fails, so a key shows the same thing as before. The
difference is that a crash between the press and that failure leaves a running
timer. The `(_left: number) => undefined` run is the price of an action that
changes nothing outside the deck ([question 5](#10-open-questions)).

**Follow-the-sun.** 032's `sunNow` checked the tick against `new Date()`, the
wall clock, inside a fetch, so its tests needed a hand-driven clock. The model
says the deck's clock is its one time. With a kept source, the check moves to
a pure helper beside the source, `sunIsOn(reading, now)`, which a key calls
with `view.now`. While the loop's run is open and has not yet ticked,
`expected` is true. That is exactly when the loop is running and has not
written yet, which covers the test deck too, where it never ticks. After a
restart the run is gone, `expected` is false, and the key reads off once the
last tick is 15 minutes old. That is 032's behaviour, now on the deck clock.

**Lights-off timer.** `setLightsTimer` keeps `offAt` from the press. Its run
waits, then switches every light off. If the switch-off fails, the run fails
and `offAt` is taken back. 032's clearing write at the end becomes
unnecessary: a key shows the timer set while `offAt > view.now`. After a
restart mid-timer, the lights stay on and the key stops showing the timer at
`offAt`, as paradigm-simplification §5 accepted.

**Which `caffeinate` is the deck's.** The pid is known only after the spawn,
so both actions write mid-run:

```ts
keepAwake: action(async ({ endsAt }: { readonly endsAt?: Date | undefined }, { now, read, write }) => {
  await stopOurs(await read(awakeProcess));
  const pid = spawnCaffeinate(endsAt, now);
  await write(awakeProcess, () => ({ pid, endsAt }));
}, { expect: ({ endsAt }) => awake.patch(() => ({ on: true, endsAt })) }),
```

`stopAwake` reads the pid, kills it, then writes `{}`, all in its run. If it
also `expect`ed `awakeProcess.patch(() => ({}))`, its own press would have
cleared the pid before the run could read it (§4, "Writing mid-run"). Its
`expect` stays on the polled `awake`, as in 032. The `awake` source remains a
polled source on a cadence, because only `ps` can say whether the pid is still
a live `caffeinate`. That check is the world's truth and stays deck code, as
the source-plumbing research predicted.

**Believed Do Not Disturb.** `setDnd`'s `expect` keeps `{ on }` in `dndSet`
beside the overlay on `mac`. If the Shortcut fails, both are taken back. The
`mac` fetch reads the Assertions file and falls back to
`(await read(dndSet)).on`. Writing mid-run after the Shortcut, as 032 does,
also works. The design does not force either.

**Mic level to restore.** This needs both reads and writes inside a run:

```ts
async function setMicMuted(muted: boolean, { read, write }: Pick<RunContext<never>, "read" | "write">) {
  if (muted) {
    const level = await inputLevel(exec);
    if (level > 0) await write(micLevel, () => ({ level }));
    await setInputLevel(exec, 0);
  } else {
    await setInputLevel(exec, (await read(micLevel)).level ?? DEFAULT_MIC_LEVEL);
  }
}
```

**Summary.** All six fit, subject to the Do Not Disturb equal-write loss described above. The estimate in the source-plumbing
research (about 80 lines: 44 R source lines, four cadences, about four seam
fields, `expectRecord` and about 26 test stand-in lines) holds, less about
three lines for the empty runs. The design also removes three wall-clock reads
(`new Date()` in the `sun`, `lightsTimer` and `awake` fetches), which went
against the model's one-clock rule.

## 9. Proposed public API

This section preserves the original API proposal and integration notes.
Kept sources are now implemented, but these sketches are not an exact copy
of the current surface. The exception is the `KeptSource.patch` TSDoc below:
it is **as built** and matches its declaration exactly. Installed package
declarations give the current API; suggested changes to other consumers
below retain proposal status.

### `@liquideck/core`

```ts
/**
 * A kept source as its author writes it, for {@link defineKeptSource}.
 *
 * @typeParam Shape - The shape of the data, inferred from `shape` so that
 * `initial`, an expected change and `write` are checked against it.
 *
 * @public
 */
export interface KeptSourceSpec<Shape extends DataShape> {
  /**
   * The kept source's name: 1 to 64 letters and digits, starting with a
   * letter. Unique within a deck among every source, feed and kept source:
   * `mountDeck` refuses two with one name. It also names the file the
   * plugin keeps the data in, so renaming it starts from `initial`.
   */
  readonly name: string;
  /**
   * The shape of the data. A write outside it is refused. Data kept by an
   * earlier version of the deck that no longer fits is set aside, and the
   * kept source starts from `initial`.
   */
  readonly shape: Shape;
  /** The data before anything has been kept: a stopped timer, no level saved. */
  readonly initial: DataOf<Shape>;
}

/**
 * World data the deck keeps itself, because no app holds it: when a timer
 * ends, which process is the deck's, a level to restore. A key reads it
 * with `view.data` like any source. Only actions change it: an action's
 * expected change (`patch`) is written at the press, and a run writes with
 * its context's `write`. It survives a replug, a plugin restart and a
 * push, and is never fetched, so it has no cadence and no secrets. Stale
 * only when what the deck holds may not be what is kept: it could not be
 * read, or the last save failed.
 *
 * The plugin keeps each in
 * `~/.local/state/liquideck/<profile name>/<name>.json`, the data as JSON
 * with dates as ISO strings, replaced whole on each save. Other tools may
 * read it; the deck reads it only when it starts.
 *
 * @typeParam Data - The data kept.
 *
 * @public
 */
export interface KeptSource<Data> extends Source<Data> {
  /**
   * What an action changes this kept source to. The deck writes the change
   * when it performs the action, at the press, before the run starts. It
   * takes the change back if the run fails or is superseded in an exclusive
   * group before the run has written this kept source itself. Each
   * top-level field whose value changed at the press is
   * restored to its value before the press only if its current value deeply
   * equals what the press wrote. Unchanged fields and fields now holding
   * another value stay as they are. Nested objects are compared and restored
   * whole, without merging; dates compare by time and arrays by elements.
   * A later write of an equal value still allows restoration. The deck sees
   * values, not which fields a change intended to set: even an unrelated
   * patch can carry forward the same value. An earlier failed `end` can
   * therefore restore `ended: false` after a second `end` worked. If
   * ungrouped runs set the same field to different values and fail in press
   * order, a failed run’s value can remain. Kept data is never fetched again
   * to correct this. Put actions writing the same
   * field in one exclusive group when a later press should replace the
   * earlier run, including repeated `end` or different actions such as `end`
   * and `finish`. The next group press aborts the earlier run and takes its
   * press back before writing its own change. Keep unrelated actions, such
   * as `annotate` changing `extra`, outside that group.
   *
   * Kept records, including nested records and list items, must be ordinary
   * or null-prototype objects with enumerable string data fields. Lists
   * are dense and use the built-in Array prototype; Dates use the built-in
   * Date prototype without attached fields. Class instances, accessors,
   * symbol keys and list holes are refused before conversion.
   * Frozen data fields are allowed. Date fields remain Dates. Numeric zero
   * is held as positive zero, as JSON writes it. Proxy wrappers are
   * unsupported: their traps run during checking and storage, so the
   * checked values cannot be guaranteed.
   * Until the run works, fails, is superseded or writes this source,
   * readings are `expected`. Nothing is taken back when the deck stops.
   *
   * @example
   * ```ts
   * export const { pauseFocus } = defineActions({
   *   pauseFocus: action((_left: number) => undefined, {
   *     expect: (left) => focus.patch(() => ({ endsAt: undefined, pausedLeftMs: left })),
   *   }),
   * });
   * ```
   *
   * If `change` throws or returns data outside the shape or plain-data
   * rule, the press is not
   * performed: nothing is kept, no run starts, and the deck logs
   * `<action> was not performed: <kept source>: <why>`.
   *
   * @param change - The kept data in, the kept data out; pure.
   * @returns The expected change, for an action's `expect`.
   */
  patch(change: (data: Data) => Data): ExpectedChange;
  /** Carries the kept data's type and brands a kept source; never set. */
  readonly [keptBrand]: Data;
}

/**
 * Define a kept source: world data the deck keeps itself.
 *
 * @example
 * ```ts
 * export const focus = defineKeptSource({
 *   name: "focus",
 *   shape: { "endsAt?": "date" },
 *   initial: { endsAt: undefined },
 * });
 * export const { startFocus } = defineActions({
 *   startFocus: action((_: { endsAt: Date }) => undefined, {
 *     expect: ({ endsAt }) => focus.patch(() => ({ endsAt })),
 *   }),
 * });
 * ```
 *
 * @param spec - Its name, shape and initial data.
 * @returns The kept source, for `view.data`, an action's `expect`, and a
 * run's or fetch's `read` and a run's `write`.
 * @throws RangeError for a malformed name or shape, or an `initial`
 * outside the shape.
 *
 * @public
 */
export function defineKeptSource<const Shape extends DataShape>(spec: KeptSourceSpec<Shape>): KeptSource<DataOf<Shape>>;
```

`RunContext<Secret>` gains:

```ts
  /**
   * What a kept source holds now, including changes presses have already
   * written (this run's own included). Waits for the kept data to load.
   * Rejects when it could not be read. A property, like `after`.
   */
  readonly read: <Data>(source: KeptSource<Data>) => Promise<Data>;
  /**
   * Change a kept source from inside the run: `change` is applied to what
   * is kept at that moment, and the result is held and saved. Resolves
   * once the save has settled; a failed save leaves the value held and
   * the kept source stale, and does not reject. Rejects when `change`
   * throws or its result is outside the shape, writing nothing. Writing
   * the kept source ends the take-back of this run's own expected change
   * to it.
   */
  readonly write: <Data>(source: KeptSource<Data>, change: (data: Data) => Data) => Promise<void>;
```

`FetchContext<Secret>` gains the same `read`, with the same doc. A fetch
cannot write.

`World` gains two members, and `fetch` gains the deck's `read`. A kept
source's saves reach outside the deck, so they belong to the port through
which the deck reaches the world, and the recording world can implement them:

```ts
  /**
   * Load what is kept for a kept source, as plain JSON (dates as ISO
   * strings), or `undefined` when nothing has been kept. The deck reads its
   * data from it by the kept source's shape. Rejects when it cannot be read.
   */
  load(source: KeptSource<unknown>): Promise<unknown>;
  /**
   * Keep a kept source's data, as plain JSON, replacing what was kept.
   * Rejects when it could not be kept; the deck then holds the value and
   * marks the kept source stale.
   */
  keep(source: KeptSource<unknown>, data: unknown): Promise<void>;
  /** As today, with the deck's `read` for the fetch's context. */
  fetch(source: Source<unknown>, reads: Pick<FetchContext<never>, "read">): Promise<unknown>;
```

`LiveWorldOptions` gains where the live world keeps data:

```ts
  /**
   * Where kept sources are kept, by name. Left out, in memory for the
   * world's life, which is what a preview wants.
   */
  readonly kept?: KeptStore;

/**
 * Where a live world keeps its kept sources' data: one JSON text per kept
 * source, by name. The plugin keeps them in files under
 * `~/.local/state/liquideck/<profile name>/`.
 *
 * @public
 */
export interface KeptStore {
  /** The text kept under `name`, or `undefined` when none was. Rejects when it cannot be read. */
  read(name: string): Promise<string | undefined>;
  /** Replace the text kept under `name`, all at once. Rejects when it could not be kept. */
  write(name: string, text: string): Promise<void>;
}
```

Converting JSON to and from the shape (ISO strings and `Date`s, omitted
optional fields) stays inside core. It is the
[shape reader](source-plumbing.md#recommendation) the source-plumbing research
held back, used here internally only, so `"date"` keeps its single public
meaning.

### `@liquideck/testing`

No new member. The changed meanings:

- `serving(kept, data)` in `StartDeckOptions.data` sets what is kept at
  start. Left out, a kept source starts at `initial`.
- `serve(kept, data)` sets what is kept, then settles as worked the open
  runs that expect it (as built, see §7).
- `fail(kept, message)` makes it stale, as a failed read or save does, from
  the deck's next save or read, until the next `serve` (as built, see §7).
- `emit` and `disconnect` refuse a kept source.
- `replug` leaves kept data alone.
- Concept 2's reading member, when it lands, covers kept sources.

### `@liquideck/plugin` and `@liquideck/stream-deck-app`

The plugin adds no public API. `HostedDeck.handover` is core's `Handover`
object. Hosts use `handover.retirement` for its named `RetirementReport` and
sampled `KeptReceipt`, and `handover.receiveKeptReceipt` and
`handover.invalidateKeptReceipt` to pass and invalidate evidence. The worker
resolves the kept folder from its home and profile name, then passes the
`storage` member of `keptFiles` as `kept` to `liveWorld`. The shell carries
the holder hand-over (§3) through the internal worker protocol. Protocol 12
retains the storage messages introduced in protocol 11. [Worker store setup](https://github.com/mike-north/liquideck/blob/c957aa6946d094ad20188169002cbad0b8437a69/packages/plugin/src/live/deck-worker.ts#L147-L158).

Protocol 11 adds ordered accepted-work/save-pending reports to `openRuns`,
the required `receipt` field on `released`, and required `receipt`, `inherited`
and `confirmed` fields on `hold` before reads proceed. Late writer confirmation invalidates earlier file evidence through
`invalidateKeptReceipt`. Receipt delivery uses explicit `"unknown"` for
unconfirmed provenance. Invalidation also covers a receipt delivered later,
without changing held data or dispatching a repair save. The [hand-over contract](due-work.md#hand-over-dependencies)
separates these storage receipts from retirement's reaction frontier.

### Elsewhere, when it lands

- **BRIEF.md, "Data"**: "It comes from a source, which fetches it on a
  cadence … or, for what only the deck knows, a kept source, which the deck's
  actions write and the deck keeps across a restart." The test deck sentence
  stays true.
- **`World`'s module comment**: "A deck changes the world only by performing
  an action's run, or by keeping a kept source's data …".
- **Places**: `made-in-its-place` learns that `defineKeptSource` belongs in
  `src/sources/`.
- **Deck-kit**: `the-model` and the curator role teach kept sources, the
  expected change being the write, the path for other tools, and that a pid or
  liveness check stays in a fetch.

## 10. Open questions

These questions retain the original alternatives and recommendations.
Sections 1–7 describe the implemented choices, including their **As built**
clarifications. Question 8 records the original owed-work proposal. The
shipped scheduling rules are described in [due work](due-work.md).

1. **The name.** Is it *kept source* (`defineKeptSource`)? *Recommendation:*
   yes, for the reasons in §1. API review will judge it either way.
2. **The location and its key.** Use
   `~/.local/state/liquideck/<profile name>/`, keyed by profile name, fixed,
   not following `$XDG_STATE_HOME`. The alternatives are one shared folder,
   which is simpler for a shell prompt but lets two decks share a `focus`, or
   keying by project path, which survives a profile rename but not moving the
   project. *Recommendation:* the profile name, as proposed.
3. **The simulator.** Should a browser preview keep data in memory, or share
   the plugin's files through the dev server? Sharing would let the preview
   and the plugin overwrite each other, since neither re-reads.
   *Recommendation:* memory. A preview starts from `initial` on each load.
4. **Other tools: read-only?** The proposal documents the file for reading
   and ignores outside writes until a restart. Letting a shell command
   *set* the focus timer would need the deck to watch the file. That is a
   second way to write, outside actions and their exclusive groups.
   *Recommendation:* read-only now; revisit when a deck asks.
5. **An action with no run.** Three of 032's writes (`pauseFocus`,
   `resetFocus`, `cancelLightsTimer`) are actions whose run does nothing; they
   exist to write and to abort their group's run. `action((_: number) => undefined, { expect })`
   says that plainly. An `action({ expect })` form would save a line each, but
   it adds a second way to make an action. *Recommendation:* keep the run
   required.
6. **Shape mismatch: start from `initial`.** The proposal sets old data aside
   and starts fresh, with no migrations. The alternative is to show it stale
   and undefined until a write, which leaves a key broken until someone
   presses it. *Recommendation:* start from `initial`, as proposed.
7. **Take-back, or write on success?** The proposal writes at the press and
   takes the change back on failure. Writing only when the run succeeds is
   simpler, but a 25-minute run would hold its timer in memory only, and a
   restart would lose it. *Recommendation:* write at the press, with
   take-back.
8. **Owed work after a restart.** Runs do not survive a restart, so a focus
   timer's end does not turn Do Not Disturb off if the plugin restarted
   mid-timer. That was already true in 032. Resuming owed work is a separate
   concept, perhaps a kept source that names the action due at a time.
   *Recommendation:* a parking-lot issue, not part of this ticket.
9. **When to keep the Do Not Disturb belief.** Should the §8 actions write
   `dndSet` after their Shortcuts succeed instead of expecting it at the
   press? That avoids an earlier failure undoing an equal independent
   success, but a stop between the Shortcut and the write loses the belief.
   *Recommendation:* evaluate the post-success write for a deck where
   independent changes are common; retain the sketch until that tradeoff
   is decided.

10. **Split independent fields instead?** Whole-source restoration with
    separate sources protects the successful equal end as well as a failed
    end followed by an annotation. It also protects an independent Do Not
    Disturb success because `dndSet` is already a separate source. Splitting
    costs extra reads and files.
    *Recommendation:* retain field restoration for related data, with explicit
    grouping for replacement actions; reconsider splitting when its stronger
    protection is worth the storage boundary.

## Limits

- **Coverage of the examples.** Section 8 maps the six record uses in the
  example deck's sources. A growing kept list, such as a log of coffees,
  would exercise whole-file saves differently; no size bound is established
  here.
- **Built behaviour and proposals.** The implemented kept-source behaviour
  is described in §§1–7, with differences from original sketches marked
  **As built**. The source and test citations in §4 establish software
  behaviour, not acceptance of the alternatives weighed there. Section 8's
  deck rewrite and the remaining API/integration sketches in §9 remain
  proposals. [Due-work scheduling](due-work.md) is implemented. The `patch` comment in §9
  alone is an exact current declaration excerpt.
- **Unannounced loss.** A value an unconfirmed predecessor overwrote is
  announced only when the same shell later confirms its release (§3). After a
  restart or reinstall without that confirmation, the loss is never
  announced. A late save can also restore a due record from before an end
  that ran, so a fresh shell replays the end in an emulated-app test that
  restores that record. Acceptance remains open for owed records (due-work §10
  question 9), and the earlier acceptance for lost kept values should also
  await the observation. Whether
  an old worker blocked in a rename survives a real restart or reinstall and
  lands its rename after its release was reported but before the fresh shell's
  sweep removes its temporary file is the device observation that decides it;
  a later rename finds its file gone and fails.
- **Lifecycle evidence.** The core and plugin tests cited in §4 cover
  runtime replug, restart and emulated push/reinstallation over temporary
  kept files. They do not establish the physical device and app observations
  still owed there. Those observations concern §3's lifecycle claims; the
  field comparison itself is runtime logic.
- **Retirement drain.** The [due-work hand-over
  design](due-work.md#hand-over-dependencies) is built: the predecessor retains
  file access until accepted work and covering saves settle or one second passes
  from the first retire request, then stops before releasing the files. Core's
  `kept-retirement.test.ts` and the plugin's `kept-sources.test.ts`,
  `kept-provenance.test.ts` and `retirement.test.ts` prove queued and coalesced
  saves, source-bound receipts and bounded release under emulation. They do not
  establish physical app or operating-system release and overwrite timing.
  The device observation that would settle those claims is a push over actual
  kept files with a worker deliberately blocked during a save: timestamp the
  retire request, stop acknowledgement, release reply and native join, inspect
  the file and its temporary save at the 250 ms, two-second and ten-second
  bounds, then unblock it and check for a later rename or overwrite. Repeat
  with a loaded host to observe the one-second drain. These are proposed
  observations, not runs or authorization to use the device. No later slice
  relies on these unobserved physical bounds; software uses the timers to
  bound waiting, not to prove that an old write stopped.
