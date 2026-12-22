---
"@liquideck/core": patch
"@liquideck/stream-deck-app": patch
"@liquideck/testing": patch
---

Generate separate API reference pages for exports whose names differ only by
case, including profileLayout() and ProfileLayout. Route generated overview,
index, member, type and cross-reference links to the intended symbol without
changing public names, declarations or documentation text. Collision-related
filename components now use bounded deterministic tokens; regenerate references
instead of relying on the formerly shared filenames.
