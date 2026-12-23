# More Stream Decks: where the MVP line falls

**Design, begun 2026-12-23.** Mike's direction: LiquiDeck should support older
Stream Decks, and must not require a touch strip. Today it supports one model.
This note says what varies between models, what in the code assumes one, and
where to draw the line between "the + XL MVP" and "general support". It
proposes; nothing here is built or approved. Facts about other models come from
[the hardware research](elgato-hardware-and-prior-art.md) (desk research, no
hardware). Facts marked *unverified* need a device or a profile export first.

## 1. The short answer

- **Draw the line at the code, not at the model list.** Make the device a value
  the deck is mounted on, instead of a constant core imports. Do that now,
  while only one model exists, because every new feature that reads `DEVICE`
  makes the later change larger. This is a refactor with no behavior change.
- **Ship models one at a time, each gated on a hardware observation.** The
  first second model should be the 15-key Stream Deck (device type 0): Mike has
  one, it has no dials and no strip, so it proves the "no touch strip" rule.
- **A deck stays written for one model.** `DeckSpec.device` already names it.
  A deck that adapts to several grids is a separate, later question (section 6).
- **Support in tiers**, so the list of models is a table, not a promise:
  keys-only grids first, dial-and-strip models next, the odd shapes last or
  never.

## 2. What varies

From the research table (Elgato HID docs and two direct-HID libraries):

| Model | SDK type | Keys | Key px | Dials | Strip | Tier |
|---|---|---|---|---|---|---|
| Stream Deck (15-key, MK.2, Scissor, Module) | 0 | 5 × 3 | 72 | 0 | none | 1 |
| Stream Deck Mini (and Module) | 1 | 3 × 2 | 80 | 0 | none | 1 |
| Stream Deck XL (and Module) | 2 | 8 × 4 | 96 | 0 | none | 1 |
| Stream Deck + | 7 | 4 × 2 | 120 | 4 | 800 × 100 | 2 |
| **Stream Deck + XL (today)** | 13 | 9 × 4 | 112 per HID docs, 144 in core | 6 | 1200 × 100 | 2 |
| Neo | 9 | 4 × 2 | 96 | 0 | infobar and two touch keys | 3 |
| Studio | 10 | 16 × 2 | disputed | 2 (sides) | none | 3 |
| Pedal, Mobile, Galleon, Corsair, SCUF | 3 to 12 | not a key grid, or unconfirmed | | | | not planned |

Four things vary: the key grid, the key image size, the dial count, and
whether a strip exists. One fact helps: the + strip is 800 px for four dials
and the + XL strip is 1200 px for six, so each slice is **200 × 100 on both**
(computed from the research table; *unverified* on a +). Strip slicing code
need not change for tier 2.

The 15-key's three older siblings (original, MK.2, Scissor Keys, Module) report
the same type, so one entry covers them. The SDK's `DeviceInfo` carries only
type, name and grid size, never dials or strip, so the lookup table in
`packages/core/src/device.ts` stays the source of dials and strip.

## 3. What assumes one model today

Read at the head of this branch, `packages/*/src`:

- `device.ts`: `DeviceType` is the literal `13`; `deviceFacts` has one entry.
- `layout.ts`: `export const DEVICE = deviceFacts(STREAM_DECK_PLUS_XL)`, and
  `DeckSpec.device` is typed `typeof STREAM_DECK_PLUS_XL`, so a deck cannot
  name another model.
- `runtime-drawing.ts`, `runtime-layout.ts`: loop over `DEVICE.keys` and bound
  placements by it. About 15 `DEVICE` references across core.
- `draw/parts.ts`: `KEY_SIZE`, `SLICE_SIZE` and `STRIP_SIZE` are module
  constants read from the + XL. Text fit (`draw/fit.ts`) is sized from them.
  This is the largest change: pictures become a function of the device.
- `DeckSpec.dials` is `Partial<Record<DialNumber, Dial>>` with `DialNumber`
  1 to 6, and `strip` is optional but nothing says a device may lack one.
- `plugin/manifest.ts`: one profile for device type 13
  (`APP_DEVICE_TYPES` has one entry). `pack/stage.ts` slices the strip from
  the + XL facts.
- `stream-deck-app` (`profile-layout.ts`, the emulator), the simulator and the
  test deck all reach the grid through those constants or facts. The count of
  files to touch in them is *unverified*; a first pass should grep, not trust
  this list.
- deck-kit teaches "six dials" and uses `STREAM_DECK_PLUS_XL` in examples. Issue
  600 is the same gap from the user's side: nothing asks which model the user
  owns.

## 4. Options

**A. Stay + XL only for the MVP.** Cheapest now. It leaves Mike's stated
requirement unmet, and each new feature that reads `DEVICE` raises the later
cost. It also leaves issue 600 open: the user still isn't told.

**B. Parameterize the device, ship models by table entry (recommended).**
Core takes the device facts at mount. `DeviceType` becomes a union, `DeckSpec`
is typed by its device, and models join the table when verified. Controls a
model lacks are a mount error with a message naming the model (a `dials` entry
on a 15-key deck), and in types where practical. No strip is a normal state:
`strip` and `dials` are simply not allowed.

**C. One deck adapts to any model.** Authors write layouts per grid or a
flow layout. This is a new authoring concept with real expressive-power cost
and no demonstrated need; no user project exists yet to show what adapting
should mean (nobody has installed LiquiDeck). Park it.

## 5. Proposed shape of B

1. `DeviceFacts` gains the capability it needs to say "none": `dials: 0` and
   `strip: undefined` for tier 1, with `keys`, `keyImageSize` per model.
2. `mountDeck` reads `spec.device`, looks up the facts, and passes them down
   instead of importing `DEVICE`. Drawing helpers take the facts (or a derived
   `Geometry`) instead of module constants.
3. `DeckSpec` types dials and strip by device: allowed only when the facts
   have them. `defineDeck` keeps rejecting what the device lacks.
4. The plugin manifest lists one profile per supported device type, and a
   deck's pack includes the profile for its own device. `profileModel` strings
   are read from a profile the app exported for that model, never guessed:
   the research found the community strings disagree.
5. The simulator and test deck take the device from the deck, so a 15-key deck
   previews and tests as a 5 × 3 grid with no dials.
6. deck-kit asks the user's model first (closes issue 600), teaches what the
   model has, and says plainly when it is not supported yet.

Public API changes (`DeviceType`, `DeckSpec`, a new exported constant per
model) mean `etc/*.api.md` reports change and the API review runs.

## 6. Where the line falls

| Stage | Supports | Gate to enter |
|---|---|---|
| 0 (today) | + XL | |
| 1 | Refactor to B with the + XL still the only model | no behavior change; existing tests pass; a test deck on a second fake model |
| 2 | + 15-key (type 0) | a hardware run: real key size, profile model string, how the app reports grid and pages, whether our profile imports |
| 3 | Mini, XL, + | each verified the same way; none owned today except what Mike has |
| Later | Neo, Studio, per-grid adapting decks | each needs its own design: a new control or a new authoring idea |

Stage 1 is the decision that costs the most to postpone. Stage 2 is the answer
to "MVP versus general": the MVP is the code that can host more than one
model, shipped with two verified.

## 7. Evidence and open facts

- Key sizes differ between sources (+ XL: 112 in the HID docs, 144 in core
  and in `parts.ts` comments). Which is right for drawing is a hardware
  question before stage 2; drawing is SVG, so the picture scales either way.
- Non-+ XL profile model strings are unknown. A Stream Deck profile export for
  each model is the only reliable source.
- The 15-key's behavior under the current plugin is being recorded by the
  hardware-test thread. This note does not depend on it, but stage 2's gate is
  that run's result.
- Whether the app reports a + or a 15-key's grid in a way our profile-layout
  code accepts is *unverified*.

## 8. Decisions for Mike

1. Do stage 1 (refactor with no behavior change) now? Recommended yes.
2. Is the 15-key the first second model? Recommended yes, since it is owned
   and exercises "no strip, no dials".
3. Confirm decks stay per-model for now (option C parked).
