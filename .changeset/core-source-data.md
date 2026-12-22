---
"@liquideck/core": minor
---

`SourceData<Definition>` names the data a source or feed delivers, for a feed
the stamped list of its events, so a deck no longer writes its own conditional
type to get it. It is type-only. `DataOf<Shape>` still names the data a shape
describes.
