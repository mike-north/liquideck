# Text that fits a key, and a marquee

**Implementation status, 2026-11-14.** Width-based fitting and `cutLine`
came first. `scroll`, periodic `dwell`, correct resting poses and animation
wake-ups are now implemented and covered by component tests, together with
the host's `Timer`, `nativeTimer` and elapsed scheduling seam (#330). The
API contracts and their lifecycle are described in §7.4. Reading speed and
rest are not yet calibrated on a device.

**Original research, 2026-11-12.** [The source-plumbing research](source-plumbing.md#proposed-new-public-api-and-concepts)
(proposed concept 3) found that whole-deck run 032 wrote its own fitting
and scrolling. Sections 1–6 retain that research and its original starting
point. They explain the width rule, the choice of parts, and marquee
motion; references to the earlier implementation belong to that research
unless dated otherwise. [Section 7](#7-proposed-public-api) retains the original API proposal,
with the host timing contract in §7.4.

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
  one knob. Text a deck draws itself gets one function, `cutLine`, which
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
| The model, the clock and the frame budget | `BRIEF.md`, "The model" and "Facts from Phase 1"; `packages/core/src/clock.ts` (`BEAT_MS`, `FRAME_MS`); `packages/core/src/surface.ts` (`IMAGES_PER_SECOND`); `packages/core/src/runtime.ts:490-498` (`MOVING_PER_FRAME`), `:2474-2508` (`frame`) |
| Fitting today | `packages/core/src/draw/fit.ts` (`fitText`, `cutLine`, `lineSize`); `packages/core/src/draw/parts.ts:66` (`KEY_TEXT_WIDTH`), `:200-204` (labels), `:324-347` (`Words`, `maxLines`), `:366-388` (`Lines`) |
| Motion today | `packages/core/src/draw/tree.ts` (`AnimateNode`), `draw/motion.ts` (`progressAt`, `isMoving`), `draw/svg.ts` (`poseOf`, `FONT_FAMILY`), `draw/projection.ts` (`TreeMotion`) |
| How SVG becomes a key image | The plugin sends `svgDataUrl` to the app (`packages/plugin/src/elgato.ts:194-213`), which rasterises it. The simulator draws it as a CSS background in the browser (`packages/simulator/src/deck-viewer.ts:334-339`). Neither measures text |
| What deck-kit teaches about fitting | `deck-kit/skills/draw-a-key/SKILL.md:42-45` (`maxLines`), `:199-202` (characters per label and per line) |
| Run 032's fitting and scrolling | The run's kept project, read-only: `src/keys/scroll.tsx`, `src/keys/text.ts`, and their uses below |
| Host image-capacity debt before and after the host timer | `d4fa280:packages/stream-deck-app/src/surface.ts:208,239` uses wall `now`; `ee6cb52` of the same file at `:182,216,261` uses `timer.elapsed`. The wake-up primitive was already native timeouts in `d4fa280:packages/stream-deck-app/src/timer.ts` |
| Deck time through a wall correction | `ee6cb52:packages/core/src/runtime.ts:1207-1217` ignores backward clock targets; `ee6cb52:packages/stream-deck-app/src/surface.ts:265-268` still computes motion/dwell wake-ups from deck moments and wall `now` |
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
`cutLine(text, { width, fontSize })` returns the line, or its prefix ending
in `…`, cut by the rule. It takes
named sizes so a width and a font size cannot be swapped. The wrap and the
shrink stay internal: a deck that wants them uses `Words`.

What this does not cover: a title cut so that a mark after it survives,
such as 032's `cut(title, 9) (stale)` (`src/keys/calendar.tsx:90`). With
`cutLine`, a deck can cut the title to the width left after the mark, but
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
on the beat, 8 times a second (`runtime.ts:490-498`, `clock.ts`). The
budget is 540 images a second. The figures use the beat-rounded travel
period, with periods shown to the nearest tenth of a second.

| Case (Helvetica Bold widths) | Overflow | Period | Moving | Images a second, averaged |
| --- | --- | --- | --- | --- |
| 032's long title on a key, `Words` at 20 px | 456 px | 21.3 s | 86% | 13.7 |
| The same title on a slice, `Lines` at 20 px | 401 px | 19.3 s | 84% | 13.5 |
| A short overflow on a key ("Living Room HomePod Mini", 20 px) | 145 px | 9.0 s | 67% | 10.7 |
| A title that fits ("Teardrop", 27 px) | none | still | 0% | 0 after the first image |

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

### 4.5 The runtime prerequisites and their current coverage

The original research found two gaps. Both are addressed in the current
implementation; they are distinct from the host's capacity accounting in
§7.4.

1. **Keep the reached pose when motion is still.** Rendering without a
   moment had posed a completed one-shot at its first end. The current
   renderer evaluates the reached deck moment even for a still tree.
   `packages/core/test/runtime/frame.test.ts`, “draws a finished one-shot
   slide at its second end (#327)”, covers that outcome. Other cases in
   the same group cover rotation, scale and opacity.
2. **Wake after a rest or a future animation start.** `nextDue` includes
   the next animation boundary from `nextMotionStart` rather than relying
   on a source poll or input event. Core's `frame.test.ts`, “rounds a
   fractional dwell up when reporting its next due Date, never waking
   before travel”, and stream-deck-app's “scrolling text at the surface”
   group cover rest-to-travel wake-ups and no new images during rests.

These are deterministic runtime/surface results, not observations of
reading speed or rasterisation on the device.

## 5. Power check against 032

| 032 code | With the proposal | Power lost |
| --- | --- | --- |
| `GLYPH` and `textWidth` (`scroll.tsx:11-15`) | Gone: the parts decide | None |
| `Scrolling` on the Now playing key (`music.tsx:54-55`) | `<Words text={title} label={artist} scroll />` | The artist is cut, not scrolled |
| `Scrolling` on the music dial (`music.tsx:101-102`) and the progress line | `<Lines lines={[title, artist, progress]} scroll />` | The 24 px title loses size: the three lines share 20 px while any line scrolls, otherwise the largest size up to 23 px that every line fits, instead of 24, 18 and 20 |
| `cut` on strip blocks (`strip.tsx:56`) | `cutLine(title, { width, fontSize: 16 })` | None |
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
- On a digit-heavy scrolling line, is the last glyph inside the right margin
  during the end rest? SF digits are wider than the measured rule.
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

**API status, 2026-11-14.** The part and motion signatures below are
implemented. Section 7.4 records the host timing contract and its rationale.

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
   * not redrawn. Left out, zero, negative or non-finite values count as 0.
   * Ignored without `period`. At half the period or more, each end is
   * held for half the period and the motion jumps between them.
   */
  readonly dwell?: number | undefined;
```

`Animate` takes it through its existing `Omit<AnimateNode, …>` props.
`TreeMotion` gains `readonly dwell?: number`, reported as declared, like
`period`. Clamping the dwell follows motion's existing normalization and
keeps a valid periodic picture rather than rejecting it.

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
 *   {cutLine(title, { width: blockWidth - 14, fontSize: 16 })}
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
export function cutLine(text: string, box: { readonly width: number; readonly fontSize: number }): string;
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
- **Deck-kit:** `draw-a-key` teaches `scroll`, `cutLine`, and choices
  based on the title area a design permits. Its size guidance uses the
  glyph-width rule. A scrolling test reads complete text and declared
  motion without reproducing the part's calculated period.

#### Host capacity and deck time

The host timing change repairs **image-capacity accounting for every
deck**, including a still counter. It is not a fix that makes a dwell
immune to clock corrections. At `d4fa280`, the native wait already used
`setTimeout` (`packages/stream-deck-app/src/timer.ts`); the faulty part was
stamping `nextDrawAt` with wall `now` in `surface.ts:239` and subtracting
wall `now` in `:208`. A backward correction created more apparent debt
and delayed feedback even when the queue had drained. A forward correction
removed capacity still owed.

At `ee6cb52`, `surface.ts:182,216,261` initialises, drains and
charges that debt on `timer.elapsed`. The emulator also accounts for its
FIFO on elapsed time. This preserves capacity through wall corrections.
The implementation still gives deck moments to core from wall `now`
(`surface.ts:219-221`) and calculates the next frame or dwell wake-up from
those moments (`:265-268`). Core refuses a backward clock target
(`packages/core/src/runtime.ts:1207-1217`). Consequently, a backward step
can hold a travelling pose or lengthen a rest until wall time catches up;
a forward step can skip to another motion phase. The elapsed clock does
not change those deck-time semantics.

For a concrete capacity check, send a 42-image frame at elapsed `t=0`.
At 540 images/s it owes 77.778 ms. If a replacement is requested at `t=20`
while wall time changes by −5,000 or +5,000 ms, it still cannot start at
`t=77` and can start at `t=78`. The surface's “image budget across
wall-clock steps” rows assert 42 then 84 image commands at those points.
This failure and example, rather than the existence of `dwell`, motivate
the host clock.

#### Alternatives and the selected pair

| Choice | Consequence |
| --- | --- |
| Keep wall `now` and clamp its changes | Clamping a backward value holds time until the wall catches up. Capping a forward change cannot distinguish a real long pause from a correction. Either policy invents elapsed progress from an ambiguous signal |
| Keep `SetTimer` and add an elapsed reader separately | This was already the base relay's shape (`d4fa280:packages/plugin/src/live/transmission.ts:69-79`). It can work, but a caller can replace scheduling and leave its clock running independently |
| Put `now`, `elapsed` and `schedule` in one clock object | One dependency makes coordinated substitution easier and still permits a wall correction by changing only `now`. It would also couple the established deck-time input to host capacity; the selected pair keeps those responsibilities separate |
| Read `performance.now` directly inside the host | Production gets monotonic capacity, but a hand-driven caller must patch a global clock in addition to supplying callbacks |
| Pass one `Timer` with both operations | A caller supplies both required operations together and can pass the same implementation to host and emulator. Their agreement remains an explicit implementer contract, with tests of callback-time readings |

The selected object keeps control of time at the host boundary and makes
manual scheduling and elapsed progress one dependency. It costs a
compatibility break: the callable `SetTimer` and both `setTimer` options
are replaced by `Timer` and `timer`. Grouping the operations does not by
itself prove that a custom implementation obeys the clock contract. The
separate `now` can drift from `timer` if a caller advances only one: deck
phase and wake-up deadlines then diverge from callback delivery and capacity
aging. This can delay or skip visible motion in a test; callers must advance
both consistently except when deliberately modelling a wall correction.

The public timing signatures are:

```ts
export interface Timer {
  readonly elapsed: () => number;
  readonly schedule: (fire: () => void, ms: number) => () => void;
}

export declare const nativeTimer: Timer;
```

`HostOptions` and `EmulatedAppOptions` each expose `readonly timer?: Timer`
alongside `readonly now?: () => number`. The default is the frozen
`nativeTimer`, which uses `performance.now`, `setTimeout` and `clearTimeout`.
The TSDoc in `packages/stream-deck-app/src/timer.ts` is the contract:
readings never decrease during a lifetime, any origin is valid, and a
timer delivers every uncancelled callback once; a timer advanced by a test
reaches at least the due reading before delivery. Callers provide finite
delays in the inclusive interval 0–2,147,483,647 ms. Other inputs are outside the portable
contract; the native default forwards them to its host's timeout rules.
Native callbacks can arrive early through truncation or late through
host scheduling, so deadline-sensitive callers round up and recheck time.
The test file `test/fake-time.test.ts` covers the precise hand-driven
contract. `nodeTime` and `earlyNodeTime` are deliberately adversarial
native-host doubles for consumer robustness, not conformance examples.

For normal hand-driven progress, wall `now` and `elapsed` advance by the
same interval. A test modelling a clock correction changes only wall
`now`; it never rolls elapsed time back. The host and emulator share the
same timer so that budget capacity and FIFO age cannot drift independently.

#### Names at the host boundary

`BRIEF.md` says the deck has one clock from which every timer and animation
derives, and that core owns a single scheduler holding the whole image
budget. The deck clock still determines the pictures and their phase. The
host elapsed clock is an additional operational time base outside the deck's
data, UI state and clock: the surface accounts for capacity on it, and the
plugin relay separately paces SDK calls. This implementation therefore
extends the brief's timing model and distributes pacing beyond core; it does
not establish that the brief already described that split.

| Name | Relationship to the model and alternatives |
| --- | --- |
| `Timer` | A host clock/scheduler pair, not a focus or lights-off timer stored as world data. `HostTimer` or `Scheduler` would emphasise the boundary; `Timer` is kept, accepting the overloaded noun within this package |
| `elapsed` | A millisecond difference basis, not a moment. Keeping the name `now` would blur it with the wall-clock option and the deck's `View.now` |
| `schedule` | Requests a relative host callback. This operation does not snap to the deck beat; callers choose frame lines or deck due moments before calculating the delay. `setTimeout` would suggest the native handle API instead of the cancellation function |
| `nativeTimer` | Names the default native implementation of the pair, shared by browser and Node hosts. It is not a clock read from the physical device |

#### Lifecycle and validation

The following timing examples use deterministic component clocks. They
state software queue/clock behavior, not a measured device latency. A
host frame can contain many images; the installed relay paces actual SDK
calls separately.

| Event | Clock, capacity and output | Validation |
| --- | --- | --- |
| Push a new worker | The installed relay keeps its clock and outstanding capacity. The new host starts with no local image debt at its own current reading. An issued predecessor image at `t=0` leaves the first new-generation replay image waiting through `t=1`; it reaches the SDK at `t=2`. Stale unsent generation output is discarded even while an earlier SDK promise is unresolved | `packages/plugin/test/live/transmission.test.ts`, “carries predecessor debt into a new generation's first replay image”; the existing activation test “paces actual SDK transmission across a held initial acknowledgement, buffered animation and later direct output without waiting for an idle producer” exercises the installed-shell path |
| Plugin restart | A new relay and host initialise their deadlines at their current readings, with no predecessor software debt. A stopped relay discards unsent work. The fresh relay's first image is immediate once submitted, even on another origin; an already-issued SDK operation is not withdrawn | Transmission's “starts a fresh relay immediately on its new origin without reviving the closed relay's queued images” and the host origin rows; `kept-sources.test.ts`, “survives a plugin restart: the new process loads what was kept”, covers the process path |
| Reinstall | The new installed shell has the same fresh-lifetime clock/capacity policy. It uses the newly installed profile rather than retaining old queued software output. An emulator created for that new app/profile starts a new FIFO | A newly constructed shell and app own fresh relay and FIFO instances; existing `shell.test.ts`, “the refused push's installable can start its intended build after a reinstall”, and `kept-sources.test.ts`, “survives a reinstall, even after dist/ is removed and packed again” |
| Replug | The existing host, relay and clocks survive. The host repaints without forgetting debt; replug at `t=20` after 42 images leaves 42 commands through `t=77`, then 84 at `t=78`. The emulator FIFO survives too: a second 42-image burst after only 20 ms gives six violations, for images 79–84 | Surface's “waits for the original frame debt before repainting after a replug at 20 ms” and emulator's “retains FIFO debt through replug while images are queued” |
| Replayed restart notifications on one emulator | `restartPlugin()` reports cached slots on the same app instance; it does not create a process, timer or FIFO. Its existing backlog therefore survives this helper operation | Emulator's “retains FIFO debt through restartPlugin while images are queued” |
| Wall time changes in either direction | Elapsed image debt continues to drain normally, but core still samples wall-derived deck time as described above. The cases below pin both phase and command counts | Existing budget/feedback/FIFO wall-step rows and the new dwell/travel cases in `surface.test.ts` |

A scrolling `Words` or `Lines` picture has no per-install start: its phase
comes from deck-clock zero. If the same picture and wall time are restored,
replug redraws on the surviving host; restart and reinstall create a host at
the current wall time; push creates a new worker at that time. Thus each
first repaint is evaluated at the then-current deck moment, subject to queue
delay. A changed picture, wall correction, or different restored data can
change the result. Replug retains capacity debt, push retains relay debt,
and restart and reinstall start fresh software queues as above.

Surface's “replugs at … without resetting the scrolling phase” exercises
replug on the existing host at 750 ms and during the end rest, using a
2,000 ms period, 500 ms dwell and 0 to −100 px translation. It checks the
repaint's deck-clock pose and the remaining rest. “Restarts at … at the
current deck-clock phase” creates a new host and emulator at the same two
moments and checks its first frame and remaining rest. Restart through a new
relay, push through the installed relay, and reinstall with a new shell and
app/profile still need scrolling-specific phase tests. An event itself
can require a repaint during a rest; the claim is no extra animation frames
after that repaint until travel resumes.

For the phase cases, a single animated key starts with 42 install images
at `t=0`. Its period is 2,000 ms, each dwell is 500 ms, and translation is
0 to −100 px. The fixed fixture start is at phase zero.

| Wall correction | Expected surface picture and command count |
| --- | --- |
| −5,000 ms during the first dwell at `t=100` | The reached deck clock is held. The first rest ends at elapsed `t=5,500`; there are still 42 commands through `t=5,562`, then command 43 at `t=5,563` translates −12.6 px |
| +5,000 ms during that dwell | The original wake-up at `t=500` observes deck phase 1,500: command 43 shows −100 px. At `t=563`, command 44 shows −87.4 px on the return leg |
| −5,000 ms during travel at `t=750` | The initial four moving frames leave 46 commands and −50 px. That pose remains through `t=5,812`; command 47 at `t=5,813` shows −62.6 px |
| +5,000 ms during that travel | At the next wake-up, `t=813`, deck phase 1,813 is on the return leg: command 47 shows −37.4 px |

“keeps deck-clock dwell semantics …” and “keeps deck-clock travel semantics
…” assert those cases. Their FIFO checks remain clear, separating the
phase effects from overload. Process/profile integration tests establish
their own lifecycle paths; the exact millisecond assertions above are
component tests. No queue test proves that a real app flushes already
accepted images on plugin exit. See question 9.

## 8. Open questions

Device calibration and explicitly deferred capabilities remain open; an
implemented choice is not a claim of device validation.

1. **The rule: Helvetica Bold's widths?** The alternative is the widest
   of several faces, which never overflows in any of them and wastes up
   to 15% on digits. *Recommendation:* Helvetica Bold's widths, and let
   the device check decide the face. At the end rest of a digit-heavy
   scrolling line, does the last glyph fit inside the right margin? If the
   app draws another face, change the table, not the margin.
2. **Scrolling: a prop on `Words` and `Lines`, or a `Marquee` part?**
   The prop is implemented, for the reasons in §4.1. A positioned
   marquee for a deck's own faces waits until a deck needs one, and until
   the device has shown that `clipPath` draws.
3. **The scroll sizes, speed and rest:** 32, 20 and 14 px for `Words`, 20
   for `Lines`; 2.5 font sizes a second; 1.5 s at each end.
   These are the implemented first guesses; tune them from the device
   check. They are not props: a deck that tunes its
   marquee's speed is designing motion, which `Animate` is for.
4. **`dwell` on `AnimateNode`, or keep motion as it is?** Without it, a
   marquee never rests and is drawn 16 times a second for as long as it
   shows. `dwell` and the supporting behavior in §4.5 are implemented.
5. **A start for the scroll.** A new song's title appears wherever the
   clock's phase is, perhaps mid-scroll, and comes back to its start
   within one period (about 20 s for a long title). A `start` would let a
   deck pass when the text began. *Recommendation:* not now. The rest at
   the start shows the first words every period, and the parts stay pure
   with one prop. Revisit if the device check finds the mid-scroll
   appearance confusing.
6. **Export the width itself (`textWidth`)?** It would let a deck cut a
   title and keep a mark after it (032's `(stale)`), or write its own
   positioned marquee. *Recommendation:* no, not yet. `cutLine` covers
   the one cut 032 drew by hand. A mark that must survive a cut is a
   parking-lot item about labels, not about the rule.
7. **The simulator could measure.** In the browser, the simulator can
   measure each drawn line and report one that runs wider than the rule
   said, as it reports going over the frame budget. *Recommendation:* a
   parking-lot item. It would catch a font the browser and the app
   disagree on, but only on the developer's machine.
8. **The runtime prerequisites (§4.5), now implemented.**
   Resting-pose and animation-boundary tests cover both original gaps.
   There is no further prerequisite choice to make before using `dwell`;
   the device questions about readability remain separate.
9. **Already-accepted app images across process replacement.** A relay
   can discard its unsent queue, but it cannot retract SDK operations it
   has issued. An emulator retaining one app instance also retains its
   FIFO; constructing a new instance represents a new queue. This is not
   evidence of which queued images the real app retains through a plugin
   restart or reinstall. *Recommendation:* make no physical-flush promise
   from these tests. Characterise that boundary only in an authorised
   device check if a feature needs such a guarantee. The timer names and
   scope are unaffected.

## Limits

- **One Mac's fonts.** The widths were measured with CoreText on macOS
  27.3. The proposed table comes from Adobe's metrics, which the measured
  Helvetica Bold matched. Nothing was drawn by the Stream Deck app, the
  phone app, or a browser.
- **One deck's evidence.** The strings are 032's test data plus six
  synthetic runs. A deck in another script, such as Greek, Cyrillic or
  CJK, would fall to the one-font-size fallback for every glyph, which is
  safe but wasteful.
- **Implemented without device calibration.** The width rule, scrolling,
  dwell and wake-ups have deterministic tests. The timing and size choices
  in §4 still need the device check; software command counts are not
  physical image latency or a reading-speed measurement.
- No hardware, live app, real account or OmniFocus was used for these measurements.
