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
- **Ship models by table entry, with a stated confidence for each.** Mike owns
  only a 15-key (early generation) and a + XL (late generation), which stand in
  for the rest as far as section 8 says; a hardware run per model is not possible. A model is *hardware-verified* (those two) or *facts-only* (everything
  else, built from Elgato's published facts and run on the emulated app). The
  first second model is the 15-key (device type 0): it has no dials and no
  strip, so it proves the "no touch strip" rule on real hardware.
- **A project is written once and laid out per model.** Keys, dials, sources,
  actions and containers are model-independent; only the layout (which control
  sits where, which dials, which strip) is per model. A project exports one
  layout per model it supports (section 6). A model with no dials or strip
  simply gets a layout without them.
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

Read before stage 1. Stage 1 has since landed the core part: core takes the
device's facts from the deck, `DeckSpec.device` is a `DeviceType`, and parts
size themselves from the drawing deck's device. `packages/*/src` as it was:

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

**C. One deck file that adapts itself to any model, at run time.** Authors
write a flow layout and the runtime places things. This is a new authoring
concept with real expressive-power cost: nothing shows what automatic placement
should do with a dial control on a deck with no dials. Not proposed. Option B
gets the reuse Mike wants (section 6) without it: the reusable part is the
controls, the per-model part is a short layout.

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
   the research found the community strings disagree. Section 8 says when the
   field may be left out.
5. The simulator and test deck take the device from the deck, so a 15-key deck
   previews and tests as a 5 × 3 grid with no dials.
6. deck-kit asks the user's model first (closes issue 600), teaches what the
   model has, and says plainly when it is not supported yet.

Public API changes (`DeviceType`, `DeckSpec`, a new exported constant per
model) mean `etc/*.api.md` reports change and the API review runs.

## 6. One project, several models

Mike's constraint: something built with LiquiDeck should be useful across
decks. The code already points that way. In `examples/sample-deck`, every key
and dial is its own module under `src/keys/`, and `src/deck.ts` is, in its own
words, "the only module that places controls." The proposal makes that
separation the rule and lets a project have more than one layout.

**The requirement (Mike, 2026-12-23).** A project has two parts: the
*controls* (the buttons and their behavior) and a *layout* (the mapping of
controls onto one device). Supporting a new device must mean writing a
layout, never reworking the controls. Everything below is judged against
that: if adding a model forces an edit in the controls, the design has failed.

**The split.**

| Reusable across models | Per model |
|---|---|
| Keys, containers, dials, strip layers | Which control sits at which row and column |
| Sources, kept sources, actions, reactions, undo | Which pages exist and what is on them |
| Styles | Which dials and whether a strip layer is used |

**How a project serves several models.** The project exports one deck per
model it supports, each made by `defineDeck` with its own `device`. The plugin
installs the profile for the device the app reports and mounts the matching
deck. Because a layout is just TypeScript, authors share work without a new
framework concept: a function from device facts to a deck spec, called once
per model. The core change is only to export `deviceFacts` and the device
constants (already public) and let `defineDeck` accept any known device.

```ts
const layouts = [STREAM_DECK, STREAM_DECK_PLUS_XL].map((device) =>
  defineDeck({ device, pages: pagesFor(deviceFacts(device)), ...dialsFor(device) }),
);
```

**Selection and lifecycle are not decided.** Today a project has one default
deck, the pack makes one profile, and the surface mounts one deck whose slots
are keyed by control ID, so key (0, 0) on two devices would collide. Two ways
to choose a layout:

| Option | Gain | Cost |
|---|---|---|
| A thin entry file per model, each packed and installed as its own plugin | no runtime change | an author with two decks installs twice, and the two compete for one plugin identity, which needs solving |
| One install holding every layout, chosen by the reported device type | one install, follows the device | discovery of several decks, one profile per model, slot keys that include the device |

One device at a time is the proposed scope; two decks plugged in at once is out.
Either option needs tests for replug, restart with kept data, a push with
pending work, and reinstall on a different model. Kept data is stored per
installed project, so whether a new model inherits it is a storage decision to
make before stage 2.

**Controls that need a dial or strip on a model without one.** Reusable
controls come in two kinds. Keys and containers need only keys, so they work
anywhere. A dial or strip layer needs hardware that a keys-only model lacks, so
it cannot be "laid out" there. Rules:

1. A layout for a keys-only model cannot list `dials` or `strip`.
   `defineDeck` throws naming the model, rather than silently dropping them.
   Dropping would let a deck ship with a control the user can never reach.
2. A dial-only behavior needs a key stand-in on a keys-only model. The AV dial
   in the sample is one control (turn and press) that a keys-only layout would
   replace with, say, two keys and a toggle, in the layout and reusing the
   dial's behavior (see the requirement check below). That is author work the
   framework does not guess at. A later helper could build the stand-in from the dial's
   own spec, but nothing shows the need yet.
3. What a strip layer shows (the calendar timeline) has no home on a keys-only
   model; the author picks a key, a container or nothing.
4. Sources, kept data and reactions do not depend on layout and run
   unchanged. A reaction that fires on a state still fires on a model with no
   dials.

**Does the design keep the requirement? One place it does not yet.** Rule 2
above says a keys-only layout replaces a dial with key stand-ins. Read against
the requirement, that is a breach in today's code. The sample's AV dial
(`examples/sample-deck/src/keys/av-dial.tsx`) creates its own mode state inside
`avDial()`, and its turn and press logic is written inline. A stand-in key
("volume up", "switch mode") would need that same state, which only the dial
can reach. The author would have to edit the dial to share it, which is
exactly the rework the requirement forbids, and the edit lands in the shared
part, so it can't be done per model.

The fix is a rule for controls, plus one thing to prove in core:

- **Behavior lives outside the control that shows it.** State, sources and
  actions are declared as named pieces (here: the mode state, `setVolume`,
  `setBrightness`) that a dial, a key or a stand-in all use. A dial and the keys
  that stand in for it are then two *presentations* of one behavior. Writing a
  new model's stand-ins adds files to the layout and touches no existing
  control.
- **State sharing needs no core work.** `state()`'s contract (in
  `packages/core/src/state.ts`) says a state made at module scope is owned by
  the deck. So the mode moves out of `avDial()` into a module that the dial
  and its stand-in keys both import. That is a one-time change to the sample,
  made before any second layout, not per model.
- **A check, not just a rule.** Add a test over the sample project that
  mounts both the + XL layout and the 15-key layout from the same controls
  with no edit between them. A project that passes can support a new model
  by adding a layout.

The same test also catches the other breaches already listed under "what makes
this hard": hard-coded pixel coordinates, containers tied to grid width, and
page names that differ per layout.

**What an author does per model.** Write the layout: place the controls on
that grid, choose the dial and strip layer if the model has them, and write
stand-ins for any dial-only control. They also run the deck's tests once per
model; the test deck takes the model from the deck, so a shared control's own
tests run once and layout tests run per model. A check that every declared
model mounts (one `mountDeck` per layout) is a proposal for the testing
package.

**What in the current code makes this hard, plainly.**

- Pictures: the built-in parts (`Ring`, `Icon`, `Words`, `Lines`) size
  themselves from the mounted deck's device, so long as they are built inside
  `show` or a container's content. A tree built at module scope is sized for
  the + XL.
- Custom coordinates: a control that computes positions from the + XL does not
  adapt. The showcase deck's four-key picture
  (`examples/showcase-deck/src/keys/wide.tsx`) reads
  `deviceFacts(STREAM_DECK_PLUS_XL).keyImageSize` and uses fixed centres, so on
  72 px keys it is wrong. Shared controls with their own coordinates need the
  drawing sizes as an input, or a logical canvas that is scaled per device.
  Which of the two is open, and it must be settled before stage 2 or such a
  control would have to be edited per model, which the requirement forbids.
- Containers: a container opens a row of keys relative to a placement. How it
  behaves when the grid is narrower (a 5 × 3 grid against 9 × 4) is
  *unverified*; it needs a test on the 15-key facts, and may need the
  container to be told how many columns it has.
- Page names: `showPage(name)` is by name. A shared key whose tap returns
  `showPage("details")` mounts on a layout with no such page and fails only
  when pressed, so each layout's tests must press the keys that navigate.
- Teaching: deck-kit says "six dials" and puts `STREAM_DECK_PLUS_XL` in
  examples, so an agent following it writes a + XL-only deck by default.

## 7. Where the line falls

| Stage | Supports | Gate to enter |
|---|---|---|
| 0 (today) | + XL | |
| 1 (done) | Refactor to B with the + XL still the only model | no behavior change; existing tests pass; mounted decks on a made-up second device (`packages/core/test/draw/geometry.test.ts`) |
| 2 | + 15-key (type 0), hardware-verified, with layout selection and custom coordinates settled (section 6) | one hardware run on Mike's 15-key (section 8, level 3) |
| 3 | Mini, XL, +, as *facts-only* | facts entered and cross-checked from two sources (section 8, levels 1 and 2); emulated-app tests pass; labelled untested on hardware |
| Later | Neo, Studio, per-grid adapting decks | each needs its own design: a new control or a new authoring idea |

Stage 1 is the decision that costs the most to postpone. Stage 2 is the answer
to "MVP versus general": the MVP is the code that can host more than one
model, shipped with two verified.

## 8. Supporting a model nobody here owns

Mike has a 15-key and a + XL; a hardware run per model is not available. Three
levels of evidence, each labelled in the facts table so nothing claims more
than it has:

1. **Published facts** (grid, native key pixels, dials, strip). Take them from
   Elgato's HID docs and cross-check against a second independent source (the
   two open-source direct-HID libraries in the research). Enter a number only
   when they agree; where they disagree (Studio key size) leave the model out
   until resolved.

   Two sizes must not be confused. *Native pixels* are what the hardware shows
   (112 on the + XL). The *drawing canvas* is what core renders its SVG at (144
   on the + XL), which the app scales to the device. The facts table's
   `keyImageSize` is the canvas, so it needs no agreement with the HID number.
   What a rendering check must establish for a model is that the app scales
   our canvas to its keys without clipping or distortion.
2. **The emulated Stream Deck app** (`packages/stream-deck-app`). It hosts a
   deck on whatever slots the app reports and was written from + XL
   observations. For a new model it can run the deck's layout, page flips,
   slicing and test deck on that model's facts, which proves LiquiDeck's own
   logic is correct for the geometry. It cannot prove the *real* app behaves
   as the emulator says on that model.
3. **Hardware, on the models Mike owns.** Run the same checks on the 15-key
   and the + XL, and compare with the emulator's output for those two models.
   If the emulator matches reality on a keys-only model and a dial-and-strip
   model, that is the best evidence available that its model of the app
   carries to the others. It is evidence, not proof.

### What the two decks stand in for

Mike's working assumption: models differ mainly in button count, so one
early-generation deck (the 15-key) and one late-generation deck (the + XL)
are enough. The research supports that for the keys-only family and for the
two dial-and-strip models, and not beyond:

| Model | Stood in for by | What the two decks do not cover |
|---|---|---|
| Original, MK.2, Scissor, 15-key Module | the 15-key (same type 0) | nothing material |
| Mini, 6-key Module | the 15-key, by shape (keys only) | a 3 × 2 grid, much smaller than the 15-key's; 80 px keys; the Mini takes BMP and rotated images over HID, but the app does that, not a plugin (*unverified*) |
| XL, 32-key Module | the 15-key for behavior, the + XL for grid size | 8 × 4 with no dials: a larger keys-only grid than the 15-key, and 96 px keys |
| + | the + XL | four dials instead of six, a 4-slice strip, 120 px keys; a count change, so low risk |
| Neo | neither | an infobar and two touch keys that are not keys, dials or a strip; 7.6 adds a `"Neo"` controller. Needs its own design |
| Studio | neither | 16 × 2 keys, two dials at the sides, no strip, disputed key size. Needs its own design |
| Pedal, Mobile, Galleon, Corsair, SCUF | neither | not key grids or unconfirmed; not planned |

So "early and late generation" covers every model with keys, optional dials
and a strip in one row. It does not cover the Neo and the Studio, where the
difference is a new kind of control, not a button count; those stay out of the
supported list until designed. It also does not settle key image size, which
varies 72 to 144 px across supported models and is the one property of the
keys-only family the two decks barely sample (72 px and the + XL's).

What this cannot verify, and how to close each gap:

| Unverified for a facts-only model | Why | How to get it |
|---|---|---|
| Profile model string (`Device.Model`) | The app never reports it; community lists disagree | One profile export from an owner of that model, or a user report. Never guess it. Omitting the field is allowed only once a generated profile without it has been seen to import and activate, checked first on the 15-key |
| Real key image size and how the app scales our picture | Sources disagree on some models | Compare a 15-key screenshot of the device against a drawn key; for others, ask an owner for a photo of a test key |
| That our generated profile imports and activates | App-side behavior | Level 3 on the owned models; for others, an owner runs one command and reports |
| Page switching and strip behavior on a + | Observed only on the + XL | An owner of that model runs the existing device checks (`findings/08-device-checks.md`) |
| Timing and rendering quirks | Hardware-specific | Not obtainable without the device; accept and label |

How we get others' evidence: a short "verify my model" script in the plugin
that records the model's reported type and grid size, whether the profile
installed, and a test key, then prints a report to paste into an issue. The
first user on an unowned model becomes the verifier, and the label changes
from facts-only to verified when their report matches the emulator. This
script is a proposal, not scoped here. Until someone reports, the supported
list says which models are tested on hardware.

Also worth saying plainly: the app's own device report includes the type and
grid size at runtime, so a mismatch between the deck's declared device and
what is plugged in can be a startup error, with no hardware needed to write
it.

## 9. Decisions for Mike

Settled by Mike on 2026-12-23 (spoken, recorded by the project thread):

- The 15-key is the first second model.
- Models without a hardware run carry the facts-only label (section 8).
- Decks are not written for one model: controls are shared and each project
  exports a layout per model (section 6).

- Stage 1 goes ahead (Mike, 2026-12-23).

Still open before stage 2: how a layout is selected and what happens to kept
data across models, and how custom coordinates adapt (section 6).
