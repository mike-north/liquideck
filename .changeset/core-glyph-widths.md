---
"@liquideck/core": minor
---

Text on a key is fitted by the width of each glyph in Helvetica Bold, the face
a key's SVG names first, instead of one width for every glyph. Real text no
longer overflows its line (capitals, `m` and `W` are wide) or wastes room on
narrow letters, and a glyph outside the table counts one font size wide. `Words`,
`Lines`, `Ring` and the labels all use the one rule, so the test deck, the
simulator and the plugin break lines the same way. Titles that mix cases now
draw a size or more larger, and long capitals draw smaller; `maxLines` stays
the one knob.

`cutLine(text, { width, fontSize })` is new: it cuts a line a deck draws itself
to a width, ending in `…`, by the same rule. Text that fits is returned as
written apart from trailing whitespace. Deck tests that assert a part’s cut or font size may need updating to reflect the new widths.
