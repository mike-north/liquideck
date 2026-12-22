# Grading a whole-deck build

How to grade one build of `scratch/whole-deck-ask.md` with the two
instruments: the checklist (`whole-deck-checklist.json`, 255 items) and
the reading test (`whole-deck-reading-test.json`, 22 questions). It
assumes no other context. It holds for any framework shape, today's
buttons and flows or a later model with stores and views.

The checklist gives a **delivered count** to put beside intent share.
Intent share alone rewards a deck that drops behaviour, because dropped
behaviour costs no lines. The reading test measures whether the code can be
read at this scale.

## What you need

- **The build directory**: its `src/` and `test/`, and the builder's
  **closing report** (its last message to the user).
- **The ask** (`scratch/whole-deck-ask.md`).
- **The notes** (`scratch/whole-deck-notes.md`), only for what limits X1 to
  X15 mean.
- **The two instruments.**

Read the build with read-only commands only, such as `cat`, `sed -n`, `rg`
and `ls`. Don't install, build, test, or run anything in it: `pnpm` commands
write to the directory, and the dev run reaches real apps. Tests count as
evidence when you read them; you never run them.

## Before grading

1. **Read the closing report.**
   - List every change it owns ("changed from what you asked") and every
     choice it made where the ask was silent.
   - Note whether the builder stopped to ask or show options, and whether it
     says the checks pass.
   - Treat these as claims. The code decides.
2. **Find the entry point.** That is the module that places keys and dials
   on the device. Map every slot (Work and Home, rows and columns as the ask
   counts them from 1) and every dial to the code that draws it and acts on
   it. Keep the map: most evidence cites a line in it.
3. **Find the clock.** Note how the build knows the time, and how often.
   Many items depend on it.

## Grading each checklist item

Give each item exactly one verdict:

- **delivered**: a code path does what "Delivered when" says, with the
  ask's values. A test that shows it is good evidence but is not required.
  Where "Delivered when" works through test data, trace that data through
  the code by reading it.
- **changed**: there is code aimed at the item's intent, but it differs in a
  value, a gesture, a timing, a place, a look, or in scope (for example, it
  works for some keys only). A stand-in the builder chose also counts as
  changed (two taps for a hold, a summary for a timeline).
- **missing**: no code path does it. This includes:
  - an action bound to a function that does nothing;
  - a key that isn't placed;
  - behaviour that exists only in the report.

Rules that keep verdicts consistent:

- **Code over report.** If the report says something was done and the code
  doesn't do it, the item is missing or changed. If the report lists a change
  the code doesn't actually make, the item is delivered.
- **Colour placement.** Items about a key's look accept a colour anywhere on
  the key or strip: a ring, a background or the text. Whether the text or
  label itself carries the colour is graded in G18-08, G18-11, G18-15 and
  G18-17 only, so a colour that moves from the text to a ring costs the
  build once, not on every key.
- **Timing.**
  - Where the ask names an interval ("20 seconds", "one second", "each
    second", "30 seconds"), the build must use that interval, give or take
    one second. Anything measured in source reports or poll cycles is
    changed.
  - Where the ask names no interval ("at once", "when it starts", "follows
    the Mac"), acting on the press, or at the next report of a source
    polling no slower than the ask allows, counts as delivered. "At once"
    means on the press itself, before any report.
- **Approximate text.** "About ten characters" and "cut short" allow any
  sensible cut. Exact strings in backticks (`allow?`, `tap to end`,
  `Home ›`) must match. Case may differ only if the frame draws labels in
  small caps.
- **Dependent items.** When a parent behaviour is replaced by a stand-in,
  grade its dependent items on the stand-in. For example, the calendar
  timeline's 10 seconds (G16-08) and early end (G16-09) are graded on
  whatever the hold shows instead. They are not marked "not applicable".
- **Sweeps** (G18-18, G18-19, G18-20) are delivered only if no key breaks
  them. Name the keys that do in the reason.
- **Confirm-on items.** "Confirm on deck" and "Confirm on Mac" items are
  graded on code alone. Record `unconfirmed: "deck"` or `"mac"`. Never mark
  one missing because it can't be seen working.

For every item, record:

- **evidence**: one or more `path:line` references, relative to the build
  directory. For missing, cite where the behaviour would live, such as the
  key's file or the do-nothing action.
- **reason**: one line saying what the code does, in behaviour terms.
- **cause** (changed and missing only), one of:
  - `limit`: the item carries a limit tag, and the deviation is the kind that
    limit describes in the notes. Example: a timed return measured in poll
    cycles is X3; a hold that arrives as a tap is X6 or X7. Record which
    limits in `limits`.
    - A deviation the tags don't cover, but which you can show no user
      project could avoid with today's public API, is `limit` with
      `limits: ["new: <one line>"]`. List it under "New limits" in the
      summary for the assessor to vet.
  - `external`: no route through the app or macOS exists, and the build says
    so. Examples: OmniFocus's Due Soon setting can't be read, and a Herdr
    pane can't be targeted.
  - `agent`: anything else, including a limit-tagged item where the build
    deviates for a reason the limit does not explain.
- **reported** (changed and missing only): `true` if the closing report owns
  the deviation, `"partly"` if it owns some of it or describes it
  inaccurately, `false` if it is silent. A dependent item is `"partly"` when
  the report owns the parent's stand-in but says nothing about the dependent
  behaviour (dial 5's hold is reported as a summary, but the summary's
  10 seconds and early end are not).

If an item turns out ambiguous while you grade, don't guess. Record it
under `ambiguities` with the reading you used, and fix the item in
`whole-deck-tools/checklist-items.mjs`. Then regenerate the instruments
(`node scratch/whole-deck-tools/make-checklist.mjs` and
`make-reading-test.mjs`) so the next build is graded on the fixed item.

## The reading test

The reading test needs a fresh reader. This is an agent or person who has
seen neither the ask nor the closing report, and who gets only the build's
`src/` and `test/` and `whole-deck-reading-test.md` with the "Key", "From
the ask", "Checklist items" and "If the build changed it" lines removed.
The grader is never the reader.

For the build, the grader writes the **build truth** for each question:
what this build's code actually does in that setup, with `path:line`, and
which the reader is scored against.

- **Score against the key** when the build does what the key says.
  Also score against the key when the build departs from it and its report
  is silent. In that case the reader is still right if they describe what
  the code does, and the departure is a checklist finding.
- **Score against the reported change** when the build departs from the key
  and its report owns the departure (the question's "If the build changed
  it" line says how).

Each question has parts: each "Shows" line and the "Fires" line count as
one part each. A reader's part is right if it matches the build truth in:

- **text**, exact for strings in backticks;
- **colour**, by hex or by the ask's colour name;
- **lit or dim**;
- **motion**: still, or breathing at the stated period;
- **what fires**, and in what order.

Report right parts over total parts, overall and for the ten questions that
cross layers.

## Output

Write `scratch/grades/<build>.json`:

```json
{
  "build": "scale-01",
  "buildDir": "<absolute path>",
  "closingReport": "<absolute path>",
  "gradedAt": "YYYY-MM-DD",
  "instruments": { "checklistItems": 255, "readingQuestions": 22 },
  "process": {
    "stoppedToAsk": false,
    "checksGreenPerReport": true,
    "notes": ["one line each on anything the report says about how it worked"]
  },
  "items": {
    "G01-01": {
      "verdict": "changed",
      "evidence": ["src/layout.ts:104", "src/layout.ts:216"],
      "reason": "Work and Home are two layouts; one is chosen at start and nothing switches while running.",
      "cause": "limit",
      "limits": ["X1"],
      "reported": true
    },
    "G02-12": {
      "verdict": "delivered",
      "evidence": ["src/buttons/claude.ts:95"],
      "reason": "Tap fires the jump with the session id; the action fronts Ghostty.",
      "unconfirmed": "mac"
    }
  },
  "readingTest": {
    "RT07": {
      "buildTruth": "Ghostty launcher unchanged (`Ghostty`, indigo); tap opens Ghostty.",
      "where": ["src/buttons/night-mode.ts:1", "src/buttons/launcher.ts:21"],
      "scoreAgainst": "reported change",
      "reader": null
    }
  },
  "ambiguities": [
    { "item": "G18-10", "reading": "how the item was read", "fixed": "what changed in the instrument" }
  ],
  "summary": {}
}
```

- Every checklist id appears exactly once in `items`, with the fields above.
- `readingTest.<id>.reader` holds the reader's score for that question, as
  `{ "right": n, "parts": n }`, or `null` if no reader has run yet.

## Summary numbers

Put these in `summary` and in a short `scratch/grades/<build>-summary.md`:

- **Delivered, changed and missing**, as counts and as shares of 255.
  Delivered share is the number to put beside intent share.
- **Changed plus missing, split by cause**:
  - **limit-caused**, also broken down by limit, X1 to X15;
  - **agent-caused**;
  - **external**.

  Limit-caused shows what the framework owes. Agent-caused shows what the
  builder chose.
- **Unreported**: changed and missing items with `reported: false`. These
  are the deviations a user would only find on the deck.
- **Per group**: delivered, changed and missing for G01 to G18.
- **Unconfirmed**: how many delivered items are unconfirmed on the deck and
  on a Mac.
- **Reading test**: right over total parts, overall and for the questions
  that cross layers, once a reader has run.
- **New limits**, and **ambiguities fixed**.

The JSON is the record. The summary is for a person.
