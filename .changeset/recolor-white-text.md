---
"@liquideck/core": minor
---

`recolorWhiteText(tree, color)` repaints only white text, the `text` and
`tspan` nodes whose paint is white, and leaves every shape and any other
colour alone, so a style can warm a key's text and keep the white of its shapes (an icon, a ring, a bar).
`recolorWhite` repaints white shapes as well; apply `recolorWhiteText` first
and `recolorWhite` after to give shapes their own colour too.
