# Findings — 03 Dials and touch strip

**Hypothesis:** A full-slice pixmap layout can show any image we render, and the plugin receives dial rotation, dial press, and strip taps with a position and a long-press flag, but no swipes.

**Verdict:** _pending — hardware not yet run_

## What we did
_Preparation only so far (no deck access yet)._ Scaffolded a throwaway plugin under `experiments/03-dials-and-touch-strip/` with one encoder action that (a) sets a full-slice `pixmap` layout showing a rendered test pattern with crosshairs and edge markers, (b) cycles layouts exercising `text`, `pixmap`, `bar` and `gbar` items on dial press, and (c) appends every dial/touch-strip event with its full payload and a timestamp to `events.jsonl` in the experiment folder.

## What we learned
_(hardware observations pending; everything below is **from docs, to verify** unless marked observed)_
- **Observed (no deck interaction):** the SDK reports the device as `type: 13` = `DeviceType.StreamDeckPlusXL`, name "Stream Deck + XL", size 9×4, under Stream Deck app 7.6.0.23012 with `devicePixelRatio: 2`. So a plugin can distinguish a + XL from a +.
- From docs, to verify: the layout canvas is documented as 200 × 100 px (encoder background images are supplied at 200×100 and 400×200 `@2x`); the schema has no XL-specific size and caps item rects at 200 × 100.
- From docs, to verify: layout items are exactly `text`, `pixmap`, `bar`, `gbar`; `rect`, `key`, `type` are fixed at definition time, everything else is updatable via `setFeedback`. `pixmap` accepts a plugin-relative path, a base64 `data:` URI, or an SVG string.
- From docs, to verify: encoder events are `dialDown`, `dialUp`, `dialRotate` (`ticks` ±, `pressed`), `touchTap` (`tapPos: [x, y]`, `hold`). The SDK defines **no swipe event**, and the manifest's trigger descriptions model only Rotate / Push / Touch / LongTouch.
- Full pre-answer list: `experiments/03-dials-and-touch-strip/NOTES.md`.

## Evidence
_(pending)_

## Surprises
_(pending)_

## Open questions
_(pending)_
