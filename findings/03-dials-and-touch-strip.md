# Findings — 03 Dials and touch strip

**Hypothesis:** A full-slice pixmap layout can show any image we render, and the plugin receives dial rotation, dial press, and strip taps with a position and a long-press flag, but no swipes.

**Verdict:** confirmed — a 200×100 pixmap fills a slice exactly (PNG or base64 SVG, not inline SVG text), and the plugin gets rotation, press/release, taps with position, hold flag and the layout item under the finger, but never a swipe: on a one-page profile a swipe produces nothing at all, on a multi-page profile the app turns it into a page flip.

## What we did
- Throwaway plugin `experiments/03-dials-and-touch-strip/` (`@elgato/streamdeck` 3.0.4, `@elgato/schemas` 0.6.0, Elgato CLI 1.10.4, Stream Deck app 7.6.0.23012, Node 24), one action `com.liquideck.exp03-dials.probe` with `Controllers: ["Keypad","Encoder"]` (Keypad only for the orientation check), linked with `streamdeck link`. Every SDK event is appended with its full payload and a timestamp to `events.jsonl`; an operator file `control.json` selects which of 17 layout steps every dial shows, so layouts could be cycled on camera without touching the deck.
- Camera: iPhone Continuity Camera through OBS ("Video Capture Device"), un-mirrored. Orientation check first: the probe on key r0 c0 drawing solid white appeared top-left in the feed (`evidence/00-orientation-r0c0-obs.png`).
- Throwaway "Profile 1" on the + XL, probe dragged onto all six dials through the app GUI. Step 1: a hand-rendered 200×100 test pattern (1 px white border, coloured corner markers, crosshair, ruler ticks every 10 px, 1 px checkerboard patch) as a full-slice `pixmap`. Step 2: 17 layout variants — PNG at 1× and 2×, SVG as inline string and as base64 data URI, a custom layout with `text`+`pixmap`+`bar`+`gbar`, the built-in `$B1`, rects of 400×200, 400×100 and x=100 w=200, two pixmaps side by side with a text overlay, empty feedback, partial feedback after a layout switch. Each was photographed (`evidence/NN-*-strip-crop.png`).
- Steps 3–4 (the tester at the deck, three passes): slow and fast rotation on every dial, two dials at once, short presses, a 3 s hold, rotation while pressed, 20 taps at many positions, one held tap, then swipes and flicks alone on a one-page profile, then the same swipes after a second page was added to Profile 1 (probe on both pages' dials, each event echoed as text on its slice so the tester could see it register). `timeline.mjs` renders the input events with gaps, hold times and tick bursts (`evidence/phase*-timeline.txt`).

## What we learned

**Drawing on the strip** (high confidence; camera stills in `evidence/`)
- **A slice is 200 × 100 logical px on the + XL, same as the +.** A 200×100 pixmap at rect `[0,0,200,100]` covers each slice border to border on all six slices, and the six slices tile the strip with no gap (`01-pattern-png1x-strip-crop.png`). Any item rect that extends past 200×100 (`[0,0,400,200]`, `[0,0,400,100]`, `[100,0,200,100]`) makes the app **discard the whole layout** and fall back to a default of title + action icon; the `setFeedback` that follows is ignored (`06-`, `10-`, `11-`). There is no way to draw across slice boundaries; a six-slice panel is six 200×100 images.
- A 400×200 PNG into a 200×100 rect renders the same as the 1× image (`02-png2x`). A 200×100 SVG into a 100×100 rect is **stretched** to the rect, aspect not preserved (`12-split`: the circle becomes an ellipse). Two pixmaps side by side plus a `text` item with higher `zOrder` composite as expected.
- `pixmap` accepts a PNG `data:` URI and an **SVG as base64 `data:image/svg+xml;base64,` URI** (`07-svg-b64`, `09-svg-simple-b64`). A raw **inline SVG string is not rendered** on the device: the slice shows the same pale blank as when no image was ever set (`03-svg`, `08-svg-simple`, compare `13-empty-feedback`), even though the layout schema says "or an SVG `string`" (`@elgato/schemas` 0.6.0 `layout.json`, pixmap `value`). The app's own canvas shows that empty slice as black, the hardware shows it light grey (`13-empty-feedback-app-canvas.png`).
- `text`, `bar` (subtype 0, border, fill colour), `gbar` (subtype 4, gradient, indicator) and the built-in `$B1` all render as documented (`04-items`, `05-builtinB1`). `setFeedbackLayout` **resets every item to the layout file's declared defaults**; nothing from an earlier `setFeedback` survives a layout switch, on custom layouts or on `$B1` (`16-`, `17-`, `18-`, `19-`).
- Pattern sharpness: ruler ticks 10 px apart, the 1 px border and the 3 px corner markers are all resolved on camera; 1 px checkerboard blurs to grey at the camera's resolution, so "every pixel is addressable" is as far as this camera can confirm.

**Input events** (high confidence; `events.jsonl`, raw websocket in `com.liquideck.exp03-dials.sdPlugin/logs/`)
| Event | Payload (beyond `controller`, `coordinates`, `settings`, `isInMultiAction`, `resources`) | Observed |
|---|---|---|
| `dialRotate` | `ticks` (signed int), `pressed` (bool) | 138 events; ticks per event 1–7, 60 % were ±1; `pressed: true` while the dial was held (3 events) |
| `dialDown` / `dialUp` | nothing extra | 19 pairs; held 100–205 ms for short presses, 3146 ms for the deliberate hold; **nothing is sent during the hold**, the plugin must time it |
| `touchTap` | `tapPos: [x, y]` in slice-local px (observed x 1–176, y 23–96), `hold` (true once, for a ~1.5 s press), **`item`**: the `key` of the layout item under the finger (`bar`, `gbar`, `icon`, `img`, `title`, `value`, `indicator`, `shutter`), absent when the finger is on no item | 20 taps |
| swipe / flick | **no event**, in either direction, slow or fast, whole-strip or within one slice | 7 gestures total; raw trace shows nothing from the app |

- **Everything is reported on a 50 ms grid.** 106 consecutive rotate events had gaps of min 43, p10 49, p50 51, p90 102 ms, and press hold times and tap intervals were all multiples of ~50 ms. The app polls or batches input at 20 Hz; a fast spin arrives as fewer events with larger `ticks` (up to 7 per event, ≈ 190 ticks/s), not as more events. No ticks appeared lost (bursts were monotonic and the on-slice value tracked the dial), but there is no sequence number to prove it.
- Two dials turned at once deliver interleaved events for both in the same 50 ms window (`phaseA-timeline.txt`, dials 2 and 5).
- `item` in `touchTap` is **not in the SDK typings** (`@elgato/streamdeck` 3.0.4 `dist/api/events/encoder.d.ts` declares only `hold` and `tapPos`); it is real on the wire.

**Swipes and pages** (high confidence)
- One-page profile: three swipes and a flick → zero messages from the app (`phaseB1-timeline.txt`).
- Two-page profile: four gestures (slow swipe each way, flick each way) → four page flips, each delivered as 6 × `willDisappear` for the old page's dials then 6 × `willAppear` for the new page's dials within 2 ms, no touch event (`phaseB2-timeline.txt`, `events.jsonl` 19:21:23–19:21:42Z). Direction did not matter. So the app owns the swipe; a plugin can at most observe the resulting page change.
- Switching pages from the app GUI produced the same disappear/appear pair, plus one odd extra `willAppear`+`willDisappear` of the old page within the same 2 ms when page 2 was first selected (19:12:38Z).

## Evidence
All under `experiments/03-dials-and-touch-strip/`:
- `events.jsonl` — every SDK event with full payload, `probe.marker` lines delimit phases; `com.liquideck.exp03-dials.sdPlugin/logs/*.log` — raw websocket trace.
- `evidence/00-orientation-r0c0-obs.png`; `evidence/01-pattern-png1x-all-dials-obs.png` (full OBS frame) and `01…19-*-strip-crop.png` (strip crops, one per layout step, named by step); `13-empty-feedback-app-canvas.png` (app canvas for comparison); `20-`, `21-`, `22-` page-2 and phase start/end frames.
- `evidence/99-deck-restored-obs.png` — deck back on Default Profile Mac after the run.
- `patterns/` — the exact PNG/SVG sent to the strip; `evidence/phaseA-timeline.txt`, `phaseB1-timeline.txt`, `phaseB2-timeline.txt` — input timelines from `timeline.mjs`; `analyze.mjs` — counts and gap percentiles.
- Layout files tried: `com.liquideck.exp03-dials.sdPlugin/layouts/*.json`; step table in `src/actions/dial-probe.ts`.

## Surprises
- An out-of-bounds rect does not clip; it silently **drops the whole layout** and the feedback that follows. There is no error back to the plugin.
- Inline SVG strings, which the schema documents, draw nothing; base64 SVG works.
- 20 Hz input quantisation: no event timing finer than 50 ms exists, so "fast vs slow" rotation is encoded purely in `ticks` per event.
- `touchTap.item` (undocumented) tells the plugin which layout item was tapped, so a strip slice can act as a small set of buttons without the plugin doing hit-testing.
- Nothing arrives between `dialDown` and `dialUp`; a long press is the plugin's own timer.
- The app answers no accessibility queries while its profile pop-up menu is open, which blocked GUI automation of the final profile switch (the tester had to close the menu).

## Open questions
- Does the 50 ms input grid come from the device firmware or the app? A second app version or a raw HID capture (out of scope for this lab) would tell.
- Is there a tick cap per event above 7, i.e. does a very fast spin saturate and lose ticks? The fastest human spin here reached 7.
- `hold` threshold for `touchTap` and whether the app sends a tap *and* a hold for one long touch: only one held tap was recorded, with no preceding plain tap.
- Whether `Target.Hardware` / `setFeedback` throughput on the strip differs from keys is answered by experiment 01 (same FIFO, ~10 fps on 42 slots).
