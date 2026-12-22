---
"@liquideck/core": minor
---

`Words` takes `maxLines`, 1, 2 or 3 and 3 when left out: the most lines its
text may take. Text that needs more lines than that even at the smallest size
is cut to exactly `maxLines` lines, the last ending in `…`; text that fits is
drawn as written. Anything but 1, 2 or 3 throws a `RangeError`, and the message
shows the value as given (`"2"` in quotes, `null` as `null`).
A `\n` in the text always starts a line, and that line counts toward
`maxLines`; whitespace after the last word starts none, so `"Foo\n"` takes one
line.
