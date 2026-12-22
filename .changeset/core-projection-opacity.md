---
"@liquideck/core": minor
"@liquideck/testing": patch
---

`projectTree` reports `textOpacity`: the opacity a picture's first words are
drawn at, under every element above them, from 0 (invisible) to 1 (full
strength), rounded to hundredths. So `dim(tree, 0.35)` and a group at 0.35
around the words both read 0.35. A picture with no words, and a blank
control, report `undefined`. A test asserts a picture the parts do not draw
through `projectTree(live.key(row, column).shows)`: its words, main colour,
glow, the opacity of its first words, and motion, without searching the tree
as a string. A test that compares a whole projection of a picture with words
using `toEqual` now states `textOpacity` too (1 for words at full strength).
