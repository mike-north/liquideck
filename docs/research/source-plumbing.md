# Source plumbing at whole-deck scale

**Proposal, 2026-11-09; design only.** In whole-deck run 032, 887 of the
deck's 1818 scrutinized source lines (49%) and 817 of its 2357 test lines
(35%) were plumbing. This document sorts all 1704 of those lines by cause and
puts each cause to the rubric's test: if the framework collapsed the concern
so the agent could not articulate it, would a deck lose any power?

The short answer:

- **Most of the source plumbing is clients, not the framework.** Decoding a
  client's answer (177 lines) and the scaffolding that makes the call (143)
  are 320 of the 887 source lines (36%). They exist because the route the
  integrations guide ranks first, `macts`, lacks the operations this deck
  needed, and Govee has no usable package. Core should not absorb app
  knowledge. The owner is the client. Where the deck had a typed client
  (Calendar, OmniFocus), it wrote little of this plumbing.
- **One gap is the framework's: storage for the world the deck owns.** The
  model says a timer's end time lives in the world, as data. The framework
  gives the deck nowhere to keep it, so the agent built JSON files in
  `~/.liquideck/`, a reader, a writer and four polling sources. That is about
  80 lines in source and tests, for one new concept.
- **Two plugin-runtime gaps cost lines with no concept attached:** the packed
  plugin's `PATH` holds only the system directories, and bundling breaks a
  dependency that finds its helper binary through `__dirname`.
- **Most of the rest is a real degree of freedom**: cadences, cancellation
  domains, failure policy, pictures. Or it is the cost of testing the
  deck's own clients, which goes when the clients do.

Every proposed public API or concept is collected in
[its own section](#proposed-new-public-api-and-concepts). Those require a
product decision before any ticket.

## Evidence and method

Except for the framework surface, evidence locations below are relative to an
unpublished evidence directory. The framework surface is in the repository.
Code locations (`src/…`, `test/…`) are relative to the frozen project,
`whole-deck-032-evidence/project/`.

| Evidence | Location |
| --- | --- |
| The plumbing rows, one per line, with a reason | `whole-deck-032-hand-grading-048/intent-root-decisions.json`, `intentShare.plumbing` (1704 rows: 887 `src`, 817 `test`) |
| The second grader's audit and its uncertain boundary | `whole-deck-032-hand-grading-048/intent-audit-report.md` |
| The deck's frozen code and its route notes | `whole-deck-032-evidence/project/src/`, `test/`, `notes/integrations.md` |
| The run summary | `whole-deck-032-report-049.md` |
| The framework's surface | `packages/*/etc/*.api.md` and the TSDoc in `packages/core/src` and `packages/testing/src`, at `main` `4c8d395` |

**How the count was made.** The reasons in the decision file are written per
block (one reason often covers a whole function or test), so they cannot be
counted as causes. Instead, every one of the 1704 rows was given exactly one
primary cause by reading it in its surrounding code. Rules were keyed on the
enclosing declaration, then corrected line by line where a declaration mixes
causes. For example, `flashDeskWith` is mostly failure handling, but its scene
lookup at `src/sources/govee.ts:532-533` is decoding. The counts partition the
rows: every row is counted once, and the totals reproduce 887 and 817. The
per-row ledger, with each row's cause and enclosing declaration, is kept
beside this work in the ignored `scratch/source-plumbing-050/classified.json`.
It is a working file, not a repository dependency.

This is a cause audit of the root decisions, not a regrade. It moves no line
between intent and plumbing. Where one line serves two causes, the more
specific one wins. A record-backed source's cadence counts as a cadence, for
instance, and the records section counts it again only as an estimate of
what would go.

## Where the plumbing is

### Source lines (887)

| Cause | Lines | What it is | Examples |
| --- | ---: | --- | --- |
| **A. Client decoding** | 177 | Turning a client's or a file's answer into the source's fields: Govee capabilities, hook files, EventKit fields, `SwitchAudioSource` and `get volume settings` text, OmniJS rows, `Assertions.json` | `src/sources/govee.ts:166-185`, `src/sources/claude.ts:115-136`, `src/sources/calendar.ts:129-141`, `src/sources/audio.ts:73-108`, `src/sources/omnifocus.ts:88-97`, `src/sources/mac.ts:66-77` |
| **E. Transport and command scaffolding** | 143 | Making the call: AppleScript and OmniJS text around the line that does the work (77), running programs and finding them outside the plugin's `PATH` (28), Govee's HTTP requests (23), the calendar helper's bundling workaround (9), reading the hook folder (6) | `src/sources/music.ts:38-73`, `src/sources/mac.ts:251-267`, `src/sources/audio.ts:59-70`, `src/sources/claude.ts:169-182`, `src/sources/govee.ts:102-115`, `src/sources/calendar.ts:156-166` |
| **C. Read copy-throughs, lookups and other key glue** | 102 | Copying a reading into what `show` takes (57), table lookups (12), handler maps, container callbacks, style and date scaffolding (33) | `src/keys/audio.tsx:52-53`, `src/keys/toggles.tsx:27-28`, `src/keys/omnifocus.tsx:20`, `src/keys/cascade.tsx:28-52`, `src/style.ts:43-46` |
| **B. Shapes and the types beside them** | 93 | Shape literals (45), types that restate a shape (11), the OmniJS row type (6), other type declarations (31) | `src/sources/govee.ts:53-64`; `src/sources/claude.ts:47-54` restates `session` at `:37-44`; `src/sources/focus.ts:29-32` restates `shape` at `:26` |
| **D. Registration, action groups and hand-offs** | 85 | Action-group scaffolding (38), source `name`/`shape`/`fetch` lines (20), actions that only build a client and forward, and patch helpers (27) | `src/sources/govee.ts:585-588`, `:599-602`, `:616-619`, `:630-632`; `clientOf(secrets.goveeApiKey)` at `:560`, `:564`, `:568`, `:576`, `:580` |
| **F. Defensive paths and invented failure text** | 78 | Restore and retry, collecting failures, catching to reword, cache resets on failure, validating values the deck built itself | `src/sources/govee.ts:517-547`, `src/sources/mac.ts:420-432`, `src/sources/govee.ts:139-143`, `src/sources/mac.ts:296-301`, `src/sources/calendar.ts:179-183` |
| **R. Deck-owned records** | 44 | Record names, the file store, decoding stored JSON, writes | `src/sources/system.ts:37-60`, `src/sources/govee.ts:417-430`, `src/sources/focus.ts:24-42`, `src/sources/mac.ts:145-149`, `src/sources/audio.ts:167-170` |
| **L. Picture layout** | 41 | The marquee component, the strip's hour grid, text coordinates | `src/keys/scroll.tsx:17-44`, `src/keys/strip.tsx:29-54`, `src/keys/faces.tsx` |
| **K. Generic helpers** | 38 | Text wrapping and truncation, colour conversions both ways, padding | `src/keys/text.ts:43-77`, `src/keys/govee-dial.tsx:38-44`, `src/sources/govee.ts:283-288` |
| **J. Run orchestration** | 37 | The follow-the-sun loop's bookkeeping, the `caffeinate` process's life, in-order queues, pauses between key presses, debounce waits | `src/sources/govee.ts:451-469`, `src/sources/mac.ts:159-169`, `src/sources/system.ts:68-74`, `src/sources/mac.ts:285-287` |
| **S. Test seams in source code** | 37 | Dependency interfaces and real bindings that exist so a test can hand stand-ins to source logic | `src/sources/mac.ts:91-96`, `:136-143`, `src/sources/claude.ts:185-189`, `src/sources/calendar.ts:63-72`, `src/sources/govee.ts:437-440` |
| **G. Agent-chosen cadences** | 12 | Polling intervals the ask did not set | `src/sources/audio.ts:27`, `src/sources/omnifocus.ts:42` (30 s, the framework default) |
| Total | **887** | | |

By file:

| File | A | E | F | B | D | R | J | S | G | C | L | K | Total |
| --- | --: | --: | --: | --: | --: | --: | --: | --: | --: | --: | --: | --: | --: |
| `govee.ts` | 51 | 23 | 33 | 21 | 37 | 11 | 17 | 8 | 2 | | | 5 | 208 |
| `mac.ts` | 11 | 36 | 15 | 4 | 18 | 11 | 12 | 14 | 3 | | | 1 | 125 |
| `claude.ts` | 24 | 16 | 7 | 14 | 4 | | | 6 | 1 | | | | 72 |
| `audio.ts` | 29 | 13 | 4 | 7 | 7 | 3 | 2 | | 1 | | | | 66 |
| `calendar.ts` | 27 | 9 | 8 | 12 | 3 | | | 4 | 1 | | | | 64 |
| `music.ts` | 15 | 27 | 8 | 9 | 1 | | 1 | | 1 | | | | 62 |
| `omnifocus.ts` | 19 | 12 | 2 | 8 | 6 | | | 1 | 2 | | | 1 | 51 |
| `system.ts` | 1 | 7 | 1 | | | 13 | 5 | 1 | | | | | 28 |
| `focus.ts` | | | | 4 | 8 | 6 | | 3 | 1 | | | | 22 |
| keys, state, style, deck | | | | 14 | 1 | | | | | 102 | 41 | 31 | 189 |
| Total | 177 | 143 | 78 | 93 | 85 | 44 | 37 | 37 | 12 | 102 | 41 | 38 | 887 |

`src/sources/` holds 698 of the 887 (79%).

### Test lines (817)

| Cause | Lines | What it is | Examples |
| --- | ---: | --- | --- |
| **T2. Test-deck wiring** | 330 | Starting the deck (193, of which 139 are a bare `const live = await started();`), a probe deck that tests sources without the designer's keys (42), advancing by a source's cadence to reach its next fetch (31), flipping to a page after start (27), the shared world (15), loops over cases (22) | `test/dials.test.tsx:23-294`, `test/govee.test.tsx:656-672`, `test/probe.tsx`, `test/world.ts:31-49`, `test/audio-music.test.tsx:29-32` |
| **T1. Client stand-ins** | 257 | Stand-ins for the clients the deck wrote (a simulated Govee API, recorded `Exec` calls, an in-memory record store, a hand-driven clock) and the calls that drive source logic through the seams | `test/govee.test.tsx:100-171`, `test/mac.test.tsx:61-85`, `:180-191`, `test/audio.test.tsx:58-81`, `test/music.test.tsx:33-39` |
| **T3. Assertions on plumbing** | 153 | Expected control calls, command text and wire formats (about 40), failure text and log lines (about 40), call counts, and values the test chose for a probe key | `test/govee.test.tsx:403-409`, `:245-246`, `:281-292`, `test/music.test.tsx:58`, `:86`, `test/mac.test.tsx:113`, `:170` |
| **T4. Fixture construction and type extraction** | 77 | Builders that turn the ask's values into reports, date conversion, a hand-written source-data extractor and its aliases, local fixture variants | `test/data.ts:24-36`, `:109-127`, `:205-213`, `test/govee.test.tsx:317-336` |
| Total | **817** | | |

The three source files with the most plumbing, Govee, Mac and Music, account
for 439 of the test plumbing lines too, mostly in T1 and T3. Tests of a
hand-written client are plumbing under the rubric, since the ask never
mentions a wire format, but they are not optional while the client is the
deck's.

## How this extends the earlier research

[The remaining-plumbing research](remaining-plumbing.md) audited 225 lines
from five OmniFocus count decks; [the simplification pass](paradigm-simplification.md)
counted seven parts of a study deck. 032 is one whole deck, so the
comparisons below are about causes, not scores.

- **Extends: the cost moved from tests to clients.** In the count decks,
  tests held 87.6% of the plumbing and production code only 28 lines. In 032
  the source side holds 887 lines. Those decks had one client, `@ofocus/sdk`.
  032's route table (`notes/integrations.md`) lists 22 needs, and only
  Calendar and OmniFocus go through a typed SDK. The rest are hand-written:
  Govee over HTTP, Music, Mac settings and key presses, audio, hook files.
  Those routes are where the new plumbing is.
- **Confirms option A (a client-derived input boundary).** 032 wrote one,
  unprompted: `EventInput = Pick<CalendarEvent, …>` and a `CalendarClient`
  with only the event payload narrowed (`src/sources/calendar.ts:63-72`). It
  cost 4 seam lines and kept the real call checked. Where the deck used a
  typed SDK (Calendar, OmniFocus) it paid far less for stand-ins than where it
  wrote the client itself.
- **Contradicts "no consumer" for option B (a source-data type).** The deck
  wrote `type Data<S> = S extends Source<infer D> ? D : never` twice, on its
  own: once in `src/state/meeting.ts:14`, once in `test/data.ts:24`, with
  eight aliases using it. That is the concrete consumer the earlier research
  asked for. It is still only two lines of plumbing; the gain is that an
  agent stops writing conditional types.
- **Confirms keeping explicit source names (option C).** Each of the eleven
  sources names itself. The reasons in `source.ts` still hold.
- **Narrows option D (input decoding).** The earlier rejection was about
  typed SDK answers, where a shape check comes too late. 032 has the other
  case: untyped JSON whose structure *is* the report, or nearly. Hook files,
  OmniJS rows the SDK types as `unknown`, the deck's own records, and Govee's
  device list all decode with hand-written `isObject` and `typeof` checks.
  Core already checks every report against its shape at runtime
  (`schemaViolations`, `packages/core/src/schema.ts`), so a reader for that
  case is narrow. It is weighed below, and it does not reverse D.
- **Extends option F (startup defaults).** The earlier research was right
  that a framework call replacing `started()` removes no line. At
  whole-deck scale, the 139 bare `started()` lines are 17% of all test
  plumbing. A test-runner fixture, written in the deck, removes them with no
  framework change (options under T2).
- **Confirms "secrets once per group", with a cost.** Group-level `secrets`
  and `exclusive` produced seven extra action groups (about 21 lines). Each
  exclusive group is a real cancellation domain, though: dial 3 must not
  cancel dial 4. That makes them a degree of freedom, not an absorber's miss
  (see D).
- **Confirms open question 13's residue.** `_none: void` appears in
  `src/sources/govee.ts:576`, `:580` and `src/sources/mac.ts:440`: three
  lines, as predicted.

## Each cause against the capability test

Each subsection answers three things. If the framework absorbed this cause,
what would that look like? Would any deck lose power, and which deck? What
are the options? "Lines" are estimates of what would leave 032's scrutinized
lines, not forecasts of a score.

### A and E. Client decoding and command scaffolding (320 source, most of T1 and T3)

**Absorbed, it looks like** a typed client per app that answers in the app's
terms: Music's state and position as fields, a key press as a call, a Govee
light as a record. The deck's source keeps choosing which fields matter and
what they mean to a key.

**Power lost:** none, provided the client exposes the whole answer rather
than a deck-shaped projection. The counterexample is a deck that needs a
field the client leaves out: a Govee strip's per-segment colours, or a
calendar attendee list. So the client must be general. Core must not become
the client, because that would put app names and field names in
`@liquideck/core`, which [the remaining-plumbing boundaries](remaining-plumbing.md#recommendation-and-responsibility-boundaries)
rule out.

The deck's own route notes (`notes/integrations.md`, table 1) say why route 1
was skipped for each need:

| Need | `macts` 0.2.0 gap the agent recorded | 032 lines it cost (est.) |
| --- | --- | ---: |
| Music state, title, position, loved | `@macts/music` has no current-track, position, state or loved getters | ≈45 source (`READ_SCRIPT` 24, parsing and failure ≈20), ≈26 test |
| Key presses (⇧⌘5, ⌃⌘Q, meeting keys) | `@macts/system-events` `keystroke(using?)` takes no key | ≈8 source |
| Dark mode | `@macts/system-events` types `Appearances` but no operation reads or sets it | 0 (the one line is intent) |
| Calendar response and date range | `@macts/calendar` gives neither | ≈0 (the deck used `@appkit/apple-calendar`, a typed route) |
| OmniFocus Due Soon | no script operation | ≈0 (the deck used `@ofocus/sdk`) |

Govee (74 A and E lines, plus 131 stand-in lines in its test) has no package
the guide names, and the agent found none that targets the current API.
The Claude hook files are a format the user's own hooks write, so their
field mapping sits nearest to intent of anything here (the audit puts about
20 such lines on the boundary).

| Option | Framework cost | Removes from 032 (est.) | Legibility |
| --- | --- | --- | --- |
| **Leave in deck code** | none | 0 | The design is buried in clients. A reader finds `set volume input volume 0` among `tell`/`end tell` lines. |
| **Close the recorded `macts` gaps upstream** (route 1 gets the operations) | none to LiquiDeck. It is work in `macts`, and a deck on `macts` needs its server and a scoped key until the in-process mode lands | ≈55 source, ≈26 test | The source shows the call and the meaning, not the script |
| **LiquiDeck ships app clients** (Govee, Music…) | a package per app, kept current with each app. Outside the phase's goals ("shipping OmniFocus support as a product" is a non-goal) | up to ≈150 source, ≈150 test | Best for the reader, but it makes LiquiDeck an integrations vendor |
| **The guide records vetted routes and their gaps** | guide entries only, held by `check:integrations-guide` | 0 lines now; saves the next agent's search | Better research, same code |

Recommendation: the gap list above is upstream work for `macts`, not a
framework ticket. The guide gains entries for what 032
learned (Music, System Events, Govee). LiquiDeck ships no app clients.

### E, the framework's share: the plugin's `PATH` and bundling (24 and 9 lines)

Two pieces of E are not about any app.

- **The restricted `PATH`.** The plugin runs with
  `PATH=/usr/bin:/bin:/usr/sbin:/sbin` (BRIEF, "Plugin runtime"). The deck
  searched two Homebrew prefixes for `SwitchAudioSource`
  (`src/sources/audio.ts:56-70`) and four places for `herdr`
  (`src/sources/claude.ts:169-182`): 15 source lines and about 9 test lines
  for the fallbacks (`test/audio.test.tsx:124-134`). **Absorbed:** the plugin
  starts the deck with a `PATH` that includes the usual user tool
  directories (`/opt/homebrew/bin`, `/usr/local/bin`, `~/.local/bin`,
  `~/.cargo/bin`), or the user's login-shell `PATH` captured when the deck is
  pushed. **Power lost:** none. A deck that must pin one binary still names
  its absolute path. The risk is the reverse: a wider `PATH` finds a binary
  the author did not expect. The captured login `PATH` is truer to what the
  user sees; the fixed list is more predictable. Leaving it as is costs every
  deck that uses a Homebrew tool the same search.
- **Bundling a dependency that finds its own files.** `@appkit/apple-calendar`
  locates its Swift helper through `__dirname`. The packed bundle supplies a
  `require` (`REQUIRE_SHIM`, `packages/plugin/src/pack/stage.ts:37`) but no
  `__dirname`, so the deck sets globals before every fetch
  (`src/sources/calendar.ts:156-166`, `:174`): 9 lines. **Absorbed:** the
  packer handles such a dependency itself, whether by defining
  `__dirname`/`__filename` for it, keeping it external with its files, or
  refusing it at pack time with a message. **Power lost:** none. This is a
  defect class, not a design choice, and no counterexample exists. It needs
  a check on current `main` and a regression test before anyone calls it
  fixed; whether the deck's workaround even works once packed was not
  verified here.

### R. Deck-owned records (44 source lines, ≈80 with what they bring)

The model's rule: anything that changes the world and must later be undone
lives in the world, as data. The legibility design gives the focus timer as
its example: the end time is written by an action and read back by a
source. For things only the deck knows, the world has no app to hold them.
In 032 that meant the focus timer, follow-the-sun, the lights-off timer,
which `caffeinate` is the deck's, the believed Do Not Disturb state and the
mic level to restore. So the agent built a store: JSON files in
`~/.liquideck/` (`src/sources/system.ts:37-60`), a decoder per record
(`src/sources/govee.ts:425-431`, `src/sources/mac.ts:145-149`,
`src/sources/focus.ts:35-42`), four sources that poll local files on chosen
cadences (5 s and 10 s), and an in-memory stand-in in three test files.

It also wrote every change twice. `pauseFocus` writes the record in its run
and states the same value again in `expect` (`src/sources/focus.ts:98-99`);
`cancelLightsTimer` does the same (`src/sources/govee.ts:637`).

**Absorbed, it looks like** a record the framework keeps: declared with a
name, a shape and a starting value; read by keys like any source, through
`view.data`; changed by an action, where the expected change and the write
are one statement; kept across a replug and a plugin restart; held in memory
by the test deck and served like a source.

**Power lost:**

- A file another program also writes (the Claude hooks' session files) is
  not deck-owned. It stays a source over a file, so nothing is lost.
- A record whose truth must be checked against the world keeps that check
  in deck code: is the `caffeinate` pid still alive, has the sun loop ticked
  in the last 15 minutes (`src/sources/mac.ts:154`,
  `src/sources/govee.ts:429`). Those lines are already intent.
- A deck that wants other tools to read its state (a shell prompt showing
  the focus timer) needs the record's location documented. If the framework
  hides it, that deck loses something.

So no power is lost if records are readable inside any source's fetch and
their storage location is documented.

| Option | Framework cost | Removes from 032 (est.) | Legibility |
| --- | --- | --- | --- |
| **Leave in deck code** | none | 0 | The reader has to follow file names, decoders and a polling source to learn that "the timer ends at 11:10" |
| **A framework record** (proposed concept 1) | one concept and its runtime: storage location, write path in a run, the test deck's behaviour, what staleness means (never stale, or stale only when storage fails) | ≈44 R source lines, 4 cadences, ≈4 seam fields, `expectRecord`, ≈26 test stand-in lines: **≈80** | The record and its change are said once, in the deck's terms |
| **A shared record helper taught by deck-kit** (no API: the deck-kit example ships a `records.ts`) | a teaching change and an example the structural check holds | ≈25 (the store and stand-in, written once instead of per deck) | Still a file, a decoder and a polling source per record |

Recommendation: the framework record. It answers a question the model
already asks and leaves unanswered.

### S and T1. Test seams and client stand-ins (37 source, 257 test)

The test deck runs no action and fetches nothing, so every source's logic
takes its world as parameters (`*With(…, deps)`), and every test builds
stand-ins for it. That family (S, T1 and the forwarding lines in D) is about
320 lines, the largest in the run.

**Absorbed, it looks like** the world owning I/O: a fetch and a run receive
`exec`, `fetch`, file reads and records from their context, and the testing
library runs a real fetch or run against scripted answers.

**Power lost:** a deck whose SDK spawns its own processes (`@ofocus/sdk`,
`@appkit/apple-calendar`) cannot route that through `context.exec`, so it
still needs client injection: two ways to do one thing. And the BRIEF's
"the test deck runs no action and fetches nothing" would change from a rule
of the test deck to a rule of its I/O. That is a model change, and one run
is not enough evidence for it.

| Option | Framework cost | Removes from 032 (est.) | Legibility |
| --- | --- | --- | --- |
| **Leave the seam in deck code** (today's teaching: source logic on explicit client answers) | none | 0 | Explicit; every stand-in is visible |
| **World-owned I/O capabilities** | a new I/O surface in core's contexts and a fetch/run harness in testing; reverses a BRIEF rule | ≈120 (generic recorders, seam types, hand-offs). Simulated app behaviour stays | One way to reach the world, but it hides an SDK's own I/O |
| **Shrink the seam by removing what needs it** | records, a typed client, the `PATH` change | about 26 (records), 26 (Music), 9 (`PATH`) of T1 | Same seam, fewer stand-ins |

Recommendation: leave the seam. Let records and upstream clients shrink it.
Revisit only if a second whole-deck run shows the same family at this size.

### T2. Test-deck wiring (330 test lines)

Four separate things:

1. **Start lines (193).** 139 are a bare `const live = await started();`.
   The world each test starts in is intent; the line is not. **Absorbed, in
   the deck:** a runner fixture made once in `test/world.ts` (Vitest's
   `test.extend`), so a test takes `{ live }` and only a different world
   calls `startDeck`. **Power lost:** none. A test that needs another clock
   or another serving still says so. **Cost:** a Vitest idiom in deck-kit's
   teaching; `@liquideck/testing` stays runner-free (it depends on core
   only). **Removes** ≈130 lines. **Legibility:** the default world moves
   from a named helper to the fixture. It was already implicit in
   `started()`.
2. **The probe deck (42).** Sources and their actions belong to the curator,
   who does not write keys, so the curator built a bare deck to observe what
   a source reports and what an action expects (`test/probe.tsx`,
   `test/govee.test.tsx:656-672`). That is the role split showing through a
   gap in the test deck. **Absorbed:** the test deck reports a source's
   reading directly and accepts effects to deliver as a press would, so a
   curator's test needs no key (proposed concept 2). **Power lost:** none;
   key tests are untouched. **Removes** ≈45 lines, and it removes invented
   probe texts such as `on82` from assertions.
3. **Advancing by cadence (31).** `serve` and `fail` take effect at the next
   fetch, so tests import each source's cadence to reach it, and
   `OMNIFOCUS_CADENCE_MS = 30_000` exists although 30 s is the default
   (`src/sources/omnifocus.ts:41-42` says tests read it). A "next fetch now"
   verb would swap one line for another, net zero. **Leave**; deck-kit
   should say a default cadence is written only when the design has a
   reason.
4. **Flipping to a page after start (27).** A `page` option on
   `startDeck` would save about 20 lines. It is a second way to choose the
   starting page beside `DeckSpec.start`. **Leave**; the deck's `onHome`
   helper already absorbs most of it.

### B. Shapes and the types beside them (93 source lines)

**Absorbed, it looks like** the framework inferring the shape from the
fetch's TypeScript type. **Power lost:** yes. Types are erased, so the
runtime check of every report and the published JSON Schema would go. The
counterexample is this deck's Claude source: its hand-decoded hook files
have no other check at the boundary. So the 45 shape lines are a real
degree of freedom: they are the data route's fields.

The 11 lines that restate a shape as a type can go today with the existing
`DataOf`: `Session` and `SessionState` in `src/sources/claude.ts:35`,
`:47-54`, `FocusRecord` in `src/sources/focus.ts:29-32`, `PlayerState` in
`src/sources/music.ts:76`, and `Status` in `src/sources/calendar.ts:45`.
That is a teaching change. The two hand-written source-data extractors (see
"How this extends") would become one public type (proposed concept 4):
2 lines removed, and no more conditional types written by agents.

### C. Read copy-throughs and key glue (102 source lines)

**Absorbed, it looks like** a key bound straight to one source, with no
`read`. **Power lost:** yes. The meeting row, the Claude slots and the focus
key each read a source, UI state and the clock together. A single-source
shorthand would be a second way to say `read`, which the simplification pass
deliberately made the one way. **Leave.** One teaching note: `read` may
return the reading itself (`read: (view) => view.data(audio)`), which
removes the two-line copy-and-return pattern (`src/keys/audio.tsx:52-53`,
`src/keys/toggles.tsx:27-28`, `:80-81`): about 10 lines.

### D. Registration, action groups and hand-offs (85 source lines)

Explicit names stay (see above). Action groups are cancellation and secret
domains: `startFocus`, `pauseFocus` and `resetFocus` share one so a pause
cancels the start's wait, while dial 3 and dial 4 must not cancel each
other. Collapsing groups to per-action options would lose that, as the focus
group shows. **Leave.** A source-scoped client factory (handing actions
`client` instead of `secrets`) would shorten the eleven
`clientOf(secrets.goveeApiKey)` calls but remove no line.

### F. Defensive paths and invented failure text (78 source lines)

The policy is a degree of freedom. Away tries every step and reports all
failures (`src/sources/mac.ts:419-433`); focus start stops at the first
(`src/sources/focus.ts:74-82`); the flash restores the bar even after a
failed flash. A framework policy would lose one of those. **Leave.** One
teaching note: do not validate values the deck's own code built (bundle ids,
sound names, colours it wrote itself:
`src/sources/mac.ts:296-301`, `:393`, `src/sources/govee.ts:234`,
`src/sources/omnifocus.ts:179`). That is about 8 source lines and about 6
test lines. Failure text the ask quotes stays intent.

### G. Agent-chosen cadences (12 source lines)

`cadenceMs` is already optional with a 30 s default (`DEFAULT_CADENCE_MS`,
`packages/core/src/source-client.ts:158`). The counterexamples are in this
deck: Claude's 2 s, so a permission prompt reaches its key quickly, and
Govee's 60 s, set by the ask's API budget. **Leave.** Four of the twelve
belong to record-backed sources and go with records. The audit counts the
other unrequested cadences as plumbing; if they are intent, that is the
+14-line boundary it names.

### J. Run orchestration (37 source lines)

The loop's tick bookkeeping, `caffeinate`'s pid, pauses between key presses
and debounce waits are each one deck's choice, and the framework's `after`,
`exclusive` and `signal` already carry the general part. The in-order queue
(`inTurn`, `src/sources/system.ts:68-74`, used for the mic and seeks) is the
one generic piece. A "runs in order" group option would remove about 8
lines, and it adds a mode beside `exclusive`. **Leave** until a second deck
needs it.

### K and L. Helpers and picture layout (79 source lines)

Pixel placement, the strip's hour grid and drawn glyphs are the deck's
pictures: a real degree of freedom. Two pieces are generic, and core lacks
them:

- **Fitting text to a key** (`wrap` and `cut`, `src/keys/text.ts:43-77`,
  19 lines). Core's `Words` takes one string and `Lines` takes lines already
  broken.
- **A marquee** (`src/keys/scroll.tsx`, about 18 lines). The legibility
  design names a marquee as one of the deterministic ways to show a long
  title, but core has no part for it.

**Absorbed:** `Words` or `Lines` fits text to a line count with an ellipsis,
and a marquee part scrolls on the clock (proposed concept 3). **Power lost:**
none, if exact breaks stay possible by passing `lines`. **Removes** about 37
lines. The colour conversions (`hueToHex`, `hueOf`, 12 lines) are one
deck's need: **leave**.

## Recommendation

Ordered by lines removed in 032 per new public concept. Items with no new
concept come first.

| # | Change | Owner | New public concepts | Removes (est.) |
| --: | --- | --- | --: | ---: |
| 1 | The packer handles a dependency that finds its files through `__dirname` (verify on `main`, regression test first) | plugin | 0 | ≈9 |
| 2 | The plugin's `PATH` includes the user's tool directories | plugin runtime; changes a BRIEF fact | 0 API, one runtime decision | ≈24 |
| 3 | Teaching: a runner fixture for the default test world | deck-kit | 0 | ≈130 |
| 4 | Teaching: `DataOf` instead of restated types; `read` returns the reading; no self-validation; omit a default cadence | deck-kit | 0 | ≈35 |
| 5 | Close the recorded `macts` gaps (Music getters, key presses, appearance); record 032's routes in the guide | `macts` upstream; the guide | 0 in LiquiDeck | ≈80 |
| 6 | **A framework record** for the world the deck owns | core, testing, plugin | 1 | ≈80 |
| 7 | **A source's reading and an effect delivered without a key** on the test deck | testing | 1 (two members) | ≈45 |
| 8 | **Text that fits a key, and a marquee** | core (JSX parts) | 2 | ≈37 |
| 9 | **A public source-data type** | core (type only) | 1 | ≈2 |

Items 3 and 4 change what deck-kit teaches, so they are instrument changes:
they need the scenario's instrument log updated before the next baseline,
and any score after them is not comparable with 032. Items 1 and 2 change
nothing an agent writes against, but item 2 changes a fact the BRIEF states.

Not recommended: LiquiDeck-owned app clients; world-owned I/O
capabilities; single-source key bindings; per-action exclusivity; a "next
fetch" test verb; a `page` start option; a shape reader for untyped JSON
(below).

**The shape reader, held back.** Reading unknown JSON as a shape's data
(core's existing report check, exposed, with ISO strings read as dates)
would remove about 25 decoding lines after records land: the hook files'
type checks (`src/sources/claude.ts:115-136`, about 13), OmniJS rows
(`src/sources/omnifocus.ts:88-97`, about 6) and Govee's device list. It
would give `"date"` two meanings, a `Date` in a report and a string in the
reader, which [the date contract](../date-parsing.md) and the earlier option
D took care to avoid. It is worth a decision only if records do not land, or
a second deck shows the same pattern.

## Proposed new public API and concepts

**For a product decision before any ticket.** None of these is accepted by
this document. Each needs its name chosen through API review and a
deliberate pre-1.0 pivot: no aliases, no "v2", and no second spelling left
behind.

1. **A framework record (core, testing, plugin).** World data the deck
   itself owns. It is declared with a name, a shape and a starting value,
   read through `view.data` like a source, and changed by an action whose
   expected change is the write. It survives a replug and a restart. The
   test deck holds it in memory, served like a source. Decisions it needs:
   - Is a record a kind of source or its own concept beside sources and
     feeds?
   - Where does the plugin keep it, and is that location documented for
     other tools?
   - How does a long-running run write to it mid-run (the sun loop's tick)?
   - Can a record ever be stale, or fail to load?
   - What happens to a record whose shape changed between deck versions?
   Rejected alternative: a deck-kit example store.
2. **Observing and driving sources without a key (testing).** `TestDeck`
   members that return a source's current reading (value, stale, expected,
   missing secret) and that deliver effects as a press would, recorded in
   `fired`. This is for the curator, who tests sources and actions but owns
   no keys. Decisions: whether delivering effects without a control is a
   power tests should have at all, and the members' names.
3. **Text that fits, and a marquee (core JSX parts).** `Words` or `Lines`
   fit text to a given number of lines, ending with an ellipsis, and a
   marquee part scrolls text that does not fit, timed by the clock.
   Decisions: whether fitting is a prop of the existing parts or a new
   part; how width is measured without fonts (032 used a fixed glyph ratio,
   `src/keys/scroll.tsx:12-15`); and the marquee's timing.
4. **A source-data type (core, type only).** A public type giving the data
   of a `Source<Data>` (including a feed's stamped list), independent of
   `DataOf<Shape>`. This is option B of the remaining-plumbing research,
   now with two consumers in 032. `DataOf` keeps its meaning.

Not API, but decisions all the same: item 2's `PATH` (fixed list or captured
login `PATH`), and item 5's `macts` work, which lives in the project owner's package.

## Limits

- **One run, one subject.** Every count is from whole-deck 032, written by
  one agent from one ask. A cause that is large here may be small in another
  deck; Govee alone is 468 of the 1704 lines.
- **Intent share is a judgment.** The audit puts the plausible range at
  about 55–65%. Its largest boundary groups are unrequested cadences (+14 if
  intent), hook and EventKit field decoding (about 20) and text coordinates
  (about 5). Moving them would change the A, G and L counts here, not the
  recommendation.
- **The causes are this document's reading.** One reader assigned them,
  with rules and line corrections; another reader would move some lines
  between neighbouring causes, mostly A, E and F. The totals by file and by
  side are exact; the splits within a file are not.
- **"Removes" is an estimate** of 032 lines, not a prediction for a future
  run, and not a count of safely deletable lines. Several estimates overlap
  (records and the Music client both shrink T1); the table does not double
  count them, but the overlaps are approximate.
- **No causal or phase-exit claim.** Nothing here says why the agent wrote
  what it wrote, that a change would raise a score, or that the phase is
  closer to exit. Nothing was run on hardware, a live app, a real account or
  OmniFocus. No evaluation, paid run or model call was made for this
  document.
