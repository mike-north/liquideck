# 03 — Dials and touch strip

## Question
What can a plugin draw on the touch strip, and what input do the dials and the strip actually deliver?

## Hypothesis
A full-slice pixmap layout can show any image we render, and the plugin receives dial rotation, dial press, and strip taps with a position and a long-press flag, but no swipes.

## Unverified going in
- Each dial owns one slice of the strip. On the Stream Deck + a slice is 200 × 100. The XL's slice size isn't confirmed.
- Layouts are built from `text`, `pixmap`, `bar` and `gbar` items, set with `setFeedbackLayout` and updated with `setFeedback`.
- Tap events carry an x/y position and a hold flag.
- Swipes don't reach plugins, because the Stream Deck app uses them to flip strip pages.

## Steps
1. Fill one slice with a single rendered image (a test pattern) and check through the camera that it covers the whole slice, sharply.
2. Try each layout item type once.
3. Spin a dial slowly and fast, press it, tap the strip in a few places, long-press, and swipe. Log every event and payload.
4. Note how fast rotation ticks arrive when spinning fast, and whether any are lost or batched.

## Done when
We know the slice size, what can be drawn, and the full list of input events with their payloads.
