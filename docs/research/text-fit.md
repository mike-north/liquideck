# Text that fits a key, and a marquee

**2026-11-12:** The width rule shipped, and the proposed `fitLine` shipped as
`cutLine` (it only cuts; fitting also wraps and sizes). The marquee has not
shipped. The design below is retained as proposed.

**Proposal, 2026-11-12; design only.** [The source-plumbing research](source-plumbing.md#proposed-new-public-api-and-concepts)
(proposed concept 3) found that whole-deck run 032 wrote its own text
fitting and its own scrolling, about 37 lines, on a fixed glyph-width ratio
it chose itself. Three decisions stood between that finding and a ticket:
the width rule, whether fitting is a prop of the existing parts or a new
part, and the marquee's timing. This document answers them so an
implementation ticket can follow. The dated note above records what has
shipped; the marquee remains a proposal. The proposed API is collected in
[its own section](#7-proposed-public-api).

The short answer:

- **The width rule is a table of glyph widths, not a ratio.** Each glyph
  counts its advance width in Helvetica Bold, the face the SVG names
  first, taken from Adobe's published metrics for that face. Arial Bold
  has the same widths, glyph for glyph. A glyph the table lacks counts as
  one font size wide. The table is code in core, so tests, the simulator
  and the plugin compute the same lines at the same sizes. Measured on
  this Mac, a line drawn in Helvetica Bold or Arial Bold is never wider
  than the rule says, and at most 1.7% narrower. Today's single ratio
  (0.6 of the font size per glyph) lets real text overflow its line by up
  to 12% and wastes up to a quarter of the line on lower-case text. What
  the Stream Deck app actually draws with is the one thing only a device
  check can settle ([§6](#6-what-only-the-device-can-tell)).
- **Fitting stays inside the parts, with no new prop and no new part.**
  `Words`, `Lines`, `Ring` and the labels already fit their text. They
  get the better rule underneath, all at once, and `maxLines` stays the
  one knob. Text a deck draws itself gets one function, `fitLine`, which
  cuts a line to a width with `…` by the same rule, so no deck invents a
  ratio again.
- **The marquee is a prop of the two text parts: `scroll`.** It is the
  other answer to "this does not fit": instead of cutting, the line
  scrolls. `<Words text={title} scroll />` on a key and
  `<Lines lines={[title, artist]} scroll />` on a strip slice. There is
  no new part and no coordinates, and since a scrolling line spans the
  whole image, the image's own edge clips it, with no `clipPath`.
- **The marquee is an ordinary `animate` node on the deck clock, with a
  rest at each end.** It moves at 2.5 font sizes a second and rests
  1.5 s at each end. `AnimateNode` gains `dwell` for the rest. A test
  never advances it: `projectTree` reports the whole text in `texts` and
  the motion in `moves`. A scrolling control costs 16 images a second
  while it moves, 3% of the image budget, and nothing while it rests.

## Evidence

| Evidence | Location |
| --- | --- |
| The model, the clock and the frame budget | `BRIEF.md`, "The model" and "Facts from Phase 1"; `packages/core/src/clock.ts` (`BEAT_MS`, `FRAME_MS`); `packages/core/src/surface.ts` (`IMAGES_PER_SECOND`); `packages/core/src/runtime.ts:415-423` (`MOVING_PER_FRAME`), `:1755-1790` (`frame`) |
| Fitting today | `packages/core/src/draw/fit.ts` (`GLYPH_WIDTH_RATIO`, `fitText`, `fitLine`, `lineSize`); `packages/core/src/draw/parts.ts:66` (`KEY_TEXT_WIDTH`), `:200-204` (labels), `:324-347` (`Words`, `maxLines`), `:366-388` (`Lines`) |
| Motion today | `packages/core/src/draw/tree.ts` (`AnimateNode`), `draw/motion.ts` (`progressAt`, `isMoving`), `draw/svg.ts` (`poseOf`, `FONT_FAMILY`), `draw/projection.ts` (`TreeMotion`) |
| How SVG becomes a key image | The plugin sends `svgDataUrl` to the app (`packages/plugin/src/elgato.ts:194-213`), which rasterises it. The simulator draws it as a CSS background in the browser (`packages/simulator/src/deck-viewer.ts:334-339`). Neither measures text |
| What deck-kit teaches about fitting | `deck-kit/skills/draw-a-key/SKILL.md:42-45` (`maxLines`), `:199-202` (characters per label and per line) |
| Run 032's fitting and scrolling | The run's kept project, read-only: `src/keys/scroll.tsx`, `src/keys/text.ts`, and their uses below |
| Local font measurements | CoreText on macOS 27.3, with Helvetica Bold, Arial Bold, the system face (SF) in bold, and regular Helvetica; a scratch script, not committed ([§2.2](#22-measured)) |

## 1. The problem, with 032's evidence

The framework draws a key as SVG and never sees a glyph. The app
rasterises the image somewhere else, with whatever font it resolves. So
"this text fits" is a prediction. Core makes it today with one ratio: every
glyph is 0.6 of the font size wide (`fit.ts`, `GLYPH_WIDTH_RATIO`). Run
032 needed more than the parts gave it and made its own predictions:

| What 032 wrote | Where (the run's kept project) | Why the parts did not serve |
| --- | --- | --- |
| A second glyph ratio, 0.56, and `textWidth` on it | `src/keys/scroll.tsx:11-15` | Core's ratio is internal, and the deck needed a width to decide whether to scroll |
| `Scrolling`: still when it fits, otherwise a `clipPath` and a there-and-back `Animate` of 8 s, eased in-out | `src/keys/scroll.tsx:8-9`, `:17-50` | Core has no marquee |
| The scrolling title and artist on the Now playing key (24 px and 15 px) and the music dial (24 px and 18 px) | `src/keys/music.tsx:54-55`, `:101-102` | As above |
| `cut(text, max)`: a cut at a character count | `src/keys/text.ts:41-45`; used at `src/keys/strip.tsx:56` (calendar blocks on the strip, `width / 9` characters), `src/keys/calendar.tsx:90` (a title cut to 9 before ` (stale)`), `src/keys/meeting.tsx:78` (a label cut to 14) | Text drawn by hand cannot reach core's cut; a label's cut would eat a mark after it |
| `wrap(text, per, count)`: a wrap at a character count | `src/keys/text.ts:47-74`; used at `src/keys/cascade.tsx:45` (two lines of 10) and `src/keys/meeting.tsx:37` (two lines of 12) | `Words` had no line limit then. It has `maxLines` now, on this base |
| Tests that assert the 8 s period and a cut made by the framework | `test/audio-music.test.tsx:127-130`, `:255-258`; `test/calendar.test.tsx:52`, `:61` (`"Design review: deck…"`) | The cut a test sees depends on the width rule |

Three things follow from it. First, a rule every deck can reach would have
removed the ratio, `cut` and `wrap`. Second, a marquee in core would have
removed `Scrolling`. Third, any width rule is visible to tests: a deck test
that asserts a cut string asserts the rule, so changing the rule changes
those tests ([§7.4](#74-what-changes-elsewhere)).

`maxLines` on `Words` (`parts.ts:330`) already landed on this base, from
[the 032 delivery misses](delivery-misses-032.md). So 032's two-line
`wrap` on the Meeting key is already covered. Its two-line `TaskFace` is
covered too, except for the orange flag drawn inside the first line.

## 2. The width rule

### 2.1 What the rule must do

- **Hold alike everywhere.** A test, the simulator and the plugin must
  choose the same lines, the same size and the same cut for the same text.
  So the rule must be code, not a measurement made by a surface. The
  simulator's browser could measure text, but the test deck and the
  plugin's Node have no fonts to measure with.
- **Be honest on the device.** What the app draws must not run wider than
  the rule said, beyond an error stated in advance that the parts' margins
  absorb.
- **Waste little room.** A rule that over-estimates shrinks text that would
  have fit, and cuts it early.

### 2.2 Measured

A scratch script typeset each string with CoreText and compared the drawn
width with each rule's estimate. The strings are 40 real ones from 032's
test data (song titles, task titles, calendar titles, outputs, labels,
times), plus six synthetic runs (`WWWWWWWW`, `MMMMMMMM`, `mmmmmmmm`,
`iiiiiiii`, `llllllll`, `00000000`). Each figure is drawn width ÷
estimate. Above 1, the text runs wider than the rule said.

| Rule | Helvetica Bold | Arial Bold | SF Bold | Helvetica (regular) |
| --- | --- | --- | --- | --- |
| One ratio, 0.60 (core today) | 0.46–1.57, median 0.85; 4 over | the same | 0.40–1.61, median 0.82; 5 over | 0.37–1.57 |
| One ratio, 0.56 (032) | 0.50–1.69, median 0.91; 12 over | the same | 0.43–1.72; 6 over | 0.40–1.69 |
| **Helvetica Bold widths (proposed)** | **0.983–1.000; none over** | **the same** | 0.866–1.179; 6 over (digits) | 0.80–1.00; none over |
| The widest of the three bold faces, glyph by glyph | 0.848–1.000; none over | the same | 0.866–1.000; none over | 0.80–0.98 |

What the table shows:

- **Helvetica Bold and Arial Bold have identical advance widths** for every
  glyph measured. Arial was drawn to match Helvetica's widths. So the
  serializer's family list, `Helvetica, Arial, sans-serif` (`svg.ts`,
  `FONT_FAMILY`), has one set of widths for its first two choices.
- **Kerning only narrows.** Typeset width over the sum of advances was 0.983
  to 1.000 (`ROYAL FESTIVAL HALL` is the most kerned). A table of advances
  never under-estimates a kerned line.
- **One ratio cannot be right.** In Helvetica Bold, `W` is 0.944 of the
  font size, `M` 0.833, `m` 0.889, digits 0.556, `i` and `l` 0.278, and a
  space 0.278. Upper case averages 0.688 and lower case 0.539. A ratio high
  enough for capitals wastes room on lower case, and one fitted to lower
  case lets capitals overflow.
- **SF Bold differs most in digits**, 0.656 against 0.556, and in
  punctuation. It is the face the app would fall back to if it did not
  resolve the family list. That is the main thing the device check must
  rule out.

What this means on a key. The figures below are `Words` at its normal size
(32 down to 12 px, three lines, a 121 px line), with each line's drawn width
in Helvetica Bold:

| Text | Today (ratio 0.6) | Proposed (Helvetica Bold widths) |
| --- | --- | --- |
| Living Room HomePod | 28 px, widest line **130.7 px** (8% over) | 25 px, 116.7 px |
| STANDUP NOW | 28 px, widest line **135.3 px** (12% over) | 25 px, 120.8 px |
| Renew passport application | 18 px, 95.0 px | 22 px, 116.1 px |
| Reply to Priya about the API review | 14 px, 93.4 px | 18 px, 120.0 px |
| Design review: deck layouts | 16 px, 96.1 px | 20 px, 120.1 px |
| Ghostty | 28 px, 105.8 px | 32 px, 120.9 px |

Today's rule both overflows (capitals, `m`, `W`) and draws mixed-case
titles a size or four smaller than they need to be.

### 2.3 Options

| Option | For | Against |
| --- | --- | --- |
| **A. One ratio** (today) | Tiny; no data | Wrong in both directions by up to 57% for single glyph classes, and 8–12% over on real titles ([§2.2](#22-measured)) |
| **B. A table of advance widths for the named face** (proposed) | Exact for Helvetica Bold and Arial Bold up to kerning, which only narrows; the same everywhere, since it is code; about 200 numbers | Exact only if the app draws one of those faces, which a device check must confirm |
| C. The widest of several faces, glyph by glyph | Never over in any of the three bold faces | Wastes up to 15% on digit-heavy text in the face the SVG asks for, to hedge against a face nobody has seen the app use |
| D. Measure at run time | Exact on the surface that measures | The test deck and the plugin have no fonts. Reading system font files in the plugin would be a runtime dependency and would still differ from CI. Tests would no longer match the device |
| E. Force the width with SVG `textLength` | Exact wherever honoured | Unknown in the app's rasteriser; squeezes glyphs; needs a width first anyway |
| F. Draw text as outlines | Exact everywhere | Each glyph becomes a path of hundreds of bytes. The app's queue takes about 600 images a second at 1.4 KB and over 1,300 at 370 bytes (`surface.ts`, `IMAGES_PER_SECOND`), so larger images cost budget. It also needs glyph outlines in core, and a test could no longer read the words from the SVG |

**Recommendation: B.** The rule is a table of Helvetica Bold's advance
widths in thousandths of the font size, from Adobe's published Helvetica
Bold metrics (the Core 14 AFM file, which may be copied and distributed).
The measured macOS face agrees with it. Its parts:

- **Covered glyphs:** printable ASCII, the Latin-1 letters, and the
  punctuation decks use: `…`, `—`, `–`, `’`, `‘`, `“`, `”`, `•`, `·`,
  `°`, `€`, `£`.
- **Accented letters** count as their base letter. The text is decomposed
  (NFD), the accent counts zero, and `é` counts as `e`. Helvetica's
  accented letters have their base letter's advance.
- **Anything else counts one font size per grapheme**: an emoji, a flag, a
  CJK character, `◉`, `→`, `⚑`. All of those measured 1.0 or less (`⚑`
  0.60), so the fallback can over-estimate but never under-estimates. A
  grapheme still counts once, as today.
- **`…` is 1.0 font size wide in Helvetica Bold**, wider than three full
  stops (0.83). The cut already reserves the ellipsis by width, so this
  only changes how much text the cut keeps.

### 2.4 The error it accepts

- **In Helvetica Bold or Arial Bold, the face the SVG names:** a line is
  never wider than the rule says, and at most 1.7% narrower in what was
  measured (kerning). A ticket's tests assert widths from the AFM, not from
  this Mac.
- **The parts' margins absorb overflow the rule does not predict.** A key's
  line is 121 px of 144 (`KEY_TEXT_WIDTH`), and parts centre it, so a line
  can run 19% wide before a glyph reaches the image's edge. A slice's line
  is 176 px of 200, or 13.6%. A start-anchored scrolling line rests 11.5 px
  in from the left at its start.
- **In any other face, the rule is not trusted.** If the device check shows
  the app draws SF or a regular weight, the fix is to replace the table
  with that face's widths, not to pad the rule. SF Bold's digits would run
  up to 18% wide, inside a key's margin but past a slice's.
- **At small sizes**, a rasteriser that rounds each advance to whole pixels
  could add up to half a pixel per glyph, which at a 10 px label is up to
  9% of an average glyph. This is unmeasured and part of the device check.

## 3. Fitting: a prop, a part, or neither

Every part already fits its text: `Words` wraps, shrinks and cuts; `Lines`
shrinks the slice's lines together and cuts each; a `Ring`'s text and every
label shrink and cut. The rule underneath is what is wrong, not where
fitting lives. So:

**Recommendation: fitting stays a property of the parts, always on, with
no new prop and no new part.** Replacing the rule improves every part in
one change and teaches nothing new. `maxLines` on `Words` stays the one
knob. It is a choice about the design (one line or three), not about
fitting.

Options weighed:

| Option | Why not |
| --- | --- |
| A `fit` prop on the parts (`fit="shrink"`, `fit="cut"`) | Every part already shrinks then cuts, and nothing in 032 asked to turn either off. A prop with one sensible value is a mode no deck needs |
| A new part for fitted text (a `FittedText` drawn in a box the deck gives) | It would be a second `Words` with coordinates. The parts lay themselves out for their box. One that takes coordinates breaks that convention for every reader of the parts |
| Fitting props on the SVG elements (`<text fit …>`) | The elements are a curated subset of SVG, written as themselves (`svg.ts`). Framework behaviour on an element blurs what is SVG and what is LiquiDeck |

**Text a deck draws itself** still needs the rule. 032's calendar blocks on
the strip are drawn at their own times and widths (`src/keys/strip.tsx:56`).
For that, core exports one pure function:
`fitLine(text, { width, fontSize })` returns the line, or its prefix ending
in `…`, cut by the rule. It already exists inside core with positional
numbers (`fit.ts`, `fitLine(text, width, fontSize)`). The public form takes
named sizes so a width and a font size cannot be swapped. The wrap and the
shrink stay internal: a deck that wants them uses `Words`.

What this does not cover: a title cut so that a mark after it survives,
such as 032's `cut(title, 9) (stale)` (`src/keys/calendar.tsx:90`). With
`fitLine`, a deck can cut the title to the width left after the mark, but
it would need the mark's width. That is
[question 6](#8-open-questions).

## 4. The marquee

### 4.1 A prop, not a part

A marquee is what a line does when it does not fit and should not be cut.
It answers the same question as the cut, by the same rule, in the same
parts:

- **`<Words text={title} scroll />`**: one line. It shrinks from the
  size's largest down to its *scroll size*, and if it still does not fit,
  it scrolls at that size instead of being cut. A label beneath is fitted
  as always.
- **`<Lines lines={[title, artist, "1:35 / 5:30"]} scroll />`**: the lines
  share a size as today, but the size does not shrink below the scroll size
  for a line's width. Each line still too wide at that size scrolls; the
  others stand still.

| Option | For | Against |
| --- | --- | --- |
| **`scroll` on `Words` and `Lines`** (proposed) | No new name for a deck to find; the scroll is decided by the rule that decides the cut; the parts keep their layout, colour, glow, label and restyle; the line spans the image, so the image's edge clips it and no `clipPath` is needed | Cannot put a scrolling line inside a deck's own face (032 scrolled the artist too, at its own size) |
| A positioned `Marquee` part (032's `Scrolling`, made core's) | Goes anywhere in a deck's own face | Coordinates break the parts' convention. It needs a `clipPath` for a partial width, which no device run has confirmed the app draws, and a clip id unique in the image. It also needs a font size and box from the deck |
| `overflow="cut" \| "scroll"` on the parts | Reads like CSS | CSS's `overflow: scroll` is a scroll bar the user drives, and a two-valued prop whose default is the only value most decks use is a mode by another name |

**Power lost against 032:** the Now playing key's artist was a second
scrolling line at 15 px (`src/keys/music.tsx:55`). With `Words`, the artist
is the label, cut to one line. The music dial loses nothing:
`Lines` with `scroll` draws title, artist and progress, scrolling the first
two when long. A deck that wants a scrolling line inside its own face can
still write one with `Animate`, as 032 did, but would need the line's
width ([question 6](#8-open-questions)).

### 4.2 Timing

The marquee is declared, like every motion: an `animate` node in the
picture, evaluated against the deck clock (`motion.ts`). Nothing ticks.

| What | Proposed | Why |
| --- | --- | --- |
| Shape | Start-anchored at the line's left edge, translated from `[0, 0]` to `[-overflow, 0]` and back, linear | There-and-back is what a periodic `animate` already does, and it is 032's choice. Linear moves at one reading speed |
| Speed | 2.5 font sizes a second: 50 px/s at 20 px, 3.1 px a frame at 16 frames a second | Slow enough to read (about five average glyphs a second), fast enough that a 60-glyph title takes about 9 s each way. 032's fixed 8 s period instead moved a long title fast and a short overflow slowly |
| Rest | 1.5 s at each end (`dwell`) | The start of the text is readable before it moves. The end is held long enough to finish reading. No images are sent while resting |
| Period | `2 × travel + 2 × dwell`, travel rounded up to a whole beat | Scheduled moments snap to the beat (`clock.ts`), so each rest starts and ends on one |
| Phase | From the clock's zero, as every periodic motion without a `start` | The parts are pure and cannot know when their text changed ([question 5](#8-open-questions)) |
| Scroll size | `Words`: 32, 20 and 14 px for `large`, `normal` and `small`; `Lines`: 20 px | 032 chose 24 and 15 px on a key and 24 and 18 on a slice; a scrolling line smaller than about 14 px is hard to read on the move |

These numbers are first guesses. The device check judges them
([§6](#6-what-only-the-device-can-tell)).

**Why a rest needs `dwell` on `AnimateNode`.** A periodic `animate` moves
all the time. With an in-out easing, as 032 used, the ends slow down but
never stop. So the key is drawn 16 times a second forever, and the first
words are never still. No combination of today's fields gives a still
end. `dwell` is one optional field, meaningful only with `period`. It is
the time the motion holds each end within each period, and the motion is
not moving while it holds. Names weighed:

| Name | Why not |
| --- | --- |
| hold | A press: `hold`, `HOLD_MS` |
| pause | A deck's world: `playPause`, a paused song, `pauseFocus` |
| rest | A `Ring` "at rest" is a dim ring (`parts.ts:208`) |
| wait | A run waits with `after` |
| **dwell** (proposed) | No collision; the usual word for the time a marquee or carousel stays put |

### 4.3 How a test sees it, and advances it

A deck's test does not advance a marquee. The picture is data, and the
motion is in it:

```tsx
const live = await startDeck(deck, { at: MONDAY, data: [serving(music, MUSIC_LONG_TITLE)] });
expect(live.key(2, 7).shows).toEqual(<Words text="Pyramid Song (Live at the Ether Festival, Royal Festival Hall)" label="Radiohead" scroll />);
// or, through the projection:
expect(projectTree(live.key(2, 7).shows)).toMatchObject({ texts: ["Pyramid Song (Live at the Ether Festival, Royal Festival Hall)", "Radiohead"], moves: expect.anything() });
```

- **`texts` holds the whole text**, not a cut, since the whole text is
  drawn and readable over time. A test of a scrolling key states the
  title, not where a cut fell.
- **`moves` is defined when the line scrolls**, and `undefined` when it
  fits and stands still, so "scrolls only when long" is one assertion
  each way. A deck test should not state the period: it follows from the
  width rule, and restating it would copy the rule into the deck. The
  `toEqual` form above is better still, since it compares props.
- **`advance(ms)` does not change `shows`.** To see where the line is at a
  moment, `keySvg(tree, moment)` evaluates the motion. Core's own tests
  use it to prove the rests: the line is at `[0, 0]` from the period's
  start through the first dwell, at `[-overflow, 0]` through the second,
  and moving in between.
- **The emulated app counts images.** A surface test with a scrolling key
  and the fake clock proves the cost below: about 16 images a second while
  moving and none during a rest, inside `IMAGES_PER_SECOND`.

### 4.4 Cost against the frame budget

A moving control is drawn on the frame tick, 16 times a second, up to
`MOVING_PER_FRAME` (33) controls; past that, every moving control is drawn
on the beat, 8 times a second (`runtime.ts:415-423`, `clock.ts`). The
budget is 540 images a second.

| Case (Helvetica Bold widths) | Overflow | Period | Moving | Images a second, averaged |
| --- | --- | --- | --- | --- |
| 032's long title on a key, `Words` at 20 px | 456 px | 21.2 s | 86% | 13.7 |
| The same title on a slice, `Lines` at 23 px | 487 px | 20.0 s | 85% | 13.6 |
| A short overflow on a key ("Living Room HomePod Mini", 20 px) | 145 px | 8.8 s | 66% | 10.5 |
| A title that fits ("Teardrop", 20 px) | none | still | 0% | 0 after the first image |

- **Per scrolling control:** at most 16 images a second, 3.0% of the
  budget, and nothing while it rests. 032's deck had two scrolling
  controls on screen at once (the Now playing key and the music dial), so
  at most 32 images a second, 5.9%.
- **Without `dwell`:** 16 images a second all the time, for every
  scrolling control.
- **A page of marquees:** more than 33 moving controls move on the beat,
  as today. At 50 px/s that is a 6.25 px step: jerkier, but no backlog.
  The device check of finding 08 already proved the over-cap rule with no
  backlog.
- **Image size:** a scrolling line adds one `g` with a transform. The text
  in it is the whole title (about 60 bytes for 032's longest). With no
  `clipPath`, it stays well under the 1.4 KB that the budget figure was
  measured at.

### 4.5 What the runtime must do first

Reading the runtime for this design found two gaps a marquee with rests
would hit. Both need a regression test that fails before the fix:

1. **A still tree is drawn at its animations' first end.** When nothing in
   a tree is moving, `frame` serialises it with no moment
   (`runtime.ts:1774-1778`), and the serializer then poses every `animate`
   at its first end (`svg.ts`, `poseOf`). A scratch deck confirmed it: a
   one-shot slide of 100 px that had finished was drawn at
   `translate(0 0)`, not at its second end. Motion's own rule says a
   finished one-shot holds its second end (`motion.ts`). For a marquee, the
   end rest would snap back to the start.
2. **Nothing wakes the surface when a tree starts moving again.**
   `nextDue` considers expiries, timers, polls and connections
   (`runtime.ts:954-969`), not the moment an animation leaves a rest or
   reaches its `start`. Read that way, the surface could sleep through the
   end of a rest until something else falls due. The ticket should prove
   or rule this out with the emulated app before relying on it.

## 5. Power check against 032

| 032 code | With the proposal | Power lost |
| --- | --- | --- |
| `GLYPH` and `textWidth` (`scroll.tsx:11-15`) | Gone: the parts decide | None |
| `Scrolling` on the Now playing key (`music.tsx:54-55`) | `<Words text={title} label={artist} scroll />` | The artist is cut, not scrolled |
| `Scrolling` on the music dial (`music.tsx:101-102`) and the progress line | `<Lines lines={[title, artist, progress]} scroll />` | None; the three lines share one size, 23 px instead of 24, 18 and 20 |
| `cut` on strip blocks (`strip.tsx:56`) | `fitLine(title, { width, fontSize: 16 })` | None |
| `cut` before ` (stale)` (`calendar.tsx:90`) | A label of the title and the mark, cut as a whole | The mark can be cut off ([question 6](#8-open-questions)) |
| `cut` on a label (`meeting.tsx:78`) | Nothing: `Words` already fits its label | None |
| `wrap` on the Meeting key (`meeting.tsx:37`) | `maxLines={2}`, already on this base | None |
| `wrap` in `TaskFace` (`cascade.tsx:45`) | `<Words text={title} maxLines={2} />` | The orange `⚑` drawn inside the first line |

About 37 lines go, as the source-plumbing research estimated: the ratio,
`textWidth`, `Scrolling`, `cut` and `wrap`.

## 6. What only the device can tell

Nothing here was drawn on the Stream Deck. The rule is exact only if the
app draws the face the SVG names, and the marquee's numbers are judged by
eye. One device check settles them. It needs a calibration deck, a camera
on the device as finding 08 used, and the plugin's image log.

**Keys for the width rule.** Each key draws one line, start-anchored at
x = 11.5, at a size where the rule says it is exactly 121 px wide. Two
one-pixel guides mark x = 11.5 and x = 132.5.

| Key | Text | Sizes |
| --- | --- | --- |
| Capitals | `WMWMWM` and `STANDUP NOW` | 32, 20, 10 |
| Thin | `illil iliil` | 32, 20, 10 |
| Digits | `10:40 25:00` | 32, 20 |
| A real title | `Design review: deck layouts` | 20, 12 |
| Accents | `Café Zürich Señor` | 20 |
| Symbols and cut | `⚑ ◉ → … —` | 20 |
| Emoji and a flag | `😀 🇬🇧 日本` | 20 |
| Regular against bold | `Ghostty` in bold beside one with no weight | 32 |

**What to look for.**

- Does each line end within a pixel of the right guide? Read the overshoot
  from the photo scaled to 144 px. Under 1 px at 20 px and above confirms
  the rule. Lines ending short by the same share as SF's widths, or digits
  running long, mean the app draws SF.
- Which face is it? Look at Helvetica's `R` and `G` against SF's, and SF's
  flagged `1`. Is it bold?
- At 10 px, how far past the guide do the lines run? That is the rounding
  of whole-pixel advances.
- Do the emoji, the flag and `⚑` draw at all, and in colour?

**Keys and slices for the marquee.** One key with `<Words … scroll />` on
032's long title, one slice with `<Lines … scroll />`, then a page of 33
scrolling keys, each for 30 s.

- Does the start rest show the first words still for 1.5 s, and does the
  end rest hold the end, not snap back (§4.5)?
- Is 50 px/s at 20 px readable? Is the motion at 16 frames a second smooth
  enough, and at 8 on the beat with 34 moving?
- From the image log: no images during rests, about 16 a second while
  moving, and a drain after "stop" within finding 08's single-key baseline
  (180 to 270 ms).

**One more, for decks that draw their own faces:** a key with a
`clipPath` around a moving line. Does the app clip? Nothing in this
proposal depends on it, but deck-kit teaches `clipPath`
(`deck-kit/skills/draw-a-key/SKILL.md:24`) and no device run has confirmed
it.

## 7. Proposed public API

**Proposed, not accepted.** Signatures and doc wording for API review. No
aliases, no second spelling, and nothing kept from the ratio.

### 7.1 `@liquideck/core`: the parts

`Words` gains `scroll`:

```ts
  /**
   * Scroll instead of cutting: the text takes one line, shrinks no smaller
   * than its scroll size (32, 20 or 14 device pixels for `"large"`,
   * `"normal"` and `"small"`), and when it still does not fit, slides from
   * its start to its end and back, resting 1.5 s at each end, at 2.5 font
   * sizes a second, on the deck clock. Text that fits stands still. The
   * label is fitted as always. Left out, the text is cut with `…`.
   */
  readonly scroll?: boolean | undefined;
```

`@throws RangeError` gains: "when `scroll` is given with a `maxLines` of 2
or 3".

`Lines` gains `scroll`:

```ts
  /**
   * Scroll lines too wide for the slice instead of cutting them: the lines
   * shrink together no smaller than 20 device pixels to fit their width,
   * and each line still too wide slides from its start to its end and
   * back, resting 1.5 s at each end, at 2.5 font sizes a second, on the
   * deck clock. Lines that fit stand still. Left out, a line too wide is
   * cut with `…`.
   */
  readonly scroll?: boolean | undefined;
```

The module comment's **Text** convention changes to: "Text is fitted to its
box (./fit.ts) by the widths of Helvetica Bold's glyphs, and either cut
with `…` or, where a part takes `scroll`, scrolled."

### 7.2 `@liquideck/core`: motion

`AnimateNode` gains:

```ts
  /**
   * How long a periodic animation rests at each end, in milliseconds,
   * within its period: it holds its first end, moves to its second, holds
   * it, and moves back. It is not moving while it rests, so the control is
   * not redrawn. Left out, 0. Ignored without `period`.
   */
  readonly dwell?: number | undefined;
```

`Animate` takes it through its existing `Omit<AnimateNode, …>` props.
`TreeMotion` gains `readonly dwell?: number`, reported as declared, like
`period`.

### 7.3 `@liquideck/core`: text a deck draws itself

```ts
/**
 * A line of text cut to a width with `…`, by the widths the parts fit
 * text with: Helvetica Bold's, with a glyph it does not know counted one
 * font size wide. For text a deck draws itself; the parts fit their own.
 *
 * @example
 * ```tsx
 * <text x={left + 7} y={44} fontSize={16} fontWeight="bold" fill="#ffffff">
 *   {fitLine(title, { width: blockWidth - 14, fontSize: 16 })}
 * </text>
 * ```
 *
 * @param text - One line of text.
 * @param box - The widest the line may be and the font size it is drawn
 * at, both in device pixels.
 * @returns The text as written when it fits, otherwise its longest prefix
 * that fits with `…` after it.
 *
 * @public
 */
export function fitLine(text: string, box: { readonly width: number; readonly fontSize: number }): string;
```

Internal: `GLYPH_WIDTH_RATIO` goes. A module of advance widths replaces it,
and `fitText`, `lineSize` and the cut measure by width, not by glyph count.

### 7.4 What changes elsewhere

- **`@liquideck/testing`:** no new member. `projectTree` reports `dwell`
  in `moves`.
- **Tests that assert a framework cut or size change**, because the rule
  does: core's `test/draw/fit.test.ts` and `test/draw/parts.test.ts`,
  deck-kit's `examples/test/titles.test.ts`, and any deck test like 032's
  `"Design review: deck…"`. They are rewritten from the AFM widths. There
  is no switch to keep the old rule.
- **Deck-kit:** `draw-a-key` teaches `scroll` and `fitLine`, and its
  character counts (`SKILL.md:199-202`, "11 characters", "6 characters a
  line") are recomputed or replaced with an example, since a count of
  characters no longer predicts a cut. It also teaches that a test of a
  scrolling key asserts the whole text and `moves`, not a period. This is
  an instrument change: the scenario's instrument log needs updating
  before the next baseline, and scores after it are not comparable with
  032.
- **Simulator and plugin:** no change. They draw what core gives them.

## 8. Open questions

1. **The rule: Helvetica Bold's widths?** The alternative is the widest
   of several faces, which never overflows in any of them and wastes up
   to 15% on digits. *Recommendation:* Helvetica Bold's widths, and let
   the device check decide the face. If the app draws another face, change
   the table, not the margin.
2. **Scrolling: a prop on `Words` and `Lines`, or a `Marquee` part?**
   *Recommendation:* the prop, for the reasons in §4.1. A positioned
   marquee for a deck's own faces waits until a deck needs one, and until
   the device has shown that `clipPath` draws.
3. **The scroll sizes, speed and rest:** 32, 20 and 14 px for `Words`, 20
   for `Lines`; 2.5 font sizes a second; 1.5 s at each end.
   *Recommendation:* ship these as the first guesses and tune them once,
   from the device check. They are not props: a deck that tunes its
   marquee's speed is designing motion, which `Animate` is for.
4. **`dwell` on `AnimateNode`, or keep motion as it is?** Without it, a
   marquee never rests and is drawn 16 times a second for as long as it
   shows. *Recommendation:* add `dwell`, with the two runtime fixes in
   §4.5 first.
5. **A start for the scroll.** A new song's title appears wherever the
   clock's phase is, perhaps mid-scroll, and comes back to its start
   within one period (about 20 s for a long title). A `start` would let a
   deck pass when the text began. *Recommendation:* not now. The rest at
   the start shows the first words every period, and the parts stay pure
   with one prop. Revisit if the device check finds the mid-scroll
   appearance confusing.
6. **Export the width itself (`textWidth`)?** It would let a deck cut a
   title and keep a mark after it (032's `(stale)`), or write its own
   positioned marquee. *Recommendation:* no, not yet. `fitLine` covers
   the one cut 032 drew by hand. A mark that must survive a cut is a
   parking-lot item about labels, not about the rule.
7. **The simulator could measure.** In the browser, the simulator can
   measure each drawn line and report one that runs wider than the rule
   said, as it reports going over the frame budget. *Recommendation:* a
   parking-lot item. It would catch a font the browser and the app
   disagree on, but only on the developer's machine.
8. **The two runtime gaps (§4.5).** *Recommendation:* the still pose is a
   defect today, independent of this design: a finished one-shot is drawn
   at its first end. It should be its own bug ticket with a regression
   test. The wake-up should be proven or ruled out in the same ticket.

## Limits

- **One Mac's fonts.** The widths were measured with CoreText on macOS
  27.3. The proposed table comes from Adobe's metrics, which the measured
  Helvetica Bold matched. Nothing was drawn by the Stream Deck app, the
  phone app, or a browser.
- **One deck's evidence.** The strings are 032's test data plus six
  synthetic runs. A deck in another script, such as Greek, Cyrillic or
  CJK, would fall to the one-font-size fallback for every glyph, which is
  safe but wasteful.
- **Not built.** The timings, sizes and costs in §4 are computed from the
  proposal, not run. The two runtime gaps are from reading the code. The
  first was confirmed in a scratch deck; the second was not tried.
- No hardware, live app, real account or OmniFocus was touched, and no
  evaluation or model call was made.
