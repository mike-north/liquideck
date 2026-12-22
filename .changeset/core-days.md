---
"@liquideck/core": minor
---

`days(moment, first?, last?)` gives the local calendar days counted from the
day a moment falls in, as a `Span` from the first day's start to the last
day's end, and `within(moment, span)` says whether a moment falls in a span.
Both are pure functions of the moments they are given, so a deck passes
`view.now` and a test that fixes the deck's clock fixes the answer. A day that
daylight saving starts or ends is 23 or 25 hours long.
